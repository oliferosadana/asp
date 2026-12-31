import * as XLSX from 'xlsx';
import { dateOnly, errJson, hashPassword, inDateRange, json, logAudit } from './_lib.js';

async function getQuotaSummary(sb, adminUserId) {
  const [{ data: q }, { count: used }, { count: pending }] = await Promise.all([
    sb.from('user_quotas').select('total_quota').eq('admin_user_id', adminUserId).maybeSingle(),
    sb.from('users').select('id', { count: 'exact', head: true }).eq('admin_user_id', adminUserId).eq('role', 'kasir').eq('is_active', 1),
    sb.from('user_addition_requests').select('id', { count: 'exact', head: true }).eq('admin_user_id', adminUserId).in('status', ['Menunggu Persetujuan', 'Menunggu Verifikasi Pembayaran']),
  ]);
  const total_quota = q ? q.total_quota : 0;
  const used_quota = used || 0;
  return {
    total_quota,
    used_quota,
    remaining_quota: Math.max(0, total_quota - used_quota),
    pending_requests: pending || 0,
  };
}

function filterTransactions(trxs, items, params, tenantIdsSet) {
  const start_date = params.get('start_date');
  const end_date = params.get('end_date');
  const tenant_id = params.get('tenant_id') ? Number(params.get('tenant_id')) : null;
  const user_id = params.get('user_id') ? Number(params.get('user_id')) : null;
  const product_id = params.get('product_id') ? Number(params.get('product_id')) : null;
  const payment_method = params.get('payment_method');
  const status = params.get('status');

  const trxIdsWithProduct = product_id
    ? new Set((items || []).filter((i) => i.product_id === product_id).map((i) => i.transaction_id))
    : null;

  return (trxs || []).filter((tr) => {
    if (!tenantIdsSet.has(tr.tenant_id)) return false;
    if (!inDateRange(tr.created_at, start_date, end_date)) return false;
    if (tenant_id && tr.tenant_id !== tenant_id) return false;
    if (user_id && tr.user_id !== user_id) return false;
    if (payment_method && tr.payment_method !== payment_method) return false;
    if (status && tr.status !== status) return false;
    if (trxIdsWithProduct && !trxIdsWithProduct.has(tr.id)) return false;
    return true;
  });
}

