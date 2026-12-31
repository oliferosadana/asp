const express = require('express');
const XLSX = require('xlsx');
const { db, logAudit } = require('../db');
const { requireAuth, requireRole } = require('../auth');

const router = express.Router();
router.use(requireAuth, requireRole('kasir'));

function getOpenShift(tenantId) {
  return db.prepare(
    `SELECT * FROM shifts WHERE tenant_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
  ).get(tenantId);
}

function getShiftProductStocks(shiftId, tenantId, adminUserId) {
  const rows = db.prepare(`
    SELECT
      p.id,
      p.name,
      p.variant,
      p.unit,
      p.global_price,
      p.image_color,
      p.is_active,
      tp.price AS tenant_price,
      COALESCE(SUM(CASE WHEN sm.movement_type = 'initial' THEN sm.quantity ELSE 0 END), 0) AS initial_stock,
      COALESCE(SUM(CASE WHEN sm.movement_type = 'in' THEN sm.quantity ELSE 0 END), 0) AS stock_in,
      COALESCE(SUM(CASE WHEN sm.movement_type = 'sale' THEN sm.quantity ELSE 0 END), 0) AS sold,
      COALESCE(SUM(CASE WHEN sm.movement_type = 'adjustment_out' THEN sm.quantity ELSE 0 END), 0) AS damaged_expired,
      COALESCE(SUM(CASE WHEN sm.movement_type = 'void_return' THEN sm.quantity ELSE 0 END), 0) AS void_return,
      COALESCE(SUM(CASE WHEN sm.movement_type = 'admin_correction' THEN sm.quantity ELSE 0 END), 0) AS admin_correction
    FROM products p
    LEFT JOIN tenant_prices tp ON tp.product_id = p.id AND tp.tenant_id = ?
    LEFT JOIN stock_movements sm ON sm.product_id = p.id AND sm.shift_id = ?
    WHERE p.admin_user_id = ? AND p.is_active = 1
    GROUP BY p.id
    ORDER BY p.id ASC
  `).all(tenantId, shiftId || -1, adminUserId);

  return rows.map(r => {
    const effectivePrice = r.tenant_price !== null && r.tenant_price !== undefined ? r.tenant_price : r.global_price;
    const priceSource = r.tenant_price !== null && r.tenant_price !== undefined ? 'tenant_specific' : 'global';
    const currentStock = shiftId
      ? r.initial_stock + r.stock_in + r.void_return + r.admin_correction - r.sold - r.damaged_expired
      : 0;
    return {
      ...r,
      effective_price: effectivePrice,
      price_source: priceSource,
      current_stock: currentStock,
    };
  });
}

router.get('/state', (req, res) => {
  const tenant = db.prepare(`SELECT * FROM tenants WHERE id = ?`).get(req.user.tenant_id);
  if (!tenant || !tenant.is_active) {
    return res.status(403).json({ error: 'Tenant Anda tidak aktif' });
  }
  const openShift = getOpenShift(req.user.tenant_id);
  const latestShift = openShift || db.prepare(
    `SELECT * FROM shifts WHERE tenant_id = ? ORDER BY id DESC LIMIT 1`
  ).get(req.user.tenant_id);
  const products = getShiftProductStocks(latestShift ? latestShift.id : null, req.user.tenant_id, req.user.admin_user_id);

  res.json({
    tenant,
    shift: openShift || null,
    latest_shift: latestShift || null,
    products,
  });
});

router.post('/shift/open', (req, res) => {
  const existing = getOpenShift(req.user.tenant_id);
  if (existing) {
    return res.status(400).json({ error: 'Sudah ada shift yang sedang dibuka di tenant ini' });
  }

  const openingCash = Number(req.body.opening_cash || 0);
  const initialStocks = Array.isArray(req.body.initial_stocks) ? req.body.initial_stocks : [];
  if (!Number.isFinite(openingCash) || openingCash < 0) {
    return res.status(400).json({ error: 'Kas awal tidak valid' });
  }

  const activeProducts = db.prepare(
    `SELECT id FROM products WHERE admin_user_id = ? AND is_active = 1`
  ).all(req.user.admin_user_id);

  const stockMap = new Map();
  for (const item of initialStocks) {
    const qty = Number(item.quantity);
    if (!Number.isInteger(qty) || qty < 0) {
      return res.status(400).json({ error: 'Stok awal harus berupa bilangan bulat >= 0' });
    }
    stockMap.set(Number(item.product_id), qty);
  }

  db.exec('BEGIN');
  try {
    const info = db.prepare(`
      INSERT INTO shifts (tenant_id, user_id, status, opening_cash)
      VALUES (?, ?, 'open', ?)
    `).run(req.user.tenant_id, req.user.id, openingCash);
    const shiftId = Number(info.lastInsertRowid);

    for (const p of activeProducts) {
      const qty = stockMap.get(p.id) ?? 0;
      db.prepare(`
        INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason)
        VALUES (?, ?, ?, ?, 'initial', ?, 'Stok awal buka shift')
      `).run(shiftId, req.user.tenant_id, p.id, req.user.id, qty);
    }

    logAudit(req.user.id, 'OPEN_SHIFT', 'shifts', shiftId, {
      tenant_id: req.user.tenant_id,
      opening_cash: openingCash,
    });

    db.exec('COMMIT');
    res.status(201).json({ shift_id: shiftId, message: 'Shift berhasil dibuka dan stok awal terkunci' });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

router.post('/stock/movement', (req, res) => {
  const shift = getOpenShift(req.user.tenant_id);
  if (!shift) return res.status(400).json({ error: 'Buka shift terlebih dahulu sebelum mencatat stok' });

  const { product_id, movement_type, quantity, reason } = req.body;
  const pid = Number(product_id);
  const qty = Number(quantity);

  if (!['in', 'adjustment_out'].includes(movement_type)) {
    return res.status(400).json({ error: 'Jenis pergerakan stok harus "in" atau "adjustment_out"' });
  }
  if (!Number.isInteger(qty) || qty <= 0) {
    return res.status(400).json({ error: 'Jumlah stok harus bilangan bulat > 0' });
  }
  if (!reason || !reason.trim()) {
    return res.status(400).json({ error: 'Sumber atau alasan perubahan stok wajib diisi' });
  }

  const products = getShiftProductStocks(shift.id, req.user.tenant_id, req.user.admin_user_id);
  const prod = products.find(p => p.id === pid);
  if (!prod) return res.status(404).json({ error: 'Produk tidak ditemukan' });

  if (movement_type === 'adjustment_out' && prod.current_stock < qty) {
    return res.status(400).json({ error: `Stok ${prod.name} saat ini (${prod.current_stock}) tidak mencukupi untuk dikurangi ${qty}` });
  }

  db.prepare(`
    INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(shift.id, req.user.tenant_id, pid, req.user.id, movement_type, qty, reason.trim());

  logAudit(req.user.id, 'STOCK_MOVEMENT', 'stock_movements', pid, {
    shift_id: shift.id,
    movement_type,
    quantity: qty,
    reason: reason.trim(),
  });

  res.status(201).json({ message: 'Pergerakan stok berhasil dicatat' });
});

