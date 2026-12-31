const express = require('express');
const bcrypt = require('bcryptjs');
const { db, logAudit } = require('../db');
const { requireAuth, requireRole } = require('../auth');

const router = express.Router();
router.use(requireAuth, requireRole('admin_sistem'));

router.get('/dashboard', (req, res) => {
  const priceSetting = db.prepare(`SELECT value, updated_at FROM system_settings WHERE key = 'user_addition_price'`).get();
  const userAdditionPrice = Number(priceSetting?.value || 150000);

  const totalAdminUsers = db.prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin_user' AND is_active = 1`).get().cnt;
  const totalActiveKasirs = db.prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'kasir' AND is_active = 1`).get().cnt;
  const pendingRequests = db.prepare(
    `SELECT COUNT(*) AS cnt FROM user_addition_requests WHERE status IN ('Menunggu Persetujuan', 'Menunggu Verifikasi Pembayaran')`
  ).get().cnt;
  const totalBillingRevenue = db.prepare(
    `SELECT COALESCE(SUM(amount), 0) AS total FROM billing_payments WHERE verification_status = 'Terverifikasi'`
  ).get().total;

  const adminUsers = db.prepare(`
    SELECT u.id, u.name, u.email, u.is_active,
           COALESCE(q.total_quota, 0) AS total_quota,
           (SELECT COUNT(*) FROM users k WHERE k.admin_user_id = u.id AND k.role = 'kasir' AND k.is_active = 1) AS used_quota,
           (SELECT COUNT(*) FROM tenants t WHERE t.admin_user_id = u.id AND t.is_active = 1) AS tenant_count
    FROM users u
    LEFT JOIN user_quotas q ON q.admin_user_id = u.id
    WHERE u.role = 'admin_user'
    ORDER BY u.id ASC
  `).all().map(a => ({
    ...a,
    remaining_quota: Math.max(0, a.total_quota - a.used_quota),
  }));

  res.json({
    user_addition_price: userAdditionPrice,
    price_updated_at: priceSetting?.updated_at,
    total_admin_users: totalAdminUsers,
    total_active_kasirs: totalActiveKasirs,
    pending_requests: pendingRequests,
    total_billing_revenue: totalBillingRevenue,
    admin_users: adminUsers,
  });
});

router.put('/settings/user-price', (req, res) => {
  const newPrice = Number(req.body.price);
  if (!Number.isFinite(newPrice) || newPrice < 0) {
    return res.status(400).json({ error: 'Harga penambahan user harus berupa angka >= 0' });
  }
  const oldSetting = db.prepare(`SELECT value FROM system_settings WHERE key = 'user_addition_price'`).get();
  const oldPrice = Number(oldSetting?.value || 0);

  db.prepare(
    `INSERT INTO system_settings (key, value, updated_by, updated_at)
     VALUES ('user_addition_price', ?, ?, datetime('now', 'localtime'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).run(String(newPrice), req.user.id);

  logAudit(req.user.id, 'UPDATE_USER_ADDITION_PRICE', 'system_settings', null, {
    old_price: oldPrice,
    new_price: newPrice,
  });

  res.json({ message: 'Harga penambahan user berhasil diperbarui', price: newPrice });
});

router.get('/requests', (req, res) => {
  const rows = db.prepare(`
    SELECT r.*,
           u.name AS admin_user_name,
           u.email AS admin_user_email,
           t.name AS tenant_name,
           t.location AS tenant_location,
           bp.payment_method,
           bp.payment_proof,
           bp.verification_status,
           bp.verified_at
    FROM user_addition_requests r
    JOIN users u ON r.admin_user_id = u.id
    JOIN tenants t ON r.tenant_id = t.id
    LEFT JOIN billing_payments bp ON bp.request_id = r.id
    ORDER BY r.created_at DESC, r.id DESC
  `).all();
  res.json(rows);
});

router.post('/requests/:id/verify-payment', (req, res) => {
  const reqId = Number(req.params.id);
  const { status } = req.body; // 'Terverifikasi' | 'Ditolak'
  if (!['Terverifikasi', 'Ditolak'].includes(status)) {
    return res.status(400).json({ error: 'Status verifikasi tidak valid' });
  }

  const requestRow = db.prepare(`SELECT * FROM user_addition_requests WHERE id = ?`).get(reqId);
  if (!requestRow) {
    return res.status(404).json({ error: 'Permintaan tidak ditemukan' });
  }

  db.prepare(`
    UPDATE billing_payments
    SET verification_status = ?, verified_by = ?, verified_at = datetime('now', 'localtime')
    WHERE request_id = ?
  `).run(status, req.user.id, reqId);

  if (status === 'Ditolak') {
    db.prepare(`
      UPDATE user_addition_requests
      SET status = 'Ditolak', rejection_reason = COALESCE(rejection_reason, 'Pembayaran tidak terverifikasi'), reviewed_by = ?, reviewed_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(req.user.id, reqId);
  } else if (requestRow.status === 'Menunggu Verifikasi Pembayaran') {
    db.prepare(`
      UPDATE user_addition_requests SET status = 'Menunggu Persetujuan' WHERE id = ?
    `).run(reqId);
  }

  logAudit(req.user.id, 'VERIFY_BILLING_PAYMENT', 'user_addition_requests', reqId, {
    verification_status: status,
    amount: requestRow.total_budget,
  });

  res.json({ message: `Status pembayaran diperbarui menjadi ${status}` });
});

router.post('/requests/:id/decide', (req, res) => {
  const reqId = Number(req.params.id);
  const { decision, reason, verify_and_approve } = req.body; // 'approve' | 'reject' | 'expire'

  const requestRow = db.prepare(`SELECT * FROM user_addition_requests WHERE id = ?`).get(reqId);
  if (!requestRow) {
    return res.status(404).json({ error: 'Permintaan tidak ditemukan' });
  }
  if (['Disetujui', 'Ditolak', 'Kedaluwarsa'].includes(requestRow.status)) {
    return res.status(400).json({ error: `Permintaan sudah berstatus ${requestRow.status}` });
  }

  const payment = db.prepare(`SELECT * FROM billing_payments WHERE request_id = ?`).get(reqId);

  if (decision === 'approve') {
    if (verify_and_approve && payment && payment.verification_status !== 'Terverifikasi') {
      db.prepare(`
        UPDATE billing_payments
        SET verification_status = 'Terverifikasi', verified_by = ?, verified_at = datetime('now', 'localtime')
        WHERE request_id = ?
      `).run(req.user.id, reqId);
    } else if (!payment || payment.verification_status !== 'Terverifikasi') {
      return res.status(400).json({ error: 'Pembayaran harus terverifikasi sebelum permintaan disetujui' });
    }

    // Parse candidate names and emails
    const names = requestRow.candidate_names.split(',').map(s => s.trim()).filter(Boolean);
    const emails = requestRow.candidate_emails.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

    if (emails.length < requestRow.requested_count) {
      return res.status(400).json({ error: 'Jumlah email calon kasir tidak sesuai dengan jumlah user yang diminta' });
    }

    // Check duplicate email
    for (const email of emails) {
      const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email);
      if (existing) {
        return res.status(400).json({ error: `Email ${email} sudah terdaftar di sistem` });
      }
    }

    const defaultHash = bcrypt.hashSync('123456', 10);

    db.exec('BEGIN');
    try {
      // Increment quota
      db.prepare(`
        INSERT INTO user_quotas (admin_user_id, total_quota, updated_at)
        VALUES (?, ?, datetime('now', 'localtime'))
        ON CONFLICT(admin_user_id) DO UPDATE SET
          total_quota = total_quota + excluded.total_quota,
          updated_at = excluded.updated_at
      `).run(requestRow.admin_user_id, requestRow.requested_count);

      // Create & activate cashier users
      for (let i = 0; i < requestRow.requested_count; i++) {
        const cname = names[i] || `Kasir Baru ${i + 1}`;
        const cemail = emails[i];
        db.prepare(`
          INSERT INTO users (name, email, password_hash, role, admin_user_id, tenant_id, is_active)
          VALUES (?, ?, ?, 'kasir', ?, ?, 1)
        `).run(cname, cemail, defaultHash, requestRow.admin_user_id, requestRow.tenant_id);
      }

      db.prepare(`
        UPDATE user_addition_requests
        SET status = 'Disetujui', reviewed_by = ?, reviewed_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(req.user.id, reqId);

      logAudit(req.user.id, 'APPROVE_USER_REQUEST', 'user_addition_requests', reqId, {
        admin_user_id: requestRow.admin_user_id,
        tenant_id: requestRow.tenant_id,
        added_quota: requestRow.requested_count,
        created_emails: emails.slice(0, requestRow.requested_count),
      });

      db.exec('COMMIT');
      res.json({ message: 'Permintaan disetujui, kuota bertambah, dan akun kasir telah diaktifkan (password default: 123456)' });
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } else if (decision === 'reject' || decision === 'expire') {
    const newStatus = decision === 'expire' ? 'Kedaluwarsa' : 'Ditolak';
    db.prepare(`
      UPDATE user_addition_requests
      SET status = ?, rejection_reason = ?, reviewed_by = ?, reviewed_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(newStatus, reason || (decision === 'expire' ? 'Permintaan kedaluwarsa' : 'Ditolak oleh Admin Sistem'), req.user.id, reqId);

    logAudit(req.user.id, decision === 'expire' ? 'EXPIRE_USER_REQUEST' : 'REJECT_USER_REQUEST', 'user_addition_requests', reqId, {
      reason: reason || null,
    });

    res.json({ message: `Permintaan telah ditandai sebagai ${newStatus}` });
  } else {
    res.status(400).json({ error: 'Keputusan tidak valid' });
  }
});

router.put('/quotas/:adminUserId', (req, res) => {
  const adminUserId = Number(req.params.adminUserId);
  const totalQuota = Number(req.body.total_quota);
  if (!Number.isInteger(totalQuota) || totalQuota < 0) {
    return res.status(400).json({ error: 'Kuota harus berupa bilangan bulat >= 0' });
  }
  const used = db.prepare(`SELECT COUNT(*) AS cnt FROM users WHERE admin_user_id = ? AND role = 'kasir' AND is_active = 1`).get(adminUserId).cnt;
  if (totalQuota < used) {
    return res.status(400).json({ error: `Kuota tidak boleh lebih kecil dari user kasir aktif saat ini (${used})` });
  }

  db.prepare(`
    INSERT INTO user_quotas (admin_user_id, total_quota, updated_at)
    VALUES (?, ?, datetime('now', 'localtime'))
    ON CONFLICT(admin_user_id) DO UPDATE SET total_quota = excluded.total_quota, updated_at = excluded.updated_at
  `).run(adminUserId, totalQuota);

  logAudit(req.user.id, 'UPDATE_USER_QUOTA', 'user_quotas', adminUserId, { total_quota: totalQuota });
  res.json({ message: 'Kuota berhasil diperbarui', total_quota: totalQuota });
});

router.get('/audit-logs', (req, res) => {
  const logs = db.prepare(`
    SELECT a.*, u.name AS user_name, u.role AS user_role
    FROM audit_logs a
    JOIN users u ON a.user_id = u.id
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT 100
  `).all();
  res.json(logs);
});

module.exports = router;
