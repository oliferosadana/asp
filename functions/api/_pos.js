import * as XLSX from 'xlsx';
import { dateOnly, errJson, inDateRange, json, logAudit } from './_lib.js';

async function getOpenShift(sb, tenantId) {
  const { data } = await sb.from('shifts').select('*').eq('tenant_id', tenantId).eq('status', 'open').order('id', { ascending: false }).limit(1).maybeSingle();
  return data || null;
}

async function getShiftProductStocks(sb, shiftId, tenantId, adminUserId) {
  const [{ data: prods }, { data: tPrices }, { data: moves }] = await Promise.all([
    sb.from('products').select('*').eq('admin_user_id', adminUserId).eq('is_active', 1).order('id', { ascending: true }),
    sb.from('tenant_prices').select('*').eq('tenant_id', tenantId),
    shiftId ? sb.from('stock_movements').select('*').eq('shift_id', shiftId) : Promise.resolve({ data: [] }),
  ]);

  const tpMap = new Map((tPrices || []).map((tp) => [tp.product_id, tp.price]));
  return (prods || []).map((p) => {
    const tp = tpMap.get(p.id);
    const pMoves = (moves || []).filter((m) => m.product_id === p.id);
    const sumType = (t) => pMoves.filter((m) => m.movement_type === t).reduce((s, m) => s + Number(m.quantity || 0), 0);

    const initial_stock = sumType('initial');
    const stock_in = sumType('in');
    const sold = sumType('sale');
    const damaged_expired = sumType('adjustment_out');
    const void_return = sumType('void_return');
    const admin_correction = sumType('admin_correction');
    const current_stock = shiftId
      ? initial_stock + stock_in + void_return + admin_correction - sold - damaged_expired
      : 0;

    return {
      ...p,
      tenant_price: tp ?? null,
      effective_price: tp !== undefined ? tp : p.global_price,
      price_source: tp !== undefined ? 'tenant_specific' : 'global',
      initial_stock,
      stock_in,
      sold,
      damaged_expired,
      void_return,
      admin_correction,
      current_stock,
    };
  });
}

