import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Building2,
  ClipboardList,
  FileSpreadsheet,
  Handshake,
  History,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Store,
  Tag,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, formatDateTime, formatRp } from '../lib/api';

export default function AdminUserView() {
  const [page, setPage] = useState('revenue');
  const [stockSubPage, setStockSubPage] = useState('summary'); // 'summary' | 'in' | 'out'
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [dash, setDash] = useState(null);
  const [tenants, setTenants] = useState([]);
  const [productsData, setProductsData] = useState({ products: [], tenant_prices: [] });
  const [priceHistory, setPriceHistory] = useState([]);
  const [usersData, setUsersData] = useState({ quota: {}, user_addition_price: 150000, users: [] });
  const [requests, setRequests] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [parentOutlets, setParentOutlets] = useState([]);
  const [partners, setPartners] = useState([]);
  const [consignments, setConsignments] = useState([]);
  const [consignmentReturns, setConsignmentReturns] = useState([]);
  const [filters, setFilters] = useState({
    start_date: '',
    end_date: '',
    tenant_id: '',
    user_id: '',
    product_id: '',
    payment_method: '',
    status: '',
  });
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [newTenant, setNewTenant] = useState({ name: '', location: '', daily_target: 2000000 });
  const [editingTenant, setEditingTenant] = useState(null);
  const [newProd, setNewProd] = useState({ name: '', variant: '', unit: 'box', global_price: 60000, image_color: '#18181b' });
  const [editingProduct, setEditingProduct] = useState(null);
  const [globalPriceEdits, setGlobalPriceEdits] = useState({});
  const [tenantPriceForm, setTenantPriceForm] = useState({ tenant_id: '', product_id: '', price: '' });
  const [quotaUserForm, setQuotaUserForm] = useState({ name: '', email: '', tenant_id: '' });
  const [reqForm, setReqForm] = useState({
    tenant_id: '',
    requested_count: 1,
    candidate_names: '',
    candidate_emails: '',
    payment_method: 'Transfer BCA',
    payment_proof: '',
  });
  const [correctingShift, setCorrectingShift] = useState(null);
  const [shiftCorrectForm, setShiftCorrectForm] = useState({ closing_cash_physical: '', reason: '', stock_corrections: {} });
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportScope, setExportScope] = useState('all');

  const [newParentOutlet, setNewParentOutlet] = useState({ code: '', name: '', location: '', pic_name: '', phone: '' });
  const [newPartner, setNewPartner] = useState({ tenant_id: '', parent_outlet_id: '', partner_code: '', pic_name: '', phone: '', commission_pct: 10 });
  const [newConsignment, setNewConsignment] = useState({ parent_outlet_id: '', tenant_id: '', product_id: '', qty_sent: 10, notes: '' });

  function buildQueryString(f) {
    const p = new URLSearchParams();
    Object.entries(f).forEach(([k, v]) => {
      if (v) p.set(k, v);
    });
    const str = p.toString();
    return str ? `?${str}` : '';
  }

  async function loadAll(currentFilters = filters) {
    try {
      const qs = buildQueryString(currentFilters);
      const [d, t, p, ph, u, r, trx, al, po, prt, cns, cret] = await Promise.all([
        apiFetch(`/api/admin/dashboard${qs}`),
        apiFetch('/api/admin/tenants'),
        apiFetch('/api/admin/products'),
        apiFetch('/api/admin/price-history'),
        apiFetch('/api/admin/users'),
        apiFetch('/api/admin/user-requests'),
        apiFetch(`/api/admin/transactions${qs}`),
        apiFetch('/api/admin/audit-logs'),
        apiFetch('/api/admin/parent-outlets'),
        apiFetch('/api/admin/partners'),
        apiFetch('/api/admin/consignments'),
        apiFetch('/api/admin/consignment-returns'),
      ]);
      setDash(d);
      setTenants(t);
      setProductsData(p);
      setPriceHistory(ph);
      setUsersData(u);
      setRequests(r);
      setTransactions(trx);
      setAuditLogs(al);
      setParentOutlets(po);
      setPartners(prt);
      setConsignments(cns);
      setConsignmentReturns(cret);

      if (t.length > 0 && !tenantPriceForm.tenant_id) {
        setTenantPriceForm((prev) => ({ ...prev, tenant_id: String(t[0].id) }));
        setQuotaUserForm((prev) => ({ ...prev, tenant_id: String(t[0].id) }));
        setReqForm((prev) => ({ ...prev, tenant_id: String(t[0].id) }));
        setNewPartner((prev) => ({ ...prev, tenant_id: String(t[0].id) }));
        setNewConsignment((prev) => ({ ...prev, tenant_id: String(t[0].id) }));
      }
      if (po.length > 0 && !newParentOutlet.name && !newPartner.parent_outlet_id) {
        setNewPartner((prev) => ({ ...prev, parent_outlet_id: String(po[0].id) }));
        setNewConsignment((prev) => ({ ...prev, parent_outlet_id: String(po[0].id) }));
      }
      if (p.products.length > 0 && !tenantPriceForm.product_id) {
        setTenantPriceForm((prev) => ({ ...prev, product_id: String(p.products[0].id) }));
        setNewConsignment((prev) => ({ ...prev, product_id: String(p.products[0].id) }));
      }
    } catch (e) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  function applyFilter(next) {
    setFilters(next);
    loadAll(next);
  }

  function quickDatePreset(preset) {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    if (preset === 'today') applyFilter({ ...filters, start_date: today, end_date: today });
    else if (preset === '7d') {
      const d = new Date(now);
      d.setDate(d.getDate() - 6);
      applyFilter({ ...filters, start_date: d.toISOString().slice(0, 10), end_date: today });
    } else if (preset === 'this_month') {
      const first = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
      applyFilter({ ...filters, start_date: first, end_date: today });
    } else if (preset === 'last_month') {
      const first = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString().slice(0, 10);
      const last = new Date(now.getFullYear(), now.getMonth(), 0).toISOString().slice(0, 10);
      applyFilter({ ...filters, start_date: first, end_date: last });
    } else {
      applyFilter({ ...filters, start_date: '', end_date: '' });
    }
  }

  async function handleExportXlsx(scope) {
    try {
      const qs = buildQueryString({ ...filters, scope });
      const blob = await apiFetch(`/api/admin/export-xlsx${qs}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = blob._filename || `Laporan-POS-Brownies_${scope}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      setExportModalOpen(false);
    } catch (e) {
      setErr(e.message);
    }
  }

  async function handleExportCsv() {
    try {
      const blob = await apiFetch(`/api/admin/export-csv${buildQueryString(filters)}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'laporan-revenue-brownies-pos.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e.message);
    }
  }

  async function createTenant(e) {
    e.preventDefault();
    setMsg(''); setErr('');
    try {
      const res = await apiFetch('/api/admin/tenants', { method: 'POST', body: JSON.stringify(newTenant) });
      setMsg(res.message);
      setNewTenant({ name: '', location: '', daily_target: 2000000 });
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function updateTenant(e) {
    e.preventDefault();
    if (!editingTenant) return;
    setMsg(''); setErr('');
    try {
      const res = await apiFetch(`/api/admin/tenants/${editingTenant.id}`, { method: 'PUT', body: JSON.stringify(editingTenant) });
      setMsg(res.message);
      setEditingTenant(null);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function toggleTenantActive(tenant) {
    setMsg(''); setErr('');
    try {
      const res = await apiFetch(`/api/admin/tenants/${tenant.id}`, { method: 'PUT', body: JSON.stringify({ is_active: !tenant.is_active }) });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function createProduct(e) {
    e.preventDefault();
    setMsg(''); setErr('');
    try {
      const res = await apiFetch('/api/admin/products', { method: 'POST', body: JSON.stringify(newProd) });
      setMsg(res.message);
      setNewProd({ name: '', variant: '', unit: 'box', global_price: 60000, image_color: '#18181b' });
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function saveGlobalPrice(product) {
    setMsg(''); setErr('');
    try {
      const res = await apiFetch(`/api/admin/products/${product.id}`, {
        method: 'PUT',
        body: JSON.stringify({ global_price: Number(globalPriceEdits[product.id] ?? product.global_price) }),
      });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function updateProductDetails(e) {
    e.preventDefault();
    if (!editingProduct) return;
    setMsg(''); setErr('');
    try {
      const res = await apiFetch(`/api/admin/products/${editingProduct.id}`, { method: 'PUT', body: JSON.stringify(editingProduct) });
      setMsg(res.message);
      setEditingProduct(null);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function toggleProductActive(product) {
    setMsg(''); setErr('');
    try {
      const res = await apiFetch(`/api/admin/products/${product.id}`, { method: 'PUT', body: JSON.stringify({ is_active: !product.is_active }) });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function saveTenantPrice(e) {
    e.preventDefault();
    setMsg(''); setErr('');
    try {
      const res = await apiFetch('/api/admin/tenant-prices', { method: 'PUT', body: JSON.stringify(tenantPriceForm) });
      setMsg(res.message);
      setTenantPriceForm((p) => ({ ...p, price: '' }));
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function deleteTenantPrice(tenantId, productId) {
    setMsg(''); setErr('');
    try {
      const res = await apiFetch(`/api/admin/tenant-prices/${tenantId}/${productId}`, { method: 'DELETE' });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function createKasirFromQuota(e) {
    e.preventDefault();
    setMsg(''); setErr('');
    try {
      const res = await apiFetch('/api/admin/users/activate-from-quota', { method: 'POST', body: JSON.stringify(quotaUserForm) });
      setMsg(res.message);
      setQuotaUserForm((p) => ({ ...p, name: '', email: '' }));
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function toggleKasirActive(userId) {
    setMsg(''); setErr('');
    try {
      const res = await apiFetch(`/api/admin/users/${userId}/toggle-active`, { method: 'POST' });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function submitUserRequest(e) {
    e.preventDefault();
    setMsg(''); setErr('');
    try {
      const res = await apiFetch('/api/admin/user-requests', { method: 'POST', body: JSON.stringify(reqForm) });
      setMsg(res.message);
      setReqForm((p) => ({ ...p, candidate_names: '', candidate_emails: '', payment_proof: '' }));
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function submitRequestPayment(reqId) {
    const payment_method = window.prompt('Metode pembayaran:', 'Transfer BCA');
    if (!payment_method) return;
    const payment_proof = window.prompt('Nomor Referensi / Bukti Transfer:', '');
    if (!payment_proof) return;
    setMsg(''); setErr('');
    try {
      const res = await apiFetch(`/api/admin/user-requests/${reqId}/pay`, { method: 'POST', body: JSON.stringify({ payment_method, payment_proof }) });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function handleVoidRefund(trxId, action) {
    setMsg(''); setErr('');
    const reason = action === 'REJECT_VOID' ? '' : window.prompt(`Alasan ${action}:`, 'Kesalahan input / permintaan pelanggan') || '';
    try {
      const res = await apiFetch(`/api/admin/transactions/${trxId}/void-refund`, { method: 'POST', body: JSON.stringify({ action, reason }) });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  function openCorrectShiftModal(shift) {
    setCorrectingShift(shift);
    setShiftCorrectForm({
      closing_cash_physical: String(shift.closing_cash_physical ?? shift.expected_cash ?? 0),
      reason: 'Rekonsiliasi ulang kas & stok fisik',
      stock_corrections: {},
    });
  }

  async function submitShiftCorrection(e) {
    e.preventDefault();
    if (!correctingShift) return;
    setMsg(''); setErr('');
    const stockList = Object.entries(shiftCorrectForm.stock_corrections)
      .map(([product_id, quantity]) => ({ product_id: Number(product_id), quantity: Number(quantity) }))
      .filter((s) => Number.isFinite(s.quantity) && s.quantity !== 0);
    try {
      const res = await apiFetch(`/api/admin/shifts/${correctingShift.id}/correct`, {
        method: 'POST',
        body: JSON.stringify({
          closing_cash_physical: Number(shiftCorrectForm.closing_cash_physical),
          reason: shiftCorrectForm.reason,
          stock_corrections: stockList,
        }),
      });
      setMsg(res.message);
      setCorrectingShift(null);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function createParentOutlet(e) {
    e.preventDefault();
    setMsg(''); setErr('');
    try {
      const res = await apiFetch('/api/admin/parent-outlets', { method: 'POST', body: JSON.stringify(newParentOutlet) });
      setMsg(res.message);
      setNewParentOutlet({ code: '', name: '', location: '', pic_name: '', phone: '' });
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function toggleParentOutletActive(po) {
    setMsg(''); setErr('');
    try {
      const res = await apiFetch(`/api/admin/parent-outlets/${po.id}`, { method: 'PUT', body: JSON.stringify({ is_active: !po.is_active }) });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function createPartner(e) {
    e.preventDefault();
    setMsg(''); setErr('');
    try {
      const res = await apiFetch('/api/admin/partners', { method: 'POST', body: JSON.stringify(newPartner) });
      setMsg(res.message);
      setNewPartner((p) => ({ ...p, partner_code: '', pic_name: '', phone: '' }));
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function togglePartnerStatus(prt) {
    setMsg(''); setErr('');
    try {
      const nextStatus = prt.status === 'aktif' ? 'nonaktif' : 'aktif';
      const res = await apiFetch(`/api/admin/partners/${prt.id}`, { method: 'PUT', body: JSON.stringify({ status: nextStatus }) });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function createConsignment(e) {
    e.preventDefault();
    setMsg(''); setErr('');
    try {
      const res = await apiFetch('/api/admin/consignments', { method: 'POST', body: JSON.stringify(newConsignment) });
      setMsg(res.message);
      setNewConsignment((p) => ({ ...p, qty_sent: 10, notes: '' }));
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function verifyConsignmentReturn(id, status) {
    setMsg(''); setErr('');
    try {
      const res = await apiFetch(`/api/admin/consignment-returns/${id}/verify`, { method: 'POST', body: JSON.stringify({ status }) });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  if (!dash) return <div className="p-4 text-xs text-[#625547]">Memuat data...</div>;

  const pendingVoidCount = transactions.filter((t) => t.status === 'VOID_PENDING').length;
  const pendingReturnCount = consignmentReturns.filter((r) => r.status === 'Menunggu Verifikasi').length;

  const navItems = [
    { id: 'revenue', label: 'Revenue & Ringkasan', icon: BarChart3 },
    { id: 'stock', label: 'Laporan Stok', icon: Package },
    { id: 'parent_outlets', label: `Outlet Induk (${parentOutlets.length})`, icon: Store },
    { id: 'partners', label: `Manajemen Mitra (${partners.length})`, icon: Handshake },
    { id: 'consignments', label: `Retur & Konsinyasi${pendingReturnCount > 0 ? ` (${pendingReturnCount})` : ''}`, icon: ArrowLeftRight },
    { id: 'tenants', label: `Tenant (${tenants.length})`, icon: Building2 },
    { id: 'products', label: `Produk & Harga (${productsData.products.length})`, icon: Tag },
    { id: 'price_history', label: 'Riwayat Harga', icon: History },
    { id: 'users', label: `User & Kuota (${dash.quota.used_quota}/${dash.quota.total_quota})`, icon: Users },
    { id: 'transactions', label: `Transaksi & Void${pendingVoidCount > 0 ? ` (${pendingVoidCount})` : ''}`, icon: RotateCcw },
    { id: 'shifts_audit', label: 'Shift & Audit Log', icon: ClipboardList },
  ];

  const activeNav = navItems.find((n) => n.id === page);

  return (
    <div className="flex flex-col md:flex-row gap-4 items-start">
      {/* MOBILE SIDEBAR TOGGLE */}
      <div className="no-print md:hidden w-full flex items-center justify-between data-card px-3 py-2 text-xs">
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
      <aside className={`no-print w-full md:w-52 shrink-0 data-card p-2 space-y-0.5 md:sticky md:top-16 ${mobileMenuOpen ? 'block' : 'hidden'} ${sidebarOpen ? 'md:block' : 'md:hidden'}`}>
        <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#8C7D6E] flex items-center justify-between">
          <span>Menu Admin User</span>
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
                active
                  ? 'bg-[#4F5B2A] text-white'
                  : 'text-[#625547] hover:bg-[#EDE4D3] hover:text-[#231B14]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </aside>

      {/* MAIN CONTENT AREA */}
      <div className="flex-1 min-w-0 w-full space-y-4">
        {msg && <div className="no-print px-3 py-2 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs">{msg}</div>}
        {err && <div className="no-print px-3 py-2 rounded border border-red-200 bg-red-50 text-red-700 text-xs">{err}</div>}

        {/* PAGE HEADER + GLOBAL EXPORT ACTIONS ON REPORT PAGES */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2">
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
          {(page === 'revenue' || page === 'stock' || page === 'transactions') && (
            <div className="flex gap-2 text-xs">
              <button
                onClick={() => setExportModalOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#D8C9A8] bg-white hover:bg-[#EDE4D3] font-medium cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" /> Ekspor Excel (.xlsx)
              </button>
              <button
                onClick={() => window.print()}
                className="px-2.5 py-1 rounded bg-[#4F5B2A] text-white hover:bg-[#353E1B] font-medium cursor-pointer"
              >
                Cetak PDF
              </button>
            </div>
          )}
        </div>

        {/* SHARED FILTER BAR (FOR REVENUE, STOCK, TRANSACTIONS) */}
        {(page === 'revenue' || page === 'stock' || page === 'transactions') && (
          <div className="no-print data-card p-3 flex flex-wrap items-center gap-2 text-xs">
            {[
              { id: 'today', label: 'Hari Ini' },
              { id: '7d', label: '7H' },
              { id: 'this_month', label: 'Bulan Ini' },
              { id: 'last_month', label: 'Bulan Lalu' },
              { id: 'all', label: 'Semua' },
            ].map((p) => (
              <button key={p.id} onClick={() => quickDatePreset(p.id)} className="px-2 py-1 rounded border border-[#D8C9A8] hover:bg-[#EDE4D3] cursor-pointer">
                {p.label}
              </button>
            ))}
            <input type="date" value={filters.start_date} onChange={(e) => applyFilter({ ...filters, start_date: e.target.value })} className="px-2 py-1 rounded border border-[#D8C9A8]" />
            <input type="date" value={filters.end_date} onChange={(e) => applyFilter({ ...filters, end_date: e.target.value })} className="px-2 py-1 rounded border border-[#D8C9A8]" />
            <select value={filters.tenant_id} onChange={(e) => applyFilter({ ...filters, tenant_id: e.target.value })} className="px-2 py-1 rounded border border-[#D8C9A8]">
              <option value="">Semua Tenant</option>
              {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <select value={filters.user_id} onChange={(e) => applyFilter({ ...filters, user_id: e.target.value })} className="px-2 py-1 rounded border border-[#D8C9A8]">
              <option value="">Semua Kasir</option>
              {usersData.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
            <select value={filters.product_id} onChange={(e) => applyFilter({ ...filters, product_id: e.target.value })} className="px-2 py-1 rounded border border-[#D8C9A8]">
              <option value="">Semua Produk</option>
              {productsData.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {page !== 'stock' && (
              <>
                <select value={filters.payment_method} onChange={(e) => applyFilter({ ...filters, payment_method: e.target.value })} className="px-2 py-1 rounded border border-[#D8C9A8]">
                  <option value="">Semua Metode</option>
                  {['Tunai', 'QRIS', 'Transfer', 'Debit/E-Wallet'].map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                <select value={filters.status} onChange={(e) => applyFilter({ ...filters, status: e.target.value })} className="px-2 py-1 rounded border border-[#D8C9A8]">
                  <option value="">Semua Status</option>
                  {['PAID', 'VOID_PENDING', 'VOID', 'REFUND'].map((st) => <option key={st} value={st}>{st}</option>)}
                </select>
              </>
            )}
            {(filters.start_date || filters.end_date || filters.tenant_id || filters.user_id || filters.product_id || filters.payment_method || filters.status) && (
              <button
                type="button"
                onClick={() => applyFilter({ start_date: '', end_date: '', tenant_id: '', user_id: '', product_id: '', payment_method: '', status: '' })}
                className="px-2 py-1 rounded border border-[#D8C9A8] text-[#C0392B] hover:bg-[#FDEDEC] cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>
        )}

        {/* PAGE 1: REVENUE & RINGKASAN */}
        {page === 'revenue' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="data-card p-3">
                <div className="text-[11px] text-[#625547]">Total Revenue (PAID)</div>
                <div className="text-lg font-bold text-[#231B14]">{formatRp(dash.summary.total_revenue)}</div>
              </div>
              <div className="data-card p-3">
                <div className="text-[11px] text-[#625547]">Transaksi</div>
                <div className="text-lg font-bold text-[#231B14]">{dash.summary.total_transactions}</div>
              </div>
              <div className="data-card p-3">
                <div className="text-[11px] text-[#625547]">Box Terjual</div>
                <div className="text-lg font-bold text-[#231B14]">{dash.summary.total_boxes}</div>
              </div>
              <div className="data-card p-3">
                <div className="text-[11px] text-[#625547]">Rata-rata Transaksi</div>
                <div className="text-lg font-bold text-[#231B14]">{formatRp(dash.summary.avg_transaction_value)}</div>
              </div>
            </div>

            <div className="data-card overflow-x-auto">
              <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] text-xs font-semibold text-[#4A3E33]">
                Revenue per Tenant / Kasir
              </div>
              <table className="w-full text-xs text-left">
                <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                  <tr>
                    <th className="px-3 py-2"># / Tenant</th>
                    <th className="px-3 py-2">Kasir</th>
                    <th className="px-3 py-2 text-right">Revenue</th>
                    <th className="px-3 py-2 text-right">Trx</th>
                    <th className="px-3 py-2 text-right">Box</th>
                    <th className="px-3 py-2 text-right">Avg</th>
                    <th className="px-3 py-2 text-right">Target / Realisasi</th>
                    <th className="px-3 py-2">Shift</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDE4D3]">
                  {dash.tenant_rows.map((r, idx) => {
                    const pct = r.daily_target > 0 ? Math.round((r.revenue / r.daily_target) * 100) : 0;
                    return (
                      <tr key={r.tenant_id} className="hover:bg-[#FAF6EE]">
                        <td className="px-3 py-2 font-medium text-[#231B14]">{idx + 1}. {r.tenant_name} <span className="text-[#8C7D6E]">({r.location})</span></td>
                        <td className="px-3 py-2 text-[#625547]">{r.kasir_names}</td>
                        <td className="px-3 py-2 text-right font-semibold">{formatRp(r.revenue)}</td>
                        <td className="px-3 py-2 text-right">{r.trx_count}</td>
                        <td className="px-3 py-2 text-right">{r.box_count}</td>
                        <td className="px-3 py-2 text-right">{formatRp(r.avg_trx)}</td>
                        <td className="px-3 py-2 text-right">{pct}% ({formatRp(r.daily_target)})</td>
                        <td className="px-3 py-2">
                          <span className="px-1.5 py-0.5 rounded bg-[#FAF6EE] border border-[#D8C9A8]">
                            {r.shift_status === 'open' ? 'Buka' : r.shift_status === 'closed' ? 'Tutup' : '-'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="data-card overflow-hidden">
                <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] text-xs font-semibold text-[#4A3E33]">Tren Bulanan</div>
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-[#EDE4D3]">
                    {(dash.monthly_trend || []).map((m) => (
                      <tr key={m.month}>
                        <td className="px-3 py-1.5 text-[#625547]">{m.month} ({m.trx_count}x)</td>
                        <td className="px-3 py-1.5 text-right font-semibold">{formatRp(m.revenue)}</td>
                      </tr>
                    ))}
                    {(dash.monthly_trend || []).length === 0 && <tr><td className="p-3 text-[#8C7D6E]">Kosong</td></tr>}
                  </tbody>
                </table>
              </div>

              <div className="data-card overflow-hidden">
                <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] text-xs font-semibold text-[#4A3E33]">Tren Harian</div>
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-[#EDE4D3]">
                    {dash.daily_trend.map((d) => (
                      <tr key={d.day}>
                        <td className="px-3 py-1.5 text-[#625547]">{d.day} ({d.trx_count}x)</td>
                        <td className="px-3 py-1.5 text-right font-semibold">{formatRp(d.revenue)}</td>
                      </tr>
                    ))}
                    {dash.daily_trend.length === 0 && <tr><td className="p-3 text-[#8C7D6E]">Kosong</td></tr>}
                  </tbody>
                </table>
              </div>

              <div className="data-card overflow-hidden">
                <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] text-xs font-semibold text-[#4A3E33]">Produk Terlaris</div>
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-[#EDE4D3]">
                    {dash.top_products.map((p) => (
                      <tr key={p.product_id}>
                        <td className="px-3 py-1.5">{p.product_name} ({p.total_qty} box)</td>
                        <td className="px-3 py-1.5 text-right font-semibold">{formatRp(p.total_revenue)}</td>
                      </tr>
                    ))}
                    {dash.top_products.length === 0 && <tr><td className="p-3 text-[#8C7D6E]">Kosong</td></tr>}
                  </tbody>
                </table>
              </div>

              <div className="data-card overflow-hidden">
                <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] text-xs font-semibold text-[#4A3E33]">Metode Pembayaran</div>
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-[#EDE4D3]">
                    {dash.payment_breakdown.map((pm) => (
                      <tr key={pm.payment_method}>
                        <td className="px-3 py-1.5">{pm.payment_method} ({pm.trx_count}x)</td>
                        <td className="px-3 py-1.5 text-right font-semibold">{formatRp(pm.total_amount)}</td>
                      </tr>
                    ))}
                    {dash.payment_breakdown.length === 0 && <tr><td className="p-3 text-[#8C7D6E]">Kosong</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* PAGE 2: LAPORAN STOK (PER SUB-HALAMAN) */}
        {page === 'stock' && (
          <div className="space-y-3">
            <div className="no-print flex flex-wrap gap-1.5 border-b border-[#D8C9A8] pb-2">
              {[
                { id: 'summary', label: `Rekap Stok Shift (${dash.stock_report.length})` },
                { id: 'in', label: `Riwayat Barang Masuk (${(dash.stock_in_logs || []).length})` },
                { id: 'out', label: `Pengurangan Stok / Rusak (${(dash.stock_out_logs || []).length})` },
              ].map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => setStockSubPage(sp.id)}
                  className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer border ${
                    stockSubPage === sp.id
                      ? 'bg-[#4F5B2A] text-white border-[#4F5B2A]'
                      : 'bg-white text-[#4A3E33] border-[#D8C9A8] hover:bg-[#EDE4D3]'
                  }`}
                >
                  {sp.label}
                </button>
              ))}
            </div>

            {stockSubPage === 'summary' && (
              <div className="data-card overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                    <tr>
                      <th className="px-3 py-2">Tenant / Shift</th>
                      <th className="px-3 py-2">Produk</th>
                      <th className="px-3 py-2 text-right">Awal</th>
                      <th className="px-3 py-2 text-right">Masuk</th>
                      <th className="px-3 py-2 text-right">Terjual</th>
                      <th className="px-3 py-2 text-right">Rusak/Exp</th>
                      <th className="px-3 py-2 text-right">Retur Void</th>
                      <th className="px-3 py-2 text-right">Koreksi</th>
                      <th className="px-3 py-2 text-right">Sisa Sistem</th>
                      <th className="px-3 py-2 text-right">Fisik Akhir</th>
                      <th className="px-3 py-2 text-right">Selisih</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDE4D3]">
                    {dash.stock_report.map((s) => (
                      <tr key={`${s.shift_id}-${s.product_id}`}>
                        <td className="px-3 py-2">
                          <div className="font-medium">{s.tenant_name}</div>
                          <div className="text-[11px] text-[#625547]">{s.kasir_name} • {formatDateTime(s.shift_opened_at)}</div>
                        </td>
                        <td className="px-3 py-2">{s.product_name}</td>
                        <td className="px-3 py-2 text-right">{s.initial_stock}</td>
                        <td className="px-3 py-2 text-right">+{s.stock_in}</td>
                        <td className="px-3 py-2 text-right">-{s.sold}</td>
                        <td className="px-3 py-2 text-right">-{s.damaged_expired}</td>
                        <td className="px-3 py-2 text-right">+{s.void_return}</td>
                        <td className="px-3 py-2 text-right">{s.admin_correction}</td>
                        <td className="px-3 py-2 text-right font-semibold">{s.system_remaining}</td>
                        <td className="px-3 py-2 text-right">{s.closing_physical ?? '-'}</td>
                        <td className={`px-3 py-2 text-right font-semibold ${s.variance && s.variance !== 0 ? 'text-red-600' : ''}`}>
                          {s.variance === null ? '-' : s.variance > 0 ? `+${s.variance}` : s.variance}
                        </td>
                      </tr>
                    ))}
                    {dash.stock_report.length === 0 && <tr><td colSpan={11} className="p-4 text-center text-[#8C7D6E]">Belum ada shift tercatat.</td></tr>}
                  </tbody>
                </table>
              </div>
            )}

            {stockSubPage === 'in' && (
              <div className="data-card overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                    <tr>
                      <th className="px-3 py-2">Waktu</th>
                      <th className="px-3 py-2">Tenant</th>
                      <th className="px-3 py-2">Produk</th>
                      <th className="px-3 py-2">Jenis</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2">Sumber / Keterangan</th>
                      <th className="px-3 py-2">Oleh</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDE4D3]">
                    {(dash.stock_in_logs || []).map((l) => (
                      <tr key={l.id}>
                        <td className="px-3 py-1.5 text-[#625547] whitespace-nowrap">{formatDateTime(l.created_at)}</td>
                        <td className="px-3 py-1.5 font-medium">{l.tenant_name}</td>
                        <td className="px-3 py-1.5">{l.product_name}</td>
                        <td className="px-3 py-1.5">{l.movement_type === 'initial' ? 'Stok Awal' : 'Stok Masuk'}</td>
                        <td className="px-3 py-1.5 text-right font-semibold text-[#4F5B2A]">+{l.quantity}</td>
                        <td className="px-3 py-1.5 text-[#625547]">{l.reason || '-'}</td>
                        <td className="px-3 py-1.5 text-[#625547]">{l.user_name}</td>
                      </tr>
                    ))}
                    {(dash.stock_in_logs || []).length === 0 && (
                      <tr><td colSpan={7} className="p-4 text-center text-[#8C7D6E]">Belum ada riwayat barang masuk sesuai filter.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {stockSubPage === 'out' && (
              <div className="data-card overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                    <tr>
                      <th className="px-3 py-2">Waktu</th>
                      <th className="px-3 py-2">Tenant</th>
                      <th className="px-3 py-2">Produk</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2">Alasan</th>
                      <th className="px-3 py-2">Oleh</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDE4D3]">
                    {(dash.stock_out_logs || []).map((l) => (
                      <tr key={l.id}>
                        <td className="px-3 py-1.5 text-[#625547] whitespace-nowrap">{formatDateTime(l.created_at)}</td>
                        <td className="px-3 py-1.5 font-medium">{l.tenant_name}</td>
                        <td className="px-3 py-1.5">{l.product_name}</td>
                        <td className="px-3 py-1.5 text-right font-semibold text-red-600">-{l.quantity}</td>
                        <td className="px-3 py-1.5 text-[#625547]">{l.reason || '-'}</td>
                        <td className="px-3 py-1.5 text-[#625547]">{l.user_name}</td>
                      </tr>
                    ))}
                    {(dash.stock_out_logs || []).length === 0 && (
                      <tr><td colSpan={6} className="p-4 text-center text-[#8C7D6E]">Tidak ada pengurangan stok sesuai filter.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* PAGE: PENGELOLAAN OUTLET INDUK */}
        {page === 'parent_outlets' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <form onSubmit={createParentOutlet} className="data-card p-4 space-y-2.5 h-fit text-xs">
              <div className="font-semibold text-[#231B14]">Tambah Outlet Induk</div>
              <input required value={newParentOutlet.code} onChange={(e) => setNewParentOutlet({ ...newParentOutlet, code: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Kode (cth: IND-BPN)" />
              <input required value={newParentOutlet.name} onChange={(e) => setNewParentOutlet({ ...newParentOutlet, name: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Nama Outlet Induk" />
              <input required value={newParentOutlet.location} onChange={(e) => setNewParentOutlet({ ...newParentOutlet, location: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Lokasi / Kota" />
              <input value={newParentOutlet.pic_name} onChange={(e) => setNewParentOutlet({ ...newParentOutlet, pic_name: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Nama PIC" />
              <input value={newParentOutlet.phone} onChange={(e) => setNewParentOutlet({ ...newParentOutlet, phone: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="No Telepon" />
              <button type="submit" className="w-full py-1.5 rounded bg-[#4F5B2A] text-white font-medium cursor-pointer">Simpan Outlet Induk</button>
            </form>

            <div className="lg:col-span-2 data-card overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                  <tr>
                    <th className="px-3 py-2">Kode</th>
                    <th className="px-3 py-2">Nama Outlet Induk</th>
                    <th className="px-3 py-2">PIC / Telp</th>
                    <th className="px-3 py-2 text-right">Mitra</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDE4D3]">
                  {parentOutlets.map((po) => (
                    <tr key={po.id}>
                      <td className="px-3 py-2 font-mono font-semibold">{po.code}</td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-[#231B14]">{po.name}</div>
                        <div className="text-[#625547]">{po.location}</div>
                      </td>
                      <td className="px-3 py-2">{po.pic_name || '-'} <div className="text-[#625547]">{po.phone}</div></td>
                      <td className="px-3 py-2 text-right font-semibold">{po.partner_count}</td>
                      <td className="px-3 py-2">{po.is_active ? 'Aktif' : 'Nonaktif'}</td>
                      <td className="px-3 py-2 text-right">
                        <button onClick={() => toggleParentOutletActive(po)} className="px-2 py-0.5 rounded border border-[#D8C9A8] hover:bg-[#EDE4D3] cursor-pointer">
                          {po.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* PAGE: MANAJEMEN MITRA SHOWCASE */}
        {page === 'partners' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <form onSubmit={createPartner} className="data-card p-4 space-y-2.5 h-fit text-xs">
              <div className="font-semibold text-[#231B14]">Daftarkan Mitra Showcase</div>
              <select value={newPartner.tenant_id} onChange={(e) => setNewPartner({ ...newPartner, tenant_id: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]">
                {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <select value={newPartner.parent_outlet_id} onChange={(e) => setNewPartner({ ...newPartner, parent_outlet_id: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]">
                <option value="">-- Pilih Outlet Induk --</option>
                {parentOutlets.map((po) => <option key={po.id} value={po.id}>{po.code} — {po.name}</option>)}
              </select>
              <input required value={newPartner.partner_code} onChange={(e) => setNewPartner({ ...newPartner, partner_code: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Kode Mitra (cth: MTR-004)" />
              <input value={newPartner.pic_name} onChange={(e) => setNewPartner({ ...newPartner, pic_name: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Nama PIC Mitra" />
              <input value={newPartner.phone} onChange={(e) => setNewPartner({ ...newPartner, phone: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="No HP PIC" />
              <input type="number" step="0.5" min="0" max="100" value={newPartner.commission_pct} onChange={(e) => setNewPartner({ ...newPartner, commission_pct: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Komisi / Margin (%)" />
              <button type="submit" className="w-full py-1.5 rounded bg-[#4F5B2A] text-white font-medium cursor-pointer">Simpan Mitra</button>
            </form>

            <div className="lg:col-span-2 data-card overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                  <tr>
                    <th className="px-3 py-2">Kode</th>
                    <th className="px-3 py-2">Tenant Mitra</th>
                    <th className="px-3 py-2">Outlet Induk</th>
                    <th className="px-3 py-2">PIC</th>
                    <th className="px-3 py-2 text-right">Komisi</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDE4D3]">
                  {partners.map((prt) => (
                    <tr key={prt.id}>
                      <td className="px-3 py-2 font-mono font-semibold">{prt.partner_code}</td>
                      <td className="px-3 py-2 font-medium">{prt.tenant_name}</td>
                      <td className="px-3 py-2 text-[#625547]">{prt.parent_outlet_name || '-'}</td>
                      <td className="px-3 py-2">{prt.pic_name || '-'}</td>
                      <td className="px-3 py-2 text-right font-semibold">{prt.commission_pct}%</td>
                      <td className="px-3 py-2">{prt.status}</td>
                      <td className="px-3 py-2 text-right">
                        <button onClick={() => togglePartnerStatus(prt)} className="px-2 py-0.5 rounded border border-[#D8C9A8] hover:bg-[#EDE4D3] cursor-pointer">
                          {prt.status === 'aktif' ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* PAGE: RETUR & KONSINYASI */}
        {page === 'consignments' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <form onSubmit={createConsignment} className="data-card p-4 space-y-2.5 h-fit text-xs">
                <div className="font-semibold text-[#231B14]">Kirim Konsinyasi ke Mitra</div>
                <select value={newConsignment.parent_outlet_id} onChange={(e) => setNewConsignment({ ...newConsignment, parent_outlet_id: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]">
                  {parentOutlets.map((po) => <option key={po.id} value={po.id}>{po.name}</option>)}
                </select>
                <select value={newConsignment.tenant_id} onChange={(e) => setNewConsignment({ ...newConsignment, tenant_id: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]">
                  {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <select value={newConsignment.product_id} onChange={(e) => setNewConsignment({ ...newConsignment, product_id: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]">
                  {productsData.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <input type="number" min="1" required value={newConsignment.qty_sent} onChange={(e) => setNewConsignment({ ...newConsignment, qty_sent: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Jumlah Kirim (box)" />
                <input value={newConsignment.notes} onChange={(e) => setNewConsignment({ ...newConsignment, notes: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Catatan pengiriman" />
                <button type="submit" className="w-full py-1.5 rounded bg-[#4F5B2A] text-white font-medium cursor-pointer">Kirim Konsinyasi</button>
              </form>

              <div className="lg:col-span-2 data-card overflow-x-auto">
                <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] text-xs font-semibold text-[#4A3E33]">Daftar Pengiriman Konsinyasi</div>
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                    <tr>
                      <th className="px-3 py-2">No Konsinyasi</th>
                      <th className="px-3 py-2">Dari → Ke Mitra</th>
                      <th className="px-3 py-2">Produk</th>
                      <th className="px-3 py-2 text-right">Kirim</th>
                      <th className="px-3 py-2 text-right">Retur</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDE4D3]">
                    {consignments.map((c) => (
                      <tr key={c.id}>
                        <td className="px-3 py-2 font-mono">{c.consignment_number}</td>
                        <td className="px-3 py-2">{c.parent_outlet_name} → <strong>{c.tenant_name}</strong></td>
                        <td className="px-3 py-2">{c.product_name}</td>
                        <td className="px-3 py-2 text-right font-semibold">{c.qty_sent}</td>
                        <td className="px-3 py-2 text-right text-red-600">{c.qty_returned}</td>
                        <td className="px-3 py-2">{c.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="data-card overflow-x-auto">
              <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] text-xs font-semibold text-[#4A3E33]">Verifikasi Retur Konsinyasi dari Mitra</div>
              <table className="w-full text-xs text-left">
                <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                  <tr>
                    <th className="px-3 py-2">No Retur</th>
                    <th className="px-3 py-2">Tenant / Kasir</th>
                    <th className="px-3 py-2">Produk</th>
                    <th className="px-3 py-2 text-right">Qty Retur</th>
                    <th className="px-3 py-2">Alasan</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDE4D3]">
                  {consignmentReturns.map((cr) => (
                    <tr key={cr.id}>
                      <td className="px-3 py-2 font-mono">{cr.return_number}</td>
                      <td className="px-3 py-2">{cr.tenant_name} — {cr.kasir_name}</td>
                      <td className="px-3 py-2">{cr.product_name}</td>
                      <td className="px-3 py-2 text-right font-semibold">{cr.qty_returned}</td>
                      <td className="px-3 py-2 text-[#625547]">{cr.reason}</td>
                      <td className="px-3 py-2">{cr.status}</td>
                      <td className="px-3 py-2 text-right space-x-1">
                        {cr.status === 'Menunggu Verifikasi' && (
                          <>
                            <button onClick={() => verifyConsignmentReturn(cr.id, 'Diterima')} className="px-2 py-0.5 rounded bg-[#4F5B2A] text-white cursor-pointer">Terima</button>
                            <button onClick={() => verifyConsignmentReturn(cr.id, 'Ditolak')} className="px-2 py-0.5 rounded border border-red-200 text-red-700 cursor-pointer">Tolak</button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                  {consignmentReturns.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-[#8C7D6E]">Belum ada pengajuan retur konsinyasi.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* PAGE 3: TENANTS */}
        {page === 'tenants' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <form onSubmit={createTenant} className="data-card p-4 space-y-2.5 h-fit text-xs">
              <div className="font-semibold text-[#231B14]">Tambah Tenant Baru</div>
              <input required value={newTenant.name} onChange={(e) => setNewTenant({ ...newTenant, name: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Nama Outlet" />
              <input required value={newTenant.location} onChange={(e) => setNewTenant({ ...newTenant, location: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Lokasi" />
              <input type="number" min="0" value={newTenant.daily_target} onChange={(e) => setNewTenant({ ...newTenant, daily_target: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Target Harian (Rp)" />
              <button type="submit" className="w-full py-1.5 rounded bg-[#4F5B2A] text-white font-medium cursor-pointer">Simpan</button>
            </form>

            <div className="lg:col-span-2 data-card overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                  <tr>
                    <th className="px-3 py-2">Nama Tenant</th>
                    <th className="px-3 py-2">Lokasi</th>
                    <th className="px-3 py-2 text-right">Target Harian</th>
                    <th className="px-3 py-2 text-right">Kasir</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDE4D3]">
                  {tenants.map((t) => (
                    <tr key={t.id}>
                      <td className="px-3 py-2 font-medium">{t.name}</td>
                      <td className="px-3 py-2 text-[#625547]">{t.location}</td>
                      <td className="px-3 py-2 text-right">{formatRp(t.daily_target)}</td>
                      <td className="px-3 py-2 text-right">{t.active_kasir_count}</td>
                      <td className="px-3 py-2">{t.is_active ? 'Aktif' : 'Nonaktif'}</td>
                      <td className="px-3 py-2 text-right space-x-1">
                        <button onClick={() => setEditingTenant({ ...t })} className="px-2 py-0.5 rounded border border-[#D8C9A8] hover:bg-[#EDE4D3] cursor-pointer">Edit</button>
                        <button onClick={() => toggleTenantActive(t)} className="px-2 py-0.5 rounded border border-[#D8C9A8] hover:bg-[#EDE4D3] cursor-pointer">{t.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* PAGE 4: PRODUK & HARGA */}
        {page === 'products' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <form onSubmit={createProduct} className="data-card p-4 space-y-2.5 h-fit text-xs">
                <div className="font-semibold text-[#231B14]">Tambah Produk</div>
                <input required value={newProd.name} onChange={(e) => setNewProd({ ...newProd, name: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Nama Produk" />
                <input required value={newProd.variant} onChange={(e) => setNewProd({ ...newProd, variant: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Varian" />
                <input type="number" required min="1000" value={newProd.global_price} onChange={(e) => setNewProd({ ...newProd, global_price: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Harga Global" />
                <button type="submit" className="w-full py-1.5 rounded bg-[#4F5B2A] text-white font-medium cursor-pointer">Tambah</button>
              </form>

              <div className="lg:col-span-2 data-card overflow-x-auto">
                <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] text-xs font-semibold text-[#4A3E33]">Daftar Produk &amp; Harga Global</div>
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                    <tr>
                      <th className="px-3 py-2">Produk</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Harga Global</th>
                      <th className="px-3 py-2 text-right">Ubah / Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDE4D3]">
                    {productsData.products.map((p) => (
                      <tr key={p.id}>
                        <td className="px-3 py-2 font-medium">{p.name} <span className="text-[#8C7D6E]">({p.variant})</span></td>
                        <td className="px-3 py-2">{p.is_active ? 'Aktif' : 'Nonaktif'}</td>
                        <td className="px-3 py-2 text-right font-semibold">{formatRp(p.global_price)}</td>
                        <td className="px-3 py-2 text-right space-x-1 whitespace-nowrap">
                          <input type="number" value={globalPriceEdits[p.id] ?? p.global_price} onChange={(e) => setGlobalPriceEdits({ ...globalPriceEdits, [p.id]: e.target.value })} className="w-20 px-2 py-0.5 rounded border border-[#D8C9A8]" />
                          <button onClick={() => saveGlobalPrice(p)} className="px-2 py-0.5 rounded bg-[#4F5B2A] text-white cursor-pointer">Simpan</button>
                          <button onClick={() => setEditingProduct({ ...p })} className="px-2 py-0.5 rounded border border-[#D8C9A8] cursor-pointer">Edit</button>
                          <button onClick={() => toggleProductActive(p)} className="px-2 py-0.5 rounded border border-[#D8C9A8] cursor-pointer">{p.is_active ? 'Nonaktif' : 'Aktif'}</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <form onSubmit={saveTenantPrice} className="data-card p-4 space-y-2.5 h-fit text-xs">
                <div className="font-semibold text-[#231B14]">Atur Harga Spesifik Tenant</div>
                <select value={tenantPriceForm.tenant_id} onChange={(e) => setTenantPriceForm({ ...tenantPriceForm, tenant_id: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]">
                  {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <select value={tenantPriceForm.product_id} onChange={(e) => setTenantPriceForm({ ...tenantPriceForm, product_id: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]">
                  {productsData.products.map((p) => <option key={p.id} value={p.id}>{p.name} ({formatRp(p.global_price)})</option>)}
                </select>
                <input type="number" required min="1000" value={tenantPriceForm.price} onChange={(e) => setTenantPriceForm({ ...tenantPriceForm, price: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Harga Khusus" />
                <button type="submit" className="w-full py-1.5 rounded bg-[#4F5B2A] text-white font-medium cursor-pointer">Simpan Harga Khusus</button>
              </form>

              <div className="lg:col-span-2 data-card overflow-x-auto">
                <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] text-xs font-semibold text-[#4A3E33]">Harga Spesifik Tenant</div>
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                    <tr>
                      <th className="px-3 py-2">Tenant</th>
                      <th className="px-3 py-2">Produk</th>
                      <th className="px-3 py-2 text-right">Harga</th>
                      <th className="px-3 py-2 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDE4D3]">
                    {productsData.tenant_prices.map((tp) => {
                      const prod = productsData.products.find((p) => p.id === tp.product_id);
                      return (
                        <tr key={tp.id}>
                          <td className="px-3 py-2 font-medium">{tp.tenant_name}</td>
                          <td className="px-3 py-2">{prod?.name || tp.product_id}</td>
                          <td className="px-3 py-2 text-right font-semibold">{formatRp(tp.price)}</td>
                          <td className="px-3 py-2 text-right">
                            <button onClick={() => deleteTenantPrice(tp.tenant_id, tp.product_id)} className="px-2 py-0.5 rounded border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer">Hapus</button>
                          </td>
                        </tr>
                      );
                    })}
                    {productsData.tenant_prices.length === 0 && <tr><td colSpan={4} className="p-4 text-center text-[#8C7D6E]">Semua tenant mengikuti harga global.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* PAGE 5: RIWAYAT HARGA */}
        {page === 'price_history' && (
          <div className="data-card overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                <tr>
                  <th className="px-3 py-2">Waktu</th>
                  <th className="px-3 py-2">Produk</th>
                  <th className="px-3 py-2">Cakupan</th>
                  <th className="px-3 py-2">Perubahan</th>
                  <th className="px-3 py-2">Oleh</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDE4D3]">
                {priceHistory.map((ph) => (
                  <tr key={ph.id}>
                    <td className="px-3 py-2 text-[#625547]">{formatDateTime(ph.changed_at)}</td>
                    <td className="px-3 py-2 font-medium">{ph.product_name}</td>
                    <td className="px-3 py-2">{ph.tenant_name || 'Global'}</td>
                    <td className="px-3 py-2">{ph.old_price ? formatRp(ph.old_price) : '-'} → <strong>{formatRp(ph.new_price)}</strong></td>
                    <td className="px-3 py-2 text-[#625547]">{ph.changed_by_name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* PAGE 6: USER & KUOTA */}
        {page === 'users' && (
          <div className="space-y-4">
            <div className="data-card p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>
                Kuota Aktif: <strong>{usersData.quota.used_quota}/{usersData.quota.total_quota}</strong> ({usersData.quota.remaining_quota} slot tersisa)
              </span>
              <span className="text-[#625547]">Tarif Tambah User: <strong>{formatRp(usersData.user_addition_price)}/user</strong></span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <form onSubmit={submitUserRequest} className="data-card p-4 space-y-2.5">
                <div className="font-semibold text-[#231B14]">Ajukan Tambah User Kasir (Berbayar)</div>
                <div className="grid grid-cols-2 gap-2">
                  <select value={reqForm.tenant_id} onChange={(e) => setReqForm({ ...reqForm, tenant_id: e.target.value })} className="px-2.5 py-1.5 rounded border border-[#D8C9A8]">
                    {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                  <input type="number" min="1" value={reqForm.requested_count} onChange={(e) => setReqForm({ ...reqForm, requested_count: Number(e.target.value) })} className="px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Jumlah" />
                </div>
                <input required value={reqForm.candidate_names} onChange={(e) => setReqForm({ ...reqForm, candidate_names: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Nama calon kasir" />
                <input required value={reqForm.candidate_emails} onChange={(e) => setReqForm({ ...reqForm, candidate_emails: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Email calon kasir" />
                <div className="grid grid-cols-2 gap-2">
                  <input value={reqForm.payment_method} onChange={(e) => setReqForm({ ...reqForm, payment_method: e.target.value })} className="px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Metode Bayar" />
                  <input value={reqForm.payment_proof} onChange={(e) => setReqForm({ ...reqForm, payment_proof: e.target.value })} className="px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="No Ref / Bukti (opsional)" />
                </div>
                <div className="flex justify-between items-center pt-1">
                  <span>Total Budget: <strong>{formatRp(usersData.user_addition_price * (Number(reqForm.requested_count) || 1))}</strong></span>
                  <button type="submit" className="px-3 py-1.5 rounded bg-[#4F5B2A] text-white font-medium cursor-pointer">Kirim Permintaan</button>
                </div>
              </form>

              <form onSubmit={createKasirFromQuota} className="data-card p-4 space-y-2.5 h-fit">
                <div className="font-semibold text-[#231B14]">Tambah Kasir dari Sisa Kuota ({usersData.quota.remaining_quota} slot)</div>
                <select value={quotaUserForm.tenant_id} onChange={(e) => setQuotaUserForm({ ...quotaUserForm, tenant_id: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]">
                  {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <input required value={quotaUserForm.name} onChange={(e) => setQuotaUserForm({ ...quotaUserForm, name: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Nama Kasir" />
                <input type="email" required value={quotaUserForm.email} onChange={(e) => setQuotaUserForm({ ...quotaUserForm, email: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Email Kasir" />
                <button type="submit" disabled={usersData.quota.remaining_quota <= 0} className="w-full py-1.5 rounded bg-[#4F5B2A] text-white font-medium cursor-pointer disabled:opacity-50">
                  Aktifkan Kasir
                </button>
              </form>
            </div>

            <div className="data-card overflow-x-auto">
              <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] text-xs font-semibold text-[#4A3E33]">Daftar Akun Kasir</div>
              <table className="w-full text-xs text-left">
                <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                  <tr>
                    <th className="px-3 py-2">Nama</th>
                    <th className="px-3 py-2">Email</th>
                    <th className="px-3 py-2">Tenant</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDE4D3]">
                  {usersData.users.map((u) => (
                    <tr key={u.id}>
                      <td className="px-3 py-2 font-medium">{u.name}</td>
                      <td className="px-3 py-2 text-[#625547]">{u.email}</td>
                      <td className="px-3 py-2">{u.tenant_name}</td>
                      <td className="px-3 py-2">{u.is_active ? 'Aktif' : 'Nonaktif'}</td>
                      <td className="px-3 py-2 text-right">
                        <button onClick={() => toggleKasirActive(u.id)} className="px-2.5 py-0.5 rounded border border-[#D8C9A8] hover:bg-[#EDE4D3] cursor-pointer">
                          {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="data-card overflow-x-auto">
              <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] text-xs font-semibold text-[#4A3E33]">Riwayat Permintaan Tambah User</div>
              <table className="w-full text-xs text-left">
                <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                  <tr>
                    <th className="px-3 py-2">Waktu</th>
                    <th className="px-3 py-2">Tenant</th>
                    <th className="px-3 py-2">Calon</th>
                    <th className="px-3 py-2 text-right">Budget</th>
                    <th className="px-3 py-2">Bayar</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDE4D3]">
                  {requests.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 text-[#625547]">{formatDateTime(r.created_at)}</td>
                      <td className="px-3 py-2 font-medium">{r.tenant_name}</td>
                      <td className="px-3 py-2">{r.requested_count}x ({r.candidate_names})</td>
                      <td className="px-3 py-2 text-right font-semibold">{formatRp(r.total_budget)}</td>
                      <td className="px-3 py-2">{r.verification_status}</td>
                      <td className="px-3 py-2">{r.status}</td>
                      <td className="px-3 py-2 text-right">
                        {r.verification_status === 'Belum Bayar' && !['Disetujui', 'Ditolak', 'Kedaluwarsa'].includes(r.status) && (
                          <button onClick={() => submitRequestPayment(r.id)} className="px-2 py-0.5 rounded bg-[#4F5B2A] text-white cursor-pointer">Upload Bukti</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* PAGE 7: TRANSAKSI & VOID */}
        {page === 'transactions' && (
          <div className="data-card overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                <tr>
                  <th className="px-3 py-2">No Transaksi</th>
                  <th className="px-3 py-2">Tenant / Kasir</th>
                  <th className="px-3 py-2">Item</th>
                  <th className="px-3 py-2">Metode</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDE4D3]">
                {transactions.map((tr) => (
                  <tr key={tr.id}>
                    <td className="px-3 py-2 font-mono">{tr.trx_number} <span className="text-[#8C7D6E] font-sans">({formatDateTime(tr.created_at)})</span></td>
                    <td className="px-3 py-2">{tr.tenant_name} — {tr.kasir_name}</td>
                    <td className="px-3 py-2 text-[#625547]">{tr.items.map((i) => `${i.product_name} (${i.qty}x)`).join(', ')}</td>
                    <td className="px-3 py-2">{tr.payment_method}</td>
                    <td className="px-3 py-2 text-right font-semibold">{formatRp(tr.total_amount)}</td>
                    <td className="px-3 py-2">{tr.status} {tr.void_reason ? `(${tr.void_reason})` : ''}</td>
                    <td className="px-3 py-2 text-right space-x-1 whitespace-nowrap">
                      {tr.status === 'VOID_PENDING' && (
                        <>
                          <button onClick={() => handleVoidRefund(tr.id, 'VOID')} className="px-2 py-0.5 rounded bg-red-600 text-white cursor-pointer">Setujui Void</button>
                          <button onClick={() => handleVoidRefund(tr.id, 'REJECT_VOID')} className="px-2 py-0.5 rounded border border-[#D8C9A8] cursor-pointer">Tolak</button>
                        </>
                      )}
                      {tr.status === 'PAID' && (
                        <button onClick={() => handleVoidRefund(tr.id, 'REFUND')} className="px-2 py-0.5 rounded border border-[#D8C9A8] hover:bg-red-50 hover:text-red-700 cursor-pointer">Refund</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* PAGE 8: SHIFT & AUDIT LOG */}
        {page === 'shifts_audit' && (
          <div className="space-y-4">
            <div className="data-card overflow-x-auto">
              <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] text-xs font-semibold text-[#4A3E33]">Riwayat Shift &amp; Koreksi Pasca-Tutup</div>
              <table className="w-full text-xs text-left">
                <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                  <tr>
                    <th className="px-3 py-2">Tenant / Kasir</th>
                    <th className="px-3 py-2">Buka - Tutup</th>
                    <th className="px-3 py-2 text-right">Kas Awal</th>
                    <th className="px-3 py-2 text-right">Kas Sistem</th>
                    <th className="px-3 py-2 text-right">Kas Fisik</th>
                    <th className="px-3 py-2 text-right">Selisih</th>
                    <th className="px-3 py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDE4D3]">
                  {dash.shift_variances.map((s) => (
                    <tr key={s.id}>
                      <td className="px-3 py-2 font-medium">{s.tenant_name} — {s.kasir_name}</td>
                      <td className="px-3 py-2 text-[#625547]">{formatDateTime(s.opened_at)} → {s.closed_at ? formatDateTime(s.closed_at) : 'Buka'}</td>
                      <td className="px-3 py-2 text-right">{formatRp(s.opening_cash)}</td>
                      <td className="px-3 py-2 text-right">{s.expected_cash !== null ? formatRp(s.expected_cash) : '-'}</td>
                      <td className="px-3 py-2 text-right">{s.closing_cash_physical !== null ? formatRp(s.closing_cash_physical) : '-'}</td>
                      <td className={`px-3 py-2 text-right font-semibold ${s.cash_variance && s.cash_variance !== 0 ? 'text-red-600' : ''}`}>
                        {s.cash_variance !== null ? formatRp(s.cash_variance) : '-'}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {s.status === 'closed' && (
                          <button onClick={() => openCorrectShiftModal(s)} className="px-2 py-0.5 rounded bg-[#4F5B2A] text-white cursor-pointer">Koreksi</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="data-card overflow-x-auto">
              <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] text-xs font-semibold text-[#4A3E33]">Audit Log Aktivitas</div>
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
                      <td className="px-3 py-1.5 text-[#625547] whitespace-nowrap">{formatDateTime(l.created_at)}</td>
                      <td className="px-3 py-1.5">{l.user_name} ({l.user_role})</td>
                      <td className="px-3 py-1.5 font-mono">{l.action}</td>
                      <td className="px-3 py-1.5 font-mono text-[#625547] break-all">{l.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* MODALS */}
      {editingTenant && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <form onSubmit={updateTenant} className="data-card max-w-sm w-full p-4 space-y-3 text-xs">
            <div className="font-semibold text-[#231B14]">Edit Tenant</div>
            <input required value={editingTenant.name} onChange={(e) => setEditingTenant({ ...editingTenant, name: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" />
            <input required value={editingTenant.location} onChange={(e) => setEditingTenant({ ...editingTenant, location: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" />
            <input type="number" min="0" value={editingTenant.daily_target} onChange={(e) => setEditingTenant({ ...editingTenant, daily_target: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" />
            <div className="flex gap-2">
              <button type="submit" className="flex-1 py-1.5 rounded bg-[#4F5B2A] text-white cursor-pointer">Simpan</button>
              <button type="button" onClick={() => setEditingTenant(null)} className="flex-1 py-1.5 rounded border border-[#D8C9A8] cursor-pointer">Batal</button>
            </div>
          </form>
        </div>
      )}

      {editingProduct && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <form onSubmit={updateProductDetails} className="data-card max-w-sm w-full p-4 space-y-3 text-xs">
            <div className="font-semibold text-[#231B14]">Edit Produk</div>
            <input required value={editingProduct.name} onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" />
            <input required value={editingProduct.variant} onChange={(e) => setEditingProduct({ ...editingProduct, variant: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" />
            <input required value={editingProduct.unit} onChange={(e) => setEditingProduct({ ...editingProduct, unit: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" />
            <div className="flex gap-2">
              <button type="submit" className="flex-1 py-1.5 rounded bg-[#4F5B2A] text-white cursor-pointer">Simpan</button>
              <button type="button" onClick={() => setEditingProduct(null)} className="flex-1 py-1.5 rounded border border-[#D8C9A8] cursor-pointer">Batal</button>
            </div>
          </form>
        </div>
      )}

      {correctingShift && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <form onSubmit={submitShiftCorrection} className="data-card max-w-md w-full p-4 space-y-3 text-xs max-h-[90vh] overflow-y-auto">
            <div className="font-semibold text-[#231B14]">Koreksi Shift: {correctingShift.tenant_name}</div>
            <div>
              <label className="block text-[#625547] mb-1">Kas Fisik Akhir (Rp)</label>
              <input type="number" required min="0" value={shiftCorrectForm.closing_cash_physical} onChange={(e) => setShiftCorrectForm({ ...shiftCorrectForm, closing_cash_physical: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8] font-semibold" />
            </div>
            <div>
              <label className="block text-[#625547] mb-1">Penyesuaian Stok (+/- Box)</label>
              <div className="border border-[#D8C9A8] rounded p-2 space-y-1.5 max-h-40 overflow-y-auto">
                {productsData.products.map((p) => (
                  <div key={p.id} className="flex justify-between items-center">
                    <span>{p.name}</span>
                    <input
                      type="number"
                      placeholder="0"
                      value={shiftCorrectForm.stock_corrections[p.id] ?? ''}
                      onChange={(e) => setShiftCorrectForm({ ...shiftCorrectForm, stock_corrections: { ...shiftCorrectForm.stock_corrections, [p.id]: e.target.value } })}
                      className="w-16 px-2 py-0.5 rounded border border-[#D8C9A8] text-center"
                    />
                  </div>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-[#625547] mb-1">Alasan Koreksi (Audit)</label>
              <input required value={shiftCorrectForm.reason} onChange={(e) => setShiftCorrectForm({ ...shiftCorrectForm, reason: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" />
            </div>
            <div className="flex gap-2">
              <button type="submit" className="flex-1 py-1.5 rounded bg-[#4F5B2A] text-white cursor-pointer">Simpan Koreksi</button>
              <button type="button" onClick={() => setCorrectingShift(null)} className="flex-1 py-1.5 rounded border border-[#D8C9A8] cursor-pointer">Batal</button>
            </div>
          </form>
        </div>
      )}

      {exportModalOpen && (
        <div className="no-print fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="data-card max-w-md w-full p-4 space-y-3 text-xs">
            <div className="font-bold text-sm text-[#231B14]">Ekspor Laporan Excel (.xlsx)</div>
            <p className="text-[#625547]">
              Data mengikuti filter aktif saat ini ({filters.start_date || 'Semua'} s/d {filters.end_date || 'Semua'}).
            </p>
            <div className="space-y-1.5">
              {[
                { id: 'all', title: 'Workbook Lengkap (Semua Sheet)', desc: 'Ringkasan, Revenue Tenant, Detail Item, Stok & Selisih, Shift, Audit' },
                { id: 'sales', title: 'Penjualan & Detail Item', desc: 'Ringkasan KPI, Revenue Tenant, Detail Item & Sumber Harga' },
                { id: 'stock_shift', title: 'Stok & Rekonsiliasi Shift', desc: 'Stok Awal/Masuk/Terjual/Rusak/Selisih & Selisih Kas Shift' },
                { id: 'audit', title: 'Audit & Perubahan Harga', desc: 'Riwayat Perubahan Harga Global/Tenant & Log Aktivitas' },
              ].map((opt) => (
                <label
                  key={opt.id}
                  className={`block p-2.5 rounded border cursor-pointer ${
                    exportScope === opt.id ? 'border-[#4F5B2A] bg-[#FAF6EE]' : 'border-[#D8C9A8] hover:bg-[#FAF6EE]'
                  }`}
                >
                  <div className="flex items-center gap-2 font-semibold text-[#231B14]">
                    <input type="radio" name="exportScope" checked={exportScope === opt.id} onChange={() => setExportScope(opt.id)} />
                    {opt.title}
                  </div>
                  <div className="text-[11px] text-[#625547] pl-5 mt-0.5">{opt.desc}</div>
                </label>
              ))}
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-[#D8C9A8]">
              <button type="button" onClick={handleExportCsv} className="text-[#625547] hover:text-[#231B14] underline cursor-pointer">
                Unduh CSV Datar
              </button>
              <div className="flex gap-2">
                <button type="button" onClick={() => setExportModalOpen(false)} className="px-3 py-1.5 rounded border border-[#D8C9A8] cursor-pointer">Batal</button>
                <button type="button" onClick={() => handleExportXlsx(exportScope)} className="px-3 py-1.5 rounded bg-[#4F5B2A] text-white font-medium cursor-pointer">Unduh .xlsx</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FORMAL PRINT FOOTER */}
      <div className="hidden print-only mt-8 pt-6 border-t border-[#D8C9A8] text-xs">
        <div className="flex justify-between items-end mb-6">
          <div>
            <div className="font-bold text-sm">Schy Brownies POS — Arsip Laporan Resmi</div>
            <div className="text-[#625547]">Periode: {filters.start_date || 'Semua'} s/d {filters.end_date || 'Semua'}</div>
          </div>
          <div className="text-[#625547]">Dicetak: {new Date().toLocaleString('id-ID')}</div>
        </div>
        <div className="grid grid-cols-2 gap-12 pt-8 text-center">
          <div>
            <div className="mb-14">Dibuat Oleh (Admin User),</div>
            <div className="border-t border-zinc-400 pt-1 font-semibold">_______________________</div>
          </div>
          <div>
            <div className="mb-14">Diperiksa Oleh (Supervisor / Owner),</div>
            <div className="border-t border-zinc-400 pt-1 font-semibold">_______________________</div>
          </div>
        </div>
      </div>
    </div>
  );
}
