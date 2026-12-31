const express = require('express');
const bcrypt = require('bcryptjs');
const XLSX = require('xlsx');
const { db, logAudit } = require('../db');
const { requireAuth, requireRole } = require('../auth');

const router = express.Router();
router.use(requireAuth, requireRole('admin_user'));

function getQuotaSummary(adminUserId) {
  const q = db.prepare(`SELECT total_quota FROM user_quotas WHERE admin_user_id = ?`).get(adminUserId);
  const totalQuota = q ? q.total_quota : 0;
  const usedQuota = db.prepare(
    `SELECT COUNT(*) AS cnt FROM users WHERE admin_user_id = ? AND role = 'kasir' AND is_active = 1`
  ).get(adminUserId).cnt;
  const pendingRequests = db.prepare(
    `SELECT COUNT(*) AS cnt FROM user_addition_requests WHERE admin_user_id = ? AND status IN ('Menunggu Persetujuan', 'Menunggu Verifikasi Pembayaran')`
  ).get(adminUserId).cnt;

  return {
    total_quota: totalQuota,
    used_quota: usedQuota,
    remaining_quota: Math.max(0, totalQuota - usedQuota),
    pending_requests: pendingRequests,
  };
}

// --- TENANTS ---
router.get('/tenants', (req, res) => {
  const rows = db.prepare(`
    SELECT t.*,
           (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id AND u.role = 'kasir' AND u.is_active = 1) AS active_kasir_count,
           (SELECT status FROM shifts s WHERE s.tenant_id = t.id ORDER BY s.id DESC LIMIT 1) AS latest_shift_status
    FROM tenants t
    WHERE t.admin_user_id = ?
    ORDER BY t.id ASC
  `).all(req.user.id);
  res.json(rows);
});

router.post('/tenants', (req, res) => {
  const { name, location, daily_target } = req.body;
  if (!name || !location) {
    return res.status(400).json({ error: 'Nama tenant dan lokasi wajib diisi' });
  }
  const info = db.prepare(
    `INSERT INTO tenants (admin_user_id, name, location, daily_target, is_active) VALUES (?, ?, ?, ?, 1)`
  ).run(req.user.id, name.trim(), location.trim(), Number(daily_target) || 0);

  logAudit(req.user.id, 'CREATE_TENANT', 'tenants', Number(info.lastInsertRowid), { name, location });
  res.status(201).json({ id: Number(info.lastInsertRowid), message: 'Tenant berhasil dibuat' });
});

router.put('/tenants/:id', (req, res) => {
  const tenantId = Number(req.params.id);
  const tenant = db.prepare(`SELECT * FROM tenants WHERE id = ? AND admin_user_id = ?`).get(tenantId, req.user.id);
  if (!tenant) return res.status(404).json({ error: 'Tenant tidak ditemukan' });

  const { name, location, daily_target, is_active } = req.body;
  db.prepare(`
    UPDATE tenants SET name = ?, location = ?, daily_target = ?, is_active = ?
    WHERE id = ? AND admin_user_id = ?
  `).run(
    name !== undefined ? name.trim() : tenant.name,
    location !== undefined ? location.trim() : tenant.location,
    daily_target !== undefined ? Number(daily_target) : tenant.daily_target,
    is_active !== undefined ? (is_active ? 1 : 0) : tenant.is_active,
    tenantId,
    req.user.id
  );

  logAudit(req.user.id, 'UPDATE_TENANT', 'tenants', tenantId, { name, location, daily_target, is_active });
  res.json({ message: 'Tenant berhasil diperbarui' });
});

// --- USERS & QUOTAS ---
router.get('/users', (req, res) => {
  const users = db.prepare(`
    SELECT u.id, u.name, u.email, u.tenant_id, u.is_active, u.created_at, t.name AS tenant_name
    FROM users u
    LEFT JOIN tenants t ON u.tenant_id = t.id
    WHERE u.admin_user_id = ? AND u.role = 'kasir'
    ORDER BY u.is_active DESC, u.id DESC
  `).all(req.user.id);

  const priceSetting = db.prepare(`SELECT value FROM system_settings WHERE key = 'user_addition_price'`).get();
  res.json({
    quota: getQuotaSummary(req.user.id),
    user_addition_price: Number(priceSetting?.value || 150000),
    users,
  });
});

router.post('/users/activate-from-quota', (req, res) => {
  const { name, email, tenant_id, password } = req.body;
  if (!name || !email || !tenant_id) {
    return res.status(400).json({ error: 'Nama, email, dan tenant wajib diisi' });
  }
  const quota = getQuotaSummary(req.user.id);
  if (quota.remaining_quota <= 0) {
    return res.status(400).json({ error: 'Kuota user kasir habis. Ajukan penambahan user ke Admin Sistem terlebih dahulu.' });
  }
  const tenant = db.prepare(`SELECT id FROM tenants WHERE id = ? AND admin_user_id = ?`).get(Number(tenant_id), req.user.id);
  if (!tenant) return res.status(404).json({ error: 'Tenant tidak valid' });

  const cleanEmail = email.trim().toLowerCase();
  if (db.prepare(`SELECT id FROM users WHERE email = ?`).get(cleanEmail)) {
    return res.status(400).json({ error: 'Email sudah terdaftar' });
  }

  const hash = bcrypt.hashSync(password || '123456', 10);
  const info = db.prepare(`
    INSERT INTO users (name, email, password_hash, role, admin_user_id, tenant_id, is_active)
    VALUES (?, ?, ?, 'kasir', ?, ?, 1)
  `).run(name.trim(), cleanEmail, hash, req.user.id, tenant.id);

  logAudit(req.user.id, 'CREATE_KASIR_FROM_QUOTA', 'users', Number(info.lastInsertRowid), { name, email: cleanEmail, tenant_id });
  res.status(201).json({ message: 'User kasir berhasil ditambahkan menggunakan sisa kuota' });
});

router.post('/users/:id/toggle-active', (req, res) => {
  const targetId = Number(req.params.id);
  const target = db.prepare(`SELECT * FROM users WHERE id = ? AND admin_user_id = ? AND role = 'kasir'`).get(targetId, req.user.id);
  if (!target) return res.status(404).json({ error: 'User kasir tidak ditemukan' });

  const newStatus = target.is_active ? 0 : 1;
  if (newStatus === 1) {
    const quota = getQuotaSummary(req.user.id);
    if (quota.remaining_quota <= 0) {
      return res.status(400).json({ error: 'Kuota user kasir aktif sudah penuh. Nonaktifkan user lain atau ajukan tambah kuota.' });
    }
  }

  db.prepare(`UPDATE users SET is_active = ? WHERE id = ?`).run(newStatus, targetId);
  logAudit(req.user.id, newStatus ? 'ACTIVATE_KASIR' : 'DEACTIVATE_KASIR', 'users', targetId, {
    email: target.email,
    is_active: newStatus,
  });

  res.json({
    message: newStatus ? 'User kasir diaktifkan' : 'User kasir dinonaktifkan (1 slot kuota dibebaskan)',
    is_active: newStatus,
  });
});

// --- USER ADDITION REQUESTS ---
router.get('/user-requests', (req, res) => {
  const rows = db.prepare(`
    SELECT r.*, t.name AS tenant_name,
           bp.payment_method, bp.payment_proof, bp.verification_status, bp.verified_at
    FROM user_addition_requests r
    JOIN tenants t ON r.tenant_id = t.id
    LEFT JOIN billing_payments bp ON bp.request_id = r.id
    WHERE r.admin_user_id = ?
    ORDER BY r.created_at DESC, r.id DESC
  `).all(req.user.id);
  res.json(rows);
});

