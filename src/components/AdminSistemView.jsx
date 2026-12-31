import { useEffect, useState } from 'react';
import { ClipboardList, Coins, Menu, PanelLeftClose, PanelLeftOpen, ShieldCheck, Users, X } from 'lucide-react';
import { apiFetch, formatDateTime, formatRp } from '../lib/api';

export default function AdminSistemView() {
  const [page, setPage] = useState('requests');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [dashboard, setDashboard] = useState(null);
  const [requests, setRequests] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [priceInput, setPriceInput] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [quotaEdits, setQuotaEdits] = useState({});

  async function loadAll() {
    try {
      const [d, r, a] = await Promise.all([
        apiFetch('/api/system/dashboard'),
        apiFetch('/api/system/requests'),
        apiFetch('/api/system/audit-logs'),
      ]);
      setDashboard(d);
      setPriceInput(String(d.user_addition_price));
      setRequests(r);
      setAuditLogs(a);
    } catch (e) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function savePrice(e) {
    e.preventDefault();
    setMsg(''); setErr('');
    try {
      const res = await apiFetch('/api/system/settings/user-price', {
        method: 'PUT',
        body: JSON.stringify({ price: Number(priceInput) }),
      });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function verifyPayment(reqId, status) {
    setMsg(''); setErr('');
    try {
      const res = await apiFetch(`/api/system/requests/${reqId}/verify-payment`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function decideRequest(reqId, decision, verifyAndApprove = false) {
    setMsg(''); setErr('');
    let reason = '';
    if (decision === 'reject') {
      reason = window.prompt('Alasan penolakan (opsional):', 'Data atau pembayaran tidak sesuai') || '';
    }
    try {
      const res = await apiFetch(`/api/system/requests/${reqId}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, reason, verify_and_approve: verifyAndApprove }),
      });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function saveQuota(adminUserId) {
    setMsg(''); setErr('');
    try {
      const res = await apiFetch(`/api/system/quotas/${adminUserId}`, {
        method: 'PUT',
        body: JSON.stringify({ total_quota: Number(quotaEdits[adminUserId]) }),
      });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  if (!dashboard) return <div className="p-4 text-xs text-[#625547]">Memuat data...</div>;

  const navItems = [
    { id: 'overview', label: 'Ringkasan & Tarif', icon: Coins },
    { id: 'requests', label: `Permintaan User (${requests.length})`, icon: ShieldCheck },
    { id: 'quotas', label: 'Kuota Admin User', icon: Users },
    { id: 'audit', label: 'Audit Sistem', icon: ClipboardList },
  ];

  const activeNav = navItems.find((n) => n.id === page);

  return (
    <div className="flex flex-col md:flex-row gap-4 items-start">
      {/* MOBILE MENU TOGGLE */}
      <div className="md:hidden w-full flex items-center justify-between data-card px-3 py-2 text-xs">
        <span className="font-semibold text-[#231B14]">{activeNav?.label}</span>
        <button
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#D8C9A8] cursor-pointer"
        >
          {mobileMenuOpen ? <X className="w-3.5 h-3.5" /> : <Menu className="w-3.5 h-3.5" />}
          Menu
        </button>
      </div>

      {/* LEFT SIDEBAR */}
      <aside className={`w-full md:w-52 shrink-0 data-card p-2 space-y-0.5 md:sticky md:top-16 ${mobileMenuOpen ? 'block' : 'hidden'} ${sidebarOpen ? 'md:block' : 'md:hidden'}`}>
        <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#8C7D6E] flex items-center justify-between">
          <span>Menu Admin Sistem</span>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="hidden md:inline-flex p-0.5 rounded hover:bg-[#EDE4D3] text-[#625547] cursor-pointer"
            title="Sembunyikan Sidebar"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = page === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                setPage(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-2 px-2.5 py-2 rounded text-xs font-medium text-left cursor-pointer transition ${
                active ? 'bg-[#4F5B2A] text-white' : 'text-[#625547] hover:bg-[#EDE4D3] hover:text-[#231B14]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </aside>

      {/* MAIN CONTENT */}
      <div className="flex-1 min-w-0 w-full space-y-4">
        {msg && <div className="px-3 py-2 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs">{msg}</div>}
        {err && <div className="px-3 py-2 rounded border border-red-200 bg-red-50 text-red-700 text-xs">{err}</div>}

        <div className="flex items-center gap-2">
          {!sidebarOpen && (
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="hidden md:inline-flex items-center gap-1 px-2 py-1 rounded border border-[#D8C9A8] bg-white hover:bg-[#EDE4D3] text-xs font-medium text-[#231B14] cursor-pointer"
              title="Tampilkan Sidebar"
            >
              <PanelLeftOpen className="w-3.5 h-3.5" /> Menu
            </button>
          )}
          <h2 className="text-sm font-bold text-[#231B14]">{activeNav?.label}</h2>
        </div>

        {page === 'overview' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="data-card p-3">
                <div className="text-[11px] text-[#625547]">Admin User</div>
                <div className="text-lg font-bold text-[#231B14]">{dashboard.total_admin_users}</div>
              </div>
              <div className="data-card p-3">
                <div className="text-[11px] text-[#625547]">Kasir Aktif</div>
                <div className="text-lg font-bold text-[#231B14]">{dashboard.total_active_kasirs}</div>
              </div>
              <div className="data-card p-3">
                <div className="text-[11px] text-[#625547]">Permintaan Menunggu</div>
                <div className="text-lg font-bold text-amber-700">{dashboard.pending_requests}</div>
              </div>
              <div className="data-card p-3">
                <div className="text-[11px] text-[#625547]">Pendapatan Tambah User</div>
                <div className="text-lg font-bold text-[#231B14]">{formatRp(dashboard.total_billing_revenue)}</div>
              </div>
            </div>

            <div className="data-card p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs">
                <div className="font-semibold text-[#231B14]">Tarif Penambahan User Kasir</div>
                <div className="text-[#625547]">Berlaku per 1 user untuk permintaan baru (permintaan lama mengunci harga saat dibuat).</div>
              </div>
              <form onSubmit={savePrice} className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  value={priceInput}
                  onChange={(e) => setPriceInput(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-[#D8C9A8] text-xs w-36 font-semibold"
                />
                <button type="submit" className="px-3 py-1.5 rounded bg-[#4F5B2A] hover:bg-[#353E1B] text-white text-xs font-medium cursor-pointer">
                  Simpan Tarif
                </button>
              </form>
            </div>
          </div>
        )}

        {page === 'requests' && (
          <div className="data-card overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                <tr>
                  <th className="px-3 py-2">Waktu</th>
                  <th className="px-3 py-2">Admin / Tenant</th>
                  <th className="px-3 py-2">Calon Kasir</th>
                  <th className="px-3 py-2">Budget</th>
                  <th className="px-3 py-2">Pembayaran</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDE4D3]">
                {requests.map((r) => {
                  const isFinal = ['Disetujui', 'Ditolak', 'Kedaluwarsa'].includes(r.status);
                  return (
                    <tr key={r.id} className="hover:bg-[#FAF6EE]">
                      <td className="px-3 py-2 text-[#625547] whitespace-nowrap">{formatDateTime(r.created_at)}</td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-[#231B14]">{r.admin_user_name}</div>
                        <div className="text-[#625547]">{r.tenant_name}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div>{r.requested_count}x — {r.candidate_names}</div>
                        <div className="text-[#625547]">{r.candidate_emails}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-semibold">{formatRp(r.total_budget)}</div>
                        <div className="text-[#625547]">@ {formatRp(r.unit_price_locked)}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div>{r.payment_method || '-'} ({r.payment_proof || 'Belum ada'})</div>
                        <div className="text-[#625547]">{r.verification_status}</div>
                      </td>
                      <td className="px-3 py-2">
                        <span className="px-1.5 py-0.5 rounded bg-[#FAF6EE] border border-[#D8C9A8] font-medium">{r.status}</span>
                        {r.rejection_reason && <div className="text-red-600 mt-0.5">{r.rejection_reason}</div>}
                      </td>
                      <td className="px-3 py-2 text-right space-x-1 whitespace-nowrap">
                        {!isFinal && (
                          <>
                            {r.verification_status !== 'Terverifikasi' && (
                              <button onClick={() => verifyPayment(r.id, 'Terverifikasi')} className="px-2 py-1 rounded border border-[#D8C9A8] hover:bg-[#EDE4D3] cursor-pointer">
                                Verifikasi
                              </button>
                            )}
                            <button onClick={() => decideRequest(r.id, 'approve', r.verification_status !== 'Terverifikasi')} className="px-2 py-1 rounded bg-[#4F5B2A] text-white hover:bg-[#353E1B] cursor-pointer">
                              Setujui
                            </button>
                            <button onClick={() => decideRequest(r.id, 'reject')} className="px-2 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer">
                              Tolak
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {requests.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-[#8C7D6E]">Tidak ada data.</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {page === 'quotas' && (
          <div className="data-card overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                <tr>
                  <th className="px-3 py-2">Admin User</th>
                  <th className="px-3 py-2">Tenant</th>
                  <th className="px-3 py-2">Terpakai</th>
                  <th className="px-3 py-2">Sisa</th>
                  <th className="px-3 py-2">Total Kuota</th>
                  <th className="px-3 py-2 text-right">Ubah</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDE4D3]">
                {dashboard.admin_users.map((a) => (
                  <tr key={a.id} className="hover:bg-[#FAF6EE]">
                    <td className="px-3 py-2 font-medium">{a.name} <span className="text-[#8C7D6E]">({a.email})</span></td>
                    <td className="px-3 py-2">{a.tenant_count}</td>
                    <td className="px-3 py-2">{a.used_quota}</td>
                    <td className="px-3 py-2 font-semibold">{a.remaining_quota}</td>
                    <td className="px-3 py-2 font-bold">{a.total_quota}</td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex gap-1">
                        <input
                          type="number"
                          min={a.used_quota}
                          value={quotaEdits[a.id] ?? a.total_quota}
                          onChange={(e) => setQuotaEdits({ ...quotaEdits, [a.id]: e.target.value })}
                          className="w-16 px-2 py-1 rounded border border-[#D8C9A8]"
                        />
                        <button onClick={() => saveQuota(a.id)} className="px-2.5 py-1 rounded bg-[#4F5B2A] text-white cursor-pointer">
                          Simpan
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {page === 'audit' && (
          <div className="data-card overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                <tr>
                  <th className="px-3 py-2">Waktu</th>
                  <th className="px-3 py-2">Aktor</th>
                  <th className="px-3 py-2">Aksi</th>
                  <th className="px-3 py-2">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDE4D3]">
                {auditLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="px-3 py-2 text-[#625547] whitespace-nowrap">{formatDateTime(l.created_at)}</td>
                    <td className="px-3 py-2">{l.user_name} ({l.user_role})</td>
                    <td className="px-3 py-2 font-mono">{l.action}</td>
                    <td className="px-3 py-2 font-mono text-[#625547] break-all">{l.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