export async function handleAdmin(method, subPath, url, request, user, sb) {
  if (user.role !== 'admin_user') return errJson('Akses ditolak untuk peran Anda', 403);

  // --- TENANTS ---
  if (method === 'GET' && subPath === '/tenants') {
    const [{ data: tenants }, { data: kasirs }, { data: shifts }] = await Promise.all([
      sb.from('tenants').select('*').eq('admin_user_id', user.id).order('id', { ascending: true }),
      sb.from('users').select('id, tenant_id').eq('admin_user_id', user.id).eq('role', 'kasir').eq('is_active', 1),
      sb.from('shifts').select('id, tenant_id, status').order('id', { ascending: false }),
    ]);
    return json((tenants || []).map((t) => ({
      ...t,
      active_kasir_count: (kasirs || []).filter((k) => k.tenant_id === t.id).length,
      latest_shift_status: (shifts || []).find((s) => s.tenant_id === t.id)?.status || null,
    })));
  }

  if (method === 'POST' && subPath === '/tenants') {
    const { name, location, daily_target } = await request.json();
    if (!name || !location) return errJson('Nama tenant dan lokasi wajib diisi');
    const { data: created, error } = await sb.from('tenants').insert({
      admin_user_id: user.id,
      name: name.trim(),
      location: location.trim(),
      daily_target: Number(daily_target) || 0,
      is_active: 1,
    }).select('id').single();
    if (error) return errJson(error.message, 500);
    await logAudit(sb, user.id, 'CREATE_TENANT', 'tenants', created.id, { name, location });
    return json({ id: created.id, message: 'Tenant berhasil dibuat' }, 201);
  }

  const tenantMatch = subPath.match(/^\/tenants\/(\d+)$/);
  if (method === 'PUT' && tenantMatch) {
    const tenantId = Number(tenantMatch[1]);
    const { data: tenant } = await sb.from('tenants').select('*').eq('id', tenantId).eq('admin_user_id', user.id).maybeSingle();
    if (!tenant) return errJson('Tenant tidak ditemukan', 404);
    const { name, location, daily_target, is_active } = await request.json();
    await sb.from('tenants').update({
      name: name !== undefined ? name.trim() : tenant.name,
      location: location !== undefined ? location.trim() : tenant.location,
      daily_target: daily_target !== undefined ? Number(daily_target) : tenant.daily_target,
      is_active: is_active !== undefined ? (is_active ? 1 : 0) : tenant.is_active,
    }).eq('id', tenantId);
    await logAudit(sb, user.id, 'UPDATE_TENANT', 'tenants', tenantId, { name, location, daily_target, is_active });
    return json({ message: 'Tenant berhasil diperbarui' });
  }

  // --- USERS & QUOTAS ---
  if (method === 'GET' && subPath === '/users') {
    const [{ data: users }, { data: tenants }, { data: priceSetting }, quota] = await Promise.all([
      sb.from('users').select('id, name, email, tenant_id, is_active, created_at').eq('admin_user_id', user.id).eq('role', 'kasir').order('is_active', { ascending: false }).order('id', { ascending: false }),
      sb.from('tenants').select('id, name').eq('admin_user_id', user.id),
      sb.from('system_settings').select('value').eq('key', 'user_addition_price').maybeSingle(),
      getQuotaSummary(sb, user.id),
    ]);
    const tMap = new Map((tenants || []).map((t) => [t.id, t.name]));
    return json({
      quota,
      user_addition_price: Number(priceSetting?.value || 150000),
      users: (users || []).map((u) => ({ ...u, tenant_name: tMap.get(u.tenant_id) || '-' })),
    });
  }

  if (method === 'POST' && subPath === '/users/activate-from-quota') {
    const { name, email, tenant_id, password } = await request.json();
    if (!name || !email || !tenant_id) return errJson('Nama, email, dan tenant wajib diisi');
    const quota = await getQuotaSummary(sb, user.id);
    if (quota.remaining_quota <= 0) return errJson('Kuota user kasir habis. Ajukan penambahan user ke Admin Sistem terlebih dahulu.');
    const { data: tenant } = await sb.from('tenants').select('id').eq('id', Number(tenant_id)).eq('admin_user_id', user.id).maybeSingle();
    if (!tenant) return errJson('Tenant tidak valid', 404);
    const cleanEmail = email.trim().toLowerCase();
    const { data: exist } = await sb.from('users').select('id').eq('email', cleanEmail).maybeSingle();
    if (exist) return errJson('Email sudah terdaftar');

    const { data: created } = await sb.from('users').insert({
      name: name.trim(),
      email: cleanEmail,
      password_hash: hashPassword(password || '123456'),
      role: 'kasir',
      admin_user_id: user.id,
      tenant_id: tenant.id,
      is_active: 1,
    }).select('id').single();
    await logAudit(sb, user.id, 'CREATE_KASIR_FROM_QUOTA', 'users', created?.id, { name, email: cleanEmail, tenant_id });
    return json({ message: 'User kasir berhasil ditambahkan menggunakan sisa kuota' }, 201);
  }

  const toggleUserMatch = subPath.match(/^\/users\/(\d+)\/toggle-active$/);
  if (method === 'POST' && toggleUserMatch) {
    const targetId = Number(toggleUserMatch[1]);
    const { data: target } = await sb.from('users').select('*').eq('id', targetId).eq('admin_user_id', user.id).eq('role', 'kasir').maybeSingle();
    if (!target) return errJson('User kasir tidak ditemukan', 404);
    const newStatus = target.is_active ? 0 : 1;
    if (newStatus === 1) {
      const quota = await getQuotaSummary(sb, user.id);
      if (quota.remaining_quota <= 0) return errJson('Kuota user kasir aktif sudah penuh. Nonaktifkan user lain atau ajukan tambah kuota.');
    }
    await sb.from('users').update({ is_active: newStatus }).eq('id', targetId);
    await logAudit(sb, user.id, newStatus ? 'ACTIVATE_KASIR' : 'DEACTIVATE_KASIR', 'users', targetId, { email: target.email, is_active: newStatus });
    return json({ message: newStatus ? 'User kasir diaktifkan' : 'User kasir dinonaktifkan (1 slot kuota dibebaskan)', is_active: newStatus });
  }

  // --- USER ADDITION REQUESTS ---
  if (method === 'GET' && subPath === '/user-requests') {
    const [{ data: reqs }, { data: tenants }, { data: payments }] = await Promise.all([
      sb.from('user_addition_requests').select('*').eq('admin_user_id', user.id).order('created_at', { ascending: false }),
      sb.from('tenants').select('id, name').eq('admin_user_id', user.id),
      sb.from('billing_payments').select('*'),
    ]);
    const tMap = new Map((tenants || []).map((t) => [t.id, t.name]));
    const pMap = new Map((payments || []).map((p) => [p.request_id, p]));
    return json((reqs || []).map((r) => {
      const bp = pMap.get(r.id) || {};
      return {
        ...r,
        tenant_name: tMap.get(r.tenant_id) || '-',
        payment_method: bp.payment_method || null,
        payment_proof: bp.payment_proof || null,
        verification_status: bp.verification_status || 'Belum Bayar',
        verified_at: bp.verified_at || null,
      };
    }));
  }

  if (method === 'POST' && subPath === '/user-requests') {
    const { tenant_id, requested_count, candidate_names, candidate_emails, payment_method, payment_proof } = await request.json();
    const count = Number(requested_count);
    if (!tenant_id || !Number.isInteger(count) || count < 1 || !candidate_names || !candidate_emails) return errJson('Data pengajuan tambah user belum lengkap');
    const { data: tenant } = await sb.from('tenants').select('id').eq('id', Number(tenant_id)).eq('admin_user_id', user.id).maybeSingle();
    if (!tenant) return errJson('Tenant tujuan tidak valid', 404);

    const { data: priceSetting } = await sb.from('system_settings').select('value').eq('key', 'user_addition_price').maybeSingle();
    const unitPrice = Number(priceSetting?.value || 150000);
    const totalBudget = unitPrice * count;
    const hasProof = Boolean(payment_proof && payment_proof.trim());

    const { data: created, error } = await sb.from('user_addition_requests').insert({
      admin_user_id: user.id,
      tenant_id: tenant.id,
      requested_count: count,
      candidate_names: candidate_names.trim(),
      candidate_emails: candidate_emails.trim(),
      unit_price_locked: unitPrice,
      total_budget: totalBudget,
      status: hasProof ? 'Menunggu Verifikasi Pembayaran' : 'Menunggu Persetujuan',
    }).select('id').single();
    if (error) return errJson(error.message, 500);

    await sb.from('billing_payments').insert({
      request_id: created.id,
      amount: totalBudget,
      payment_method: payment_method || 'Transfer Bank',
      payment_proof: hasProof ? payment_proof.trim() : null,
      verification_status: hasProof ? 'Menunggu Verifikasi' : 'Belum Bayar',
    });
    await logAudit(sb, user.id, 'CREATE_USER_REQUEST', 'user_addition_requests', created.id, { count, unit_price_locked: unitPrice, total_budget: totalBudget });
    return json({ id: created.id, total_budget: totalBudget, unit_price_locked: unitPrice, message: 'Permintaan tambah user berhasil dikirim ke Admin Sistem' }, 201);
  }

  const payReqMatch = subPath.match(/^\/user-requests\/(\d+)\/pay$/);
  if (method === 'POST' && payReqMatch) {
    const reqId = Number(payReqMatch[1]);
    const { payment_method, payment_proof } = await request.json();
    if (!payment_proof || !payment_proof.trim()) return errJson('Bukti/referensi pembayaran wajib diisi');
    const { data: row } = await sb.from('user_addition_requests').select('id').eq('id', reqId).eq('admin_user_id', user.id).maybeSingle();
    if (!row) return errJson('Permintaan tidak ditemukan', 404);
    await sb.from('billing_payments').update({ payment_method: payment_method || 'Transfer Bank', payment_proof: payment_proof.trim(), verification_status: 'Menunggu Verifikasi' }).eq('request_id', reqId);
    await sb.from('user_addition_requests').update({ status: 'Menunggu Verifikasi Pembayaran' }).eq('id', reqId);
    await logAudit(sb, user.id, 'SUBMIT_USER_PAYMENT', 'user_addition_requests', reqId, { payment_method, payment_proof });
    return json({ message: 'Konfirmasi pembayaran dikirim untuk diverifikasi Admin Sistem' });
  }

  // --- PRODUCTS & PRICING ---
  if (method === 'GET' && subPath === '/products') {
    const [{ data: products }, { data: tenants }, { data: tPrices }] = await Promise.all([
      sb.from('products').select('*').eq('admin_user_id', user.id).order('id', { ascending: true }),
      sb.from('tenants').select('id, name').eq('admin_user_id', user.id),
      sb.from('tenant_prices').select('*'),
    ]);
    const tMap = new Map((tenants || []).map((t) => [t.id, t.name]));
    return json({
      products: products || [],
      tenant_prices: (tPrices || []).filter((tp) => tMap.has(tp.tenant_id)).map((tp) => ({ ...tp, tenant_name: tMap.get(tp.tenant_id) })),
    });
  }

  if (method === 'POST' && subPath === '/products') {
    const { name, variant, unit, global_price, image_color } = await request.json();
    const price = Number(global_price);
    if (!name || !variant || !Number.isFinite(price) || price <= 0) return errJson('Nama, varian, dan harga global produk valid wajib diisi');
    const { data: created, error } = await sb.from('products').insert({
      admin_user_id: user.id,
      name: name.trim(),
      variant: variant.trim(),
      unit: unit || 'box',
      global_price: price,
      image_color: image_color || '#5c3317',
      is_active: 1,
    }).select('id').single();
    if (error) return errJson(error.message, 500);
    await sb.from('price_history').insert({ product_id: created.id, tenant_id: null, old_price: null, new_price: price, price_type: 'global', changed_by: user.id });
    await logAudit(sb, user.id, 'CREATE_PRODUCT', 'products', created.id, { name, global_price: price });
    return json({ id: created.id, message: 'Produk brownies berhasil ditambahkan' }, 201);
  }

  const prodMatch = subPath.match(/^\/products\/(\d+)$/);
  if (method === 'PUT' && prodMatch) {
    const pid = Number(prodMatch[1]);
    const { data: prod } = await sb.from('products').select('*').eq('id', pid).eq('admin_user_id', user.id).maybeSingle();
    if (!prod) return errJson('Produk tidak ditemukan', 404);
    const { name, variant, unit, global_price, image_color, is_active } = await request.json();
    const newPrice = global_price !== undefined ? Number(global_price) : prod.global_price;
    if (!Number.isFinite(newPrice) || newPrice <= 0) return errJson('Harga global tidak valid');

    await sb.from('products').update({
      name: name !== undefined ? name.trim() : prod.name,
      variant: variant !== undefined ? variant.trim() : prod.variant,
      unit: unit !== undefined ? unit.trim() : prod.unit,
      global_price: newPrice,
      image_color: image_color !== undefined ? image_color : prod.image_color,
      is_active: is_active !== undefined ? (is_active ? 1 : 0) : prod.is_active,
    }).eq('id', pid);

    if (newPrice !== prod.global_price) {
      await sb.from('price_history').insert({ product_id: pid, tenant_id: null, old_price: prod.global_price, new_price: newPrice, price_type: 'global', changed_by: user.id });
      await logAudit(sb, user.id, 'UPDATE_GLOBAL_PRICE', 'products', pid, { product: prod.name, old_price: prod.global_price, new_price: newPrice });
    }
    return json({ message: 'Produk berhasil diperbarui' });
  }

  if (method === 'PUT' && subPath === '/tenant-prices') {
    const { tenant_id, product_id, price } = await request.json();
    const tid = Number(tenant_id), pid = Number(product_id), numPrice = Number(price);
    if (!tid || !pid || !Number.isFinite(numPrice) || numPrice <= 0) return errJson('Tenant, produk, dan harga spesifik valid wajib diisi');
    const [{ data: tenant }, { data: product }, { data: existing }] = await Promise.all([
      sb.from('tenants').select('id, name').eq('id', tid).eq('admin_user_id', user.id).maybeSingle(),
      sb.from('products').select('id, name, global_price').eq('id', pid).eq('admin_user_id', user.id).maybeSingle(),
      sb.from('tenant_prices').select('price').eq('tenant_id', tid).eq('product_id', pid).maybeSingle(),
    ]);
    if (!tenant || !product) return errJson('Tenant atau produk tidak ditemukan', 404);
    const oldPrice = existing ? existing.price : product.global_price;

    await sb.from('tenant_prices').upsert({ tenant_id: tid, product_id: pid, price: numPrice, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id,product_id' });
    await sb.from('price_history').insert({ product_id: pid, tenant_id: tid, old_price: oldPrice, new_price: numPrice, price_type: 'tenant_specific', changed_by: user.id });
    await logAudit(sb, user.id, 'SET_TENANT_PRICE', 'tenant_prices', pid, { tenant: tenant.name, product: product.name, old_price: oldPrice, new_price: numPrice });
    return json({ message: `Harga khusus ${product.name} di ${tenant.name} disimpan` });
  }

  const delTpMatch = subPath.match(/^\/tenant-prices\/(\d+)\/(\d+)$/);
  if (method === 'DELETE' && delTpMatch) {
    const tid = Number(delTpMatch[1]), pid = Number(delTpMatch[2]);
    const [{ data: tp }, { data: tenant }, { data: prod }] = await Promise.all([
      sb.from('tenant_prices').select('price').eq('tenant_id', tid).eq('product_id', pid).maybeSingle(),
      sb.from('tenants').select('name').eq('id', tid).eq('admin_user_id', user.id).maybeSingle(),
      sb.from('products').select('name, global_price').eq('id', pid).maybeSingle(),
    ]);
    if (!tp || !tenant || !prod) return errJson('Harga spesifik tenant tidak ditemukan', 404);
    await sb.from('tenant_prices').delete().eq('tenant_id', tid).eq('product_id', pid);
    await sb.from('price_history').insert({ product_id: pid, tenant_id: tid, old_price: tp.price, new_price: prod.global_price, price_type: 'tenant_removed', changed_by: user.id });
    await logAudit(sb, user.id, 'REMOVE_TENANT_PRICE', 'tenant_prices', pid, { tenant: tenant.name, product: prod.name, reverted_to_global: prod.global_price });
    return json({ message: `Harga spesifik dihapus. ${tenant.name} kembali mengikuti harga global.` });
  }

  if (method === 'GET' && subPath === '/price-history') {
    const [{ data: ph }, { data: prods }, { data: tenants }, { data: users }] = await Promise.all([
      sb.from('price_history').select('*').order('changed_at', { ascending: false }).limit(100),
      sb.from('products').select('id, name, admin_user_id').eq('admin_user_id', user.id),
      sb.from('tenants').select('id, name'),
      sb.from('users').select('id, name'),
    ]);
    const pMap = new Map((prods || []).map((p) => [p.id, p.name]));
    const tMap = new Map((tenants || []).map((t) => [t.id, t.name]));
    const uMap = new Map((users || []).map((u) => [u.id, u.name]));
    return json((ph || []).filter((x) => pMap.has(x.product_id)).map((x) => ({
      ...x,
      product_name: pMap.get(x.product_id),
      tenant_name: x.tenant_id ? tMap.get(x.tenant_id) || null : null,
      changed_by_name: uMap.get(x.changed_by) || '-',
    })));
  }

  // --- DASHBOARD ---
  if (method === 'GET' && subPath === '/dashboard') {
    const params = url.searchParams;
    const [{ data: tenants }, { data: prods }, { data: users }, { data: trxs }, { data: items }, { data: shifts }, { data: moves }, quota] = await Promise.all([
      sb.from('tenants').select('*').eq('admin_user_id', user.id).order('id', { ascending: true }),
      sb.from('products').select('*').eq('admin_user_id', user.id).eq('is_active', 1).order('id', { ascending: true }),
      sb.from('users').select('id, name, tenant_id, role, is_active'),
      sb.from('transactions').select('*').order('created_at', { ascending: false }),
      sb.from('transaction_items').select('*'),
      sb.from('shifts').select('*').order('opened_at', { ascending: false }),
      sb.from('stock_movements').select('*').order('created_at', { ascending: false }),
      getQuotaSummary(sb, user.id),
    ]);

    const tIds = new Set((tenants || []).map((t) => t.id));
    const uMap = new Map((users || []).map((u) => [u.id, u.name]));
    const tMap = new Map((tenants || []).map((t) => [t.id, t.name]));
    const pMap = new Map((prods || []).map((p) => [p.id, p]));

    const fTrx = filterTransactions(trxs, items, params, tIds);
    const paidTrx = fTrx.filter((t) => t.status === 'PAID');
    const paidIds = new Set(paidTrx.map((t) => t.id));
    const productFilter = params.get('product_id') ? Number(params.get('product_id')) : null;
    const paidItems = (items || []).filter((i) => paidIds.has(i.transaction_id) && (!productFilter || i.product_id === productFilter));

    const total_revenue = paidTrx.reduce((s, t) => s + Number(t.total_amount), 0);
    const total_transactions = paidTrx.length;
    const total_boxes = paidItems.reduce((s, i) => s + Number(i.qty), 0);
    const avg_transaction_value = total_transactions > 0 ? Math.round(total_revenue / total_transactions) : 0;

    const filterTenantId = params.get('tenant_id') ? Number(params.get('tenant_id')) : null;
    const tenant_rows = (tenants || []).filter((t) => !filterTenantId || t.id === filterTenantId).map((t) => {
      const tPaid = paidTrx.filter((tr) => tr.tenant_id === t.id);
      const tPaidIds = new Set(tPaid.map((tr) => tr.id));
      const rev = tPaid.reduce((s, tr) => s + Number(tr.total_amount), 0);
      const boxes = (items || []).filter((i) => tPaidIds.has(i.transaction_id)).reduce((s, i) => s + Number(i.qty), 0);
      const kasirNames = (users || []).filter((u) => u.tenant_id === t.id && u.role === 'kasir' && u.is_active).map((u) => u.name).join(', ') || '-';
      const latestShift = (shifts || []).find((s) => s.tenant_id === t.id);
      return {
        tenant_id: t.id,
        tenant_name: t.name,
        location: t.location,
        daily_target: t.daily_target,
        kasir_names: kasirNames,
        shift_status: latestShift?.status || 'none',
        revenue: rev,
        trx_count: tPaid.length,
        box_count: boxes,
        avg_trx: tPaid.length > 0 ? Math.round(rev / tPaid.length) : 0,
      };
    }).sort((a, b) => b.revenue - a.revenue);

    const dailyMap = new Map();
    const monthlyMap = new Map();
    for (const t of paidTrx) {
      const day = dateOnly(t.created_at);
      const mon = day.slice(0, 7);
      const dCur = dailyMap.get(day) || { day, revenue: 0, trx_count: 0 };
      dCur.revenue += Number(t.total_amount); dCur.trx_count += 1;
      dailyMap.set(day, dCur);
      const mCur = monthlyMap.get(mon) || { month: mon, revenue: 0, trx_count: 0 };
      mCur.revenue += Number(t.total_amount); mCur.trx_count += 1;
      monthlyMap.set(mon, mCur);
    }

    const topMap = new Map();
    for (const i of paidItems) {
      const cur = topMap.get(i.product_id) || { product_id: i.product_id, product_name: i.product_name, variant: i.variant, total_qty: 0, total_revenue: 0 };
      cur.total_qty += Number(i.qty); cur.total_revenue += Number(i.subtotal);
      topMap.set(i.product_id, cur);
    }

    const payMap = new Map();
    for (const t of paidTrx) {
      const cur = payMap.get(t.payment_method) || { payment_method: t.payment_method, trx_count: 0, total_amount: 0 };
      cur.trx_count += 1; cur.total_amount += Number(t.total_amount);
      payMap.set(t.payment_method, cur);
    }

    // Stock Report
    const start_date = params.get('start_date');
    const end_date = params.get('end_date');
    const filterUserId = params.get('user_id') ? Number(params.get('user_id')) : null;
    const hasDateOrUser = Boolean(start_date || end_date || filterUserId);
    const tenantShifts = (shifts || []).filter((s) => tIds.has(s.tenant_id));
    const latestShiftIdByTenant = new Map();
    for (const s of tenantShifts) {
      if (!latestShiftIdByTenant.has(s.tenant_id)) latestShiftIdByTenant.set(s.tenant_id, s.id);
    }
    const targetShifts = tenantShifts.filter((s) => {
      if (filterTenantId && s.tenant_id !== filterTenantId) return false;
      if (filterUserId && s.user_id !== filterUserId) return false;
      if (!inDateRange(s.opened_at, start_date, end_date)) return false;
      if (!hasDateOrUser && latestShiftIdByTenant.get(s.tenant_id) !== s.id) return false;
      return true;
    });

    const stock_report = [];
    for (const s of targetShifts) {
      for (const p of (prods || [])) {
        if (productFilter && p.id !== productFilter) continue;
        const smList = (moves || []).filter((m) => m.shift_id === s.id && m.product_id === p.id);
        const sumT = (type) => smList.filter((m) => m.movement_type === type).reduce((acc, m) => acc + Number(m.quantity), 0);
        const initial_stock = sumT('initial');
        const stock_in = sumT('in');
        const sold = sumT('sale');
        const damaged_expired = sumT('adjustment_out');
        const void_return = sumT('void_return');
        const admin_correction = sumT('admin_correction');
        const closingRow = smList.find((m) => m.movement_type === 'closing_physical');
        const closing_physical = closingRow ? closingRow.quantity : null;
        const system_remaining = initial_stock + stock_in + void_return + admin_correction - sold - damaged_expired;
        stock_report.push({
          tenant_id: s.tenant_id,
          tenant_name: tMap.get(s.tenant_id) || '-',
          product_id: p.id,
          product_name: p.name,
          shift_id: s.id,
          shift_status: s.status,
          shift_opened_at: s.opened_at,
          kasir_name: uMap.get(s.user_id) || '-',
          initial_stock,
          stock_in,
          sold,
          damaged_expired,
          void_return,
          admin_correction,
          closing_physical,
          system_remaining,
          variance: closing_physical !== null ? closing_physical - system_remaining : null,
        });
      }
    }

    const filterMove = (m) => {
      if (!tIds.has(m.tenant_id)) return false;
      if (!inDateRange(m.created_at, start_date, end_date)) return false;
      if (filterTenantId && m.tenant_id !== filterTenantId) return false;
      if (filterUserId && m.user_id !== filterUserId) return false;
      if (productFilter && m.product_id !== productFilter) return false;
      return true;
    };

    const stock_in_logs = (moves || []).filter((m) => ['initial', 'in'].includes(m.movement_type) && filterMove(m)).slice(0, 150).map((m) => ({
      ...m, tenant_name: tMap.get(m.tenant_id) || '-', product_name: pMap.get(m.product_id)?.name || '-', variant: pMap.get(m.product_id)?.variant || '-', user_name: uMap.get(m.user_id) || '-',
    }));
    const stock_out_logs = (moves || []).filter((m) => m.movement_type === 'adjustment_out' && filterMove(m)).slice(0, 150).map((m) => ({
      ...m, tenant_name: tMap.get(m.tenant_id) || '-', product_name: pMap.get(m.product_id)?.name || '-', variant: pMap.get(m.product_id)?.variant || '-', user_name: uMap.get(m.user_id) || '-',
    }));

    const void_refund_list = (trxs || []).filter((tr) => tIds.has(tr.tenant_id) && ['VOID_PENDING', 'VOID', 'REFUND'].includes(tr.status)).slice(0, 50).map((tr) => ({
      ...tr, tenant_name: tMap.get(tr.tenant_id) || '-', kasir_name: uMap.get(tr.user_id) || '-',
    }));
    const shift_variances = tenantShifts.slice(0, 30).map((s) => ({
      ...s, tenant_name: tMap.get(s.tenant_id) || '-', kasir_name: uMap.get(s.user_id) || '-',
    }));

    return json({
      quota,
      summary: { total_revenue, total_transactions, total_boxes, avg_transaction_value },
      tenant_rows,
      daily_trend: [...dailyMap.values()].sort((a, b) => a.day.localeCompare(b.day)),
      monthly_trend: [...monthlyMap.values()].sort((a, b) => b.month.localeCompare(a.month)),
      top_products: [...topMap.values()].sort((a, b) => b.total_qty - a.total_qty),
      payment_breakdown: [...payMap.values()].sort((a, b) => b.total_amount - a.total_amount),
      stock_report,
      stock_in_logs,
      stock_out_logs,
      void_refund_list,
      shift_variances,
    });
  }

  // --- TRANSACTIONS & VOID ---
  if (method === 'GET' && subPath === '/transactions') {
    const [{ data: tenants }, { data: users }, { data: trxs }, { data: items }] = await Promise.all([
      sb.from('tenants').select('id, name').eq('admin_user_id', user.id),
      sb.from('users').select('id, name'),
      sb.from('transactions').select('*').order('created_at', { ascending: false }).limit(200),
      sb.from('transaction_items').select('*'),
    ]);
    const tMap = new Map((tenants || []).map((t) => [t.id, t.name]));
    const uMap = new Map((users || []).map((u) => [u.id, u.name]));
    const fTrx = filterTransactions(trxs, items, url.searchParams, new Set(tMap.keys()));
    return json(fTrx.map((tr) => ({
      ...tr,
      tenant_name: tMap.get(tr.tenant_id) || '-',
      kasir_name: uMap.get(tr.user_id) || '-',
      items: (items || []).filter((i) => i.transaction_id === tr.id),
    })));
  }

  const voidMatch = subPath.match(/^\/transactions\/(\d+)\/void-refund$/);
  if (method === 'POST' && voidMatch) {
    const trxId = Number(voidMatch[1]);
    const { action, reason } = await request.json();
    if (!['VOID', 'REFUND', 'REJECT_VOID'].includes(action)) return errJson('Aksi tidak valid');
    const [{ data: trx }, { data: tenants }] = await Promise.all([
      sb.from('transactions').select('*').eq('id', trxId).maybeSingle(),
      sb.from('tenants').select('id').eq('admin_user_id', user.id),
    ]);
    if (!trx || !(tenants || []).some((t) => t.id === trx.tenant_id)) return errJson('Transaksi tidak ditemukan', 404);
    if (['VOID', 'REFUND'].includes(trx.status)) return errJson(`Transaksi sudah berstatus ${trx.status}`);

    if (action === 'REJECT_VOID') {
      await sb.from('transactions').update({ status: 'PAID', void_reason: null }).eq('id', trxId);
      await logAudit(sb, user.id, 'REJECT_VOID_REQUEST', 'transactions', trxId, { trx_number: trx.trx_number });
      return json({ message: 'Permintaan void ditolak, transaksi tetap PAID' });
    }

    const { data: items } = await sb.from('transaction_items').select('*').eq('transaction_id', trxId);
    await sb.from('transactions').update({ status: action, void_reason: reason || trx.void_reason || `${action} oleh Admin User`, approved_by: user.id }).eq('id', trxId);
    if (items && items.length > 0) {
      await sb.from('stock_movements').insert(items.map((item) => ({
        shift_id: trx.shift_id,
        tenant_id: trx.tenant_id,
        product_id: item.product_id,
        user_id: user.id,
        movement_type: 'void_return',
        quantity: item.qty,
        reason: `Pengembalian stok ${action} ${trx.trx_number}`,
      })));
    }
    await logAudit(sb, user.id, `APPROVE_${action}`, 'transactions', trxId, { trx_number: trx.trx_number, amount: trx.total_amount, reason: reason || trx.void_reason });
    return json({ message: `Transaksi ${trx.trx_number} berhasil di-${action} dan stok dikembalikan` });
  }

  // --- SHIFT CORRECTION ---
  const shiftCorrMatch = subPath.match(/^\/shifts\/(\d+)\/correct$/);
  if (method === 'POST' && shiftCorrMatch) {
    const shiftId = Number(shiftCorrMatch[1]);
    const { closing_cash_physical, reason, stock_corrections } = await request.json();
    if (!reason || !reason.trim()) return errJson('Alasan koreksi wajib diisi untuk riwayat audit');
    const [{ data: shift }, { data: tenants }] = await Promise.all([
      sb.from('shifts').select('*').eq('id', shiftId).maybeSingle(),
      sb.from('tenants').select('id').eq('admin_user_id', user.id),
    ]);
    if (!shift || !(tenants || []).some((t) => t.id === shift.tenant_id)) return errJson('Shift tidak ditemukan', 404);
    if (shift.status !== 'closed') return errJson('Koreksi admin hanya dilakukan untuk shift yang sudah ditutup');

    if (closing_cash_physical !== undefined && closing_cash_physical !== null && closing_cash_physical !== '') {
      const newPhysical = Number(closing_cash_physical);
      await sb.from('shifts').update({
        closing_cash_physical: newPhysical,
        cash_variance: newPhysical - (shift.expected_cash || 0),
        notes: `Dikoreksi admin: ${reason.trim()}`,
      }).eq('id', shiftId);
    }
    if (Array.isArray(stock_corrections)) {
      const rows = stock_corrections.filter((sc) => sc.product_id && Number.isFinite(Number(sc.quantity)) && Number(sc.quantity) !== 0).map((sc) => ({
        shift_id: shiftId,
        tenant_id: shift.tenant_id,
        product_id: Number(sc.product_id),
        user_id: user.id,
        movement_type: 'admin_correction',
        quantity: Number(sc.quantity),
        reason: `Koreksi admin: ${reason.trim()}`,
      }));
      if (rows.length > 0) await sb.from('stock_movements').insert(rows);
    }
    await logAudit(sb, user.id, 'CORRECT_CLOSED_SHIFT', 'shifts', shiftId, { closing_cash_physical, stock_corrections, reason: reason.trim() });
    return json({ message: 'Koreksi shift berhasil disimpan dan tercatat di audit log' });
  }

  // --- EXPORT CSV & XLSX ---
  if (method === 'GET' && subPath === '/export-csv') {
    const [{ data: tenants }, { data: users }, { data: trxs }, { data: items }] = await Promise.all([
      sb.from('tenants').select('id, name').eq('admin_user_id', user.id),
      sb.from('users').select('id, name'),
      sb.from('transactions').select('*').order('created_at', { ascending: false }),
      sb.from('transaction_items').select('*'),
    ]);
    const tMap = new Map((tenants || []).map((t) => [t.id, t.name]));
    const uMap = new Map((users || []).map((u) => [u.id, u.name]));
    const fTrx = filterTransactions(trxs, items, url.searchParams, new Set(tMap.keys()));
    const header = 'No Transaksi,Tanggal,Tenant,Kasir,Metode Pembayaran,Status,Total (Rp)\n';
    const body = fTrx.map((r) => `"${r.trx_number}","${r.created_at}","${tMap.get(r.tenant_id) || '-'}","${uMap.get(r.user_id) || '-'}","${r.payment_method}","${r.status}",${r.total_amount}`).join('\n');
    return new Response('\uFEFF' + header + body, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="laporan-revenue-brownies-pos.csv"',
      },
    });
  }

  if (method === 'GET' && subPath === '/export-xlsx') {
    const params = url.searchParams;
    const scope = params.get('scope') || 'all';
    const [{ data: tenants }, { data: prods }, { data: users }, { data: trxs }, { data: items }, { data: shifts }, { data: moves }, { data: ph }, { data: logs }] = await Promise.all([
      sb.from('tenants').select('*').eq('admin_user_id', user.id),
      sb.from('products').select('*').eq('admin_user_id', user.id),
      sb.from('users').select('id, name, role, admin_user_id'),
      sb.from('transactions').select('*').order('created_at', { ascending: false }),
      sb.from('transaction_items').select('*'),
      sb.from('shifts').select('*').order('opened_at', { ascending: false }),
      sb.from('stock_movements').select('*').order('created_at', { ascending: false }),
      sb.from('price_history').select('*').order('changed_at', { ascending: false }),
      sb.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(200),
    ]);
    const tMap = new Map((tenants || []).map((t) => [t.id, t.name]));
    const uMap = new Map((users || []).map((u) => [u.id, u.name]));
    const pMap = new Map((prods || []).map((p) => [p.id, p]));
    const tIds = new Set(tMap.keys());
    const fTrx = filterTransactions(trxs, items, params, tIds);
    const paidTrx = fTrx.filter((t) => t.status === 'PAID');

    const wb = XLSX.utils.book_new();
    const appendSheet = (name, rows) => {
      const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Info: 'Tidak ada data untuk filter ini' }]);
      XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
    };

    if (scope === 'all' || scope === 'sales') {
      const totalRev = paidTrx.reduce((s, t) => s + Number(t.total_amount), 0);
      const totalVoid = fTrx.filter((t) => ['VOID', 'REFUND'].includes(t.status)).reduce((s, t) => s + Number(t.total_amount), 0);
      const payMap = new Map();
      for (const t of paidTrx) {
        const c = payMap.get(t.payment_method) || { Metode: t.payment_method, Jumlah_Transaksi: 0, Total_Rp: 0 };
        c.Jumlah_Transaksi += 1; c.Total_Rp += Number(t.total_amount);
        payMap.set(t.payment_method, c);
      }
      appendSheet('Ringkasan', [
        { Keterangan: 'Periode Mulai', Nilai: params.get('start_date') || 'Semua' },
        { Keterangan: 'Periode Akhir', Nilai: params.get('end_date') || 'Semua' },
        { Keterangan: 'Total Revenue (PAID)', Nilai: totalRev },
        { Keterangan: 'Jumlah Transaksi (PAID)', Nilai: paidTrx.length },
        { Keterangan: 'Rata-rata Nilai Transaksi', Nilai: paidTrx.length > 0 ? Math.round(totalRev / paidTrx.length) : 0 },
        { Keterangan: 'Total Void / Refund', Nilai: totalVoid },
        ...([...payMap.values()].map((p) => ({ Keterangan: `${p.Metode} (${p.Jumlah_Transaksi} trx)`, Nilai: p.Total_Rp }))),
      ]);

      const trxMap = new Map(fTrx.map((t) => [t.id, t]));
      appendSheet('Detail Item', (items || []).filter((i) => trxMap.has(i.transaction_id)).map((i) => {
        const tr = trxMap.get(i.transaction_id);
        return {
          No_Transaksi: tr.trx_number, Tanggal: tr.created_at, Tenant: tMap.get(tr.tenant_id) || '-', Kasir: uMap.get(tr.user_id) || '-',
          Produk: i.product_name, Varian: i.variant, Qty_Box: i.qty, Harga_Satuan_Rp: i.unit_price,
          Sumber_Harga: i.price_source === 'tenant_specific' ? 'Khusus Tenant' : 'Global',
          Subtotal_Rp: i.subtotal, Metode_Bayar: tr.payment_method, Status: tr.status, Alasan_Void_Refund: tr.void_reason || '',
        };
      }));
    }

    if (scope === 'all' || scope === 'stock_shift') {
      appendSheet('Rekonsiliasi Shift', (shifts || []).filter((s) => tIds.has(s.tenant_id)).map((s) => ({
        Shift_ID: s.id, Tenant: tMap.get(s.tenant_id) || '-', Kasir: uMap.get(s.user_id) || '-', Status: s.status,
        Waktu_Buka: s.opened_at, Waktu_Tutup: s.closed_at || '-', Kas_Awal_Rp: s.opening_cash,
        Kas_Sistem_Rp: s.expected_cash, Kas_Fisik_Rp: s.closing_cash_physical, Selisih_Kas_Rp: s.cash_variance, Catatan_Koreksi: s.notes || '',
      })));
      appendSheet('Barang Masuk', (moves || []).filter((m) => tIds.has(m.tenant_id) && ['initial', 'in'].includes(m.movement_type)).map((m) => ({
        Waktu: m.created_at, Tenant: tMap.get(m.tenant_id) || '-', Produk: pMap.get(m.product_id)?.name || '-',
        Jenis: m.movement_type === 'initial' ? 'Stok Awal' : 'Stok Masuk', Qty_Box: m.quantity, Keterangan: m.reason || '-', Oleh: uMap.get(m.user_id) || '-',
      })));
      appendSheet('Rusak & Retur', (moves || []).filter((m) => tIds.has(m.tenant_id) && m.movement_type === 'adjustment_out').map((m) => ({
        Waktu: m.created_at, Tenant: tMap.get(m.tenant_id) || '-', Produk: pMap.get(m.product_id)?.name || '-',
        Qty_Box: m.quantity, Alasan: m.reason || '-', Oleh: uMap.get(m.user_id) || '-',
      })));
    }

    if (scope === 'all' || scope === 'audit') {
      appendSheet('Riwayat Harga', (ph || []).filter((x) => pMap.has(x.product_id)).map((x) => ({
        Waktu: x.changed_at, Produk: pMap.get(x.product_id)?.name || '-', Cakupan: x.tenant_id ? tMap.get(x.tenant_id) || '-' : 'Global',
        Harga_Lama: x.old_price, Harga_Baru: x.new_price, Tipe: x.price_type, Diubah_Oleh: uMap.get(x.changed_by) || '-',
      })));
      appendSheet('Audit Log', (logs || []).map((l) => ({
        Waktu: l.created_at, Aktor: uMap.get(l.user_id) || '-', Aksi: l.action, Detail: l.details,
      })));
    }

    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const dateTag = params.get('start_date') && params.get('end_date') ? `${params.get('start_date')}_sd_${params.get('end_date')}` : new Date().toISOString().slice(0, 10);
    return new Response(buf, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="Laporan-POS-Brownies_${scope}_${dateTag}.xlsx"`,
      },
    });
  }

  // --- AUDIT LOGS ---
  if (method === 'GET' && subPath === '/audit-logs') {
    const [{ data: logs }, { data: users }] = await Promise.all([
      sb.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(100),
      sb.from('users').select('id, name, role, admin_user_id'),
    ]);
    const uMap = new Map((users || []).map((u) => [u.id, u]));
    return json((logs || []).filter((l) => {
      const actor = uMap.get(l.user_id);
      return actor && (actor.id === user.id || actor.admin_user_id === user.id);
    }).map((l) => ({
      ...l, user_name: uMap.get(l.user_id)?.name || '-', user_role: uMap.get(l.user_id)?.role || '-',
    })));
  }

  // --- PARENT OUTLETS, PARTNERS, CONSIGNMENTS ---
  if (method === 'GET' && subPath === '/parent-outlets') {
    const [{ data: pos }, { data: partners }] = await Promise.all([
      sb.from('parent_outlets').select('*').eq('admin_user_id', user.id).order('id', { ascending: true }),
      sb.from('showcase_partners').select('id, parent_outlet_id, status').eq('admin_user_id', user.id),
    ]);
    return json((pos || []).map((po) => ({
      ...po,
      partner_count: (partners || []).filter((p) => p.parent_outlet_id === po.id && p.status === 'aktif').length,
    })));
  }

  if (method === 'POST' && subPath === '/parent-outlets') {
    const { code, name, location, pic_name, phone } = await request.json();
    if (!code || !name || !location) return errJson('Kode, nama, dan lokasi Outlet Induk wajib diisi');
    const { data: created } = await sb.from('parent_outlets').insert({
      admin_user_id: user.id, code: code.trim().toUpperCase(), name: name.trim(), location: location.trim(), pic_name: pic_name || '', phone: phone || '', is_active: 1,
    }).select('id').single();
    await logAudit(sb, user.id, 'CREATE_PARENT_OUTLET', 'parent_outlets', created?.id, { code, name });
    return json({ id: created?.id, message: 'Outlet Induk berhasil ditambahkan' }, 201);
  }

  const poMatch = subPath.match(/^\/parent-outlets\/(\d+)$/);
  if (method === 'PUT' && poMatch) {
    const id = Number(poMatch[1]);
    const { data: existing } = await sb.from('parent_outlets').select('*').eq('id', id).eq('admin_user_id', user.id).maybeSingle();
    if (!existing) return errJson('Outlet Induk tidak ditemukan', 404);
    const { code, name, location, pic_name, phone, is_active } = await request.json();
    await sb.from('parent_outlets').update({
      code: code !== undefined ? code.trim().toUpperCase() : existing.code,
      name: name !== undefined ? name.trim() : existing.name,
      location: location !== undefined ? location.trim() : existing.location,
      pic_name: pic_name !== undefined ? pic_name : existing.pic_name,
      phone: phone !== undefined ? phone : existing.phone,
      is_active: is_active !== undefined ? (is_active ? 1 : 0) : existing.is_active,
    }).eq('id', id);
    await logAudit(sb, user.id, 'UPDATE_PARENT_OUTLET', 'parent_outlets', id, { name, is_active });
    return json({ message: 'Outlet Induk berhasil diperbarui' });
  }

  if (method === 'GET' && subPath === '/partners') {
    const [{ data: partners }, { data: tenants }, { data: pos }] = await Promise.all([
      sb.from('showcase_partners').select('*').eq('admin_user_id', user.id).order('id', { ascending: true }),
      sb.from('tenants').select('id, name, location'),
      sb.from('parent_outlets').select('id, name, code'),
    ]);
    const tMap = new Map((tenants || []).map((t) => [t.id, t]));
    const poMap = new Map((pos || []).map((p) => [p.id, p]));
    return json((partners || []).map((prt) => ({
      ...prt,
      tenant_name: tMap.get(prt.tenant_id)?.name || '-',
      tenant_location: tMap.get(prt.tenant_id)?.location || '-',
      parent_outlet_name: poMap.get(prt.parent_outlet_id)?.name || null,
      parent_outlet_code: poMap.get(prt.parent_outlet_id)?.code || null,
    })));
  }

  if (method === 'POST' && subPath === '/partners') {
    const { tenant_id, parent_outlet_id, partner_code, pic_name, phone, commission_pct } = await request.json();
    if (!tenant_id || !partner_code) return errJson('Tenant dan kode mitra wajib diisi');
    const { data: exist } = await sb.from('showcase_partners').select('id').eq('tenant_id', Number(tenant_id)).maybeSingle();
    if (exist) return errJson('Tenant ini sudah terdaftar sebagai Mitra Showcase');
    const { data: created } = await sb.from('showcase_partners').insert({
      admin_user_id: user.id, tenant_id: Number(tenant_id), parent_outlet_id: parent_outlet_id ? Number(parent_outlet_id) : null,
      partner_code: partner_code.trim().toUpperCase(), pic_name: pic_name || '', phone: phone || '', commission_pct: Number(commission_pct) || 0, status: 'aktif',
    }).select('id').single();
    await logAudit(sb, user.id, 'CREATE_PARTNER', 'showcase_partners', created?.id, { partner_code, tenant_id });
    return json({ id: created?.id, message: 'Mitra Showcase berhasil ditambahkan' }, 201);
  }

  const prtMatch = subPath.match(/^\/partners\/(\d+)$/);
  if (method === 'PUT' && prtMatch) {
    const id = Number(prtMatch[1]);
    const { data: existing } = await sb.from('showcase_partners').select('*').eq('id', id).eq('admin_user_id', user.id).maybeSingle();
    if (!existing) return errJson('Mitra tidak ditemukan', 404);
    const { parent_outlet_id, partner_code, pic_name, phone, commission_pct, status } = await request.json();
    await sb.from('showcase_partners').update({
      parent_outlet_id: parent_outlet_id !== undefined ? (parent_outlet_id ? Number(parent_outlet_id) : null) : existing.parent_outlet_id,
      partner_code: partner_code !== undefined ? partner_code.trim().toUpperCase() : existing.partner_code,
      pic_name: pic_name !== undefined ? pic_name : existing.pic_name,
      phone: phone !== undefined ? phone : existing.phone,
      commission_pct: commission_pct !== undefined ? Number(commission_pct) : existing.commission_pct,
      status: status !== undefined ? status : existing.status,
    }).eq('id', id);
    await logAudit(sb, user.id, 'UPDATE_PARTNER', 'showcase_partners', id, { partner_code, commission_pct, status });
    return json({ message: 'Data Mitra Showcase diperbarui' });
  }

  if (method === 'GET' && subPath === '/consignments') {
    const [{ data: cns }, { data: pos }, { data: tenants }, { data: prods }] = await Promise.all([
      sb.from('consignments').select('*').eq('admin_user_id', user.id).order('created_at', { ascending: false }).limit(100),
      sb.from('parent_outlets').select('id, name'),
      sb.from('tenants').select('id, name'),
      sb.from('products').select('id, name, variant'),
    ]);
    const poMap = new Map((pos || []).map((p) => [p.id, p.name]));
    const tMap = new Map((tenants || []).map((t) => [t.id, t.name]));
    const pMap = new Map((prods || []).map((p) => [p.id, p]));
    return json((cns || []).map((c) => ({
      ...c, parent_outlet_name: poMap.get(c.parent_outlet_id) || '-', tenant_name: tMap.get(c.tenant_id) || '-',
      product_name: pMap.get(c.product_id)?.name || '-', variant: pMap.get(c.product_id)?.variant || '-',
    })));
  }

  if (method === 'POST' && subPath === '/consignments') {
    const { parent_outlet_id, tenant_id, product_id, qty_sent, notes } = await request.json();
    const qty = Number(qty_sent);
    if (!parent_outlet_id || !tenant_id || !product_id || !Number.isInteger(qty) || qty <= 0) {
      return errJson('Outlet Induk, Tenant, Produk, dan Qty kirim (> 0) wajib diisi');
    }
    const { data: prod } = await sb.from('products').select('id, name, global_price').eq('id', Number(product_id)).eq('admin_user_id', user.id).maybeSingle();
    if (!prod) return errJson('Produk tidak ditemukan', 404);
    const { data: tp } = await sb.from('tenant_prices').select('price').eq('tenant_id', Number(tenant_id)).eq('product_id', prod.id).maybeSingle();
    const unitPrice = tp ? tp.price : prod.global_price;
    const num = `KNS-${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 12)}-${Math.floor(10 + Math.random() * 90)}`;

    const { data: created } = await sb.from('consignments').insert({
      consignment_number: num, admin_user_id: user.id, parent_outlet_id: Number(parent_outlet_id), tenant_id: Number(tenant_id),
      product_id: prod.id, qty_sent: qty, qty_returned: 0, unit_price: unitPrice, notes: notes || '', status: 'Dikirim', created_by: user.id,
    }).select('id').single();

    const { data: openShift } = await sb.from('shifts').select('id').eq('tenant_id', Number(tenant_id)).eq('status', 'open').order('id', { ascending: false }).limit(1).maybeSingle();
    if (openShift) {
      await sb.from('stock_movements').insert({
        shift_id: openShift.id, tenant_id: Number(tenant_id), product_id: prod.id, user_id: user.id,
        movement_type: 'in', quantity: qty, reason: `Konsinyasi ${num}`,
      });
    }
    await logAudit(sb, user.id, 'CREATE_CONSIGNMENT', 'consignments', created?.id, { num, tenant_id, product_id: prod.id, qty });
    return json({ id: created?.id, message: `Konsinyasi ${num} (${qty} box) berhasil dikirim` }, 201);
  }

  if (method === 'GET' && subPath === '/consignment-returns') {
    const [{ data: rets }, { data: tenants }, { data: prods }, { data: users }, { data: cns }] = await Promise.all([
      sb.from('consignment_returns').select('*').order('created_at', { ascending: false }).limit(100),
      sb.from('tenants').select('id, name').eq('admin_user_id', user.id),
      sb.from('products').select('id, name'),
      sb.from('users').select('id, name'),
      sb.from('consignments').select('id, consignment_number'),
    ]);
    const tMap = new Map((tenants || []).map((t) => [t.id, t.name]));
    const pMap = new Map((prods || []).map((p) => [p.id, p.name]));
    const uMap = new Map((users || []).map((u) => [u.id, u.name]));
    const cMap = new Map((cns || []).map((c) => [c.id, c.consignment_number]));
    return json((rets || []).filter((r) => tMap.has(r.tenant_id)).map((r) => ({
      ...r, tenant_name: tMap.get(r.tenant_id), product_name: pMap.get(r.product_id) || '-',
      kasir_name: uMap.get(r.created_by) || '-', consignment_number: cMap.get(r.consignment_id) || null,
    })));
  }

  const verifyRetMatch = subPath.match(/^\/consignment-returns\/(\d+)\/verify$/);
  if (method === 'POST' && verifyRetMatch) {
    const id = Number(verifyRetMatch[1]);
    const { status } = await request.json();
    if (!['Diterima', 'Ditolak'].includes(status)) return errJson('Status verifikasi retur tidak valid');
    const [{ data: row }, { data: tenants }] = await Promise.all([
      sb.from('consignment_returns').select('*').eq('id', id).maybeSingle(),
      sb.from('tenants').select('id').eq('admin_user_id', user.id),
    ]);
    if (!row || !(tenants || []).some((t) => t.id === row.tenant_id)) return errJson('Data retur tidak ditemukan', 404);
    if (row.status !== 'Menunggu Verifikasi') return errJson(`Retur sudah berstatus ${row.status}`);

    await sb.from('consignment_returns').update({ status, verified_by: user.id, verified_at: new Date().toISOString() }).eq('id', id);
    if (status === 'Diterima' && row.consignment_id) {
      const { data: c } = await sb.from('consignments').select('qty_sent, qty_returned').eq('id', row.consignment_id).maybeSingle();
      if (c) {
        const newRet = (c.qty_returned || 0) + row.qty_returned;
        await sb.from('consignments').update({ qty_returned: newRet, status: newRet >= c.qty_sent ? 'Selesai' : 'Sebagian Retur' }).eq('id', row.consignment_id);
      }
    }
    await logAudit(sb, user.id, 'VERIFY_CONSIGNMENT_RETURN', 'consignment_returns', id, { status, qty_returned: row.qty_returned });
    return json({ message: `Retur konsinyasi ${row.return_number} ditandai ${status}` });
  }

  return errJson('Endpoint tidak ditemukan', 404);
}
