-- ============================================================================
-- ASP — Amanda Showcase Partner (Brownies POS)
-- PostgreSQL Schema & Seed Data for Self-Hosted Supabase
-- Jalankan di SQL Editor Supabase Anda
-- ============================================================================

CREATE TABLE IF NOT EXISTS tenants (
  id BIGSERIAL PRIMARY KEY,
  admin_user_id BIGINT NOT NULL,
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  daily_target BIGINT NOT NULL DEFAULT 0,
  is_active SMALLINT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin_sistem', 'admin_user', 'kasir')),
  admin_user_id BIGINT REFERENCES users(id),
  tenant_id BIGINT REFERENCES tenants(id),
  is_active SMALLINT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id BIGSERIAL PRIMARY KEY,
  admin_user_id BIGINT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  variant TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'box',
  global_price BIGINT NOT NULL,
  image_color TEXT NOT NULL DEFAULT '#5c3317',
  is_active SMALLINT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tenant_prices (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  price BIGINT NOT NULL,
  updated_by BIGINT NOT NULL REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, product_id)
);

CREATE TABLE IF NOT EXISTS price_history (
  id BIGSERIAL PRIMARY KEY,
  product_id BIGINT NOT NULL REFERENCES products(id),
  tenant_id BIGINT REFERENCES tenants(id),
  old_price BIGINT,
  new_price BIGINT,
  price_type TEXT NOT NULL CHECK (price_type IN ('global', 'tenant_specific', 'tenant_removed')),
  changed_by BIGINT NOT NULL REFERENCES users(id),
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shifts (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  user_id BIGINT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('open', 'closed')) DEFAULT 'open',
  opening_cash BIGINT NOT NULL DEFAULT 0,
  closing_cash_physical BIGINT,
  expected_cash BIGINT,
  cash_variance BIGINT,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id BIGSERIAL PRIMARY KEY,
  shift_id BIGINT NOT NULL REFERENCES shifts(id),
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  product_id BIGINT NOT NULL REFERENCES products(id),
  user_id BIGINT NOT NULL REFERENCES users(id),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('initial', 'in', 'adjustment_out', 'sale', 'void_return', 'closing_physical', 'admin_correction')),
  quantity INTEGER NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transactions (
  id BIGSERIAL PRIMARY KEY,
  trx_number TEXT NOT NULL UNIQUE,
  shift_id BIGINT NOT NULL REFERENCES shifts(id),
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  user_id BIGINT NOT NULL REFERENCES users(id),
  total_amount BIGINT NOT NULL,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('Tunai', 'QRIS', 'Transfer', 'Debit/E-Wallet')),
  status TEXT NOT NULL CHECK (status IN ('PAID', 'VOID_PENDING', 'VOID', 'REFUND')) DEFAULT 'PAID',
  void_reason TEXT,
  approved_by BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transaction_items (
  id BIGSERIAL PRIMARY KEY,
  transaction_id BIGINT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  product_id BIGINT NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  variant TEXT NOT NULL,
  qty INTEGER NOT NULL,
  unit_price BIGINT NOT NULL,
  price_source TEXT NOT NULL CHECK (price_source IN ('global', 'tenant_specific')),
  subtotal BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id BIGSERIAL PRIMARY KEY,
  transaction_id BIGINT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  method TEXT NOT NULL,
  amount BIGINT NOT NULL,
  cash_received BIGINT,
  change_amount BIGINT DEFAULT 0,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id BIGINT,
  details TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by BIGINT REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_quotas (
  id BIGSERIAL PRIMARY KEY,
  admin_user_id BIGINT NOT NULL UNIQUE REFERENCES users(id),
  total_quota INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_addition_requests (
  id BIGSERIAL PRIMARY KEY,
  admin_user_id BIGINT NOT NULL REFERENCES users(id),
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  requested_count INTEGER NOT NULL,
  candidate_names TEXT NOT NULL,
  candidate_emails TEXT NOT NULL,
  unit_price_locked BIGINT NOT NULL,
  total_budget BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Menunggu Persetujuan', 'Menunggu Verifikasi Pembayaran', 'Disetujui', 'Ditolak', 'Kedaluwarsa')) DEFAULT 'Menunggu Persetujuan',
  rejection_reason TEXT,
  reviewed_by BIGINT REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_payments (
  id BIGSERIAL PRIMARY KEY,
  request_id BIGINT NOT NULL UNIQUE REFERENCES user_addition_requests(id) ON DELETE CASCADE,
  amount BIGINT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'Transfer Bank',
  payment_proof TEXT,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('Belum Bayar', 'Menunggu Verifikasi', 'Terverifikasi', 'Ditolak')) DEFAULT 'Belum Bayar',
  verified_by BIGINT REFERENCES users(id),
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS parent_outlets (
  id BIGSERIAL PRIMARY KEY,
  admin_user_id BIGINT NOT NULL REFERENCES users(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  pic_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  is_active SMALLINT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS showcase_partners (
  id BIGSERIAL PRIMARY KEY,
  admin_user_id BIGINT NOT NULL REFERENCES users(id),
  tenant_id BIGINT NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  parent_outlet_id BIGINT REFERENCES parent_outlets(id),
  partner_code TEXT NOT NULL,
  pic_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  commission_pct DOUBLE PRECISION NOT NULL DEFAULT 10,
  status TEXT NOT NULL CHECK (status IN ('aktif', 'nonaktif')) DEFAULT 'aktif',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS consignments (
  id BIGSERIAL PRIMARY KEY,
  consignment_number TEXT NOT NULL UNIQUE,
  admin_user_id BIGINT NOT NULL REFERENCES users(id),
  parent_outlet_id BIGINT NOT NULL REFERENCES parent_outlets(id),
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  product_id BIGINT NOT NULL REFERENCES products(id),
  qty_sent INTEGER NOT NULL,
  qty_returned INTEGER NOT NULL DEFAULT 0,
  unit_price BIGINT NOT NULL,
  notes TEXT DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('Dikirim', 'Sebagian Retur', 'Selesai')) DEFAULT 'Dikirim',
  created_by BIGINT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS consignment_returns (
  id BIGSERIAL PRIMARY KEY,
  return_number TEXT NOT NULL UNIQUE,
  consignment_id BIGINT REFERENCES consignments(id),
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  product_id BIGINT NOT NULL REFERENCES products(id),
  qty_returned INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Menunggu Verifikasi', 'Diterima', 'Ditolak')) DEFAULT 'Menunggu Verifikasi',
  created_by BIGINT NOT NULL REFERENCES users(id),
  verified_by BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified_at TIMESTAMPTZ
);

-- ============================================================================
-- SEED DATA AWAL (Password default semua akun demo: 123456)
-- Hash bcrypt untuk '123456': $2b$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi
-- (Atau gunakan hash bcryptjs yang valid di bawah)
-- ============================================================================

INSERT INTO users (id, name, email, password_hash, role, is_active) VALUES
  (1, 'Platform Owner', 'admin.sistem@brownies.id', '$2b$10$QoeNM0JAW5pbaqcqk8PfFepDkGy6ojyi1FjqlO3WN14jZPe8wFuzC', 'admin_sistem', 1),
  (2, 'Schy (Admin Pusat)', 'schy.admin@brownies.id', '$2b$10$QoeNM0JAW5pbaqcqk8PfFepDkGy6ojyi1FjqlO3WN14jZPe8wFuzC', 'admin_user', 1)
ON CONFLICT (email) DO NOTHING;

INSERT INTO tenants (id, admin_user_id, name, location, daily_target, is_active) VALUES
  (1, 2, 'Outlet Kemang', 'Jakarta Selatan', 2500000, 1),
  (2, 2, 'Outlet Bandung Dago', 'Bandung', 2000000, 1),
  (3, 2, 'Outlet Surabaya', 'Surabaya', 1800000, 1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO users (id, name, email, password_hash, role, admin_user_id, tenant_id, is_active) VALUES
  (3, 'Rina (Kasir Kemang)', 'kasir.kemang@brownies.id', '$2b$10$QoeNM0JAW5pbaqcqk8PfFepDkGy6ojyi1FjqlO3WN14jZPe8wFuzC', 'kasir', 2, 1, 1),
  (4, 'Budi (Kasir Dago)', 'kasir.dago@brownies.id', '$2b$10$QoeNM0JAW5pbaqcqk8PfFepDkGy6ojyi1FjqlO3WN14jZPe8wFuzC', 'kasir', 2, 2, 1),
  (5, 'Sari (Kasir Surabaya)', 'kasir.sby@brownies.id', '$2b$10$QoeNM0JAW5pbaqcqk8PfFepDkGy6ojyi1FjqlO3WN14jZPe8wFuzC', 'kasir', 2, 3, 1)
ON CONFLICT (email) DO NOTHING;

INSERT INTO system_settings (key, value, updated_by) VALUES
  ('user_addition_price', '150000', 1)
ON CONFLICT (key) DO NOTHING;

INSERT INTO user_quotas (admin_user_id, total_quota) VALUES
  (2, 4)
ON CONFLICT (admin_user_id) DO NOTHING;

INSERT INTO products (id, admin_user_id, name, variant, unit, global_price, image_color, is_active) VALUES
  (1, 2, 'Brownies Original', 'Fudgy Classic 20x10', 'box', 55000, '#5c3317', 1),
  (2, 2, 'Brownies Keju', 'Cheddar Melt 20x10', 'box', 65000, '#d97706', 1),
  (3, 2, 'Brownies Cokelat', 'Double Dark Choco', 'box', 68000, '#3b1f0e', 1),
  (4, 2, 'Brownies Almond', 'Roasted Almond Slice', 'box', 72000, '#92400e', 1),
  (5, 2, 'Brownies Matcha', 'Kyoto Green Tea', 'box', 70000, '#15803d', 1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO tenant_prices (tenant_id, product_id, price, updated_by) VALUES
  (2, 1, 50000, 2),
  (2, 2, 60000, 2)
ON CONFLICT (tenant_id, product_id) DO NOTHING;

INSERT INTO parent_outlets (id, admin_user_id, code, name, location, pic_name, phone, is_active) VALUES
  (1, 2, 'IND-JKT', 'Outlet Induk Jakarta Pusat', 'Jakarta', 'Hendra Wijaya', '0812-8800-1100', 1),
  (2, 2, 'IND-BDG', 'Outlet Induk Bandung Utama', 'Bandung', 'Nadia Putri', '0813-7700-2200', 1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO showcase_partners (id, admin_user_id, tenant_id, parent_outlet_id, partner_code, pic_name, phone, commission_pct, status) VALUES
  (1, 2, 1, 1, 'MTR-001', 'PIC Outlet Kemang', '0811-9000-001', 10, 'aktif'),
  (2, 2, 2, 2, 'MTR-002', 'PIC Outlet Bandung Dago', '0811-9000-002', 10, 'aktif'),
  (3, 2, 3, 1, 'MTR-003', 'PIC Outlet Surabaya', '0811-9000-003', 10, 'aktif')
ON CONFLICT (tenant_id) DO NOTHING;

-- Reset sequences after explicit IDs
SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE((SELECT MAX(id) FROM users), 1));
SELECT setval(pg_get_serial_sequence('tenants', 'id'), COALESCE((SELECT MAX(id) FROM tenants), 1));
SELECT setval(pg_get_serial_sequence('products', 'id'), COALESCE((SELECT MAX(id) FROM products), 1));
SELECT setval(pg_get_serial_sequence('parent_outlets', 'id'), COALESCE((SELECT MAX(id) FROM parent_outlets), 1));
SELECT setval(pg_get_serial_sequence('showcase_partners', 'id'), COALESCE((SELECT MAX(id) FROM showcase_partners), 1));
