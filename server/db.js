const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const bcrypt = require('bcryptjs');

const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'brownies_pos.db');
const db = new DatabaseSync(dbPath);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin_sistem', 'admin_user', 'kasir')),
      admin_user_id INTEGER REFERENCES users(id),
      tenant_id INTEGER REFERENCES tenants(id),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS tenants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_user_id INTEGER NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      location TEXT NOT NULL,
      daily_target INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_user_id INTEGER NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      variant TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT 'box',
      global_price INTEGER NOT NULL,
      image_color TEXT NOT NULL DEFAULT '#5c3317',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS tenant_prices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      price INTEGER NOT NULL,
      updated_by INTEGER NOT NULL REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(tenant_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS price_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id),
      tenant_id INTEGER REFERENCES tenants(id),
      old_price INTEGER,
      new_price INTEGER,
      price_type TEXT NOT NULL CHECK(price_type IN ('global', 'tenant_specific', 'tenant_removed')),
      changed_by INTEGER NOT NULL REFERENCES users(id),
      changed_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL CHECK(status IN ('open', 'closed')) DEFAULT 'open',
      opening_cash INTEGER NOT NULL DEFAULT 0,
      closing_cash_physical INTEGER,
      expected_cash INTEGER,
      cash_variance INTEGER,
      opened_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      closed_at TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shift_id INTEGER NOT NULL REFERENCES shifts(id),
      tenant_id INTEGER NOT NULL REFERENCES tenants(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      movement_type TEXT NOT NULL CHECK(movement_type IN ('initial', 'in', 'adjustment_out', 'sale', 'void_return', 'closing_physical', 'admin_correction')),
      quantity INTEGER NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trx_number TEXT NOT NULL UNIQUE,
      shift_id INTEGER NOT NULL REFERENCES shifts(id),
      tenant_id INTEGER NOT NULL REFERENCES tenants(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      total_amount INTEGER NOT NULL,
      payment_method TEXT NOT NULL CHECK(payment_method IN ('Tunai', 'QRIS', 'Transfer', 'Debit/E-Wallet')),
      status TEXT NOT NULL CHECK(status IN ('PAID', 'VOID_PENDING', 'VOID', 'REFUND')) DEFAULT 'PAID',
      void_reason TEXT,
      approved_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS transaction_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      variant TEXT NOT NULL,
      qty INTEGER NOT NULL,
      unit_price INTEGER NOT NULL,
      price_source TEXT NOT NULL CHECK(price_source IN ('global', 'tenant_specific')),
      subtotal INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      method TEXT NOT NULL,
      amount INTEGER NOT NULL,
      cash_received INTEGER,
      change_amount INTEGER DEFAULT 0,
      paid_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_by INTEGER REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS user_quotas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
      total_quota INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS user_addition_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_user_id INTEGER NOT NULL REFERENCES users(id),
      tenant_id INTEGER NOT NULL REFERENCES tenants(id),
      requested_count INTEGER NOT NULL,
      candidate_names TEXT NOT NULL,
      candidate_emails TEXT NOT NULL,
      unit_price_locked INTEGER NOT NULL,
      total_budget INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('Menunggu Persetujuan', 'Menunggu Verifikasi Pembayaran', 'Disetujui', 'Ditolak', 'Kedaluwarsa')) DEFAULT 'Menunggu Persetujuan',
      rejection_reason TEXT,
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS billing_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL UNIQUE REFERENCES user_addition_requests(id) ON DELETE CASCADE,
      amount INTEGER NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'Transfer Bank',
      payment_proof TEXT,
      verification_status TEXT NOT NULL CHECK(verification_status IN ('Belum Bayar', 'Menunggu Verifikasi', 'Terverifikasi', 'Ditolak')) DEFAULT 'Belum Bayar',
      verified_by INTEGER REFERENCES users(id),
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS parent_outlets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_user_id INTEGER NOT NULL REFERENCES users(id),
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      location TEXT NOT NULL,
      pic_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS showcase_partners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_user_id INTEGER NOT NULL REFERENCES users(id),
      tenant_id INTEGER NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
      parent_outlet_id INTEGER REFERENCES parent_outlets(id),
      partner_code TEXT NOT NULL,
      pic_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      commission_pct REAL NOT NULL DEFAULT 10,
      status TEXT NOT NULL CHECK(status IN ('aktif', 'nonaktif')) DEFAULT 'aktif',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS consignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      consignment_number TEXT NOT NULL UNIQUE,
      admin_user_id INTEGER NOT NULL REFERENCES users(id),
      parent_outlet_id INTEGER NOT NULL REFERENCES parent_outlets(id),
      tenant_id INTEGER NOT NULL REFERENCES tenants(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      qty_sent INTEGER NOT NULL,
      qty_returned INTEGER NOT NULL DEFAULT 0,
      unit_price INTEGER NOT NULL,
      notes TEXT DEFAULT '',
      status TEXT NOT NULL CHECK(status IN ('Dikirim', 'Sebagian Retur', 'Selesai')) DEFAULT 'Dikirim',
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS consignment_returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_number TEXT NOT NULL UNIQUE,
      consignment_id INTEGER REFERENCES consignments(id),
      tenant_id INTEGER NOT NULL REFERENCES tenants(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      qty_returned INTEGER NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('Menunggu Verifikasi', 'Diterima', 'Ditolak')) DEFAULT 'Menunggu Verifikasi',
      created_by INTEGER NOT NULL REFERENCES users(id),
      verified_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      verified_at TEXT
    );
  `);
}

// Fix typo in transaction_items CHECK constraint if needed — notice 'price_type' vs 'price_source'
// Let's make sure the SQL above is valid!

function logAudit(userId, action, entityType, entityId, details) {
  db.prepare(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)`
  ).run(userId, action, entityType, entityId ?? null, typeof details === 'string' ? details : JSON.stringify(details));
}