async function buildPosReportData(sb, tenantId, startDate, endDate) {
  const [{ data: trxs }, { data: items }, { data: shifts }, { data: moves }, { data: prods }, { data: users }] = await Promise.all([
    sb.from('transactions').select('*').eq('tenant_id', tenantId).order('created_at', { ascending: false }),
    sb.from('transaction_items').select('*'),
    sb.from('shifts').select('*').eq('tenant_id', tenantId).order('opened_at', { ascending: false }),
    sb.from('stock_movements').select('*').eq('tenant_id', tenantId).order('created_at', { ascending: false }),
    sb.from('products').select('id, name, variant'),
    sb.from('users').select('id, name'),
  ]);

  const uMap = new Map((users || []).map((u) => [u.id, u.name]));
  const pMap = new Map((prods || []).map((p) => [p.id, p]));
  const fTrx = (trxs || []).filter((t) => inDateRange(t.created_at, startDate, endDate));
  const fTrxIds = new Set(fTrx.map((t) => t.id));
  const paidIds = new Set(fTrx.filter((t) => t.status === 'PAID').map((t) => t.id));

  const paidTrx = fTrx.filter((t) => t.status === 'PAID');
  const voidTrx = fTrx.filter((t) => ['VOID', 'REFUND'].includes(t.status));
  const total_revenue = paidTrx.reduce((s, t) => s + Number(t.total_amount), 0);
  const total_transactions = paidTrx.length;
  const total_boxes = (items || []).filter((i) => paidIds.has(i.transaction_id)).reduce((s, i) => s + Number(i.qty), 0);

  const dailyMap = new Map();
  for (const t of paidTrx) {
    const day = dateOnly(t.created_at);
    const cur = dailyMap.get(day) || { day, trx_count: 0, revenue: 0 };
    cur.trx_count += 1;
    cur.revenue += Number(t.total_amount);
    dailyMap.set(day, cur);
  }

  const prodAgg = new Map();
  for (const i of (items || []).filter((x) => paidIds.has(x.transaction_id))) {
    const cur = prodAgg.get(i.product_id) || { product_id: i.product_id, product_name: i.product_name, variant: i.variant, total_qty: 0, total_revenue: 0 };
    cur.total_qty += Number(i.qty);
    cur.total_revenue += Number(i.subtotal);
    prodAgg.set(i.product_id, cur);
  }

  const payAgg = new Map();
  for (const t of paidTrx) {
    const cur = payAgg.get(t.payment_method) || { payment_method: t.payment_method, trx_count: 0, total_amount: 0 };
    cur.trx_count += 1;
    cur.total_amount += Number(t.total_amount);
    payAgg.set(t.payment_method, cur);
  }

  const shiftHistory = (shifts || []).filter((s) => inDateRange(s.opened_at, startDate, endDate)).slice(0, 60).map((s) => ({
    ...s,
    kasir_name: uMap.get(s.user_id) || '-',
  }));

  const fMoves = (moves || []).filter((m) => inDateRange(m.created_at, startDate, endDate));
  const inMoves = fMoves.filter((m) => ['initial', 'in'].includes(m.movement_type));
  const inSumMap = new Map();
  for (const m of inMoves) {
    const p = pMap.get(m.product_id) || { name: '-', variant: '-' };
    const cur = inSumMap.get(m.product_id) || { product_id: m.product_id, product_name: p.name, variant: p.variant, total_initial: 0, total_in: 0 };
    if (m.movement_type === 'initial') cur.total_initial += Number(m.quantity);
    else cur.total_in += Number(m.quantity);
    inSumMap.set(m.product_id, cur);
  }

  const stock_in_logs = inMoves.slice(0, 100).map((m) => ({
    ...m,
    product_name: pMap.get(m.product_id)?.name || '-',
    variant: pMap.get(m.product_id)?.variant || '-',
    user_name: uMap.get(m.user_id) || '-',
  }));

  const stock_out_logs = fMoves.filter((m) => m.movement_type === 'adjustment_out').slice(0, 100).map((m) => ({
    ...m,
    product_name: pMap.get(m.product_id)?.name || '-',
    variant: pMap.get(m.product_id)?.variant || '-',
    user_name: uMap.get(m.user_id) || '-',
  }));

  const itemsByTrx = new Map();
  for (const i of (items || []).filter((x) => fTrxIds.has(x.transaction_id))) {
    const arr = itemsByTrx.get(i.transaction_id) || [];
    arr.push(`${i.product_name} (${i.qty}x)`);
    itemsByTrx.set(i.transaction_id, arr);
  }

  const transactions_list = fTrx.slice(0, 200).map((t) => ({
    ...t,
    kasir_name: uMap.get(t.user_id) || '-',
    items_summary: (itemsByTrx.get(t.id) || []).join(', '),
  }));

  return {
    summary: {
      total_revenue,
      total_transactions,
      total_boxes,
      avg_transaction: total_transactions > 0 ? Math.round(total_revenue / total_transactions) : 0,
      void_refund_count: voidTrx.length,
      void_refund_amount: voidTrx.reduce((s, t) => s + Number(t.total_amount), 0),
    },
    daily_breakdown: [...dailyMap.values()].sort((a, b) => b.day.localeCompare(a.day)),
    product_breakdown: [...prodAgg.values()].sort((a, b) => b.total_qty - a.total_qty),
    payment_breakdown: [...payAgg.values()].sort((a, b) => b.total_amount - a.total_amount),
    shift_history: shiftHistory,
    stock_in_summary: [...inSumMap.values()].sort((a, b) => (b.total_initial + b.total_in) - (a.total_initial + a.total_in)),
    stock_in_logs,
    stock_out_logs,
    transactions_list,
  };
}