router.post('/user-requests', (req, res) => {
  const { tenant_id, requested_count, candidate_names, candidate_emails, payment_method, payment_proof } = req.body;
  const count = Number(requested_count);
  if (!tenant_id || !Number.isInteger(count) || count < 1 || !candidate_names || !candidate_emails) {
    return res.status(400).json({ error: 'Data pengajuan tambah user belum lengkap' });
  }
  const tenant = db.prepare(`SELECT id FROM tenants WHERE id = ? AND admin_user_id = ?`).get(Number(tenant_id), req.user.id);
  if (!tenant) return res.status(404).json({ error: 'Tenant tujuan tidak valid' });

  const priceSetting = db.prepare(`SELECT value FROM system_settings WHERE key = 'user_addition_price'`).get();
  const unitPrice = Number(priceSetting?.value || 150000);
  const totalBudget = unitPrice * count;

  const hasProof = Boolean(payment_proof && payment_proof.trim());
  const reqStatus = hasProof ? 'Menunggu Verifikasi Pembayaran' : 'Menunggu Persetujuan';
  const payStatus = hasProof ? 'Menunggu Verifikasi' : 'Belum Bayar';

  db.exec('BEGIN');
  try {
    const info = db.prepare(`
      INSERT INTO user_addition_requests
      (admin_user_id, tenant_id, requested_count, candidate_names, candidate_emails, unit_price_locked, total_budget, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(req.user.id, tenant.id, count, candidate_names.trim(), candidate_emails.trim(), unitPrice, totalBudget, reqStatus);

    const reqId = Number(info.lastInsertRowid);
    db.prepare(`
      INSERT INTO billing_payments (request_id, amount, payment_method, payment_proof, verification_status)
      VALUES (?, ?, ?, ?, ?)
    `).run(reqId, totalBudget, payment_method || 'Transfer Bank', payment_proof ? payment_proof.trim() : null, payStatus);

    logAudit(req.user.id, 'CREATE_USER_REQUEST', 'user_addition_requests', reqId, {
      count,
      unit_price_locked: unitPrice,
      total_budget: totalBudget,
      tenant_id: tenant.id,
    });

    db.exec('COMMIT');
    res.status(201).json({ id: reqId, total_budget: totalBudget, unit_price_locked: unitPrice, message: 'Permintaan tambah user berhasil dikirim ke Admin Sistem' });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

router.post('/user-requests/:id/pay', (req, res) => {
  const reqId = Number(req.params.id);
  const { payment_method, payment_proof } = req.body;
  if (!payment_proof || !payment_proof.trim()) {
    return res.status(400).json({ error: 'Bukti/referensi pembayaran wajib diisi' });
  }
  const row = db.prepare(`SELECT * FROM user_addition_requests WHERE id = ? AND admin_user_id = ?`).get(reqId, req.user.id);
  if (!row) return res.status(404).json({ error: 'Permintaan tidak ditemukan' });

  db.prepare(`
    UPDATE billing_payments
    SET payment_method = ?, payment_proof = ?, verification_status = 'Menunggu Verifikasi'
    WHERE request_id = ?
  `).run(payment_method || 'Transfer Bank', payment_proof.trim(), reqId);

  db.prepare(`
    UPDATE user_addition_requests SET status = 'Menunggu Verifikasi Pembayaran' WHERE id = ?
  `).run(reqId);

  logAudit(req.user.id, 'SUBMIT_USER_PAYMENT', 'user_addition_requests', reqId, { payment_method, payment_proof });
  res.json({ message: 'Konfirmasi pembayaran dikirim untuk diverifikasi Admin Sistem' });
});

// --- PRODUCTS & PRICING ---
router.get('/products', (req, res) => {
  const products = db.prepare(`
    SELECT * FROM products WHERE admin_user_id = ? ORDER BY id ASC
  `).all(req.user.id);

  const tenantPrices = db.prepare(`
    SELECT tp.*, t.name AS tenant_name
    FROM tenant_prices tp
    JOIN tenants t ON tp.tenant_id = t.id
    WHERE t.admin_user_id = ?
  `).all(req.user.id);

  res.json({ products, tenant_prices: tenantPrices });
});

router.post('/products', (req, res) => {
  const { name, variant, unit, global_price, image_color } = req.body;
  const price = Number(global_price);
  if (!name || !variant || !Number.isFinite(price) || price <= 0) {
    return res.status(400).json({ error: 'Nama, varian, dan harga global produk valid wajib diisi' });
  }
  const info = db.prepare(`
    INSERT INTO products (admin_user_id, name, variant, unit, global_price, image_color, is_active)
    VALUES (?, ?, ?, ?, ?, ?, 1)
  `).run(req.user.id, name.trim(), variant.trim(), unit || 'box', price, image_color || '#5c3317');

  const pid = Number(info.lastInsertRowid);
  db.prepare(`
    INSERT INTO price_history (product_id, tenant_id, old_price, new_price, price_type, changed_by)
    VALUES (?, NULL, NULL, ?, 'global', ?)
  `).run(pid, price, req.user.id);

  logAudit(req.user.id, 'CREATE_PRODUCT', 'products', pid, { name, global_price: price });
  res.status(201).json({ id: pid, message: 'Produk brownies berhasil ditambahkan' });
});

router.put('/products/:id', (req, res) => {
  const pid = Number(req.params.id);
  const prod = db.prepare(`SELECT * FROM products WHERE id = ? AND admin_user_id = ?`).get(pid, req.user.id);
  if (!prod) return res.status(404).json({ error: 'Produk tidak ditemukan' });

  const { name, variant, unit, global_price, image_color, is_active } = req.body;
  const newPrice = global_price !== undefined ? Number(global_price) : prod.global_price;
  if (!Number.isFinite(newPrice) || newPrice <= 0) {
    return res.status(400).json({ error: 'Harga global tidak valid' });
  }

  db.prepare(`
    UPDATE products SET name = ?, variant = ?, unit = ?, global_price = ?, image_color = ?, is_active = ?
    WHERE id = ? AND admin_user_id = ?
  `).run(
    name !== undefined ? name.trim() : prod.name,
    variant !== undefined ? variant.trim() : prod.variant,
    unit !== undefined ? unit.trim() : prod.unit,
    newPrice,
    image_color !== undefined ? image_color : prod.image_color,
    is_active !== undefined ? (is_active ? 1 : 0) : prod.is_active,
    pid,
    req.user.id
  );

  if (newPrice !== prod.global_price) {
    db.prepare(`
      INSERT INTO price_history (product_id, tenant_id, old_price, new_price, price_type, changed_by)
      VALUES (?, NULL, ?, ?, 'global', ?)
    `).run(pid, prod.global_price, newPrice, req.user.id);

    logAudit(req.user.id, 'UPDATE_GLOBAL_PRICE', 'products', pid, {
      product: prod.name,
      old_price: prod.global_price,
      new_price: newPrice,
    });
  }

  res.json({ message: 'Produk berhasil diperbarui' });
});

router.put('/tenant-prices', (req, res) => {
  const { tenant_id, product_id, price } = req.body;
  const tid = Number(tenant_id);
  const pid = Number(product_id);
  const numPrice = Number(price);

  if (!tid || !pid || !Number.isFinite(numPrice) || numPrice <= 0) {
    return res.status(400).json({ error: 'Tenant, produk, dan harga spesifik valid wajib diisi' });
  }

  const tenant = db.prepare(`SELECT id, name FROM tenants WHERE id = ? AND admin_user_id = ?`).get(tid, req.user.id);
  const product = db.prepare(`SELECT id, name, global_price FROM products WHERE id = ? AND admin_user_id = ?`).get(pid, req.user.id);
  if (!tenant || !product) return res.status(404).json({ error: 'Tenant atau produk tidak ditemukan' });

  const existing = db.prepare(`SELECT price FROM tenant_prices WHERE tenant_id = ? AND product_id = ?`).get(tid, pid);
  const oldPrice = existing ? existing.price : product.global_price;

  db.prepare(`
    INSERT INTO tenant_prices (tenant_id, product_id, price, updated_by, updated_at)
    VALUES (?, ?, ?, ?, datetime('now', 'localtime'))
    ON CONFLICT(tenant_id, product_id) DO UPDATE SET
      price = excluded.price,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `).run(tid, pid, numPrice, req.user.id);

  db.prepare(`
    INSERT INTO price_history (product_id, tenant_id, old_price, new_price, price_type, changed_by)
    VALUES (?, ?, ?, ?, 'tenant_specific', ?)
  `).run(pid, tid, oldPrice, numPrice, req.user.id);

  logAudit(req.user.id, 'SET_TENANT_PRICE', 'tenant_prices', pid, {
    tenant: tenant.name,
    product: product.name,
    old_price: oldPrice,
    new_price: numPrice,
  });

  res.json({ message: `Harga khusus ${product.name} di ${tenant.name} disimpan` });
});

router.delete('/tenant-prices/:tenantId/:productId', (req, res) => {
  const tid = Number(req.params.tenantId);
  const pid = Number(req.params.productId);
  const existing = db.prepare(`
    SELECT tp.price, t.name AS tenant_name, p.name AS product_name, p.global_price
    FROM tenant_prices tp
    JOIN tenants t ON tp.tenant_id = t.id
    JOIN products p ON tp.product_id = p.id
    WHERE tp.tenant_id = ? AND tp.product_id = ? AND t.admin_user_id = ?
  `).get(tid, pid, req.user.id);

  if (!existing) return res.status(404).json({ error: 'Harga spesifik tenant tidak ditemukan' });

  db.prepare(`DELETE FROM tenant_prices WHERE tenant_id = ? AND product_id = ?`).run(tid, pid);
  db.prepare(`
    INSERT INTO price_history (product_id, tenant_id, old_price, new_price, price_type, changed_by)
    VALUES (?, ?, ?, ?, 'tenant_removed', ?)
  `).run(pid, tid, existing.price, existing.global_price, req.user.id);

  logAudit(req.user.id, 'REMOVE_TENANT_PRICE', 'tenant_prices', pid, {
    tenant: existing.tenant_name,
    product: existing.product_name,
    reverted_to_global: existing.global_price,
  });

  res.json({ message: `Harga spesifik dihapus. ${existing.tenant_name} kembali mengikuti harga global.` });
});

router.get('/price-history', (req, res) => {
  const rows = db.prepare(`
    SELECT ph.*, p.name AS product_name, t.name AS tenant_name, u.name AS changed_by_name
    FROM price_history ph
    JOIN products p ON ph.product_id = p.id
    LEFT JOIN tenants t ON ph.tenant_id = t.id
    JOIN users u ON ph.changed_by = u.id
    WHERE p.admin_user_id = ?
    ORDER BY ph.changed_at DESC, ph.id DESC
    LIMIT 100
  `).all(req.user.id);
  res.json(rows);
});

// --- REVENUE DASHBOARD & ANALYTICS ---
function buildTrxFilter(query, adminUserId) {
  const conditions = [`t.admin_user_id = ?`];
  const params = [adminUserId];

  if (query.start_date) {
    conditions.push(`date(tr.created_at) >= date(?)`);
    params.push(query.start_date);
  }
  if (query.end_date) {
    conditions.push(`date(tr.created_at) <= date(?)`);
    params.push(query.end_date);
  }
  if (query.tenant_id) {
    conditions.push(`tr.tenant_id = ?`);
    params.push(Number(query.tenant_id));
  }
  if (query.user_id) {
    conditions.push(`tr.user_id = ?`);
    params.push(Number(query.user_id));
  }
  if (query.payment_method) {
    conditions.push(`tr.payment_method = ?`);
    params.push(query.payment_method);
  }
  if (query.status) {
    conditions.push(`tr.status = ?`);
    params.push(query.status);
  }
  if (query.product_id) {
    conditions.push(`EXISTS (SELECT 1 FROM transaction_items ti2 WHERE ti2.transaction_id = tr.id AND ti2.product_id = ?)`);
    params.push(Number(query.product_id));
  }

  return { whereSql: conditions.join(' AND '), params };
}

router.get('/dashboard', (req, res) => {
  const { whereSql, params } = buildTrxFilter(req.query, req.user.id);

  // Summary KPIs (Revenue = PAID only)
  const summary = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN tr.status = 'PAID' THEN tr.total_amount ELSE 0 END), 0) AS total_revenue,
      COUNT(CASE WHEN tr.status = 'PAID' THEN 1 END) AS total_transactions,
      COALESCE((
        SELECT SUM(ti.qty)
        FROM transaction_items ti
        JOIN transactions tr2 ON ti.transaction_id = tr2.id
        JOIN tenants t2 ON tr2.tenant_id = t2.id
        WHERE tr2.status = 'PAID' AND t2.admin_user_id = ?
        ${req.query.start_date ? 'AND date(tr2.created_at) >= date(?)' : ''}
        ${req.query.end_date ? 'AND date(tr2.created_at) <= date(?)' : ''}
        ${req.query.tenant_id ? 'AND tr2.tenant_id = ?' : ''}
        ${req.query.user_id ? 'AND tr2.user_id = ?' : ''}
        ${req.query.payment_method ? 'AND tr2.payment_method = ?' : ''}
        ${req.query.product_id ? 'AND ti.product_id = ?' : ''}
      ), 0) AS total_boxes
    FROM transactions tr
    JOIN tenants t ON tr.tenant_id = t.id
    WHERE ${whereSql}
  `).get(
    ...[
      req.user.id,
      ...(req.query.start_date ? [req.query.start_date] : []),
      ...(req.query.end_date ? [req.query.end_date] : []),
      ...(req.query.tenant_id ? [Number(req.query.tenant_id)] : []),
      ...(req.query.user_id ? [Number(req.query.user_id)] : []),
      ...(req.query.payment_method ? [req.query.payment_method] : []),
      ...(req.query.product_id ? [Number(req.query.product_id)] : []),
      ...params,
    ]
  );

  const avgTrx = summary.total_transactions > 0 ? Math.round(summary.total_revenue / summary.total_transactions) : 0;

  // Revenue per Tenant / User
  const tenantRows = db.prepare(`
    SELECT
      t.id AS tenant_id,
      t.name AS tenant_name,
      t.location,
      t.daily_target,
      COALESCE((SELECT GROUP_CONCAT(u.name, ', ') FROM users u WHERE u.tenant_id = t.id AND u.role = 'kasir' AND u.is_active = 1), '-') AS kasir_names,
      COALESCE((SELECT s.status FROM shifts s WHERE s.tenant_id = t.id ORDER BY s.id DESC LIMIT 1), 'none') AS shift_status,
      COALESCE(SUM(CASE WHEN tr.status = 'PAID' THEN tr.total_amount ELSE 0 END), 0) AS revenue,
      COUNT(CASE WHEN tr.status = 'PAID' THEN 1 END) AS trx_count,
      COALESCE(SUM(CASE WHEN tr.status = 'PAID' THEN (SELECT SUM(ti.qty) FROM transaction_items ti WHERE ti.transaction_id = tr.id) ELSE 0 END), 0) AS box_count
    FROM tenants t
    LEFT JOIN transactions tr ON tr.tenant_id = t.id
      ${req.query.start_date ? 'AND date(tr.created_at) >= date(?)' : ''}
      ${req.query.end_date ? 'AND date(tr.created_at) <= date(?)' : ''}
      ${req.query.user_id ? 'AND tr.user_id = ?' : ''}
      ${req.query.payment_method ? 'AND tr.payment_method = ?' : ''}
    WHERE t.admin_user_id = ?
      ${req.query.tenant_id ? 'AND t.id = ?' : ''}
    GROUP BY t.id
    ORDER BY revenue DESC
  `).all(
    ...[
      ...(req.query.start_date ? [req.query.start_date] : []),
      ...(req.query.end_date ? [req.query.end_date] : []),
      ...(req.query.user_id ? [Number(req.query.user_id)] : []),
      ...(req.query.payment_method ? [req.query.payment_method] : []),
      req.user.id,
      ...(req.query.tenant_id ? [Number(req.query.tenant_id)] : []),
    ]
  ).map(r => ({
    ...r,
    avg_trx: r.trx_count > 0 ? Math.round(r.revenue / r.trx_count) : 0,
  }));

  // Daily & Monthly Revenue Trend
  const dailyTrend = db.prepare(`
    SELECT date(tr.created_at) AS day,
           COALESCE(SUM(CASE WHEN tr.status = 'PAID' THEN tr.total_amount ELSE 0 END), 0) AS revenue,
           COUNT(CASE WHEN tr.status = 'PAID' THEN 1 END) AS trx_count
    FROM transactions tr
    JOIN tenants t ON tr.tenant_id = t.id
    WHERE ${whereSql}
    GROUP BY date(tr.created_at)
    ORDER BY day ASC
  `).all(...params);

  const monthlyTrend = db.prepare(`
    SELECT strftime('%Y-%m', tr.created_at) AS month,
           COALESCE(SUM(CASE WHEN tr.status = 'PAID' THEN tr.total_amount ELSE 0 END), 0) AS revenue,
           COUNT(CASE WHEN tr.status = 'PAID' THEN 1 END) AS trx_count
    FROM transactions tr
    JOIN tenants t ON tr.tenant_id = t.id
    WHERE ${whereSql}
    GROUP BY strftime('%Y-%m', tr.created_at)
    ORDER BY month DESC
  `).all(...params);

  // Top Products
  const topProducts = db.prepare(`
    SELECT ti.product_id, ti.product_name, ti.variant,
           SUM(ti.qty) AS total_qty,
           SUM(ti.subtotal) AS total_revenue
    FROM transaction_items ti
    JOIN transactions tr ON ti.transaction_id = tr.id
    JOIN tenants t ON tr.tenant_id = t.id
    WHERE tr.status = 'PAID' AND ${whereSql}
    GROUP BY ti.product_id
    ORDER BY total_qty DESC
  `).all(...params);

  // Payment Breakdown
  const paymentBreakdown = db.prepare(`
    SELECT tr.payment_method,
           COUNT(*) AS trx_count,
           COALESCE(SUM(tr.total_amount), 0) AS total_amount
    FROM transactions tr
    JOIN tenants t ON tr.tenant_id = t.id
    WHERE tr.status = 'PAID' AND ${whereSql}
    GROUP BY tr.payment_method
    ORDER BY total_amount DESC
  `).all(...params);

  // Stock Report per Tenant (respects start_date, end_date, tenant_id, user_id, product_id)
  const hasDateOrUserFilter = Boolean(req.query.start_date || req.query.end_date || req.query.user_id);
  const stockConditions = [`t.admin_user_id = ?`, `p.admin_user_id = ?`, `p.is_active = 1`];
  const stockParams = [req.user.id, req.user.id];

  if (!hasDateOrUserFilter) {
    stockConditions.push(`s.id = (SELECT s2.id FROM shifts s2 WHERE s2.tenant_id = t.id ORDER BY s2.id DESC LIMIT 1)`);
  }
  if (req.query.start_date) {
    stockConditions.push(`date(s.opened_at) >= date(?)`);
    stockParams.push(req.query.start_date);
  }
  if (req.query.end_date) {
    stockConditions.push(`date(s.opened_at) <= date(?)`);
    stockParams.push(req.query.end_date);
  }
  if (req.query.tenant_id) {
    stockConditions.push(`t.id = ?`);
    stockParams.push(Number(req.query.tenant_id));
  }
  if (req.query.user_id) {
    stockConditions.push(`s.user_id = ?`);
    stockParams.push(Number(req.query.user_id));
  }
  if (req.query.product_id) {
    stockConditions.push(`p.id = ?`);
    stockParams.push(Number(req.query.product_id));
  }

  const stockReport = db.prepare(`
    SELECT
      t.id AS tenant_id,
      t.name AS tenant_name,
      p.id AS product_id,
      p.name AS product_name,
      s.id AS shift_id,
      s.status AS shift_status,
      s.opened_at AS shift_opened_at,
      u.name AS kasir_name,
      COALESCE(SUM(CASE WHEN sm.movement_type = 'initial' THEN sm.quantity ELSE 0 END), 0) AS initial_stock,
      COALESCE(SUM(CASE WHEN sm.movement_type = 'in' THEN sm.quantity ELSE 0 END), 0) AS stock_in,
      COALESCE(SUM(CASE WHEN sm.movement_type = 'sale' THEN sm.quantity ELSE 0 END), 0) AS sold,
      COALESCE(SUM(CASE WHEN sm.movement_type = 'adjustment_out' THEN sm.quantity ELSE 0 END), 0) AS damaged_expired,
      COALESCE(SUM(CASE WHEN sm.movement_type = 'void_return' THEN sm.quantity ELSE 0 END), 0) AS void_return,
      MAX(CASE WHEN sm.movement_type = 'closing_physical' THEN sm.quantity END) AS closing_physical,
      COALESCE(SUM(CASE WHEN sm.movement_type = 'admin_correction' THEN sm.quantity ELSE 0 END), 0) AS admin_correction
    FROM tenants t
    JOIN shifts s ON s.tenant_id = t.id
    JOIN users u ON s.user_id = u.id
    CROSS JOIN products p
    LEFT JOIN stock_movements sm ON sm.shift_id = s.id AND sm.product_id = p.id
    WHERE ${stockConditions.join(' AND ')}
    GROUP BY s.id, p.id
    ORDER BY s.opened_at DESC, t.id ASC, p.id ASC
    LIMIT 200
  `).all(...stockParams).map(r => {
    const systemRemaining = r.initial_stock + r.stock_in + r.void_return + r.admin_correction - r.sold - r.damaged_expired;
    const variance = r.closing_physical !== null && r.closing_physical !== undefined ? r.closing_physical - systemRemaining : null;
    return {
      ...r,
      system_remaining: systemRemaining,
      variance,
    };
  });

  // Void / Refund list & pending requests
  const voidRefundList = db.prepare(`
    SELECT tr.*, t.name AS tenant_name, u.name AS kasir_name
    FROM transactions tr
    JOIN tenants t ON tr.tenant_id = t.id
    JOIN users u ON tr.user_id = u.id
    WHERE t.admin_user_id = ? AND tr.status IN ('VOID_PENDING', 'VOID', 'REFUND')
    ORDER BY tr.created_at DESC
    LIMIT 50
  `).all(req.user.id);

  // Shifts with cash variance or closed shifts
  const shiftVariances = db.prepare(`
    SELECT s.*, t.name AS tenant_name, u.name AS kasir_name
    FROM shifts s
    JOIN tenants t ON s.tenant_id = t.id
    JOIN users u ON s.user_id = u.id
    WHERE t.admin_user_id = ?
    ORDER BY s.opened_at DESC
    LIMIT 30
  `).all(req.user.id);

  // Detailed Stock In & Stock Out logs (respects start_date, end_date, tenant_id, user_id, product_id)
  const smFilterConds = [`t.admin_user_id = ?`];
  const smFilterParams = [req.user.id];
  if (req.query.start_date) { smFilterConds.push(`date(sm.created_at) >= date(?)`); smFilterParams.push(req.query.start_date); }
  if (req.query.end_date) { smFilterConds.push(`date(sm.created_at) <= date(?)`); smFilterParams.push(req.query.end_date); }
  if (req.query.tenant_id) { smFilterConds.push(`sm.tenant_id = ?`); smFilterParams.push(Number(req.query.tenant_id)); }
  if (req.query.user_id) { smFilterConds.push(`sm.user_id = ?`); smFilterParams.push(Number(req.query.user_id)); }
  if (req.query.product_id) { smFilterConds.push(`sm.product_id = ?`); smFilterParams.push(Number(req.query.product_id)); }
  const smWhere = smFilterConds.join(' AND ');

  const stockInLogs = db.prepare(`
    SELECT sm.id, sm.created_at, sm.movement_type, sm.quantity, sm.reason,
           t.name AS tenant_name, p.name AS product_name, p.variant, u.name AS user_name
    FROM stock_movements sm
    JOIN tenants t ON sm.tenant_id = t.id
    JOIN products p ON sm.product_id = p.id
    JOIN users u ON sm.user_id = u.id
    WHERE sm.movement_type IN ('initial', 'in') AND ${smWhere}
    ORDER BY sm.created_at DESC, sm.id DESC
    LIMIT 150
  `).all(...smFilterParams);

  const stockOutLogs = db.prepare(`
    SELECT sm.id, sm.created_at, sm.quantity, sm.reason,
           t.name AS tenant_name, p.name AS product_name, p.variant, u.name AS user_name
    FROM stock_movements sm
    JOIN tenants t ON sm.tenant_id = t.id
    JOIN products p ON sm.product_id = p.id
    JOIN users u ON sm.user_id = u.id
    WHERE sm.movement_type = 'adjustment_out' AND ${smWhere}
    ORDER BY sm.created_at DESC, sm.id DESC
    LIMIT 150
  `).all(...smFilterParams);

  res.json({
    quota: getQuotaSummary(req.user.id),
    summary: { ...summary, avg_transaction_value: avgTrx },
    tenant_rows: tenantRows,
    daily_trend: dailyTrend,
    monthly_trend: monthlyTrend,
    top_products: topProducts,
    payment_breakdown: paymentBreakdown,
    stock_report: stockReport,
    stock_in_logs: stockInLogs,
    stock_out_logs: stockOutLogs,
    void_refund_list: voidRefundList,
    shift_variances: shiftVariances,
  });
});

// --- TRANSACTIONS & VOID/REFUND APPROVAL ---
router.get('/transactions', (req, res) => {
  const { whereSql, params } = buildTrxFilter(req.query, req.user.id);
  const rows = db.prepare(`
    SELECT tr.*, t.name AS tenant_name, u.name AS kasir_name
    FROM transactions tr
    JOIN tenants t ON tr.tenant_id = t.id
    JOIN users u ON tr.user_id = u.id
    WHERE ${whereSql}
    ORDER BY tr.created_at DESC, tr.id DESC
    LIMIT 200
  `).all(...params);

  const itemsStmt = db.prepare(`SELECT * FROM transaction_items WHERE transaction_id = ?`);
  const enriched = rows.map(r => ({ ...r, items: itemsStmt.all(r.id) }));
  res.json(enriched);
});

router.post('/transactions/:id/void-refund', (req, res) => {
  const trxId = Number(req.params.id);
  const { action, reason } = req.body; // 'VOID' | 'REFUND' | 'REJECT_VOID'
  if (!['VOID', 'REFUND', 'REJECT_VOID'].includes(action)) {
    return res.status(400).json({ error: 'Aksi tidak valid' });
  }

  const trx = db.prepare(`
    SELECT tr.*, t.admin_user_id
    FROM transactions tr
    JOIN tenants t ON tr.tenant_id = t.id
    WHERE tr.id = ? AND t.admin_user_id = ?
  `).get(trxId, req.user.id);

  if (!trx) return res.status(404).json({ error: 'Transaksi tidak ditemukan' });
  if (['VOID', 'REFUND'].includes(trx.status)) {
    return res.status(400).json({ error: `Transaksi sudah berstatus ${trx.status}` });
  }

  if (action === 'REJECT_VOID') {
    db.prepare(`UPDATE transactions SET status = 'PAID', void_reason = NULL WHERE id = ?`).run(trxId);
    logAudit(req.user.id, 'REJECT_VOID_REQUEST', 'transactions', trxId, { trx_number: trx.trx_number });
    return res.json({ message: 'Permintaan void ditolak, transaksi tetap PAID' });
  }

  const items = db.prepare(`SELECT * FROM transaction_items WHERE transaction_id = ?`).all(trxId);
  db.exec('BEGIN');
  try {
    db.prepare(`
      UPDATE transactions
      SET status = ?, void_reason = ?, approved_by = ?
      WHERE id = ?
    `).run(action, reason || trx.void_reason || `${action} oleh Admin User`, req.user.id, trxId);

    for (const item of items) {
      db.prepare(`
        INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason)
        VALUES (?, ?, ?, ?, 'void_return', ?, ?)
      `).run(trx.shift_id, trx.tenant_id, item.product_id, req.user.id, item.qty, `Pengembalian stok ${action} ${trx.trx_number}`);
    }

    logAudit(req.user.id, `APPROVE_${action}`, 'transactions', trxId, {
      trx_number: trx.trx_number,
      amount: trx.total_amount,
      reason: reason || trx.void_reason,
    });

    db.exec('COMMIT');
    res.json({ message: `Transaksi ${trx.trx_number} berhasil di-${action} dan stok dikembalikan` });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

// --- SHIFT CORRECTION AFTER CLOSE ---
router.post('/shifts/:id/correct', (req, res) => {
  const shiftId = Number(req.params.id);
  const { closing_cash_physical, reason, stock_corrections } = req.body;
  if (!reason || !reason.trim()) {
    return res.status(400).json({ error: 'Alasan koreksi wajib diisi untuk riwayat audit' });
  }

  const shift = db.prepare(`
    SELECT s.*, t.admin_user_id
    FROM shifts s
    JOIN tenants t ON s.tenant_id = t.id
    WHERE s.id = ? AND t.admin_user_id = ?
  `).get(shiftId, req.user.id);

  if (!shift) return res.status(404).json({ error: 'Shift tidak ditemukan' });
  if (shift.status !== 'closed') {
    return res.status(400).json({ error: 'Koreksi admin hanya dilakukan untuk shift yang sudah ditutup' });
  }

  db.exec('BEGIN');
  try {
    if (closing_cash_physical !== undefined && closing_cash_physical !== null && closing_cash_physical !== '') {
      const newPhysical = Number(closing_cash_physical);
      const newVariance = newPhysical - (shift.expected_cash || 0);
      db.prepare(`
        UPDATE shifts SET closing_cash_physical = ?, cash_variance = ?, notes = ?
        WHERE id = ?
      `).run(newPhysical, newVariance, `Dikoreksi admin: ${reason.trim()}`, shiftId);
    }

    if (Array.isArray(stock_corrections)) {
      for (const sc of stock_corrections) {
        const qtyDiff = Number(sc.quantity);
        if (sc.product_id && Number.isFinite(qtyDiff) && qtyDiff !== 0) {
          db.prepare(`
            INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason)
            VALUES (?, ?, ?, ?, 'admin_correction', ?, ?)
          `).run(shiftId, shift.tenant_id, Number(sc.product_id), req.user.id, qtyDiff, `Koreksi admin: ${reason.trim()}`);
        }
      }
    }

    logAudit(req.user.id, 'CORRECT_CLOSED_SHIFT', 'shifts', shiftId, {
      closing_cash_physical,
      stock_corrections,
      reason: reason.trim(),
    });

    db.exec('COMMIT');
    res.json({ message: 'Koreksi shift berhasil disimpan dan tercatat di audit log' });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

// --- EXPORT CSV ---
router.get('/export-csv', (req, res) => {
  const { whereSql, params } = buildTrxFilter(req.query, req.user.id);
  const rows = db.prepare(`
    SELECT tr.trx_number, tr.created_at, t.name AS tenant_name, u.name AS kasir_name,
           tr.payment_method, tr.status, tr.total_amount
    FROM transactions tr
    JOIN tenants t ON tr.tenant_id = t.id
    JOIN users u ON tr.user_id = u.id
    WHERE ${whereSql}
    ORDER BY tr.created_at DESC
  `).all(...params);

  const header = 'No Transaksi,Tanggal,Tenant,Kasir,Metode Pembayaran,Status,Total (Rp)\n';
  const body = rows.map(r =>
    `"${r.trx_number}","${r.created_at}","${r.tenant_name}","${r.kasir_name}","${r.payment_method}","${r.status}",${r.total_amount}`
  ).join('\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="laporan-revenue-brownies-pos.csv"');
  res.send('\uFEFF' + header + body);
});

// --- EXPORT MULTI-SHEET XLSX ---
router.get('/export-xlsx', (req, res) => {
  const scope = req.query.scope || 'all'; // 'all' | 'sales' | 'stock_shift' | 'audit'
  const { whereSql, params } = buildTrxFilter(req.query, req.user.id);

  const wb = XLSX.utils.book_new();
  const appendSheet = (name, rows) => {
    const safeRows = rows.length > 0 ? rows : [{ Info: 'Tidak ada data untuk filter ini' }];
    const ws = XLSX.utils.json_to_sheet(safeRows);
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  };

  if (scope === 'all' || scope === 'sales') {
    // 1. Ringkasan Eksekutif & Metode Pembayaran
    const kpi = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN tr.status = 'PAID' THEN tr.total_amount ELSE 0 END), 0) AS total_revenue,
        COUNT(CASE WHEN tr.status = 'PAID' THEN 1 END) AS total_trx,
        COALESCE(SUM(CASE WHEN tr.status IN ('VOID', 'REFUND') THEN tr.total_amount ELSE 0 END), 0) AS total_void_refund
      FROM transactions tr
      JOIN tenants t ON tr.tenant_id = t.id
      WHERE ${whereSql}
    `).get(...params);

    const paymentRows = db.prepare(`
      SELECT tr.payment_method AS Metode,
             COUNT(*) AS Jumlah_Transaksi,
             COALESCE(SUM(tr.total_amount), 0) AS Total_Rp
      FROM transactions tr
      JOIN tenants t ON tr.tenant_id = t.id
      WHERE tr.status = 'PAID' AND ${whereSql}
      GROUP BY tr.payment_method
      ORDER BY Total_Rp DESC
    `).all(...params);

    const summaryRows = [
      { Keterangan: 'Periode Mulai', Nilai: req.query.start_date || 'Semua' },
      { Keterangan: 'Periode Akhir', Nilai: req.query.end_date || 'Semua' },
      { Keterangan: 'Total Revenue (PAID)', Nilai: kpi.total_revenue },
      { Keterangan: 'Jumlah Transaksi (PAID)', Nilai: kpi.total_trx },
      { Keterangan: 'Rata-rata Nilai Transaksi', Nilai: kpi.total_trx > 0 ? Math.round(kpi.total_revenue / kpi.total_trx) : 0 },
      { Keterangan: 'Total Void / Refund', Nilai: kpi.total_void_refund },
      { Keterangan: '--- Breakdown Metode Pembayaran ---', Nilai: '' },
      ...paymentRows.map(p => ({ Keterangan: `${p.Metode} (${p.Jumlah_Transaksi} trx)`, Nilai: p.Total_Rp })),
    ];
    appendSheet('Ringkasan', summaryRows);

    // 2. Revenue per Tenant
    const tenantRows = db.prepare(`
      SELECT
        t.name AS Tenant,
        t.location AS Lokasi,
        COALESCE((SELECT GROUP_CONCAT(u.name, ', ') FROM users u WHERE u.tenant_id = t.id AND u.role = 'kasir' AND u.is_active = 1), '-') AS Kasir_Aktif,
        COALESCE(SUM(CASE WHEN tr.status = 'PAID' THEN tr.total_amount ELSE 0 END), 0) AS Revenue_Rp,
        COUNT(CASE WHEN tr.status = 'PAID' THEN 1 END) AS Jumlah_Trx,
        COALESCE(SUM(CASE WHEN tr.status = 'PAID' THEN (SELECT SUM(ti.qty) FROM transaction_items ti WHERE ti.transaction_id = tr.id) ELSE 0 END), 0) AS Box_Terjual,
        t.daily_target AS Target_Harian_Rp
      FROM tenants t
      LEFT JOIN transactions tr ON tr.tenant_id = t.id
        ${req.query.start_date ? 'AND date(tr.created_at) >= date(?)' : ''}
        ${req.query.end_date ? 'AND date(tr.created_at) <= date(?)' : ''}
        ${req.query.user_id ? 'AND tr.user_id = ?' : ''}
        ${req.query.payment_method ? 'AND tr.payment_method = ?' : ''}
      WHERE t.admin_user_id = ?
        ${req.query.tenant_id ? 'AND t.id = ?' : ''}
      GROUP BY t.id
      ORDER BY Revenue_Rp DESC
    `).all(
      ...[
        ...(req.query.start_date ? [req.query.start_date] : []),
        ...(req.query.end_date ? [req.query.end_date] : []),
        ...(req.query.user_id ? [Number(req.query.user_id)] : []),
        ...(req.query.payment_method ? [req.query.payment_method] : []),
        req.user.id,
        ...(req.query.tenant_id ? [Number(req.query.tenant_id)] : []),
      ]
    ).map(r => ({
      ...r,
      Rata_Rata_Trx_Rp: r.Jumlah_Trx > 0 ? Math.round(r.Revenue_Rp / r.Jumlah_Trx) : 0,
      Pencapaian_Target_Persen: r.Target_Harian_Rp > 0 ? Math.round((r.Revenue_Rp / r.Target_Harian_Rp) * 100) : 0,
    }));
    appendSheet('Revenue Tenant', tenantRows);

    // 3. Detail Item Transaksi
    const itemRows = db.prepare(`
      SELECT
        tr.trx_number AS No_Transaksi,
        tr.created_at AS Tanggal,
        t.name AS Tenant,
        u.name AS Kasir,
        ti.product_name AS Produk,
        ti.variant AS Varian,
        ti.qty AS Qty_Box,
        ti.unit_price AS Harga_Satuan_Rp,
        CASE WHEN ti.price_source = 'tenant_specific' THEN 'Khusus Tenant' ELSE 'Global' END AS Sumber_Harga,
        ti.subtotal AS Subtotal_Rp,
        tr.payment_method AS Metode_Bayar,
        tr.status AS Status,
        COALESCE(tr.void_reason, '') AS Alasan_Void_Refund
      FROM transaction_items ti
      JOIN transactions tr ON ti.transaction_id = tr.id
      JOIN tenants t ON tr.tenant_id = t.id
      JOIN users u ON tr.user_id = u.id
      WHERE ${whereSql}
      ORDER BY tr.created_at DESC, tr.id DESC
    `).all(...params);
    appendSheet('Detail Item', itemRows);
  }

  if (scope === 'all' || scope === 'stock_shift') {
    // 4. Laporan Stok & Selisih
    const hasDateOrUser = Boolean(req.query.start_date || req.query.end_date || req.query.user_id);
    const sConds = [`t.admin_user_id = ?`, `p.admin_user_id = ?`, `p.is_active = 1`];
    const sParams = [req.user.id, req.user.id];
    if (!hasDateOrUser) {
      sConds.push(`s.id = (SELECT s2.id FROM shifts s2 WHERE s2.tenant_id = t.id ORDER BY s2.id DESC LIMIT 1)`);
    }
    if (req.query.start_date) { sConds.push(`date(s.opened_at) >= date(?)`); sParams.push(req.query.start_date); }
    if (req.query.end_date) { sConds.push(`date(s.opened_at) <= date(?)`); sParams.push(req.query.end_date); }
    if (req.query.tenant_id) { sConds.push(`t.id = ?`); sParams.push(Number(req.query.tenant_id)); }
    if (req.query.user_id) { sConds.push(`s.user_id = ?`); sParams.push(Number(req.query.user_id)); }
    if (req.query.product_id) { sConds.push(`p.id = ?`); sParams.push(Number(req.query.product_id)); }

    const stockRows = db.prepare(`
      SELECT
        t.name AS Tenant,
        p.name AS Produk,
        s.id AS Shift_ID,
        s.opened_at AS Waktu_Shift,
        u.name AS Kasir,
        s.status AS Status_Shift,
        COALESCE(SUM(CASE WHEN sm.movement_type = 'initial' THEN sm.quantity ELSE 0 END), 0) AS Stok_Awal,
        COALESCE(SUM(CASE WHEN sm.movement_type = 'in' THEN sm.quantity ELSE 0 END), 0) AS Stok_Masuk,
        COALESCE(SUM(CASE WHEN sm.movement_type = 'sale' THEN sm.quantity ELSE 0 END), 0) AS Terjual,
        COALESCE(SUM(CASE WHEN sm.movement_type = 'adjustment_out' THEN sm.quantity ELSE 0 END), 0) AS Rusak_Expired,
        COALESCE(SUM(CASE WHEN sm.movement_type = 'void_return' THEN sm.quantity ELSE 0 END), 0) AS Retur_Void,
        COALESCE(SUM(CASE WHEN sm.movement_type = 'admin_correction' THEN sm.quantity ELSE 0 END), 0) AS Koreksi_Admin,
        MAX(CASE WHEN sm.movement_type = 'closing_physical' THEN sm.quantity END) AS Fisik_Akhir
      FROM tenants t
      JOIN shifts s ON s.tenant_id = t.id
      JOIN users u ON s.user_id = u.id
      CROSS JOIN products p
      LEFT JOIN stock_movements sm ON sm.shift_id = s.id AND sm.product_id = p.id
      WHERE ${sConds.join(' AND ')}
      GROUP BY s.id, p.id
      ORDER BY s.opened_at DESC, t.id ASC, p.id ASC
    `).all(...sParams).map(r => {
      const sisaSistem = r.Stok_Awal + r.Stok_Masuk + r.Retur_Void + r.Koreksi_Admin - r.Terjual - r.Rusak_Expired;
      return {
        ...r,
        Sisa_Sistem: sisaSistem,
        Selisih_Stok: r.Fisik_Akhir !== null && r.Fisik_Akhir !== undefined ? r.Fisik_Akhir - sisaSistem : null,
      };
    });
    appendSheet('Stok & Selisih', stockRows);

    // 5. Rekonsiliasi Kas & Shift
    const shiftRows = db.prepare(`
      SELECT
        s.id AS Shift_ID,
        t.name AS Tenant,
        u.name AS Kasir,
        s.status AS Status,
        s.opened_at AS Waktu_Buka,
        COALESCE(s.closed_at, '-') AS Waktu_Tutup,
        s.opening_cash AS Kas_Awal_Rp,
        s.expected_cash AS Kas_Sistem_Rp,
        s.closing_cash_physical AS Kas_Fisik_Rp,
        s.cash_variance AS Selisih_Kas_Rp,
        COALESCE(s.notes, '') AS Catatan_Koreksi
      FROM shifts s
      JOIN tenants t ON s.tenant_id = t.id
      JOIN users u ON s.user_id = u.id
      WHERE t.admin_user_id = ?
        ${req.query.tenant_id ? 'AND t.id = ?' : ''}
      ORDER BY s.opened_at DESC
    `).all(...[req.user.id, ...(req.query.tenant_id ? [Number(req.query.tenant_id)] : [])]);
    appendSheet('Rekonsiliasi Shift', shiftRows);

    // 5b. Barang Masuk & Rusak/Retur
    const smConds = [`t.admin_user_id = ?`];
    const smParams = [req.user.id];
    if (req.query.start_date) { smConds.push(`date(sm.created_at) >= date(?)`); smParams.push(req.query.start_date); }
    if (req.query.end_date) { smConds.push(`date(sm.created_at) <= date(?)`); smParams.push(req.query.end_date); }
    if (req.query.tenant_id) { smConds.push(`sm.tenant_id = ?`); smParams.push(Number(req.query.tenant_id)); }
    if (req.query.user_id) { smConds.push(`sm.user_id = ?`); smParams.push(Number(req.query.user_id)); }
    if (req.query.product_id) { smConds.push(`sm.product_id = ?`); smParams.push(Number(req.query.product_id)); }
    const smW = smConds.join(' AND ');

    const inLogs = db.prepare(`
      SELECT sm.created_at AS Waktu, t.name AS Tenant, p.name AS Produk,
             CASE WHEN sm.movement_type = 'initial' THEN 'Stok Awal' ELSE 'Stok Masuk' END AS Jenis,
             sm.quantity AS Qty_Box, COALESCE(sm.reason, '-') AS Keterangan, u.name AS Oleh
      FROM stock_movements sm
      JOIN tenants t ON sm.tenant_id = t.id
      JOIN products p ON sm.product_id = p.id
      JOIN users u ON sm.user_id = u.id
      WHERE sm.movement_type IN ('initial', 'in') AND ${smW}
      ORDER BY sm.created_at DESC
    `).all(...smParams);
    appendSheet('Barang Masuk', inLogs);

    const outLogs = db.prepare(`
      SELECT sm.created_at AS Waktu, t.name AS Tenant, p.name AS Produk,
             sm.quantity AS Qty_Box, COALESCE(sm.reason, '-') AS Alasan, u.name AS Oleh
      FROM stock_movements sm
      JOIN tenants t ON sm.tenant_id = t.id
      JOIN products p ON sm.product_id = p.id
      JOIN users u ON sm.user_id = u.id
      WHERE sm.movement_type = 'adjustment_out' AND ${smW}
      ORDER BY sm.created_at DESC
    `).all(...smParams);
    appendSheet('Rusak & Retur', outLogs);
  }

  if (scope === 'all' || scope === 'audit') {
    // 6. Riwayat Harga & Audit Log
    const priceRows = db.prepare(`
      SELECT ph.changed_at AS Waktu, p.name AS Produk, COALESCE(t.name, 'Global') AS Cakupan,
             ph.old_price AS Harga_Lama, ph.new_price AS Harga_Baru, ph.price_type AS Tipe, u.name AS Diubah_Oleh
      FROM price_history ph
      JOIN products p ON ph.product_id = p.id
      LEFT JOIN tenants t ON ph.tenant_id = t.id
      JOIN users u ON ph.changed_by = u.id
      WHERE p.admin_user_id = ?
      ORDER BY ph.changed_at DESC
    `).all(req.user.id);
    appendSheet('Riwayat Harga', priceRows);

    const auditRows = db.prepare(`
      SELECT a.created_at AS Waktu, u.name AS Aktor, u.role AS Peran, a.action AS Aksi, a.details AS Detail
      FROM audit_logs a
      JOIN users u ON a.user_id = u.id
      WHERE u.id = ? OR u.admin_user_id = ?
      ORDER BY a.created_at DESC
      LIMIT 200
    `).all(req.user.id, req.user.id);
    appendSheet('Audit Log', auditRows);
  }

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const dateTag = req.query.start_date && req.query.end_date
    ? `${req.query.start_date}_sd_${req.query.end_date}`
    : new Date().toISOString().slice(0, 10);
  const fileName = `Laporan-POS-Brownies_${scope}_${dateTag}.xlsx`;

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(buf);
});

router.get('/audit-logs', (req, res) => {
  const logs = db.prepare(`
    SELECT a.*, u.name AS user_name, u.role AS user_role
    FROM audit_logs a
    JOIN users u ON a.user_id = u.id
    WHERE u.id = ? OR u.admin_user_id = ?
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT 100
  `).all(req.user.id, req.user.id);
  res.json(logs);
});

// --- PENGELOLAAN OUTLET INDUK ---
router.get('/parent-outlets', (req, res) => {
  const rows = db.prepare(`
    SELECT po.*,
           (SELECT COUNT(*) FROM showcase_partners sp WHERE sp.parent_outlet_id = po.id AND sp.status = 'aktif') AS partner_count
    FROM parent_outlets po
    WHERE po.admin_user_id = ?
    ORDER BY po.id ASC
  `).all(req.user.id);
  res.json(rows);
});

router.post('/parent-outlets', (req, res) => {
  const { code, name, location, pic_name, phone } = req.body;
  if (!code || !name || !location) {
    return res.status(400).json({ error: 'Kode, nama, dan lokasi Outlet Induk wajib diisi' });
  }
  const info = db.prepare(`
    INSERT INTO parent_outlets (admin_user_id, code, name, location, pic_name, phone, is_active)
    VALUES (?, ?, ?, ?, ?, ?, 1)
  `).run(req.user.id, code.trim().toUpperCase(), name.trim(), location.trim(), pic_name || '', phone || '');

  logAudit(req.user.id, 'CREATE_PARENT_OUTLET', 'parent_outlets', Number(info.lastInsertRowid), { code, name });
  res.status(201).json({ id: Number(info.lastInsertRowid), message: 'Outlet Induk berhasil ditambahkan' });
});

router.put('/parent-outlets/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM parent_outlets WHERE id = ? AND admin_user_id = ?`).get(id, req.user.id);
  if (!existing) return res.status(404).json({ error: 'Outlet Induk tidak ditemukan' });

  const { code, name, location, pic_name, phone, is_active } = req.body;
  db.prepare(`
    UPDATE parent_outlets SET code = ?, name = ?, location = ?, pic_name = ?, phone = ?, is_active = ?
    WHERE id = ? AND admin_user_id = ?
  `).run(
    code !== undefined ? code.trim().toUpperCase() : existing.code,
    name !== undefined ? name.trim() : existing.name,
    location !== undefined ? location.trim() : existing.location,
    pic_name !== undefined ? pic_name : existing.pic_name,
    phone !== undefined ? phone : existing.phone,
    is_active !== undefined ? (is_active ? 1 : 0) : existing.is_active,
    id,
    req.user.id
  );
  logAudit(req.user.id, 'UPDATE_PARENT_OUTLET', 'parent_outlets', id, { name, is_active });
  res.json({ message: 'Outlet Induk berhasil diperbarui' });
});

// --- MANAJEMEN MITRA SHOWCASE ---
router.get('/partners', (req, res) => {
  const rows = db.prepare(`
    SELECT sp.*, t.name AS tenant_name, t.location AS tenant_location, po.name AS parent_outlet_name, po.code AS parent_outlet_code
    FROM showcase_partners sp
    JOIN tenants t ON sp.tenant_id = t.id
    LEFT JOIN parent_outlets po ON sp.parent_outlet_id = po.id
    WHERE sp.admin_user_id = ?
    ORDER BY sp.id ASC
  `).all(req.user.id);
  res.json(rows);
});

router.post('/partners', (req, res) => {
  const { tenant_id, parent_outlet_id, partner_code, pic_name, phone, commission_pct } = req.body;
  if (!tenant_id || !partner_code) {
    return res.status(400).json({ error: 'Tenant dan kode mitra wajib diisi' });
  }
  const existing = db.prepare(`SELECT id FROM showcase_partners WHERE tenant_id = ?`).get(Number(tenant_id));
  if (existing) {
    return res.status(400).json({ error: 'Tenant ini sudah terdaftar sebagai Mitra Showcase' });
  }
  const info = db.prepare(`
    INSERT INTO showcase_partners (admin_user_id, tenant_id, parent_outlet_id, partner_code, pic_name, phone, commission_pct, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'aktif')
  `).run(req.user.id, Number(tenant_id), parent_outlet_id ? Number(parent_outlet_id) : null, partner_code.trim().toUpperCase(), pic_name || '', phone || '', Number(commission_pct) || 0);

  logAudit(req.user.id, 'CREATE_PARTNER', 'showcase_partners', Number(info.lastInsertRowid), { partner_code, tenant_id });
  res.status(201).json({ id: Number(info.lastInsertRowid), message: 'Mitra Showcase berhasil ditambahkan' });
});

router.put('/partners/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM showcase_partners WHERE id = ? AND admin_user_id = ?`).get(id, req.user.id);
  if (!existing) return res.status(404).json({ error: 'Mitra tidak ditemukan' });

  const { parent_outlet_id, partner_code, pic_name, phone, commission_pct, status } = req.body;
  db.prepare(`
    UPDATE showcase_partners
    SET parent_outlet_id = ?, partner_code = ?, pic_name = ?, phone = ?, commission_pct = ?, status = ?
    WHERE id = ? AND admin_user_id = ?
  `).run(
    parent_outlet_id !== undefined ? (parent_outlet_id ? Number(parent_outlet_id) : null) : existing.parent_outlet_id,
    partner_code !== undefined ? partner_code.trim().toUpperCase() : existing.partner_code,
    pic_name !== undefined ? pic_name : existing.pic_name,
    phone !== undefined ? phone : existing.phone,
    commission_pct !== undefined ? Number(commission_pct) : existing.commission_pct,
    status !== undefined ? status : existing.status,
    id,
    req.user.id
  );
  logAudit(req.user.id, 'UPDATE_PARTNER', 'showcase_partners', id, { partner_code, commission_pct, status });
  res.json({ message: 'Data Mitra Showcase diperbarui' });
});

// --- RETUR & KONSINYASI ---
router.get('/consignments', (req, res) => {
  const rows = db.prepare(`
    SELECT c.*, po.name AS parent_outlet_name, t.name AS tenant_name, p.name AS product_name, p.variant
    FROM consignments c
    JOIN parent_outlets po ON c.parent_outlet_id = po.id
    JOIN tenants t ON c.tenant_id = t.id
    JOIN products p ON c.product_id = p.id
    WHERE c.admin_user_id = ?
    ORDER BY c.created_at DESC, c.id DESC
    LIMIT 100
  `).all(req.user.id);
  res.json(rows);
});

router.post('/consignments', (req, res) => {
  const { parent_outlet_id, tenant_id, product_id, qty_sent, notes } = req.body;
  const qty = Number(qty_sent);
  if (!parent_outlet_id || !tenant_id || !product_id || !Number.isInteger(qty) || qty <= 0) {
    return res.status(400).json({ error: 'Outlet Induk, Tenant, Produk, dan Qty kirim (> 0) wajib diisi' });
  }
  const prod = db.prepare(`SELECT id, name, global_price FROM products WHERE id = ? AND admin_user_id = ?`).get(Number(product_id), req.user.id);
  if (!prod) return res.status(404).json({ error: 'Produk tidak ditemukan' });

  const tp = db.prepare(`SELECT price FROM tenant_prices WHERE tenant_id = ? AND product_id = ?`).get(Number(tenant_id), prod.id);
  const unitPrice = tp ? tp.price : prod.global_price;
  const num = `KNS-${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 12)}-${Math.floor(10 + Math.random() * 90)}`;

  db.exec('BEGIN');
  try {
    const info = db.prepare(`
      INSERT INTO consignments (consignment_number, admin_user_id, parent_outlet_id, tenant_id, product_id, qty_sent, qty_returned, unit_price, notes, status, created_by)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 'Dikirim', ?)
    `).run(num, req.user.id, Number(parent_outlet_id), Number(tenant_id), prod.id, qty, unitPrice, notes || '', req.user.id);

    // Jika tenant sedang ada shift buka, otomatis catat stok masuk
    const openShift = db.prepare(`SELECT id FROM shifts WHERE tenant_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`).get(Number(tenant_id));
    if (openShift) {
      db.prepare(`
        INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason)
        VALUES (?, ?, ?, ?, 'in', ?, ?)
      `).run(openShift.id, Number(tenant_id), prod.id, req.user.id, qty, `Konsinyasi ${num}`);
    }

    logAudit(req.user.id, 'CREATE_CONSIGNMENT', 'consignments', Number(info.lastInsertRowid), { num, tenant_id, product_id: prod.id, qty });
    db.exec('COMMIT');
    res.status(201).json({ id: Number(info.lastInsertRowid), message: `Konsinyasi ${num} (${qty} box) berhasil dikirim` });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

router.get('/consignment-returns', (req, res) => {
  const rows = db.prepare(`
    SELECT cr.*, t.name AS tenant_name, p.name AS product_name, u.name AS kasir_name, c.consignment_number
    FROM consignment_returns cr
    JOIN tenants t ON cr.tenant_id = t.id
    JOIN products p ON cr.product_id = p.id
    JOIN users u ON cr.created_by = u.id
    LEFT JOIN consignments c ON cr.consignment_id = c.id
    WHERE t.admin_user_id = ?
    ORDER BY cr.created_at DESC, cr.id DESC
    LIMIT 100
  `).all(req.user.id);
  res.json(rows);
});

router.post('/consignment-returns/:id/verify', (req, res) => {
  const id = Number(req.params.id);
  const { status } = req.body; // 'Diterima' | 'Ditolak'
  if (!['Diterima', 'Ditolak'].includes(status)) {
    return res.status(400).json({ error: 'Status verifikasi retur tidak valid' });
  }

  const row = db.prepare(`
    SELECT cr.*, t.admin_user_id
    FROM consignment_returns cr
    JOIN tenants t ON cr.tenant_id = t.id
    WHERE cr.id = ? AND t.admin_user_id = ?
  `).get(id, req.user.id);
  if (!row) return res.status(404).json({ error: 'Data retur tidak ditemukan' });
  if (row.status !== 'Menunggu Verifikasi') {
    return res.status(400).json({ error: `Retur sudah berstatus ${row.status}` });
  }

  db.exec('BEGIN');
  try {
    db.prepare(`
      UPDATE consignment_returns SET status = ?, verified_by = ?, verified_at = datetime('now', 'localtime') WHERE id = ?
    `).run(status, req.user.id, id);

    if (status === 'Diterima' && row.consignment_id) {
      db.prepare(`
        UPDATE consignments
        SET qty_returned = qty_returned + ?,
            status = CASE WHEN qty_returned + ? >= qty_sent THEN 'Selesai' ELSE 'Sebagian Retur' END
        WHERE id = ?
      `).run(row.qty_returned, row.qty_returned, row.consignment_id);
    }

    logAudit(req.user.id, 'VERIFY_CONSIGNMENT_RETURN', 'consignment_returns', id, { status, qty_returned: row.qty_returned });
    db.exec('COMMIT');
    res.json({ message: `Retur konsinyasi ${row.return_number} ditandai ${status}` });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

module.exports = router;