router.get('/stock/movements', (req, res) => {
  const rows = db.prepare(`
    SELECT sm.*, p.name AS product_name, p.variant, u.name AS user_name
    FROM stock_movements sm
    JOIN products p ON sm.product_id = p.id
    JOIN users u ON sm.user_id = u.id
    WHERE sm.tenant_id = ?
    ORDER BY sm.created_at DESC, sm.id DESC
    LIMIT 150
  `).all(req.user.tenant_id);
  res.json(rows);
});

router.post('/transactions', (req, res) => {
  const shift = getOpenShift(req.user.tenant_id);
  if (!shift) return res.status(400).json({ error: 'Tidak ada shift aktif. Silakan buka shift terlebih dahulu.' });

  const { items, payment_method, cash_received } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Keranjang belanja masih kosong' });
  }
  if (!['Tunai', 'QRIS', 'Transfer', 'Debit/E-Wallet'].includes(payment_method)) {
    return res.status(400).json({ error: 'Metode pembayaran tidak valid' });
  }

  const catalog = getShiftProductStocks(shift.id, req.user.tenant_id, req.user.admin_user_id);
  const catalogMap = new Map(catalog.map(p => [p.id, p]));

  let totalAmount = 0;
  const resolvedItems = [];

  for (const item of items) {
    const pid = Number(item.product_id);
    const qty = Number(item.qty);
    const prod = catalogMap.get(pid);
    if (!prod) {
      return res.status(400).json({ error: 'Produk tidak ditemukan atau nonaktif' });
    }
    if (!Number.isInteger(qty) || qty <= 0) {
      return res.status(400).json({ error: `Jumlah untuk ${prod.name} tidak valid` });
    }
    if (prod.current_stock <= 0) {
      return res.status(400).json({ error: `Stok ${prod.name} habis (0) dan tidak dapat dijual` });
    }
    if (prod.current_stock < qty) {
      return res.status(400).json({ error: `Stok ${prod.name} tersisa ${prod.current_stock}, tidak cukup untuk ${qty} box` });
    }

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
    if (!Number.isFinite(cashRec) || cashRec < totalAmount) {
      return res.status(400).json({ error: 'Uang tunai diterima kurang dari total tagihan' });
    }
    changeAmt = cashRec - totalAmount;
  }

  const nowTag = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
  const rand = Math.floor(100 + Math.random() * 900);
  const trxNumber = `TRX-${nowTag}-${rand}`;

  db.exec('BEGIN');
  try {
    const trxInfo = db.prepare(`
      INSERT INTO transactions (trx_number, shift_id, tenant_id, user_id, total_amount, payment_method, status)
      VALUES (?, ?, ?, ?, ?, ?, 'PAID')
    `).run(trxNumber, shift.id, req.user.tenant_id, req.user.id, totalAmount, payment_method);
    const trxId = Number(trxInfo.lastInsertRowid);

    for (const ri of resolvedItems) {
      db.prepare(`
        INSERT INTO transaction_items (transaction_id, product_id, product_name, variant, qty, unit_price, price_source, subtotal)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(trxId, ri.product_id, ri.product_name, ri.variant, ri.qty, ri.unit_price, ri.price_source, ri.subtotal);

      db.prepare(`
        INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason)
        VALUES (?, ?, ?, ?, 'sale', ?, ?)
      `).run(shift.id, req.user.tenant_id, ri.product_id, req.user.id, ri.qty, `Penjualan ${trxNumber}`);
    }

    db.prepare(`
      INSERT INTO payments (transaction_id, method, amount, cash_received, change_amount)
      VALUES (?, ?, ?, ?, ?)
    `).run(trxId, payment_method, totalAmount, cashRec, changeAmt);

    db.exec('COMMIT');

    const createdTrx = db.prepare(`SELECT * FROM transactions WHERE id = ?`).get(trxId);
    res.status(201).json({
      transaction: createdTrx,
      items: resolvedItems,
      payment: { method: payment_method, amount: totalAmount, cash_received: cashRec, change_amount: changeAmt },
    });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

router.post('/transactions/:id/request-void', (req, res) => {
  const trxId = Number(req.params.id);
  const { reason } = req.body;
  if (!reason || !reason.trim()) {
    return res.status(400).json({ error: 'Alasan pengajuan void/refund wajib diisi' });
  }
  const trx = db.prepare(`SELECT * FROM transactions WHERE id = ? AND tenant_id = ?`).get(trxId, req.user.tenant_id);
  if (!trx) return res.status(404).json({ error: 'Transaksi tidak ditemukan' });
  if (trx.status !== 'PAID') {
    return res.status(400).json({ error: `Transaksi berstatus ${trx.status}, tidak dapat diajukan void` });
  }

  db.prepare(`UPDATE transactions SET status = 'VOID_PENDING', void_reason = ? WHERE id = ?`).run(reason.trim(), trxId);
  logAudit(req.user.id, 'REQUEST_VOID', 'transactions', trxId, { trx_number: trx.trx_number, reason: reason.trim() });
  res.json({ message: 'Pengajuan void/refund dikirim untuk persetujuan Admin User' });
});

router.post('/shift/close', (req, res) => {
  const shift = getOpenShift(req.user.tenant_id);
  if (!shift) return res.status(400).json({ error: 'Tidak ada shift aktif untuk ditutup' });

  const closingCashPhysical = Number(req.body.closing_cash_physical);
  const closingStocks = Array.isArray(req.body.closing_stocks) ? req.body.closing_stocks : [];
  if (!Number.isFinite(closingCashPhysical) || closingCashPhysical < 0) {
    return res.status(400).json({ error: 'Jumlah uang tunai fisik di laci tidak valid' });
  }

  const cashSales = db.prepare(`
    SELECT COALESCE(SUM(total_amount), 0) AS total
    FROM transactions
    WHERE shift_id = ? AND payment_method = 'Tunai' AND status = 'PAID'
  `).get(shift.id).total;

  const expectedCash = shift.opening_cash + cashSales;
  const cashVariance = closingCashPhysical - expectedCash;

  const products = getShiftProductStocks(shift.id, req.user.tenant_id, req.user.admin_user_id);
  const physicalMap = new Map(closingStocks.map(s => [Number(s.product_id), Number(s.quantity)]));

  const stockSummary = [];
  db.exec('BEGIN');
  try {
    for (const p of products) {
      const physicalQty = physicalMap.has(p.id) ? physicalMap.get(p.id) : p.current_stock;
      if (!Number.isInteger(physicalQty) || physicalQty < 0) {
        throw new Error(`Stok fisik akhir untuk ${p.name} tidak valid`);
      }
      db.prepare(`
        INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason)
        VALUES (?, ?, ?, ?, 'closing_physical', ?, 'Stok fisik akhir tutup shift')
      `).run(shift.id, req.user.tenant_id, p.id, req.user.id, physicalQty);

      stockSummary.push({
        product_id: p.id,
        product_name: p.name,
        system_remaining: p.current_stock,
        closing_physical: physicalQty,
        variance: physicalQty - p.current_stock,
      });
    }

    db.prepare(`
      UPDATE shifts
      SET status = 'closed',
          closing_cash_physical = ?,
          expected_cash = ?,
          cash_variance = ?,
          closed_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(closingCashPhysical, expectedCash, cashVariance, shift.id);

    logAudit(req.user.id, 'CLOSE_SHIFT', 'shifts', shift.id, {
      expected_cash: expectedCash,
      closing_cash_physical: closingCashPhysical,
      cash_variance: cashVariance,
    });

    db.exec('COMMIT');
    res.json({
      message: 'Shift berhasil ditutup dan data terkunci',
      cash_summary: {
        opening_cash: shift.opening_cash,
        cash_sales: cashSales,
        expected_cash: expectedCash,
        closing_cash_physical: closingCashPhysical,
        cash_variance: cashVariance,
      },
      stock_summary: stockSummary,
    });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

router.get('/dashboard', (req, res) => {
  const tenant = db.prepare(`SELECT * FROM tenants WHERE id = ?`).get(req.user.tenant_id);
  const openShift = getOpenShift(req.user.tenant_id);

  const todayStats = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN status = 'PAID' THEN total_amount ELSE 0 END), 0) AS revenue_today,
      COUNT(CASE WHEN status = 'PAID' THEN 1 END) AS trx_today
    FROM transactions
    WHERE tenant_id = ? AND date(created_at) = date('now', 'localtime')
  `).get(req.user.tenant_id);

  const boxesToday = db.prepare(`
    SELECT COALESCE(SUM(ti.qty), 0) AS boxes_today
    FROM transaction_items ti
    JOIN transactions tr ON ti.transaction_id = tr.id
    WHERE tr.tenant_id = ? AND tr.status = 'PAID' AND date(tr.created_at) = date('now', 'localtime')
  `).get(req.user.tenant_id).boxes_today;

  let shiftStats = { revenue_shift: 0, trx_shift: 0, boxes_shift: 0, cash_sales_shift: 0 };
  if (openShift) {
    shiftStats = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status = 'PAID' THEN total_amount ELSE 0 END), 0) AS revenue_shift,
        COUNT(CASE WHEN status = 'PAID' THEN 1 END) AS trx_shift,
        COALESCE(SUM(CASE WHEN status = 'PAID' AND payment_method = 'Tunai' THEN total_amount ELSE 0 END), 0) AS cash_sales_shift
      FROM transactions
      WHERE shift_id = ?
    `).get(openShift.id);

    shiftStats.boxes_shift = db.prepare(`
      SELECT COALESCE(SUM(ti.qty), 0) AS boxes
      FROM transaction_items ti
      JOIN transactions tr ON ti.transaction_id = tr.id
      WHERE tr.shift_id = ? AND tr.status = 'PAID'
    `).get(openShift.id).boxes;
  }

  const recentTransactions = db.prepare(`
    SELECT tr.*, u.name AS kasir_name
    FROM transactions tr
    JOIN users u ON tr.user_id = u.id
    WHERE tr.tenant_id = ?
    ORDER BY tr.created_at DESC, tr.id DESC
    LIMIT 50
  `).all(req.user.tenant_id);

  const itemsStmt = db.prepare(`SELECT * FROM transaction_items WHERE transaction_id = ?`);
  const paymentStmt = db.prepare(`SELECT * FROM payments WHERE transaction_id = ?`);
  const enrichedTrx = recentTransactions.map(t => ({
    ...t,
    items: itemsStmt.all(t.id),
    payment: paymentStmt.get(t.id) || null,
  }));

  res.json({
    tenant,
    shift: openShift || null,
    today: { ...todayStats, boxes_today: boxesToday },
    shift_stats: shiftStats,
    transactions: enrichedTrx,
  });
});