export async function handlePos(method, subPath, url, request, user, sb) {
  if (user.role !== 'kasir') return errJson('Akses ditolak untuk peran Anda', 403);

  // GET /api/pos/state
  if (method === 'GET' && subPath === '/state') {
    const { data: tenant } = await sb.from('tenants').select('*').eq('id', user.tenant_id).single();
    if (!tenant || !tenant.is_active) return errJson('Tenant Anda tidak aktif', 403);
    const openShift = await getOpenShift(sb, user.tenant_id);
    let latestShift = openShift;
    if (!latestShift) {
      const { data: last } = await sb.from('shifts').select('*').eq('tenant_id', user.tenant_id).order('id', { ascending: false }).limit(1).maybeSingle();
      latestShift = last || null;
    }
    const products = await getShiftProductStocks(sb, latestShift ? latestShift.id : null, user.tenant_id, user.admin_user_id);
    return json({ tenant, shift: openShift, latest_shift: latestShift, products });
  }

  // POST /api/pos/shift/open
  if (method === 'POST' && subPath === '/shift/open') {
    const existing = await getOpenShift(sb, user.tenant_id);
    if (existing) return errJson('Sudah ada shift yang sedang dibuka di tenant ini');

    const body = await request.json();
    const openingCash = Number(body.opening_cash || 0);
    const initialStocks = Array.isArray(body.initial_stocks) ? body.initial_stocks : [];
    if (!Number.isFinite(openingCash) || openingCash < 0) return errJson('Kas awal tidak valid');

    const { data: activeProducts } = await sb.from('products').select('id').eq('admin_user_id', user.admin_user_id).eq('is_active', 1);
    const stockMap = new Map();
    for (const item of initialStocks) {
      const qty = Number(item.quantity);
      if (!Number.isInteger(qty) || qty < 0) return errJson('Stok awal harus berupa bilangan bulat >= 0');
      stockMap.set(Number(item.product_id), qty);
    }

    const { data: shift, error: sErr } = await sb.from('shifts').insert({
      tenant_id: user.tenant_id,
      user_id: user.id,
      status: 'open',
      opening_cash: openingCash,
    }).select('*').single();
    if (sErr) return errJson(sErr.message, 500);

    const moves = (activeProducts || []).map((p) => ({
      shift_id: shift.id,
      tenant_id: user.tenant_id,
      product_id: p.id,
      user_id: user.id,
      movement_type: 'initial',
      quantity: stockMap.get(p.id) ?? 0,
      reason: 'Stok awal buka shift',
    }));
    if (moves.length > 0) await sb.from('stock_movements').insert(moves);
    await logAudit(sb, user.id, 'OPEN_SHIFT', 'shifts', shift.id, { tenant_id: user.tenant_id, opening_cash: openingCash });
    return json({ shift_id: shift.id, message: 'Shift berhasil dibuka dan stok awal terkunci' }, 201);
  }

  // POST /api/pos/stock/movement
  if (method === 'POST' && subPath === '/stock/movement') {
    const shift = await getOpenShift(sb, user.tenant_id);
    if (!shift) return errJson('Buka shift terlebih dahulu sebelum mencatat stok');

    const { product_id, movement_type, quantity, reason } = await request.json();
    const pid = Number(product_id);
    const qty = Number(quantity);
    if (!['in', 'adjustment_out'].includes(movement_type)) return errJson('Jenis pergerakan stok harus "in" atau "adjustment_out"');
    if (!Number.isInteger(qty) || qty <= 0) return errJson('Jumlah stok harus bilangan bulat > 0');
    if (!reason || !reason.trim()) return errJson('Sumber atau alasan perubahan stok wajib diisi');

    const products = await getShiftProductStocks(sb, shift.id, user.tenant_id, user.admin_user_id);
    const prod = products.find((p) => p.id === pid);
    if (!prod) return errJson('Produk tidak ditemukan', 404);
    if (movement_type === 'adjustment_out' && prod.current_stock < qty) {
      return errJson(`Stok ${prod.name} saat ini (${prod.current_stock}) tidak mencukupi untuk dikurangi ${qty}`);
    }

    await sb.from('stock_movements').insert({
      shift_id: shift.id,
      tenant_id: user.tenant_id,
      product_id: pid,
      user_id: user.id,
      movement_type,
      quantity: qty,
      reason: reason.trim(),
    });
    await logAudit(sb, user.id, 'STOCK_MOVEMENT', 'stock_movements', pid, { shift_id: shift.id, movement_type, quantity: qty, reason: reason.trim() });
    return json({ message: 'Pergerakan stok berhasil dicatat' }, 201);
  }

  // GET /api/pos/stock/movements
  if (method === 'GET' && subPath === '/stock/movements') {
    const [{ data: moves }, { data: prods }, { data: users }] = await Promise.all([
      sb.from('stock_movements').select('*').eq('tenant_id', user.tenant_id).order('created_at', { ascending: false }).limit(150),
      sb.from('products').select('id, name, variant'),
      sb.from('users').select('id, name'),
    ]);
    const pMap = new Map((prods || []).map((p) => [p.id, p]));
    const uMap = new Map((users || []).map((u) => [u.id, u.name]));
    return json((moves || []).map((m) => ({
      ...m,
      product_name: pMap.get(m.product_id)?.name || '-',
      variant: pMap.get(m.product_id)?.variant || '-',
      user_name: uMap.get(m.user_id) || '-',
    })));
  }

  // POST /api/pos/transactions
  if (method === 'POST' && subPath === '/transactions') {
    const shift = await getOpenShift(sb, user.tenant_id);
    if (!shift) return errJson('Tidak ada shift aktif. Silakan buka shift terlebih dahulu.');

    const { items, payment_method, cash_received } = await request.json();
    if (!Array.isArray(items) || items.length === 0) return errJson('Keranjang belanja masih kosong');
    if (!['Tunai', 'QRIS', 'Transfer', 'Debit/E-Wallet'].includes(payment_method)) return errJson('Metode pembayaran tidak valid');

    const catalog = await getShiftProductStocks(sb, shift.id, user.tenant_id, user.admin_user_id);
    const catalogMap = new Map(catalog.map((p) => [p.id, p]));

    let totalAmount = 0;
    const resolvedItems = [];
    for (const item of items) {
      const pid = Number(item.product_id);
      const qty = Number(item.qty);
      const prod = catalogMap.get(pid);
      if (!prod) return errJson('Produk tidak ditemukan atau nonaktif');
      if (!Number.isInteger(qty) || qty <= 0) return errJson(`Jumlah untuk ${prod.name} tidak valid`);
      if (prod.current_stock <= 0) return errJson(`Stok ${prod.name} habis (0) dan tidak dapat dijual`);
      if (prod.current_stock < qty) return errJson(`Stok ${prod.name} tersisa ${prod.current_stock}, tidak cukup untuk ${qty} box`);
      const subtotal = prod.effective_price * qty;
      totalAmount += subtotal;
      resolvedItems.push({
        product_id: prod.id,
        product_name: prod.name,
        variant: prod.variant,
        qty,
        unit_price: prod.effective_price,
        price_source: prod.price_source,
        subtotal,
      });
    }

    let cashRec = null;
    let changeAmt = 0;
    if (payment_method === 'Tunai') {
      cashRec = cash_received !== undefined && cash_received !== null && cash_received !== '' ? Number(cash_received) : totalAmount;
      if (!Number.isFinite(cashRec) || cashRec < totalAmount) return errJson('Uang tunai diterima kurang dari total tagihan');
      changeAmt = cashRec - totalAmount;
    }

    const nowTag = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    const trxNumber = `TRX-${nowTag}-${Math.floor(100 + Math.random() * 900)}`;

    const { data: createdTrx, error: tErr } = await sb.from('transactions').insert({
      trx_number: trxNumber,
      shift_id: shift.id,
      tenant_id: user.tenant_id,
      user_id: user.id,
      total_amount: totalAmount,
      payment_method,
      status: 'PAID',
    }).select('*').single();
    if (tErr) return errJson(tErr.message, 500);

    await sb.from('transaction_items').insert(resolvedItems.map((ri) => ({ ...ri, transaction_id: createdTrx.id })));
    await sb.from('stock_movements').insert(resolvedItems.map((ri) => ({
      shift_id: shift.id,
      tenant_id: user.tenant_id,
      product_id: ri.product_id,
      user_id: user.id,
      movement_type: 'sale',
      quantity: ri.qty,
      reason: `Penjualan ${trxNumber}`,
    })));
    await sb.from('payments').insert({
      transaction_id: createdTrx.id,
      method: payment_method,
      amount: totalAmount,
      cash_received: cashRec,
      change_amount: changeAmt,
    });

    return json({
      transaction: createdTrx,
      items: resolvedItems,
      payment: { method: payment_method, amount: totalAmount, cash_received: cashRec, change_amount: changeAmt },
    }, 201);
  }

  // POST /api/pos/transactions/:id/request-void
  const voidMatch = subPath.match(/^\/transactions\/(\d+)\/request-void$/);
  if (method === 'POST' && voidMatch) {
    const trxId = Number(voidMatch[1]);
    const { reason } = await request.json();
    if (!reason || !reason.trim()) return errJson('Alasan pengajuan void/refund wajib diisi');

    const { data: trx } = await sb.from('transactions').select('*').eq('id', trxId).eq('tenant_id', user.tenant_id).maybeSingle();
    if (!trx) return errJson('Transaksi tidak ditemukan', 404);
    if (trx.status !== 'PAID') return errJson(`Transaksi berstatus ${trx.status}, tidak dapat diajukan void`);

    await sb.from('transactions').update({ status: 'VOID_PENDING', void_reason: reason.trim() }).eq('id', trxId);
    await logAudit(sb, user.id, 'REQUEST_VOID', 'transactions', trxId, { trx_number: trx.trx_number, reason: reason.trim() });
    return json({ message: 'Pengajuan void/refund dikirim untuk persetujuan Admin User' });
  }

  // POST /api/pos/shift/close
  if (method === 'POST' && subPath === '/shift/close') {
    const shift = await getOpenShift(sb, user.tenant_id);
    if (!shift) return errJson('Tidak ada shift aktif untuk ditutup');

    const body = await request.json();
    const closingCashPhysical = Number(body.closing_cash_physical);
    const closingStocks = Array.isArray(body.closing_stocks) ? body.closing_stocks : [];
    if (!Number.isFinite(closingCashPhysical) || closingCashPhysical < 0) return errJson('Jumlah uang tunai fisik di laci tidak valid');

    const { data: cashTrx } = await sb.from('transactions').select('total_amount').eq('shift_id', shift.id).eq('payment_method', 'Tunai').eq('status', 'PAID');
    const cashSales = (cashTrx || []).reduce((s, t) => s + Number(t.total_amount), 0);
    const expectedCash = Number(shift.opening_cash) + cashSales;
    const cashVariance = closingCashPhysical - expectedCash;

    const products = await getShiftProductStocks(sb, shift.id, user.tenant_id, user.admin_user_id);
    const physicalMap = new Map(closingStocks.map((s) => [Number(s.product_id), Number(s.quantity)]));

    const stockSummary = [];
    const closingMoves = [];
    for (const p of products) {
      const physicalQty = physicalMap.has(p.id) ? physicalMap.get(p.id) : p.current_stock;
      if (!Number.isInteger(physicalQty) || physicalQty < 0) return errJson(`Stok fisik akhir untuk ${p.name} tidak valid`);
      closingMoves.push({
        shift_id: shift.id,
        tenant_id: user.tenant_id,
        product_id: p.id,
        user_id: user.id,
        movement_type: 'closing_physical',
        quantity: physicalQty,
        reason: 'Stok fisik akhir tutup shift',
      });
      stockSummary.push({
        product_id: p.id,
        product_name: p.name,
        system_remaining: p.current_stock,
        closing_physical: physicalQty,
        variance: physicalQty - p.current_stock,
      });
    }

    if (closingMoves.length > 0) await sb.from('stock_movements').insert(closingMoves);
    await sb.from('shifts').update({
      status: 'closed',
      closing_cash_physical: closingCashPhysical,
      expected_cash: expectedCash,
      cash_variance: cashVariance,
      closed_at: new Date().toISOString(),
    }).eq('id', shift.id);

    await logAudit(sb, user.id, 'CLOSE_SHIFT', 'shifts', shift.id, { expected_cash: expectedCash, closing_cash_physical: closingCashPhysical, cash_variance: cashVariance });
    return json({
      message: 'Shift berhasil ditutup dan data terkunci',
      cash_summary: { opening_cash: shift.opening_cash, cash_sales: cashSales, expected_cash: expectedCash, closing_cash_physical: closingCashPhysical, cash_variance: cashVariance },
      stock_summary: stockSummary,
    });
  }

  // GET /api/pos/dashboard
  if (method === 'GET' && subPath === '/dashboard') {
    const todayStr = new Date().toISOString().slice(0, 10);
    const [{ data: tenant }, openShift, { data: trxs }, { data: items }, { data: payments }, { data: users }] = await Promise.all([
      sb.from('tenants').select('*').eq('id', user.tenant_id).single(),
      getOpenShift(sb, user.tenant_id),
      sb.from('transactions').select('*').eq('tenant_id', user.tenant_id).order('created_at', { ascending: false }).limit(50),
      sb.from('transaction_items').select('*'),
      sb.from('payments').select('*'),
      sb.from('users').select('id, name'),
    ]);

    const uMap = new Map((users || []).map((u) => [u.id, u.name]));
    const todayPaid = (trxs || []).filter((t) => t.status === 'PAID' && dateOnly(t.created_at) === todayStr);
    const todayPaidIds = new Set(todayPaid.map((t) => t.id));
    const todayStats = {
      revenue_today: todayPaid.reduce((s, t) => s + Number(t.total_amount), 0),
      trx_today: todayPaid.length,
      boxes_today: (items || []).filter((i) => todayPaidIds.has(i.transaction_id)).reduce((s, i) => s + Number(i.qty), 0),
    };

    let shiftStats = { revenue_shift: 0, trx_shift: 0, boxes_shift: 0, cash_sales_shift: 0 };
    if (openShift) {
      const sPaid = (trxs || []).filter((t) => t.shift_id === openShift.id && t.status === 'PAID');
      const sPaidIds = new Set(sPaid.map((t) => t.id));
      shiftStats = {
        revenue_shift: sPaid.reduce((s, t) => s + Number(t.total_amount), 0),
        trx_shift: sPaid.length,
        cash_sales_shift: sPaid.filter((t) => t.payment_method === 'Tunai').reduce((s, t) => s + Number(t.total_amount), 0),
        boxes_shift: (items || []).filter((i) => sPaidIds.has(i.transaction_id)).reduce((s, i) => s + Number(i.qty), 0),
      };
    }

    const pMap = new Map((payments || []).map((p) => [p.transaction_id, p]));
    const enrichedTrx = (trxs || []).map((t) => ({
      ...t,
      kasir_name: uMap.get(t.user_id) || '-',
      items: (items || []).filter((i) => i.transaction_id === t.id),
      payment: pMap.get(t.id) || null,
    }));

    return json({ tenant, shift: openShift, today: todayStats, shift_stats: shiftStats, transactions: enrichedTrx });
  }

  // GET /api/pos/consignments
  if (method === 'GET' && subPath === '/consignments') {
    const [{ data: cns }, { data: rets }, { data: pos }, { data: prods }] = await Promise.all([
      sb.from('consignments').select('*').eq('tenant_id', user.tenant_id).order('created_at', { ascending: false }).limit(50),
      sb.from('consignment_returns').select('*').eq('tenant_id', user.tenant_id).order('created_at', { ascending: false }).limit(50),
      sb.from('parent_outlets').select('id, name'),
      sb.from('products').select('id, name, variant'),
    ]);
    const poMap = new Map((pos || []).map((p) => [p.id, p.name]));
    const pMap = new Map((prods || []).map((p) => [p.id, p]));
    const cMap = new Map((cns || []).map((c) => [c.id, c.consignment_number]));
    return json({
      consignments: (cns || []).map((c) => ({
        ...c,
        parent_outlet_name: poMap.get(c.parent_outlet_id) || '-',
        product_name: pMap.get(c.product_id)?.name || '-',
        variant: pMap.get(c.product_id)?.variant || '-',
      })),
      returns: (rets || []).map((r) => ({
        ...r,
        product_name: pMap.get(r.product_id)?.name || '-',
        consignment_number: cMap.get(r.consignment_id) || null,
      })),
    });
  }

  // POST /api/pos/consignment-returns
  if (method === 'POST' && subPath === '/consignment-returns') {
    const shift = await getOpenShift(sb, user.tenant_id);
    if (!shift) return errJson('Buka shift terlebih dahulu untuk mencatat retur konsinyasi');
    const { consignment_id, product_id, qty_returned, reason } = await request.json();
    const qty = Number(qty_returned);
    const pid = Number(product_id);
    if (!pid || !Number.isInteger(qty) || qty <= 0 || !reason || !reason.trim()) {
      return errJson('Produk, jumlah retur (> 0), dan alasan retur wajib diisi');
    }

    const products = await getShiftProductStocks(sb, shift.id, user.tenant_id, user.admin_user_id);
    const prod = products.find((p) => p.id === pid);
    if (!prod) return errJson('Produk tidak ditemukan', 404);
    if (prod.current_stock < qty) return errJson(`Stok ${prod.name} (${prod.current_stock}) tidak cukup untuk diretur ${qty} box`);

    const retNum = `RTR-${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 12)}-${Math.floor(10 + Math.random() * 90)}`;
    const { data: created } = await sb.from('consignment_returns').insert({
      return_number: retNum,
      consignment_id: consignment_id ? Number(consignment_id) : null,
      tenant_id: user.tenant_id,
      product_id: pid,
      qty_returned: qty,
      reason: reason.trim(),
      status: 'Menunggu Verifikasi',
      created_by: user.id,
    }).select('id').single();

    await sb.from('stock_movements').insert({
      shift_id: shift.id,
      tenant_id: user.tenant_id,
      product_id: pid,
      user_id: user.id,
      movement_type: 'adjustment_out',
      quantity: qty,
      reason: `Retur Konsinyasi ${retNum}: ${reason.trim()}`,
    });
    await logAudit(sb, user.id, 'CREATE_CONSIGNMENT_RETURN', 'consignment_returns', created?.id, { retNum, pid, qty });
    return json({ message: `Retur ${retNum} (${qty} box) dicatat dan stok shift dikurangi` }, 201);
  }

  // GET /api/pos/report
  if (method === 'GET' && subPath === '/report') {
    const data = await buildPosReportData(sb, user.tenant_id, url.searchParams.get('start_date'), url.searchParams.get('end_date'));
    return json(data);
  }

  // GET /api/pos/report/export-xlsx
  if (method === 'GET' && subPath === '/report/export-xlsx') {
    const start_date = url.searchParams.get('start_date');
    const end_date = url.searchParams.get('end_date');
    const data = await buildPosReportData(sb, user.tenant_id, start_date, end_date);
    const { data: tenant } = await sb.from('tenants').select('name').eq('id', user.tenant_id).single();

    const wb = XLSX.utils.book_new();
    const addSheet = (name, rows) => {
      const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Info: 'Tidak ada data' }]);
      XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
    };

    addSheet('Ringkasan', [
      { Keterangan: 'Outlet / Tenant', Nilai: tenant?.name || '-' },
      { Keterangan: 'Periode', Nilai: `${start_date || 'Semua'} s/d ${end_date || 'Semua'}` },
      { Keterangan: 'Total Revenue (PAID)', Nilai: data.summary.total_revenue },
      { Keterangan: 'Jumlah Transaksi (PAID)', Nilai: data.summary.total_transactions },
      { Keterangan: 'Total Box Terjual', Nilai: data.summary.total_boxes },
      { Keterangan: 'Rata-rata Transaksi', Nilai: data.summary.avg_transaction },
      { Keterangan: 'Total Void/Refund', Nilai: data.summary.void_refund_amount },
    ]);
    addSheet('Rekap Harian', data.daily_breakdown.map((d) => ({ Tanggal: d.day, Jumlah_Transaksi: d.trx_count, Revenue_Rp: d.revenue })));
    addSheet('Produk Terjual', data.product_breakdown.map((p) => ({ Produk: p.product_name, Varian: p.variant, Qty_Box: p.total_qty, Revenue_Rp: p.total_revenue })));
    addSheet('Metode Bayar', data.payment_breakdown.map((pm) => ({ Metode: pm.payment_method, Jumlah_Transaksi: pm.trx_count, Total_Rp: pm.total_amount })));
    addSheet('Riwayat Shift', data.shift_history.map((s) => ({ Shift_ID: s.id, Kasir: s.kasir_name, Status: s.status, Buka: s.opened_at, Tutup: s.closed_at || '-', Kas_Awal_Rp: s.opening_cash, Kas_Sistem_Rp: s.expected_cash, Kas_Fisik_Rp: s.closing_cash_physical, Selisih_Kas_Rp: s.cash_variance })));
    addSheet('Barang Masuk', data.stock_in_logs.map((l) => ({ Waktu: l.created_at, Produk: l.product_name, Varian: l.variant, Jenis: l.movement_type === 'initial' ? 'Stok Awal Shift' : 'Stok Masuk', Qty_Box: l.quantity, Keterangan: l.reason || '-', Dicatat_Oleh: l.user_name })));
    addSheet('Rusak & Retur', data.stock_out_logs.map((l) => ({ Waktu: l.created_at, Produk: l.product_name, Varian: l.variant, Qty_Box: l.quantity, Alasan: l.reason || '-', Dicatat_Oleh: l.user_name })));
    addSheet('Detail Transaksi', data.transactions_list.map((t) => ({ No_Transaksi: t.trx_number, Tanggal: t.created_at, Kasir: t.kasir_name, Item: t.items_summary, Metode: t.payment_method, Status: t.status, Total_Rp: t.total_amount, Alasan_Void: t.void_reason || '' })));

    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const dateTag = start_date && end_date ? `${start_date}_sd_${end_date}` : new Date().toISOString().slice(0, 10);
    return new Response(buf, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="Report-Outlet_${dateTag}.xlsx"`,
      },
    });
  }

  return errJson('Endpoint tidak ditemukan', 404);
}