function seedIfEmpty() {
  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (userCount > 0) return;

  const hash = bcrypt.hashSync('123456', 10);

  // 1. Admin Sistem
  const sysRes = db.prepare(
    `INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?, ?, ?, 'admin_sistem', 1)`
  ).run('Platform Owner', 'admin.sistem@brownies.id', hash);
  const sysId = Number(sysRes.lastInsertRowid);

  // 2. Admin User
  const adminRes = db.prepare(
    `INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?, ?, ?, 'admin_user', 1)`
  ).run('Schy (Admin Pusat)', 'schy.admin@brownies.id', hash);
  const adminId = Number(adminRes.lastInsertRowid);

  // 3. System Settings & Quota
  db.prepare(
    `INSERT INTO system_settings (key, value, updated_by) VALUES ('user_addition_price', '150000', ?)`
  ).run(sysId);

  db.prepare(
    `INSERT INTO user_quotas (admin_user_id, total_quota) VALUES (?, 4)`
  ).run(adminId);

  // 4. Tenants
  const t1 = Number(db.prepare(
    `INSERT INTO tenants (admin_user_id, name, location, daily_target, is_active) VALUES (?, ?, ?, ?, 1)`
  ).run(adminId, 'Outlet Kemang', 'Jakarta Selatan', 2500000).lastInsertRowid);

  const t2 = Number(db.prepare(
    `INSERT INTO tenants (admin_user_id, name, location, daily_target, is_active) VALUES (?, ?, ?, ?, 1)`
  ).run(adminId, 'Outlet Bandung Dago', 'Bandung', 2000000).lastInsertRowid);

  const t3 = Number(db.prepare(
    `INSERT INTO tenants (admin_user_id, name, location, daily_target, is_active) VALUES (?, ?, ?, ?, 1)`
  ).run(adminId, 'Outlet Surabaya', 'Surabaya', 1800000).lastInsertRowid);

  // 5. Kasir Users
  const k1 = Number(db.prepare(
    `INSERT INTO users (name, email, password_hash, role, admin_user_id, tenant_id, is_active) VALUES (?, ?, ?, 'kasir', ?, ?, 1)`
  ).run('Rina (Kasir Kemang)', 'kasir.kemang@brownies.id', hash, adminId, t1).lastInsertRowid);

  const k2 = Number(db.prepare(
    `INSERT INTO users (name, email, password_hash, role, admin_user_id, tenant_id, is_active) VALUES (?, ?, ?, 'kasir', ?, ?, 1)`
  ).run('Budi (Kasir Dago)', 'kasir.dago@brownies.id', hash, adminId, t2).lastInsertRowid);

  const k3 = Number(db.prepare(
    `INSERT INTO users (name, email, password_hash, role, admin_user_id, tenant_id, is_active) VALUES (?, ?, ?, 'kasir', ?, ?, 1)`
  ).run('Sari (Kasir Surabaya)', 'kasir.sby@brownies.id', hash, adminId, t3).lastInsertRowid);

  // 6. Products
  const p1 = Number(db.prepare(
    `INSERT INTO products (admin_user_id, name, variant, unit, global_price, image_color, is_active) VALUES (?, ?, ?, 'box', ?, ?, 1)`
  ).run(adminId, 'Brownies Original', 'Fudgy Classic 20x10', 55000, '#5c3317').lastInsertRowid);

  const p2 = Number(db.prepare(
    `INSERT INTO products (admin_user_id, name, variant, unit, global_price, image_color, is_active) VALUES (?, ?, ?, 'box', ?, ?, 1)`
  ).run(adminId, 'Brownies Keju', 'Cheddar Melt 20x10', 65000, '#d97706').lastInsertRowid);

  const p3 = Number(db.prepare(
    `INSERT INTO products (admin_user_id, name, variant, unit, global_price, image_color, is_active) VALUES (?, ?, ?, 'box', ?, ?, 1)`
  ).run(adminId, 'Brownies Cokelat', 'Double Dark Choco', 68000, '#3b1f0e').lastInsertRowid);

  const p4 = Number(db.prepare(
    `INSERT INTO products (admin_user_id, name, variant, unit, global_price, image_color, is_active) VALUES (?, ?, ?, 'box', ?, ?, 1)`
  ).run(adminId, 'Brownies Almond', 'Roasted Almond Slice', 72000, '#92400e').lastInsertRowid);

  const p5 = Number(db.prepare(
    `INSERT INTO products (admin_user_id, name, variant, unit, global_price, image_color, is_active) VALUES (?, ?, ?, 'box', ?, ?, 1)`
  ).run(adminId, 'Brownies Matcha', 'Kyoto Green Tea', 70000, '#15803d').lastInsertRowid);

  // 7. Tenant-specific prices for Outlet Bandung Dago
  db.prepare(
    `INSERT INTO tenant_prices (tenant_id, product_id, price, updated_by) VALUES (?, ?, ?, ?)`
  ).run(t2, p1, 50000, adminId);
  db.prepare(
    `INSERT INTO tenant_prices (tenant_id, product_id, price, updated_by) VALUES (?, ?, ?, ?)`
  ).run(t2, p2, 60000, adminId);

  db.prepare(
    `INSERT INTO price_history (product_id, tenant_id, old_price, new_price, price_type, changed_by) VALUES (?, ?, ?, ?, 'tenant_specific', ?)`
  ).run(p1, t2, 55000, 50000, adminId);
  db.prepare(
    `INSERT INTO price_history (product_id, tenant_id, old_price, new_price, price_type, changed_by) VALUES (?, ?, ?, ?, 'tenant_specific', ?)`
  ).run(p2, t2, 65000, 60000, adminId);

  // 8. Sample Open Shift for Bandung Dago (Budi) & Closed Shift for Surabaya (Sari)
  const todayStr = new Date().toISOString().slice(0, 10);
  const s2 = Number(db.prepare(
    `INSERT INTO shifts (tenant_id, user_id, status, opening_cash, opened_at) VALUES (?, ?, 'open', 500000, ?)`
  ).run(t2, k2, `${todayStr} 08:00:00`).lastInsertRowid);

  // Initial stock for Dago
  const dagoStocks = [
    [p1, 40], [p2, 30], [p3, 25], [p4, 20], [p5, 15]
  ];
  for (const [pid, qty] of dagoStocks) {
    db.prepare(
      `INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason, created_at) VALUES (?, ?, ?, ?, 'initial', ?, 'Stok awal buka shift', ?)`
    ).run(s2, t2, pid, k2, qty, `${todayStr} 08:05:00`);
  }

  // Sample Transactions for Dago
  const trx1 = Number(db.prepare(
    `INSERT INTO transactions (trx_number, shift_id, tenant_id, user_id, total_amount, payment_method, status, created_at) VALUES (?, ?, ?, ?, ?, 'QRIS', 'PAID', ?)`
  ).run(`TRX-${todayStr.replace(/-/g, '')}-001`, s2, t2, k2, 220000, `${todayStr} 09:15:00`).lastInsertRowid);
  db.prepare(`INSERT INTO transaction_items (transaction_id, product_id, product_name, variant, qty, unit_price, price_source, subtotal) VALUES (?, ?, 'Brownies Original', 'Fudgy Classic 20x10', 2, 50000, 'tenant_specific', 100000)`).run(trx1, p1);
  db.prepare(`INSERT INTO transaction_items (transaction_id, product_id, product_name, variant, qty, unit_price, price_source, subtotal) VALUES (?, ?, 'Brownies Keju', 'Cheddar Melt 20x10', 2, 60000, 'tenant_specific', 120000)`).run(trx1, p2);
  db.prepare(`INSERT INTO payments (transaction_id, method, amount, cash_received, change_amount, paid_at) VALUES (?, 'QRIS', 220000, NULL, 0, ?)`).run(trx1, `${todayStr} 09:15:00`);
  db.prepare(`INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason, created_at) VALUES (?, ?, ?, ?, 'sale', 2, 'Penjualan TRX-001', ?)`).run(s2, t2, p1, k2, `${todayStr} 09:15:00`);
  db.prepare(`INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason, created_at) VALUES (?, ?, ?, ?, 'sale', 2, 'Penjualan TRX-001', ?)`).run(s2, t2, p2, k2, `${todayStr} 09:15:00`);

  const trx2 = Number(db.prepare(
    `INSERT INTO transactions (trx_number, shift_id, tenant_id, user_id, total_amount, payment_method, status, created_at) VALUES (?, ?, ?, ?, ?, 'Tunai', 'PAID', ?)`
  ).run(`TRX-${todayStr.replace(/-/g, '')}-002`, s2, t2, k2, 208000, `${todayStr} 10:30:00`).lastInsertRowid);
  db.prepare(`INSERT INTO transaction_items (transaction_id, product_id, product_name, variant, qty, unit_price, price_source, subtotal) VALUES (?, ?, 'Brownies Cokelat', 'Double Dark Choco', 2, 68000, 'global', 136000)`).run(trx2, p3);
  db.prepare(`INSERT INTO transaction_items (transaction_id, product_id, product_name, variant, qty, unit_price, price_source, subtotal) VALUES (?, ?, 'Brownies Almond', 'Roasted Almond Slice', 1, 72000, 'global', 72000)`).run(trx2, p4);
  db.prepare(`INSERT INTO payments (transaction_id, method, amount, cash_received, change_amount, paid_at) VALUES (?, 'Tunai', 208000, 250000, 42000, ?)`).run(trx2, `${todayStr} 10:30:00`);
  db.prepare(`INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason, created_at) VALUES (?, ?, ?, ?, 'sale', 2, 'Penjualan TRX-002', ?)`).run(s2, t2, p3, k2, `${todayStr} 10:30:00`);
  db.prepare(`INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason, created_at) VALUES (?, ?, ?, ?, 'sale', 1, 'Penjualan TRX-002', ?)`).run(s2, t2, p4, k2, `${todayStr} 10:30:00`);

  // Closed shift for Surabaya today
  const s3 = Number(db.prepare(
    `INSERT INTO shifts (tenant_id, user_id, status, opening_cash, closing_cash_physical, expected_cash, cash_variance, opened_at, closed_at) VALUES (?, ?, 'closed', 300000, 625000, 625000, 0, ?, ?)`
  ).run(t3, k3, `${todayStr} 07:30:00`, `${todayStr} 15:00:00`).lastInsertRowid);

  for (const [pid, qty] of [[p1, 20], [p2, 20], [p3, 15], [p4, 10], [p5, 10]]) {
    db.prepare(
      `INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason, created_at) VALUES (?, ?, ?, ?, 'initial', ?, 'Stok awal buka shift', ?)`
    ).run(s3, t3, pid, k3, qty, `${todayStr} 07:35:00`);
  }

  const trx3 = Number(db.prepare(
    `INSERT INTO transactions (trx_number, shift_id, tenant_id, user_id, total_amount, payment_method, status, created_at) VALUES (?, ?, ?, ?, ?, 'Tunai', 'PAID', ?)`
  ).run(`TRX-${todayStr.replace(/-/g, '')}-003`, s3, t3, k3, 325000, `${todayStr} 11:20:00`).lastInsertRowid);
  db.prepare(`INSERT INTO transaction_items (transaction_id, product_id, product_name, variant, qty, unit_price, price_source, subtotal) VALUES (?, ?, 'Brownies Keju', 'Cheddar Melt 20x10', 5, 65000, 'global', 325000)`).run(trx3, p2);
  db.prepare(`INSERT INTO payments (transaction_id, method, amount, cash_received, change_amount, paid_at) VALUES (?, 'Tunai', 325000, 350000, 25000, ?)`).run(trx3, `${todayStr} 11:20:00`);
  db.prepare(`INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason, created_at) VALUES (?, ?, ?, ?, 'sale', 5, 'Penjualan TRX-003', ?)`).run(s3, t3, p2, k3, `${todayStr} 11:20:00`);

  const trx4 = Number(db.prepare(
    `INSERT INTO transactions (trx_number, shift_id, tenant_id, user_id, total_amount, payment_method, status, created_at) VALUES (?, ?, ?, ?, ?, 'Transfer', 'PAID', ?)`
  ).run(`TRX-${todayStr.replace(/-/g, '')}-004`, s3, t3, k3, 210000, `${todayStr} 13:10:00`).lastInsertRowid);
  db.prepare(`INSERT INTO transaction_items (transaction_id, product_id, product_name, variant, qty, unit_price, price_source, subtotal) VALUES (?, ?, 'Brownies Matcha', 'Kyoto Green Tea', 3, 70000, 'global', 210000)`).run(trx4, p5);
  db.prepare(`INSERT INTO payments (transaction_id, method, amount, cash_received, change_amount, paid_at) VALUES (?, 'Transfer', 210000, NULL, 0, ?)`).run(trx4, `${todayStr} 13:10:00`);
  db.prepare(`INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason, created_at) VALUES (?, ?, ?, ?, 'sale', 3, 'Penjualan TRX-004', ?)`).run(s3, t3, p5, k3, `${todayStr} 13:10:00`);

  // Closing physical for Surabaya
  for (const [pid, qty] of [[p1, 20], [p2, 15], [p3, 15], [p4, 10], [p5, 7]]) {
    db.prepare(
      `INSERT INTO stock_movements (shift_id, tenant_id, product_id, user_id, movement_type, quantity, reason, created_at) VALUES (?, ?, ?, ?, 'closing_physical', ?, 'Stok fisik tutup shift', ?)`
    ).run(s3, t3, pid, k3, qty, `${todayStr} 15:00:00`);
  }

  // 9. Sample User Addition Requests (1 approved & paid, 1 pending verification)
  const reqApproved = Number(db.prepare(
    `INSERT INTO user_addition_requests (admin_user_id, tenant_id, requested_count, candidate_names, candidate_emails, unit_price_locked, total_budget, status, reviewed_by, reviewed_at) VALUES (?, ?, 1, 'Dewi (Cadangan Kemang)', 'dewi.kemang@brownies.id', 150000, 150000, 'Disetujui', ?, datetime('now', '-2 days', 'localtime'))`
  ).run(adminId, t1, sysId).lastInsertRowid);
  db.prepare(
    `INSERT INTO billing_payments (request_id, amount, payment_method, payment_proof, verification_status, verified_by, verified_at) VALUES (?, 150000, 'Transfer BCA', 'TRF-BCA-882910', 'Terverifikasi', ?, datetime('now', '-2 days', 'localtime'))`
  ).run(reqApproved, sysId);

  const reqPending = Number(db.prepare(
    `INSERT INTO user_addition_requests (admin_user_id, tenant_id, requested_count, candidate_names, candidate_emails, unit_price_locked, total_budget, status) VALUES (?, ?, 1, 'Andi Kasir Kemang 2', 'andi.kemang@brownies.id', 150000, 150000, 'Menunggu Verifikasi Pembayaran')`
  ).run(adminId, t1).lastInsertRowid);
  db.prepare(
    `INSERT INTO billing_payments (request_id, amount, payment_method, payment_proof, verification_status) VALUES (?, 150000, 'Transfer Mandiri', 'TRF-MDR-991024', 'Menunggu Verifikasi')`
  ).run(reqPending);

  logAudit(sysId, 'SYSTEM_SEED', 'system', null, 'Inisialisasi database POS Brownies dengan data contoh');
}