// --- KONSINYASI & RETUR TENANT ---
router.get('/consignments', (req, res) => {
  const consignments = db.prepare(`
    SELECT c.*, po.name AS parent_outlet_name, p.name AS product_name, p.variant
    FROM consignments c
    JOIN parent_outlets po ON c.parent_outlet_id = po.id
    JOIN products p ON c.product_id = p.id
    WHERE c.tenant_id = ?
    ORDER BY c.created_at DESC, c.id DESC
    LIMIT 50
  `).all(req.user.tenant_id);

  const returns = db.prepare(`
    SELECT cr.*, p.name AS product_name, c.consignment_number
    FROM consignment_returns cr
    JOIN products p ON cr.product_id = p.id
    LEFT JOIN consignments c ON cr.consignment_id = c.id
    WHERE cr.tenant_id = ?
    ORDER BY cr.created_at DESC, cr.id DESC
    LIMIT 50
  `).all(req.user.tenant_id);

  res.json({ consignments, returns });
});

// --- REPORT TENANT KASIR ---
function buildPosReportData(tenantId, startDate, endDate) {
  const conds = [`tr.tenant_id = ?`];
  const params = [tenantId];
  if (startDate) {
    conds.push(`date(tr.created_at) >= date(?)`);
    params.push(startDate);
  }
  if (endDate) {
    conds.push(`date(tr.created_at) <= date(?)`);
    params.push(endDate);
  }
  const whereSql = conds.join(' AND ');

  const summary = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN tr.status = 'PAID' THEN tr.total_amount ELSE 0 END), 0) AS total_revenue,
      COUNT(CASE WHEN tr.status = 'PAID' THEN 1 END) AS total_transactions,
      COUNT(CASE WHEN tr.status IN ('VOID', 'REFUND') THEN 1 END) AS void_refund_count,
      COALESCE(SUM(CASE WHEN tr.status IN ('VOID', 'REFUND') THEN tr.total_amount ELSE 0 END), 0) AS void_refund_amount
    FROM transactions tr
    WHERE ${whereSql}
  `).get(...params);

  const totalBoxes = db.prepare(`
    SELECT COALESCE(SUM(ti.qty), 0) AS total_boxes
    FROM transaction_items ti
    JOIN transactions tr ON ti.transaction_id = tr.id
    WHERE tr.status = 'PAID' AND ${whereSql}
  `).get(...params).total_boxes;

  const avgTransaction = summary.total_transactions > 0 ? Math.round(summary.total_revenue / summary.total_transactions) : 0;

  const dailyBreakdown = db.prepare(`
    SELECT date(tr.created_at) AS day,
           COUNT(CASE WHEN tr.status = 'PAID' THEN 1 END) AS trx_count,
           COALESCE(SUM(CASE WHEN tr.status = 'PAID' THEN tr.total_amount ELSE 0 END), 0) AS revenue
    FROM transactions tr
    WHERE ${whereSql}
    GROUP BY date(tr.created_at)
    ORDER BY day DESC
  `).all(...params);

  const productBreakdown = db.prepare(`
    SELECT ti.product_id, ti.product_name, ti.variant,
           SUM(ti.qty) AS total_qty,
           SUM(ti.subtotal) AS total_revenue
    FROM transaction_items ti
    JOIN transactions tr ON ti.transaction_id = tr.id
    WHERE tr.status = 'PAID' AND ${whereSql}
    GROUP BY ti.product_id
    ORDER BY total_qty DESC
  `).all(...params);

  const paymentBreakdown = db.prepare(`
    SELECT tr.payment_method,
           COUNT(*) AS trx_count,
           COALESCE(SUM(tr.total_amount), 0) AS total_amount
    FROM transactions tr
    WHERE tr.status = 'PAID' AND ${whereSql}
    GROUP BY tr.payment_method
    ORDER BY total_amount DESC
  `).all(...params);

  const shiftConds = [`s.tenant_id = ?`];
  const shiftParams = [tenantId];
  if (startDate) {
    shiftConds.push(`date(s.opened_at) >= date(?)`);
    shiftParams.push(startDate);
  }
  if (endDate) {
    shiftConds.push(`date(s.opened_at) <= date(?)`);
    shiftParams.push(endDate);
  }
  const shiftHistory = db.prepare(`
    SELECT s.*, u.name AS kasir_name
    FROM shifts s
    JOIN users u ON s.user_id = u.id
    WHERE ${shiftConds.join(' AND ')}
    ORDER BY s.opened_at DESC
    LIMIT 60
  `).all(...shiftParams);

  const smConds = [`sm.tenant_id = ?`, `sm.movement_type IN ('initial', 'in')`];
  const smParams = [tenantId];
  if (startDate) {
    smConds.push(`date(sm.created_at) >= date(?)`);
    smParams.push(startDate);
  }
  if (endDate) {
    smConds.push(`date(sm.created_at) <= date(?)`);
    smParams.push(endDate);
  }

  const stockInSummary = db.prepare(`
    SELECT p.id AS product_id, p.name AS product_name, p.variant,
           COALESCE(SUM(CASE WHEN sm.movement_type = 'initial' THEN sm.quantity ELSE 0 END), 0) AS total_initial,
           COALESCE(SUM(CASE WHEN sm.movement_type = 'in' THEN sm.quantity ELSE 0 END), 0) AS total_in
    FROM stock_movements sm
    JOIN products p ON sm.product_id = p.id
    WHERE ${smConds.join(' AND ')}
    GROUP BY p.id
    ORDER BY (total_initial + total_in) DESC
  `).all(...smParams);

  const stockInLogs = db.prepare(`
    SELECT sm.id, sm.created_at, sm.movement_type, sm.quantity, sm.reason,
           p.name AS product_name, p.variant, u.name AS user_name
    FROM stock_movements sm
    JOIN products p ON sm.product_id = p.id
    JOIN users u ON sm.user_id = u.id
    WHERE ${smConds.join(' AND ')}
    ORDER BY sm.created_at DESC, sm.id DESC
    LIMIT 100
  `).all(...smParams);

  const outConds = [`sm.tenant_id = ?`, `sm.movement_type = 'adjustment_out'`];
  const outParams = [tenantId];
  if (startDate) {
    outConds.push(`date(sm.created_at) >= date(?)`);
    outParams.push(startDate);
  }
  if (endDate) {
    outConds.push(`date(sm.created_at) <= date(?)`);
    outParams.push(endDate);
  }
  const stockOutLogs = db.prepare(`
    SELECT sm.id, sm.created_at, sm.quantity, sm.reason,
           p.name AS product_name, p.variant, u.name AS user_name
    FROM stock_movements sm
    JOIN products p ON sm.product_id = p.id
    JOIN users u ON sm.user_id = u.id
    WHERE ${outConds.join(' AND ')}
    ORDER BY sm.created_at DESC, sm.id DESC
    LIMIT 100
  `).all(...outParams);

  const trxDetails = db.prepare(`
    SELECT tr.id, tr.trx_number, tr.created_at, tr.payment_method, tr.status, tr.total_amount, tr.void_reason,
           u.name AS kasir_name
    FROM transactions tr
    JOIN users u ON tr.user_id = u.id
    WHERE ${whereSql}
    ORDER BY tr.created_at DESC, tr.id DESC
    LIMIT 200
  `).all(...params);
  const itemStmt = db.prepare(`SELECT product_name, qty, unit_price, subtotal FROM transaction_items WHERE transaction_id = ?`);
  const transactionsList = trxDetails.map(t => ({
    ...t,
    items_summary: itemStmt.all(t.id).map(i => `${i.product_name} (${i.qty}x)`).join(', '),
  }));

  return {
    summary: { ...summary, total_boxes: totalBoxes, avg_transaction: avgTransaction },
    daily_breakdown: dailyBreakdown,
    product_breakdown: productBreakdown,
    payment_breakdown: paymentBreakdown,
    shift_history: shiftHistory,
    stock_in_summary: stockInSummary,
    stock_in_logs: stockInLogs,
    stock_out_logs: stockOutLogs,
    transactions_list: transactionsList,
  };
}

router.get('/report', (req, res) => {
  const { start_date, end_date } = req.query;
  const data = buildPosReportData(req.user.tenant_id, start_date, end_date);
  res.json(data);
});

router.get('/report/export-xlsx', (req, res) => {
  const { start_date, end_date } = req.query;
  const data = buildPosReportData(req.user.tenant_id, start_date, end_date);
  const tenant = db.prepare(`SELECT name FROM tenants WHERE id = ?`).get(req.user.tenant_id);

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

  addSheet('Rekap Harian', data.daily_breakdown.map(d => ({
    Tanggal: d.day,
    Jumlah_Transaksi: d.trx_count,
    Revenue_Rp: d.revenue,
  })));

  addSheet('Produk Terjual', data.product_breakdown.map(p => ({
    Produk: p.product_name,
    Varian: p.variant,
    Qty_Box: p.total_qty,
    Revenue_Rp: p.total_revenue,
  })));

  addSheet('Metode Bayar', data.payment_breakdown.map(pm => ({
    Metode: pm.payment_method,
    Jumlah_Transaksi: pm.trx_count,
    Total_Rp: pm.total_amount,
  })));

  addSheet('Riwayat Shift', data.shift_history.map(s => ({
    Shift_ID: s.id,
    Kasir: s.kasir_name,
    Status: s.status,
    Buka: s.opened_at,
    Tutup: s.closed_at || '-',
    Kas_Awal_Rp: s.opening_cash,
    Kas_Sistem_Rp: s.expected_cash,
    Kas_Fisik_Rp: s.closing_cash_physical,
    Selisih_Kas_Rp: s.cash_variance,
  })));

  addSheet('Barang Masuk', data.stock_in_logs.map(l => ({
    Waktu: l.created_at,
    Produk: l.product_name,
    Varian: l.variant,
    Jenis: l.movement_type === 'initial' ? 'Stok Awal Shift' : 'Stok Masuk',
    Qty_Box: l.quantity,
    Keterangan: l.reason || '-',
    Dicatat_Oleh: l.user_name,
  })));

  addSheet('Rusak & Retur', data.stock_out_logs.map(l => ({
    Waktu: l.created_at,
    Produk: l.product_name,
    Varian: l.variant,
    Qty_Box: l.quantity,
    Alasan: l.reason || '-',
    Dicatat_Oleh: l.user_name,
  })));

  addSheet('Detail Transaksi', data.transactions_list.map(t => ({
    No_Transaksi: t.trx_number,
    Tanggal: t.created_at,
    Kasir: t.kasir_name,
    Item: t.items_summary,
    Metode: t.payment_method,
    Status: t.status,
    Total_Rp: t.total_amount,
    Alasan_Void: t.void_reason || '',
  })));

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const dateTag = start_date && end_date ? `${start_date}_sd_${end_date}` : new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="Report-Outlet_${dateTag}.xlsx"`);
  res.send(buf);
});

