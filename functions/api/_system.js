import { errJson, hashPassword, json, logAudit } from './_lib.js';

export async function handleSystem(method, subPath, request, user, sb) {
  if (user.role !== 'admin_sistem') return errJson('Akses ditolak untuk peran Anda', 403);

  // GET /api/system/dashboard
  if (method === 'GET' && subPath === '/dashboard') {
    const [{ data: priceSetting }, { data: allUsers }, { data: reqs }, { data: payments }, { data: quotas }, { data: tenants }] = await Promise.all([
      sb.from('system_settings').select('value, updated_at').eq('key', 'user_addition_price').maybeSingle(),
      sb.from('users').select('id, name, email, role, admin_user_id, is_active').order('id', { ascending: true }),
      sb.from('user_addition_requests').select('id, status'),
      sb.from('billing_payments').select('amount, verification_status'),
      sb.from('user_quotas').select('admin_user_id, total_quota'),
      sb.from('tenants').select('id, admin_user_id, is_active'),
    ]);

    const userAdditionPrice = Number(priceSetting?.value || 150000);
    const totalAdminUsers = (allUsers || []).filter((u) => u.role === 'admin_user' && u.is_active).length;
    const totalActiveKasirs = (allUsers || []).filter((u) => u.role === 'kasir' && u.is_active).length;
    const pendingRequests = (reqs || []).filter((r) => ['Menunggu Persetujuan', 'Menunggu Verifikasi Pembayaran'].includes(r.status)).length;
    const totalBillingRevenue = (payments || []).filter((p) => p.verification_status === 'Terverifikasi').reduce((s, p) => s + Number(p.amount || 0), 0);

    const adminUsers = (allUsers || []).filter((u) => u.role === 'admin_user').map((a) => {
      const q = (quotas || []).find((x) => x.admin_user_id === a.id);
      const totalQuota = q ? q.total_quota : 0;
      const usedQuota = (allUsers || []).filter((k) => k.admin_user_id === a.id && k.role === 'kasir' && k.is_active).length;
      const tenantCount = (tenants || []).filter((t) => t.admin_user_id === a.id && t.is_active).length;
      return {
        ...a,
        total_quota: totalQuota,
        used_quota: usedQuota,
        remaining_quota: Math.max(0, totalQuota - usedQuota),
        tenant_count: tenantCount,
      };
    });

    return json({
      user_addition_price: userAdditionPrice,
      price_updated_at: priceSetting?.updated_at || null,
      total_admin_users: totalAdminUsers,
      total_active_kasirs: totalActiveKasirs,
      pending_requests: pendingRequests,
      total_billing_revenue: totalBillingRevenue,
      admin_users: adminUsers,
    });
  }

  // PUT /api/system/settings/user-price
  if (method === 'PUT' && subPath === '/settings/user-price') {
    const body = await request.json();
    const newPrice = Number(body.price);
    if (!Number.isFinite(newPrice) || newPrice < 0) return errJson('Harga penambahan user harus >= 0');
    const { data: old } = await sb.from('system_settings').select('value').eq('key', 'user_addition_price').maybeSingle();
    await sb.from('system_settings').upsert({
      key: 'user_addition_price',
      value: String(newPrice),
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    });
    await logAudit(sb, user.id, 'UPDATE_USER_ADDITION_PRICE', 'system_settings', null, { old_price: Number(old?.value || 0), new_price: newPrice });
    return json({ message: 'Harga penambahan user berhasil diperbarui', price: newPrice });
  }

  // GET /api/system/requests
  if (method === 'GET' && subPath === '/requests') {
    const [{ data: reqs }, { data: users }, { data: tenants }, { data: payments }] = await Promise.all([
      sb.from('user_addition_requests').select('*').order('created_at', { ascending: false }),
      sb.from('users').select('id, name, email'),
      sb.from('tenants').select('id, name, location'),
      sb.from('billing_payments').select('*'),
    ]);
    const uMap = new Map((users || []).map((u) => [u.id, u]));
    const tMap = new Map((tenants || []).map((t) => [t.id, t]));
    const pMap = new Map((payments || []).map((p) => [p.request_id, p]));

    return json((reqs || []).map((r) => {
      const adm = uMap.get(r.admin_user_id) || {};
      const ten = tMap.get(r.tenant_id) || {};
      const bp = pMap.get(r.id) || {};
      return {
        ...r,
        admin_user_name: adm.name || '-',
        admin_user_email: adm.email || '-',
        tenant_name: ten.name || '-',
        tenant_location: ten.location || '-',
        payment_method: bp.payment_method || null,
        payment_proof: bp.payment_proof || null,
        verification_status: bp.verification_status || 'Belum Bayar',
        verified_at: bp.verified_at || null,
      };
    }));
  }

  // POST /api/system/requests/:id/verify-payment
  const verifyMatch = subPath.match(/^\/requests\/(\d+)\/verify-payment$/);
  if (method === 'POST' && verifyMatch) {
    const reqId = Number(verifyMatch[1]);
    const { status } = await request.json();
    if (!['Terverifikasi', 'Ditolak'].includes(status)) return errJson('Status verifikasi tidak valid');

    const { data: reqRow } = await sb.from('user_addition_requests').select('*').eq('id', reqId).maybeSingle();
    if (!reqRow) return errJson('Permintaan tidak ditemukan', 404);

    await sb.from('billing_payments').update({
      verification_status: status,
      verified_by: user.id,
      verified_at: new Date().toISOString(),
    }).eq('request_id', reqId);

    if (status === 'Ditolak') {
      await sb.from('user_addition_requests').update({
        status: 'Ditolak',
        rejection_reason: reqRow.rejection_reason || 'Pembayaran tidak terverifikasi',
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
      }).eq('id', reqId);
    } else if (reqRow.status === 'Menunggu Verifikasi Pembayaran') {
      await sb.from('user_addition_requests').update({ status: 'Menunggu Persetujuan' }).eq('id', reqId);
    }
    await logAudit(sb, user.id, 'VERIFY_BILLING_PAYMENT', 'user_addition_requests', reqId, { verification_status: status, amount: reqRow.total_budget });
    return json({ message: `Status pembayaran diperbarui menjadi ${status}` });
  }

  // POST /api/system/requests/:id/decide
  const decideMatch = subPath.match(/^\/requests\/(\d+)\/decide$/);
  if (method === 'POST' && decideMatch) {
    const reqId = Number(decideMatch[1]);
    const { decision, reason, verify_and_approve } = await request.json();
    const { data: reqRow } = await sb.from('user_addition_requests').select('*').eq('id', reqId).maybeSingle();
    if (!reqRow) return errJson('Permintaan tidak ditemukan', 404);
    if (['Disetujui', 'Ditolak', 'Kedaluwarsa'].includes(reqRow.status)) return errJson(`Permintaan sudah berstatus ${reqRow.status}`);

    const { data: payment } = await sb.from('billing_payments').select('*').eq('request_id', reqId).maybeSingle();

    if (decision === 'approve') {
      if (verify_and_approve && payment && payment.verification_status !== 'Terverifikasi') {
        await sb.from('billing_payments').update({
          verification_status: 'Terverifikasi',
          verified_by: user.id,
          verified_at: new Date().toISOString(),
        }).eq('request_id', reqId);
      } else if (!payment || payment.verification_status !== 'Terverifikasi') {
        return errJson('Pembayaran harus terverifikasi sebelum permintaan disetujui');
      }

      const names = reqRow.candidate_names.split(',').map((s) => s.trim()).filter(Boolean);
      const emails = reqRow.candidate_emails.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      if (emails.length < reqRow.requested_count) return errJson('Jumlah email calon kasir tidak sesuai dengan jumlah user yang diminta');

      const { data: existingEmails } = await sb.from('users').select('email').in('email', emails);
      if (existingEmails && existingEmails.length > 0) return errJson(`Email ${existingEmails[0].email} sudah terdaftar`);

      const defaultHash = hashPassword('123456');
      const { data: curQ } = await sb.from('user_quotas').select('total_quota').eq('admin_user_id', reqRow.admin_user_id).maybeSingle();
      await sb.from('user_quotas').upsert({
        admin_user_id: reqRow.admin_user_id,
        total_quota: (curQ?.total_quota || 0) + reqRow.requested_count,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'admin_user_id' });

      const newUsers = [];
      for (let i = 0; i < reqRow.requested_count; i++) {
        newUsers.push({
          name: names[i] || `Kasir Baru ${i + 1}`,
          email: emails[i],
          password_hash: defaultHash,
          role: 'kasir',
          admin_user_id: reqRow.admin_user_id,
          tenant_id: reqRow.tenant_id,
          is_active: 1,
        });
      }
      await sb.from('users').insert(newUsers);
      await sb.from('user_addition_requests').update({
        status: 'Disetujui',
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
      }).eq('id', reqId);

      await logAudit(sb, user.id, 'APPROVE_USER_REQUEST', 'user_addition_requests', reqId, { added_quota: reqRow.requested_count });
      return json({ message: 'Permintaan disetujui, kuota bertambah, dan akun kasir telah diaktifkan (password default: 123456)' });
    }

    if (decision === 'reject' || decision === 'expire') {
      const newStatus = decision === 'expire' ? 'Kedaluwarsa' : 'Ditolak';
      await sb.from('user_addition_requests').update({
        status: newStatus,
        rejection_reason: reason || (decision === 'expire' ? 'Permintaan kedaluwarsa' : 'Ditolak oleh Admin Sistem'),
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
      }).eq('id', reqId);
      await logAudit(sb, user.id, decision === 'expire' ? 'EXPIRE_USER_REQUEST' : 'REJECT_USER_REQUEST', 'user_addition_requests', reqId, { reason: reason || null });
      return json({ message: `Permintaan telah ditandai sebagai ${newStatus}` });
    }
    return errJson('Keputusan tidak valid');
  }

  // PUT /api/system/quotas/:adminUserId
  const quotaMatch = subPath.match(/^\/quotas\/(\d+)$/);
  if (method === 'PUT' && quotaMatch) {
    const adminUserId = Number(quotaMatch[1]);
    const { total_quota } = await request.json();
    const totalQuota = Number(total_quota);
    if (!Number.isInteger(totalQuota) || totalQuota < 0) return errJson('Kuota harus berupa bilangan bulat >= 0');

    const { count: used } = await sb.from('users').select('id', { count: 'exact', head: true }).eq('admin_user_id', adminUserId).eq('role', 'kasir').eq('is_active', 1);
    if (totalQuota < (used || 0)) return errJson(`Kuota tidak boleh lebih kecil dari user kasir aktif saat ini (${used})`);

    await sb.from('user_quotas').upsert({
      admin_user_id: adminUserId,
      total_quota: totalQuota,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'admin_user_id' });
    await logAudit(sb, user.id, 'UPDATE_USER_QUOTA', 'user_quotas', adminUserId, { total_quota: totalQuota });
    return json({ message: 'Kuota berhasil diperbarui', total_quota: totalQuota });
  }

  // GET /api/system/audit-logs
  if (method === 'GET' && subPath === '/audit-logs') {
    const [{ data: logs }, { data: users }] = await Promise.all([
      sb.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(100),
      sb.from('users').select('id, name, role'),
    ]);
    const uMap = new Map((users || []).map((u) => [u.id, u]));
    return json((logs || []).map((l) => ({
      ...l,
      user_name: uMap.get(l.user_id)?.name || '-',
      user_role: uMap.get(l.user_id)?.role || '-',
    })));
  }

  return errJson('Endpoint tidak ditemukan', 404);
}