function seedPartnershipModules() {
  const poCount = db.prepare('SELECT COUNT(*) AS cnt FROM parent_outlets').get().cnt;
  if (poCount > 0) return;

  const adminUser = db.prepare(`SELECT id FROM users WHERE role = 'admin_user' ORDER BY id ASC LIMIT 1`).get();
  if (!adminUser) return;
  const adminId = adminUser.id;

  const po1 = Number(db.prepare(
    `INSERT INTO parent_outlets (admin_user_id, code, name, location, pic_name, phone, is_active) VALUES (?, 'IND-JKT', 'Outlet Induk Jakarta Pusat', 'Jakarta', 'Hendra Wijaya', '0812-8800-1100', 1)`
  ).run(adminId).lastInsertRowid);

  const po2 = Number(db.prepare(
    `INSERT INTO parent_outlets (admin_user_id, code, name, location, pic_name, phone, is_active) VALUES (?, 'IND-BDG', 'Outlet Induk Bandung Utama', 'Bandung', 'Nadia Putri', '0813-7700-2200', 1)`
  ).run(adminId).lastInsertRowid);

  const tenants = db.prepare(`SELECT id, name FROM tenants WHERE admin_user_id = ? ORDER BY id ASC`).all(adminId);
  tenants.forEach((t, idx) => {
    const parentId = idx === 1 ? po2 : po1;
    db.prepare(
      `INSERT OR IGNORE INTO showcase_partners (admin_user_id, tenant_id, parent_outlet_id, partner_code, pic_name, phone, commission_pct, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'aktif')`
    ).run(adminId, t.id, parentId, `MTR-00${idx + 1}`, `PIC ${t.name}`, `0811-9000-00${idx + 1}`, 10);
  });

  const prod1 = db.prepare(`SELECT id, global_price FROM products WHERE admin_user_id = ? ORDER BY id ASC LIMIT 1`).get(adminId);
  if (tenants.length > 0 && prod1) {
    db.prepare(
      `INSERT INTO consignments (consignment_number, admin_user_id, parent_outlet_id, tenant_id, product_id, qty_sent, qty_returned, unit_price, notes, status, created_by) VALUES (?, ?, ?, ?, ?, 30, 0, ?, 'Kiriman konsinyasi pagi', 'Dikirim', ?)`
    ).run('KNS-20261228-001', adminId, po1, tenants[0].id, prod1.id, prod1.global_price, adminId);

    if (tenants[1]) {
      db.prepare(
        `INSERT INTO consignments (consignment_number, admin_user_id, parent_outlet_id, tenant_id, product_id, qty_sent, qty_returned, unit_price, notes, status, created_by) VALUES (?, ?, ?, ?, ?, 25, 0, ?, 'Kiriman showcase Bandung', 'Dikirim', ?)`
      ).run('KNS-20261228-002', adminId, po2, tenants[1].id, prod1.id, prod1.global_price, adminId);
    }
  }
}

initSchema();
seedIfEmpty();
seedPartnershipModules();

module.exports = { db, logAudit };