router.post('/consignment-returns', (req, res) => {
  const shift = getOpenShift(req.user.tenant_id);
  if (!shift) return res.status(400).json({ error: 'Buka shift terlebih dahulu untuk mencatat retur konsinyasi' });

  const { consignment_id, product_id, qty_returned, reason } = req.body;
  const qty = Number(qty_returned);
  const pid = Number(product_id);
  if (!pid || !Number.isInteger(qty) || qty <= 0 || !reason || !reason.trim()) {
    return res.status(400).json({ error: 'Produk, jumlah retur (> 0), dan alasan retur wajib diisi' });
  }

  const products = getShiftProductStocks(shift.id, req.user.tenant_id, req.user.admin_user_id);
  const prod = products.find((p) => p.id === pid);
  if (!prod) return res.status(404).json({ error: 'Produk tidak ditemukan' });
  if (prod.current_stock < qty) {
    return res.status(400).json({ error: `Stok ${prod.name} (${prod.current_stock}) tidak cukup untuk diretur ${qty} box` });
  }

  const retNum = `RTR-${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 12)}-${Math.floor(10 + Math.random() * 90)}`;

  db.exec('BEGIN');
  try {
    const info = db.prepare(`
      INSERT INTO consignment_returns (return_number, consignment_id, tenant_id, product_id, qty_returned, reason, status, created_by)
      VALUES (?, ?, ?, ?, ?, ?, 'Menunggu Verifikasi', ?)
    `).run(retNum, consignment_id ? Number(consignment_id) : null, req.user.tenant_id, pid, qty, reason.trim(), req.user.id);

    db.prepare(`
      INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason)
      VALUES (?, ?, ?, ?, 'adjustment_out', ?, ?)
    `).run(shift.id, req.user.tenant_id, pid, req.user.id, qty, `Retur Konsinyasi ${retNum}: ${reason.trim()}`);

    logAudit(req.user.id, 'CREATE_CONSIGNMENT_RETURN', 'consignment_returns', Number(info.lastInsertRowid), { retNum, pid, qty });
    db.exec('COMMIT');
    res.status(201).json({ message: `Retur ${retNum} (${qty} box) dicatat dan stok shift dikurangi` });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

module.exports = router;
