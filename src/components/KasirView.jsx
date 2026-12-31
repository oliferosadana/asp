import { useEffect, useState } from 'react';
import { Minus, Plus, RefreshCw, Search, Trash2, Wifi, WifiOff } from 'lucide-react';
import { apiFetch, formatDateTime, formatRp } from '../lib/api';
import {
  enqueueOfflineAction,
  getOfflineQueue,
  isNetworkError,
  loadCachedPos,
  saveCachedPos,
  saveOfflineQueue,
} from '../lib/offlinePos';

export default function KasirView() {
  const [state, setState] = useState(null);
  const [dash, setDash] = useState(null);
  const [movements, setMovements] = useState([]);
  const [tab, setTab] = useState('pos');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Offline & Sync state
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [offlineQueue, setOfflineQueue] = useState(() => getOfflineQueue());
  const [syncing, setSyncing] = useState(false);

  // Open shift
  const [openingCash, setOpeningCash] = useState('500000');
  const [initialStocks, setInitialStocks] = useState({});

  // Classic POS terminal state
  const [searchQuery, setSearchQuery] = useState('');
  const [cart, setCart] = useState([]);
  const [paymentMethod, setPaymentMethod] = useState('Tunai');
  const [cashReceived, setCashReceived] = useState('');
  const [receipt, setReceipt] = useState(null);

  // Stock movement
  const [moveForm, setMoveForm] = useState({ product_id: '', movement_type: 'in', quantity: 1, reason: '' });

  // Consignments & returns
  const [consData, setConsData] = useState({ consignments: [], returns: [] });
  const [retForm, setRetForm] = useState({ consignment_id: '', product_id: '', qty_returned: 1, reason: '' });

  // Stock monitoring filter
  const [stockFilter, setStockFilter] = useState('all'); // 'all' | 'low' | 'empty'
  const [stockSearch, setStockSearch] = useState('');

  // Tenant Report state
  const [reportData, setReportData] = useState(null);
  const [reportPage, setReportPage] = useState('summary'); // 'summary' | 'stock' | 'transactions' | 'shifts'
  const [reportFilters, setReportFilters] = useState(() => {
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
    const today = now.toISOString().slice(0, 10);
    return { start_date: first, end_date: today };
  });

  // Close shift
  const [closingCash, setClosingCash] = useState('');
  const [closingStocks, setClosingStocks] = useState({});
  const [closeResult, setCloseResult] = useState(null);

  async function syncQueue(silent = false) {
    const queue = getOfflineQueue();
    if (queue.length === 0 || !navigator.onLine) return;
    setSyncing(true);
    let syncedCount = 0;
    const remaining = [];

    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      try {
        if (item.type === 'transaction') {
          await apiFetch('/api/pos/transactions', {
            method: 'POST',
            body: JSON.stringify(item.payload),
          });
        } else if (item.type === 'stock_movement') {
          await apiFetch('/api/pos/stock/movement', {
            method: 'POST',
            body: JSON.stringify(item.payload),
          });
        }
        syncedCount++;
      } catch (e) {
        if (isNetworkError(e)) {
          remaining.push(...queue.slice(i));
          break;
        }
        // Server validation error: drop or keep? Keep only on network error so queue doesn't jam forever
        setErr(`Sinkronisasi item ${item.local_id} dilewati: ${e.message}`);
      }
    }

    saveOfflineQueue(remaining);
    setOfflineQueue(remaining);
    setSyncing(false);

    if (syncedCount > 0 && !silent) {
      setMsg(`${syncedCount} data offline berhasil disinkronkan ke server.`);
    }
    if (remaining.length === 0) {
      loadAll();
    }
  }

  async function loadAll() {
    try {
      const [s, d, m, c] = await Promise.all([
        apiFetch('/api/pos/state'),
        apiFetch('/api/pos/dashboard'),
        apiFetch('/api/pos/stock/movements'),
        apiFetch('/api/pos/consignments'),
      ]);
      setState(s);
      setDash(d);
      setMovements(m);
      setConsData(c);
      saveCachedPos({ state: s, dash: d, movements: m });
      setIsOnline(true);

      if (s.products.length > 0) {
        setInitialStocks((prev) => {
          if (Object.keys(prev).length > 0) return prev;
          const init = {};
          s.products.forEach((p) => { init[p.id] = 20; });
          return init;
        });
        setMoveForm((prev) => (prev.product_id ? prev : { ...prev, product_id: String(s.products[0].id) }));
        setRetForm((prev) => (prev.product_id ? prev : { ...prev, product_id: String(s.products[0].id) }));
        setClosingStocks((prev) => {
          const next = { ...prev };
          s.products.forEach((p) => {
            if (next[p.id] === undefined) next[p.id] = p.current_stock;
          });
          return next;
        });
      }
    } catch (e) {
      if (isNetworkError(e)) {
        setIsOnline(false);
        const cached = loadCachedPos();
        if (cached.state && cached.dash) {
          setState(cached.state);
          setDash(cached.dash);
          setMovements(cached.movements || []);
          if (cached.state.products?.length > 0) {
            setMoveForm((prev) => (prev.product_id ? prev : { ...prev, product_id: String(cached.state.products[0].id) }));
          }
          return;
        }
      }
      setErr(e.message);
    }
  }

  async function loadReport(f = reportFilters) {
    try {
      const p = new URLSearchParams();
      if (f.start_date) p.set('start_date', f.start_date);
      if (f.end_date) p.set('end_date', f.end_date);
      const qs = p.toString() ? `?${p.toString()}` : '';
      const r = await apiFetch(`/api/pos/report${qs}`);
      setReportData(r);
    } catch {}
  }

  function applyReportFilter(next) {
    setReportFilters(next);
    loadReport(next);
  }

  function reportPreset(preset) {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    if (preset === 'today') {
      applyReportFilter({ start_date: today, end_date: today });
    } else if (preset === '7d') {
      const d = new Date(now);
      d.setDate(d.getDate() - 6);
      applyReportFilter({ start_date: d.toISOString().slice(0, 10), end_date: today });
    } else if (preset === 'this_month') {
      const first = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
      applyReportFilter({ start_date: first, end_date: today });
    } else if (preset === 'last_month') {
      const first = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString().slice(0, 10);
      const last = new Date(now.getFullYear(), now.getMonth(), 0).toISOString().slice(0, 10);
      applyReportFilter({ start_date: first, end_date: last });
    } else {
      applyReportFilter({ start_date: '', end_date: '' });
    }
  }

  async function handleExportPosXlsx() {
    setErr('');
    try {
      const p = new URLSearchParams();
      if (reportFilters.start_date) p.set('start_date', reportFilters.start_date);
      if (reportFilters.end_date) p.set('end_date', reportFilters.end_date);
      const qs = p.toString() ? `?${p.toString()}` : '';
      const blob = await apiFetch(`/api/pos/report/export-xlsx${qs}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = blob._filename || 'Report-Outlet.xlsx';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) { setErr(e.message); }
  }

  useEffect(() => {
    loadAll().then(() => {
      loadReport();
      if (navigator.onLine && getOfflineQueue().length > 0) {
        syncQueue(false);
      }
    });

    const onOnline = () => {
      setIsOnline(true);
      syncQueue(false);
    };
    const onOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  async function handleOpenShift(e) {
    e.preventDefault();
    setMsg(''); setErr('');
    if (!navigator.onLine) {
      setErr('Buka shift membutuhkan koneksi ke server.');
      return;
    }
    try {
      const res = await apiFetch('/api/pos/shift/open', {
        method: 'POST',
        body: JSON.stringify({
          opening_cash: Number(openingCash) || 0,
          initial_stocks: state.products.map((p) => ({
            product_id: p.id,
            quantity: Number(initialStocks[p.id] ?? 0),
          })),
        }),
      });
      setMsg(res.message);
      setCloseResult(null);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  function addToCart(product) {
    if (product.current_stock <= 0) return;
    setCart((prev) => {
      const existing = prev.find((i) => i.product_id === product.id);
      if (existing) {
        if (existing.qty >= product.current_stock) return prev;
        return prev.map((i) => (i.product_id === product.id ? { ...i, qty: i.qty + 1 } : i));
      }
      return [...prev, {
        product_id: product.id,
        name: product.name,
        variant: product.variant,
        price: product.effective_price,
        price_source: product.price_source,
        max_stock: product.current_stock,
        qty: 1,
      }];
    });
  }

  function updateQty(productId, delta) {
    setCart((prev) =>
      prev
        .map((i) => {
          if (i.product_id !== productId) return i;
          const nextQty = i.qty + delta;
          if (nextQty <= 0) return null;
          if (nextQty > i.max_stock) return i;
          return { ...i, qty: nextQty };
        })
        .filter(Boolean)
    );
  }

  const cartTotal = cart.reduce((sum, i) => sum + i.price * i.qty, 0);
  const cartQtyTotal = cart.reduce((sum, i) => sum + i.qty, 0);

  function processOfflineCheckout(payload) {
    const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const offlineTrxNum = `OFF-${Date.now().toString().slice(-8)}`;
    const cashRec = paymentMethod === 'Tunai'
      ? (cashReceived ? Number(cashReceived) : cartTotal)
      : null;
    const changeAmt = cashRec !== null ? Math.max(0, cashRec - cartTotal) : 0;

    const receiptObj = {
      offline: true,
      transaction: {
        id: Date.now(),
        trx_number: offlineTrxNum,
        total_amount: cartTotal,
        payment_method: paymentMethod,
        status: 'PAID (OFFLINE)',
        created_at: nowIso,
      },
      items: cart.map((c) => ({
        product_id: c.product_id,
        product_name: c.name,
        variant: c.variant,
        qty: c.qty,
        unit_price: c.price,
        price_source: c.price_source,
        subtotal: c.price * c.qty,
      })),
      payment: {
        method: paymentMethod,
        amount: cartTotal,
        cash_received: cashRec,
        change_amount: changeAmt,
      },
    };

    // Update local state & cache immediately
    const qtyMap = new Map(cart.map((c) => [c.product_id, c.qty]));
    const nextState = {
      ...state,
      products: state.products.map((p) => {
        const soldQty = qtyMap.get(p.id) || 0;
        return soldQty > 0 ? { ...p, current_stock: Math.max(0, p.current_stock - soldQty), sold: (p.sold || 0) + soldQty } : p;
      }),
    };
    const nextDash = {
      ...dash,
      today: {
        ...dash.today,
        revenue_today: (dash.today.revenue_today || 0) + cartTotal,
        trx_today: (dash.today.trx_today || 0) + 1,
        boxes_today: (dash.today.boxes_today || 0) + cartQtyTotal,
      },
      shift_stats: {
        ...dash.shift_stats,
        revenue_shift: (dash.shift_stats.revenue_shift || 0) + cartTotal,
        trx_shift: (dash.shift_stats.trx_shift || 0) + 1,
        boxes_shift: (dash.shift_stats.boxes_shift || 0) + cartQtyTotal,
        cash_sales_shift: (dash.shift_stats.cash_sales_shift || 0) + (paymentMethod === 'Tunai' ? cartTotal : 0),
      },
      transactions: [{ ...receiptObj.transaction, items: receiptObj.items, payment: receiptObj.payment }, ...(dash.transactions || [])],
    };

    setState(nextState);
    setDash(nextDash);
    saveCachedPos({ state: nextState, dash: nextDash });

    const nextQueue = enqueueOfflineAction({ type: 'transaction', payload });
    setOfflineQueue(nextQueue);
    setReceipt(receiptObj);
    setCart([]);
    setCashReceived('');
    setMsg('Transaksi disimpan offline. Akan otomatis tersinkron saat koneksi kembali.');
  }

  async function handleCheckout() {
    if (cart.length === 0) return;
    setMsg(''); setErr('');

    if (paymentMethod === 'Tunai' && cashReceived && Number(cashReceived) < cartTotal) {
      setErr('Uang tunai diterima kurang dari total tagihan.');
      return;
    }

    const payload = {
      items: cart.map((i) => ({ product_id: i.product_id, qty: i.qty })),
      payment_method: paymentMethod,
      cash_received: paymentMethod === 'Tunai' && cashReceived ? Number(cashReceived) : undefined,
    };

    if (!isOnline || !navigator.onLine) {
      processOfflineCheckout(payload);
      return;
    }

    try {
      const res = await apiFetch('/api/pos/transactions', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setReceipt(res);
      setCart([]);
      setCashReceived('');
      loadAll();
    } catch (e) {
      if (isNetworkError(e)) {
        setIsOnline(false);
        processOfflineCheckout(payload);
      } else {
        setErr(e.message);
      }
    }
  }

  async function handleStockMovement(e) {
    e.preventDefault();
    setMsg(''); setErr('');
    const payload = { ...moveForm, product_id: Number(moveForm.product_id), quantity: Number(moveForm.quantity) };

    const applyOfflineMove = () => {
      const pid = payload.product_id;
      const qty = payload.quantity;
      const prod = state.products.find((p) => p.id === pid);
      if (payload.movement_type === 'adjustment_out' && prod && prod.current_stock < qty) {
        setErr(`Stok ${prod.name} (${prod.current_stock}) tidak mencukupi.`);
        return;
      }
      const nextState = {
        ...state,
        products: state.products.map((p) => {
          if (p.id !== pid) return p;
          const delta = payload.movement_type === 'in' ? qty : -qty;
          return { ...p, current_stock: Math.max(0, p.current_stock + delta) };
        }),
      };
      const newMove = {
        id: Date.now(),
        product_name: prod?.name || 'Produk',
        movement_type: `${payload.movement_type} (offline)`,
        quantity: qty,
        reason: payload.reason,
        created_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
      };
      const nextMoves = [newMove, ...movements];
      setState(nextState);
      setMovements(nextMoves);
      saveCachedPos({ state: nextState, movements: nextMoves });
      setOfflineQueue(enqueueOfflineAction({ type: 'stock_movement', payload }));
      setMoveForm((p) => ({ ...p, quantity: 1, reason: '' }));
      setMsg('Pergerakan stok disimpan offline. Menunggu sinkronisasi.');
    };

    if (!isOnline || !navigator.onLine) {
      applyOfflineMove();
      return;
    }

    try {
      const res = await apiFetch('/api/pos/stock/movement', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setMsg(res.message);
      setMoveForm((p) => ({ ...p, quantity: 1, reason: '' }));
      loadAll();
    } catch (e) {
      if (isNetworkError(e)) {
        setIsOnline(false);
        applyOfflineMove();
      } else {
        setErr(e.message);
      }
    }
  }

  async function handleSubmitConsignmentReturn(e) {
    e.preventDefault();
    if (!isOnline) {
      setErr('Pengajuan retur konsinyasi membutuhkan koneksi online.');
      return;
    }
    setMsg(''); setErr('');
    try {
      const res = await apiFetch('/api/pos/consignment-returns', {
        method: 'POST',
        body: JSON.stringify({ ...retForm, qty_returned: Number(retForm.qty_returned) }),
      });
      setMsg(res.message);
      setRetForm((p) => ({ ...p, qty_returned: 1, reason: '' }));
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function handleRequestVoid(trxId) {
    if (!isOnline) {
      setErr('Pengajuan Void membutuhkan koneksi online ke server.');
      return;
    }
    const reason = window.prompt('Alasan pengajuan Void / Refund:', 'Salah input pesanan pelanggan');
    if (!reason) return;
    setMsg(''); setErr('');
    try {
      const res = await apiFetch(`/api/pos/transactions/${trxId}/request-void`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      setMsg(res.message);
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  async function handleCloseShift(e) {
    e.preventDefault();
    if (!isOnline || offlineQueue.length > 0) {
      setErr(offlineQueue.length > 0 ? 'Sinkronkan transaksi offline terlebih dahulu sebelum menutup shift.' : 'Tutup shift membutuhkan koneksi online.');
      return;
    }
    if (!window.confirm('Konfirmasi tutup shift? Setelah ditutup, data shift dan stok terkunci.')) return;
    setMsg(''); setErr('');
    try {
      const res = await apiFetch('/api/pos/shift/close', {
        method: 'POST',
        body: JSON.stringify({
          closing_cash_physical: Number(closingCash),
          closing_stocks: state.products.map((p) => ({
            product_id: p.id,
            quantity: Number(closingStocks[p.id] ?? p.current_stock),
          })),
        }),
      });
      setCloseResult(res);
      setMsg(res.message);
      setClosingCash('');
      loadAll();
    } catch (e) { setErr(e.message); }
  }

  if (!state || !dash) return <div className="p-4 text-xs text-[#625547]">Memuat POS...</div>;

  const expectedCashNow = state.shift ? state.shift.opening_cash + (dash.shift_stats?.cash_sales_shift || 0) : 0;
  const filteredProducts = state.products.filter((p) =>
    `${p.name} ${p.variant}`.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="space-y-3">
      {msg && <div className="no-print px-3 py-2 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs">{msg}</div>}
      {err && <div className="no-print px-3 py-2 rounded border border-red-200 bg-red-50 text-red-700 text-xs">{err}</div>}

      {/* Top Navigation + Online/Offline Sync Bar (Always Visible) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-[#D8C9A8] text-xs">
        <div className="flex gap-1 overflow-x-auto whitespace-nowrap w-full sm:w-auto">
          {[
            { id: 'pos', label: state.shift ? 'Kasir (POS)' : 'Buka Shift / POS' },
            { id: 'monitoring', label: 'Monitoring Stok' },
            { id: 'consignment', label: 'Konsinyasi & Retur' },
            { id: 'dashboard', label: 'Riwayat & Omzet' },
            { id: 'report', label: 'Report' },
            ...(state.shift ? [
              { id: 'stock', label: 'Stok Shift' },
              { id: 'close', label: 'Tutup Shift' },
            ] : []),
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3 py-2 font-medium border-b-2 cursor-pointer ${
                tab === t.id ? 'border-[#4F5B2A] text-[#231B14]' : 'border-transparent text-[#625547] hover:text-zinc-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 py-1">
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium ${
            isOnline ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-amber-50 border-amber-200 text-amber-800'
          }`}>
            {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {isOnline ? 'Online' : 'Offline Mode'}
          </span>

          {offlineQueue.length > 0 && (
            <button
              type="button"
              disabled={!isOnline || syncing}
              onClick={() => syncQueue(false)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#4F5B2A] text-white text-[11px] font-medium cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
              Sinkron ({offlineQueue.length})
            </button>
          )}

          <span className="hidden md:inline text-[#625547]">
            {state.shift ? (
              <>Omzet Shift: <strong className="text-[#231B14]">{formatRp(dash.shift_stats.revenue_shift)}</strong></>
            ) : (
              <span className="text-amber-700 font-medium">Shift Belum Dibuka</span>
            )}
          </span>
        </div>
      </div>

      {/* TAB 1: BUKA SHIFT (IF CLOSED) OR CLASSIC POS TERMINAL (IF OPEN) */}
      {tab === 'pos' && !state.shift && (
        <div className="max-w-2xl mx-auto space-y-4">
          {closeResult && (
            <div className="data-card p-4 space-y-2 text-xs">
              <div className="font-semibold text-[#231B14]">Ringkasan Shift Ditutup</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div><span className="text-[#625547] block">Kas Awal</span><strong>{formatRp(closeResult.cash_summary.opening_cash)}</strong></div>
                <div><span className="text-[#625547] block">Tunai Sales</span><strong>{formatRp(closeResult.cash_summary.cash_sales)}</strong></div>
                <div><span className="text-[#625547] block">Tunai Fisik</span><strong>{formatRp(closeResult.cash_summary.closing_cash_physical)}</strong></div>
                <div><span className="text-[#625547] block">Selisih Kas</span><strong className={closeResult.cash_summary.cash_variance !== 0 ? 'text-red-600' : ''}>{formatRp(closeResult.cash_summary.cash_variance)}</strong></div>
              </div>
            </div>
          )}

          <form onSubmit={handleOpenShift} className="data-card p-4 space-y-4 text-xs">
            <div>
              <div className="font-bold text-sm text-[#231B14]">Buka Shift — {state.tenant.name}</div>
              <div className="text-[#625547]">Input kas awal dan stok fisik awal per produk sebelum memulai transaksi POS.</div>
            </div>

            <div>
              <label className="block text-[#625547] font-medium mb-1">Kas Awal di Laci (Rp)</label>
              <input type="number" required min="0" value={openingCash} onChange={(e) => setOpeningCash(e.target.value)} className="w-48 px-2.5 py-1.5 rounded border border-[#D8C9A8] font-semibold" />
            </div>

            <div className="border border-[#D8C9A8] rounded overflow-hidden">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                  <tr>
                    <th className="px-3 py-2">Produk</th>
                    <th className="px-3 py-2 text-right">Harga Tenant</th>
                    <th className="px-3 py-2 text-right">Stok Awal (Box)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDE4D3]">
                  {state.products.map((p) => (
                    <tr key={p.id}>
                      <td className="px-3 py-2 font-medium">{p.name} <span className="text-[#8C7D6E]">({p.variant})</span></td>
                      <td className="px-3 py-2 text-right">
                        {formatRp(p.effective_price)}
                        {p.price_source === 'tenant_specific' && <span className="ml-1 text-[10px] text-[#625547]">[Khusus]</span>}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input type="number" min="0" required value={initialStocks[p.id] ?? 0} onChange={(e) => setInitialStocks({ ...initialStocks, [p.id]: e.target.value })} className="w-20 px-2 py-1 rounded border border-[#D8C9A8] text-right font-semibold" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <button type="submit" className="w-full py-2 rounded bg-[#4F5B2A] hover:bg-[#353E1B] text-white font-medium cursor-pointer">
              Konfirmasi Buka Shift &amp; Kunci Stok Awal
            </button>
          </form>
        </div>
      )}

      {tab === 'pos' && state.shift && (
        <div className="no-print grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* LEFT: SEARCH + CLICKABLE PRODUCT TILES */}
          <div className="lg:col-span-7 xl:col-span-8 space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-[#8C7D6E] absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari varian brownies..."
                className="w-full pl-9 pr-3 py-2 rounded-md border border-[#D8C9A8] bg-white text-xs focus:outline-none focus:border-[#4F5B2A]"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {filteredProducts.map((p) => {
                const outOfStock = p.current_stock <= 0;
                const inCart = cart.find((c) => c.product_id === p.id)?.qty || 0;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={outOfStock}
                    onClick={() => addToCart(p)}
                    className={`relative text-left p-3 rounded-md border transition flex flex-col justify-between min-h-[104px] ${
                      outOfStock
                        ? 'bg-[#FAF6EE] border-[#D8C9A8] opacity-50 cursor-not-allowed'
                        : inCart > 0
                        ? 'bg-white border-[#4F5B2A] ring-1 ring-[#4F5B2A] cursor-pointer'
                        : 'bg-white border-[#D8C9A8] hover:border-[#4F5B2A] cursor-pointer'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-1">
                        <div className="font-semibold text-xs text-[#231B14] leading-snug">{p.name}</div>
                        {inCart > 0 && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded bg-[#4F5B2A] text-white text-[10px] font-bold">
                            {inCart}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#625547] mt-0.5">{p.variant}</div>
                    </div>

                    <div className="pt-2 mt-2 border-t border-zinc-100 flex items-end justify-between gap-1">
                      <div>
                        <div className="text-sm font-bold text-[#231B14]">{formatRp(p.effective_price)}</div>
                        {p.price_source === 'tenant_specific' && (
                          <div className="text-[10px] text-[#625547]">Harga Khusus</div>
                        )}
                      </div>
                      <span className={`text-[11px] font-medium ${outOfStock ? 'text-red-600' : 'text-[#625547]'}`}>
                        Stok {p.current_stock}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* RIGHT: CASHIER REGISTER / CART */}
          <div className="lg:col-span-5 xl:col-span-4 data-card p-3.5 space-y-3 sticky top-16">
            <div className="flex items-center justify-between border-b border-[#D8C9A8] pb-2 text-xs">
              <span className="font-bold text-[#231B14]">Pesanan ({cartQtyTotal} box)</span>
              {cart.length > 0 && (
                <button onClick={() => setCart([])} className="text-red-600 hover:underline cursor-pointer">
                  Reset
                </button>
              )}
            </div>

            <div className="divide-y divide-[#EDE4D3] max-h-56 overflow-y-auto text-xs">
              {cart.map((item) => (
                <div key={item.product_id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-[#231B14] truncate">{item.name}</div>
                    <div className="text-[11px] text-[#625547]">{formatRp(item.price)} / box</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button onClick={() => updateQty(item.product_id, -1)} className="w-6 h-6 rounded border border-[#D8C9A8] hover:bg-[#EDE4D3] flex items-center justify-center cursor-pointer">
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="w-6 text-center font-semibold">{item.qty}</span>
                    <button onClick={() => updateQty(item.product_id, 1)} className="w-6 h-6 rounded border border-[#D8C9A8] hover:bg-[#EDE4D3] flex items-center justify-center cursor-pointer">
                      <Plus className="w-3 h-3" />
                    </button>
                    <div className="w-20 text-right font-semibold">{formatRp(item.price * item.qty)}</div>
                    <button onClick={() => updateQty(item.product_id, -item.qty)} className="text-[#8C7D6E] hover:text-red-600 cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              {cart.length === 0 && (
                <div className="py-10 text-center text-[#8C7D6E] text-xs">Klik produk di kiri untuk menambahkan</div>
              )}
            </div>

            <div className="pt-2.5 border-t border-[#D8C9A8] space-y-3 text-xs">
              <div className="flex justify-between items-baseline">
                <span className="text-[#625547] font-medium">Total Tagihan</span>
                <span className="text-xl font-bold text-[#231B14]">{formatRp(cartTotal)}</span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {['Tunai', 'QRIS', 'Transfer', 'Debit/E-Wallet'].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPaymentMethod(m)}
                    className={`py-2 px-2 rounded border font-medium cursor-pointer ${
                      paymentMethod === m ? 'bg-[#4F5B2A] text-white border-[#4F5B2A]' : 'bg-white text-[#4A3E33] border-[#D8C9A8] hover:bg-[#FAF6EE]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              {paymentMethod === 'Tunai' && cartTotal > 0 && (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-4 gap-1">
                    <button type="button" onClick={() => setCashReceived(String(cartTotal))} className="py-1 rounded border border-[#D8C9A8] hover:bg-[#EDE4D3] text-[11px] font-medium cursor-pointer">Pas</button>
                    <button type="button" onClick={() => setCashReceived('50000')} className="py-1 rounded border border-[#D8C9A8] hover:bg-[#EDE4D3] text-[11px] font-medium cursor-pointer">50rb</button>
                    <button type="button" onClick={() => setCashReceived('100000')} className="py-1 rounded border border-[#D8C9A8] hover:bg-[#EDE4D3] text-[11px] font-medium cursor-pointer">100rb</button>
                    <button type="button" onClick={() => setCashReceived('200000')} className="py-1 rounded border border-[#D8C9A8] hover:bg-[#EDE4D3] text-[11px] font-medium cursor-pointer">200rb</button>
                  </div>
                  <input
                    type="number"
                    min={cartTotal}
                    value={cashReceived}
                    onChange={(e) => setCashReceived(e.target.value)}
                    placeholder={`Nominal tunai (min ${cartTotal})`}
                    className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8] font-semibold"
                  />
                  {Number(cashReceived) >= cartTotal && (
                    <div className="flex justify-between font-semibold text-emerald-700">
                      <span>Kembalian</span>
                      <span>{formatRp(Number(cashReceived) - cartTotal)}</span>
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                disabled={cart.length === 0}
                onClick={handleCheckout}
                className="w-full py-2.5 rounded bg-[#4F5B2A] hover:bg-[#353E1B] text-white font-bold text-sm cursor-pointer disabled:opacity-40"
              >
                BAYAR SEKARANG
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB: MONITORING STOK KASIR */}
      {tab === 'monitoring' && (() => {
        const totalAwal = state.products.reduce((s, p) => s + (p.initial_stock || 0), 0);
        const totalMasuk = state.products.reduce((s, p) => s + (p.stock_in || 0), 0);
        const totalTerjual = state.products.reduce((s, p) => s + (p.sold || 0), 0);
        const totalSisa = state.products.reduce((s, p) => s + (p.current_stock || 0), 0);
        const lowCount = state.products.filter((p) => p.current_stock > 0 && p.current_stock <= 5).length;
        const emptyCount = state.products.filter((p) => p.current_stock <= 0).length;

        const monitoredProducts = state.products.filter((p) => {
          const matchSearch = `${p.name} ${p.variant}`.toLowerCase().includes(stockSearch.toLowerCase());
          if (!matchSearch) return false;
          if (stockFilter === 'low') return p.current_stock > 0 && p.current_stock <= 5;
          if (stockFilter === 'empty') return p.current_stock <= 0;
          return true;
        });

        return (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="data-card p-3">
                <div className="text-[11px] text-[#625547]">Total Stok Awal</div>
                <div className="text-lg font-bold text-[#231B14]">{totalAwal} box</div>
              </div>
              <div className="data-card p-3">
                <div className="text-[11px] text-[#625547]">Total Barang Masuk</div>
                <div className="text-lg font-bold text-[#4F5B2A]">+{totalMasuk} box</div>
              </div>
              <div className="data-card p-3">
                <div className="text-[11px] text-[#625547]">Total Terjual</div>
                <div className="text-lg font-bold text-[#231B14]">{totalTerjual} box</div>
              </div>
              <div className="data-card p-3">
                <div className="text-[11px] text-[#625547]">Sisa Stok Saat Ini</div>
                <div className="text-lg font-bold text-[#231B14]">
                  {totalSisa} box
                  {(lowCount > 0 || emptyCount > 0) && (
                    <span className="ml-2 text-[11px] font-medium text-red-600">
                      ({emptyCount} habis, {lowCount} menipis)
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="data-card p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'all', label: `Semua (${state.products.length})` },
                  { id: 'low', label: `Menipis ≤ 5 (${lowCount})` },
                  { id: 'empty', label: `Habis 0 (${emptyCount})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStockFilter(f.id)}
                    className={`px-2.5 py-1 rounded border font-medium cursor-pointer ${
                      stockFilter === f.id
                        ? 'bg-[#4F5B2A] text-white border-[#4F5B2A]'
                        : 'bg-white text-[#4A3E33] border-[#D8C9A8] hover:bg-[#EDE4D3]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={stockSearch}
                onChange={(e) => setStockSearch(e.target.value)}
                placeholder="Cari produk..."
                className="px-2.5 py-1 rounded border border-[#D8C9A8] bg-white w-full sm:w-52 focus:outline-none focus:border-[#4F5B2A]"
              />
            </div>

            <div className="data-card overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                  <tr>
                    <th className="px-3 py-2">Produk</th>
                    <th className="px-3 py-2 text-right">Harga</th>
                    <th className="px-3 py-2 text-right">Awal</th>
                    <th className="px-3 py-2 text-right">Masuk</th>
                    <th className="px-3 py-2 text-right">Terjual</th>
                    <th className="px-3 py-2 text-right">Rusak/Exp</th>
                    <th className="px-3 py-2 text-right">Retur Void</th>
                    <th className="px-3 py-2 text-right">Koreksi</th>
                    <th className="px-3 py-2 text-right">Sisa Saat Ini</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDE4D3]">
                  {monitoredProducts.map((p) => {
                    const statusLabel = p.current_stock <= 0 ? 'Habis' : p.current_stock <= 5 ? 'Menipis' : 'Aman';
                    const statusCls = p.current_stock <= 0
                      ? 'bg-red-50 text-red-700 border-red-200'
                      : p.current_stock <= 5
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-[#F4ECDF] text-[#4F5B2A] border-[#D8C9A8]';
                    return (
                      <tr key={p.id} className="hover:bg-[#FAF6EE]">
                        <td className="px-3 py-2">
                          <div className="font-medium text-[#231B14]">{p.name}</div>
                          <div className="text-[11px] text-[#625547]">{p.variant}</div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatRp(p.effective_price)}
                          {p.price_source === 'tenant_specific' && <span className="ml-1 text-[10px] text-[#625547]">[Khusus]</span>}
                        </td>
                        <td className="px-3 py-2 text-right">{p.initial_stock}</td>
                        <td className="px-3 py-2 text-right text-[#4F5B2A] font-medium">+{p.stock_in}</td>
                        <td className="px-3 py-2 text-right">-{p.sold}</td>
                        <td className="px-3 py-2 text-right text-red-600">-{p.damaged_expired}</td>
                        <td className="px-3 py-2 text-right">+{p.void_return}</td>
                        <td className="px-3 py-2 text-right">{p.admin_correction}</td>
                        <td className={`px-3 py-2 text-right font-bold ${p.current_stock <= 0 ? 'text-red-600' : 'text-[#231B14]'}`}>
                          {p.current_stock}
                        </td>
                        <td className="px-3 py-2">
                          <span className={`px-2 py-0.5 rounded border text-[11px] font-medium ${statusCls}`}>
                            {statusLabel}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {monitoredProducts.length === 0 && (
                    <tr><td colSpan={10} className="p-4 text-center text-[#8C7D6E]">Tidak ada produk sesuai filter.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* TAB: STOK SHIFT */}
      {tab === 'stock' && state.shift && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
          <form onSubmit={handleStockMovement} className="data-card p-4 space-y-2.5 h-fit">
            <div className="font-semibold text-[#231B14]">Catat Pergerakan Stok</div>
            <select value={moveForm.product_id} onChange={(e) => setMoveForm({ ...moveForm, product_id: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]">
              {state.products.map((p) => <option key={p.id} value={p.id}>{p.name} (Stok: {p.current_stock})</option>)}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setMoveForm({ ...moveForm, movement_type: 'in' })} className={`py-1.5 rounded border font-medium cursor-pointer ${moveForm.movement_type === 'in' ? 'bg-[#4F5B2A] text-white border-[#4F5B2A]' : 'border-[#D8C9A8]'}`}>Stok Masuk</button>
              <button type="button" onClick={() => setMoveForm({ ...moveForm, movement_type: 'adjustment_out' })} className={`py-1.5 rounded border font-medium cursor-pointer ${moveForm.movement_type === 'adjustment_out' ? 'bg-red-600 text-white border-red-600' : 'border-[#D8C9A8]'}`}>Rusak / Exp</button>
            </div>
            <input type="number" min="1" required value={moveForm.quantity} onChange={(e) => setMoveForm({ ...moveForm, quantity: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Jumlah (box)" />
            <input required value={moveForm.reason} onChange={(e) => setMoveForm({ ...moveForm, reason: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Sumber / Alasan" />
            <button type="submit" className="w-full py-1.5 rounded bg-[#4F5B2A] text-white font-medium cursor-pointer">Simpan</button>
          </form>

          <div className="lg:col-span-2 data-card overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                <tr>
                  <th className="px-3 py-2">Waktu</th>
                  <th className="px-3 py-2">Produk</th>
                  <th className="px-3 py-2">Jenis</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDE4D3]">
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td className="px-3 py-1.5 text-[#625547]">{formatDateTime(m.created_at)}</td>
                    <td className="px-3 py-1.5 font-medium">{m.product_name}</td>
                    <td className="px-3 py-1.5 font-mono">{m.movement_type}</td>
                    <td className="px-3 py-1.5 text-right font-semibold">{m.quantity}</td>
                    <td className="px-3 py-1.5 text-[#625547]">{m.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: KONSINYASI & RETUR */}
      {tab === 'consignment' && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <form onSubmit={handleSubmitConsignmentReturn} className="data-card p-4 space-y-2.5 h-fit">
              <div className="font-semibold text-[#231B14]">Ajukan Retur Konsinyasi</div>
              <select value={retForm.consignment_id} onChange={(e) => setRetForm({ ...retForm, consignment_id: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]">
                <option value="">-- Pilih No Konsinyasi (Opsional) --</option>
                {consData.consignments.map((c) => (
                  <option key={c.id} value={c.id}>{c.consignment_number} ({c.product_name})</option>
                ))}
              </select>
              <select value={retForm.product_id} onChange={(e) => setRetForm({ ...retForm, product_id: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]">
                {state.products.map((p) => <option key={p.id} value={p.id}>{p.name} (Stok: {p.current_stock})</option>)}
              </select>
              <input type="number" min="1" required value={retForm.qty_returned} onChange={(e) => setRetForm({ ...retForm, qty_returned: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Qty Retur (box)" />
              <input required value={retForm.reason} onChange={(e) => setRetForm({ ...retForm, reason: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D8C9A8]" placeholder="Alasan retur (cth: Tidak laku / Mendekati expired)" />
              <button type="submit" className="w-full py-1.5 rounded bg-[#4F5B2A] text-white font-medium cursor-pointer">Kirim Retur</button>
            </form>

            <div className="lg:col-span-2 data-card overflow-x-auto">
              <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] font-semibold text-[#4A3E33]">Kiriman Konsinyasi Masuk</div>
              <table className="w-full text-xs text-left">
                <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                  <tr>
                    <th className="px-3 py-2">No Konsinyasi</th>
                    <th className="px-3 py-2">Dari Outlet Induk</th>
                    <th className="px-3 py-2">Produk</th>
                    <th className="px-3 py-2 text-right">Kirim</th>
                    <th className="px-3 py-2 text-right">Retur</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDE4D3]">
                  {consData.consignments.map((c) => (
                    <tr key={c.id}>
                      <td className="px-3 py-1.5 font-mono">{c.consignment_number}</td>
                      <td className="px-3 py-1.5">{c.parent_outlet_name}</td>
                      <td className="px-3 py-1.5">{c.product_name}</td>
                      <td className="px-3 py-1.5 text-right font-semibold">{c.qty_sent}</td>
                      <td className="px-3 py-1.5 text-right text-red-600">{c.qty_returned}</td>
                      <td className="px-3 py-1.5">{c.status}</td>
                    </tr>
                  ))}
                  {consData.consignments.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-[#8C7D6E]">Belum ada kiriman konsinyasi.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div className="data-card overflow-x-auto">
            <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] font-semibold text-[#4A3E33]">Riwayat Pengajuan Retur</div>
            <table className="w-full text-xs text-left">
              <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                <tr>
                  <th className="px-3 py-2">No Retur</th>
                  <th className="px-3 py-2">Produk</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2">Alasan</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDE4D3]">
                {consData.returns.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-1.5 font-mono">{r.return_number}</td>
                    <td className="px-3 py-1.5">{r.product_name}</td>
                    <td className="px-3 py-1.5 text-right font-semibold">{r.qty_returned}</td>
                    <td className="px-3 py-1.5 text-[#625547]">{r.reason}</td>
                    <td className="px-3 py-1.5">{r.status}</td>
                  </tr>
                ))}
                {consData.returns.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-[#8C7D6E]">Belum ada pengajuan retur.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: DASHBOARD TENANT */}
      {tab === 'dashboard' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="data-card p-3"><div className="text-[11px] text-[#625547]">Revenue Hari Ini</div><div className="text-lg font-bold">{formatRp(dash.today.revenue_today)}</div></div>
            <div className="data-card p-3"><div className="text-[11px] text-[#625547]">Revenue Shift</div><div className="text-lg font-bold">{formatRp(dash.shift_stats.revenue_shift)}</div></div>
            <div className="data-card p-3"><div className="text-[11px] text-[#625547]">Trx / Box Hari Ini</div><div className="text-lg font-bold">{dash.today.trx_today} trx • {dash.today.boxes_today} box</div></div>
            <div className="data-card p-3">
              <div className="text-[11px] text-[#625547]">Target Harian</div>
              <div className="text-sm font-bold">{dash.tenant.daily_target > 0 ? `${Math.round((dash.today.revenue_today / dash.tenant.daily_target) * 100)}% (${formatRp(dash.tenant.daily_target)})` : '-'}</div>
            </div>
          </div>

          <div className="data-card overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                <tr>
                  <th className="px-3 py-2">No Transaksi</th>
                  <th className="px-3 py-2">Item</th>
                  <th className="px-3 py-2">Metode</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDE4D3]">
                {dash.transactions.map((tr) => (
                  <tr key={tr.id}>
                    <td className="px-3 py-2 font-mono">{tr.trx_number} <span className="text-[#8C7D6E] font-sans">({formatDateTime(tr.created_at)})</span></td>
                    <td className="px-3 py-2">{tr.items.map((i) => `${i.product_name} (${i.qty}x)`).join(', ')}</td>
                    <td className="px-3 py-2">{tr.payment_method}</td>
                    <td className="px-3 py-2 text-right font-semibold">{formatRp(tr.total_amount)}</td>
                    <td className="px-3 py-2">{tr.status}</td>
                    <td className="px-3 py-2 text-right space-x-1">
                      <button onClick={() => setReceipt({ transaction: tr, items: tr.items, payment: tr.payment })} className="px-2 py-0.5 rounded border border-[#D8C9A8] cursor-pointer">Struk</button>
                      {tr.status === 'PAID' && (
                        <button onClick={() => handleRequestVoid(tr.id)} className="px-2 py-0.5 rounded border border-red-200 text-red-700 cursor-pointer">Void</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: REPORT TENANT */}
      {tab === 'report' && (
        <div className="space-y-4 text-xs">
          <div className="no-print data-card p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'today', label: 'Hari Ini' },
                { id: '7d', label: '7H' },
                { id: 'this_month', label: 'Bulan Ini' },
                { id: 'last_month', label: 'Bulan Lalu' },
                { id: 'all', label: 'Semua' },
              ].map((pr) => (
                <button key={pr.id} type="button" onClick={() => reportPreset(pr.id)} className="px-2.5 py-1 rounded border border-[#D8C9A8] bg-white hover:bg-[#EDE4D3] cursor-pointer">
                  {pr.label}
                </button>
              ))}
              <input type="date" value={reportFilters.start_date} onChange={(e) => applyReportFilter({ ...reportFilters, start_date: e.target.value })} className="px-2 py-1 rounded border border-[#D8C9A8] bg-white" />
              <span className="text-[#625547]">s/d</span>
              <input type="date" value={reportFilters.end_date} onChange={(e) => applyReportFilter({ ...reportFilters, end_date: e.target.value })} className="px-2 py-1 rounded border border-[#D8C9A8] bg-white" />
            </div>

            <div className="flex gap-2">
              <button type="button" onClick={handleExportPosXlsx} className="px-2.5 py-1 rounded border border-[#D8C9A8] bg-white hover:bg-[#EDE4D3] font-medium cursor-pointer">
                Ekspor Excel (.xlsx)
              </button>
              <button type="button" onClick={() => window.print()} className="px-2.5 py-1 rounded bg-[#4F5B2A] hover:bg-[#353E1B] text-white font-medium cursor-pointer">
                Cetak PDF
              </button>
            </div>
          </div>

          {reportData ? (
            <>
              {/* Report Sub-Pages Navigation */}
              <div className="no-print flex flex-wrap gap-1.5 border-b border-[#D8C9A8] pb-2">
                {[
                  { id: 'summary', label: 'Ringkasan & Penjualan' },
                  { id: 'stock', label: `Barang Masuk & Stok (${(reportData.stock_in_logs || []).length})` },
                  { id: 'transactions', label: `Detail Transaksi (${(reportData.transactions_list || []).length})` },
                  { id: 'shifts', label: `Riwayat Shift (${(reportData.shift_history || []).length})` },
                ].map((rp) => (
                  <button
                    key={rp.id}
                    type="button"
                    onClick={() => setReportPage(rp.id)}
                    className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer border ${
                      reportPage === rp.id
                        ? 'bg-[#4F5B2A] text-white border-[#4F5B2A]'
                        : 'bg-white text-[#4A3E33] border-[#D8C9A8] hover:bg-[#EDE4D3]'
                    }`}
                  >
                    {rp.label}
                  </button>
                ))}
              </div>

              {/* SUB-HALAMAN 1: RINGKASAN & PENJUALAN */}
              {reportPage === 'summary' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div className="data-card p-3">
                      <div className="text-[11px] text-[#625547]">Total Revenue (PAID)</div>
                      <div className="text-lg font-bold text-[#231B14]">{formatRp(reportData.summary.total_revenue)}</div>
                    </div>
                    <div className="data-card p-3">
                      <div className="text-[11px] text-[#625547]">Transaksi / Box</div>
                      <div className="text-lg font-bold text-[#231B14]">{reportData.summary.total_transactions} trx • {reportData.summary.total_boxes} box</div>
                    </div>
                    <div className="data-card p-3">
                      <div className="text-[11px] text-[#625547]">Rata-rata Transaksi</div>
                      <div className="text-lg font-bold text-[#231B14]">{formatRp(reportData.summary.avg_transaction)}</div>
                    </div>
                    <div className="data-card p-3">
                      <div className="text-[11px] text-[#625547]">Void / Refund</div>
                      <div className="text-lg font-bold text-red-600">{reportData.summary.void_refund_count} trx ({formatRp(reportData.summary.void_refund_amount)})</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="data-card overflow-hidden">
                      <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] font-semibold text-[#4A3E33]">Rekap Harian</div>
                      <table className="w-full text-xs">
                        <tbody className="divide-y divide-[#EDE4D3]">
                          {reportData.daily_breakdown.map((d) => (
                            <tr key={d.day}>
                              <td className="px-3 py-1.5 text-[#625547]">{d.day} ({d.trx_count}x)</td>
                              <td className="px-3 py-1.5 text-right font-semibold">{formatRp(d.revenue)}</td>
                            </tr>
                          ))}
                          {reportData.daily_breakdown.length === 0 && <tr><td className="p-3 text-[#8C7D6E]">Kosong</td></tr>}
                        </tbody>
                      </table>
                    </div>

                    <div className="data-card overflow-hidden">
                      <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] font-semibold text-[#4A3E33]">Produk Terjual</div>
                      <table className="w-full text-xs">
                        <tbody className="divide-y divide-[#EDE4D3]">
                          {reportData.product_breakdown.map((p) => (
                            <tr key={p.product_id}>
                              <td className="px-3 py-1.5">{p.product_name} ({p.total_qty} box)</td>
                              <td className="px-3 py-1.5 text-right font-semibold">{formatRp(p.total_revenue)}</td>
                            </tr>
                          ))}
                          {reportData.product_breakdown.length === 0 && <tr><td className="p-3 text-[#8C7D6E]">Kosong</td></tr>}
                        </tbody>
                      </table>
                    </div>

                    <div className="data-card overflow-hidden">
                      <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] font-semibold text-[#4A3E33]">Metode Pembayaran</div>
                      <table className="w-full text-xs">
                        <tbody className="divide-y divide-[#EDE4D3]">
                          {reportData.payment_breakdown.map((pm) => (
                            <tr key={pm.payment_method}>
                              <td className="px-3 py-1.5">{pm.payment_method} ({pm.trx_count}x)</td>
                              <td className="px-3 py-1.5 text-right font-semibold">{formatRp(pm.total_amount)}</td>
                            </tr>
                          ))}
                          {reportData.payment_breakdown.length === 0 && <tr><td className="p-3 text-[#8C7D6E]">Kosong</td></tr>}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* SUB-HALAMAN 2: BARANG MASUK & STOK */}
              {reportPage === 'stock' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                    <div className="data-card overflow-hidden h-fit">
                      <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] font-semibold text-[#4A3E33]">Rekap Barang Masuk per Produk</div>
                      <table className="w-full text-xs">
                        <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                          <tr>
                            <th className="px-3 py-1.5 text-left">Produk</th>
                            <th className="px-3 py-1.5 text-right">Awal</th>
                            <th className="px-3 py-1.5 text-right">Masuk</th>
                            <th className="px-3 py-1.5 text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EDE4D3]">
                          {(reportData.stock_in_summary || []).map((st) => (
                            <tr key={st.product_id}>
                              <td className="px-3 py-1.5 font-medium">{st.product_name}</td>
                              <td className="px-3 py-1.5 text-right">{st.total_initial}</td>
                              <td className="px-3 py-1.5 text-right text-[#4F5B2A] font-medium">+{st.total_in}</td>
                              <td className="px-3 py-1.5 text-right font-bold">{st.total_initial + st.total_in}</td>
                            </tr>
                          ))}
                          {(reportData.stock_in_summary || []).length === 0 && (
                            <tr><td colSpan={4} className="p-3 text-center text-[#8C7D6E]">Belum ada barang masuk.</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    <div className="lg:col-span-2 data-card overflow-x-auto">
                      <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] font-semibold text-[#4A3E33]">Riwayat Barang Masuk</div>
                      <table className="w-full text-xs text-left">
                        <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                          <tr>
                            <th className="px-3 py-1.5">Waktu</th>
                            <th className="px-3 py-1.5">Produk</th>
                            <th className="px-3 py-1.5">Jenis</th>
                            <th className="px-3 py-1.5 text-right">Qty</th>
                            <th className="px-3 py-1.5">Keterangan</th>
                            <th className="px-3 py-1.5">Oleh</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EDE4D3]">
                          {(reportData.stock_in_logs || []).map((l) => (
                            <tr key={l.id}>
                              <td className="px-3 py-1.5 text-[#625547] whitespace-nowrap">{formatDateTime(l.created_at)}</td>
                              <td className="px-3 py-1.5 font-medium">{l.product_name}</td>
                              <td className="px-3 py-1.5">{l.movement_type === 'initial' ? 'Stok Awal' : 'Stok Masuk'}</td>
                              <td className="px-3 py-1.5 text-right font-semibold text-[#4F5B2A]">+{l.quantity}</td>
                              <td className="px-3 py-1.5 text-[#625547]">{l.reason || '-'}</td>
                              <td className="px-3 py-1.5 text-[#625547]">{l.user_name}</td>
                            </tr>
                          ))}
                          {(reportData.stock_in_logs || []).length === 0 && (
                            <tr><td colSpan={6} className="p-3 text-center text-[#8C7D6E]">Belum ada riwayat barang masuk.</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="data-card overflow-x-auto">
                    <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] font-semibold text-[#4A3E33]">Riwayat Pengurangan Stok (Rusak / Exp / Retur)</div>
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                        <tr>
                          <th className="px-3 py-1.5">Waktu</th>
                          <th className="px-3 py-1.5">Produk</th>
                          <th className="px-3 py-1.5 text-right">Qty</th>
                          <th className="px-3 py-1.5">Alasan</th>
                          <th className="px-3 py-1.5">Oleh</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EDE4D3]">
                        {(reportData.stock_out_logs || []).map((l) => (
                          <tr key={l.id}>
                            <td className="px-3 py-1.5 text-[#625547] whitespace-nowrap">{formatDateTime(l.created_at)}</td>
                            <td className="px-3 py-1.5 font-medium">{l.product_name}</td>
                            <td className="px-3 py-1.5 text-right font-semibold text-red-600">-{l.quantity}</td>
                            <td className="px-3 py-1.5 text-[#625547]">{l.reason || '-'}</td>
                            <td className="px-3 py-1.5 text-[#625547]">{l.user_name}</td>
                          </tr>
                        ))}
                        {(reportData.stock_out_logs || []).length === 0 && (
                          <tr><td colSpan={5} className="p-3 text-center text-[#8C7D6E]">Tidak ada pengurangan stok.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* SUB-HALAMAN 3: DETAIL TRANSAKSI */}
              {reportPage === 'transactions' && (
                <div className="data-card overflow-x-auto">
                  <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] font-semibold text-[#4A3E33]">Detail Transaksi Periode Ini</div>
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                      <tr>
                        <th className="px-3 py-2">No Transaksi</th>
                        <th className="px-3 py-2">Waktu</th>
                        <th className="px-3 py-2">Kasir</th>
                        <th className="px-3 py-2">Item</th>
                        <th className="px-3 py-2">Metode</th>
                        <th className="px-3 py-2 text-right">Total</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EDE4D3]">
                      {(reportData.transactions_list || []).map((t) => (
                        <tr key={t.id}>
                          <td className="px-3 py-1.5 font-mono">{t.trx_number}</td>
                          <td className="px-3 py-1.5 text-[#625547] whitespace-nowrap">{formatDateTime(t.created_at)}</td>
                          <td className="px-3 py-1.5">{t.kasir_name}</td>
                          <td className="px-3 py-1.5 text-[#625547]">{t.items_summary}</td>
                          <td className="px-3 py-1.5">{t.payment_method}</td>
                          <td className="px-3 py-1.5 text-right font-semibold">{formatRp(t.total_amount)}</td>
                          <td className="px-3 py-1.5">{t.status}</td>
                        </tr>
                      ))}
                      {(reportData.transactions_list || []).length === 0 && (
                        <tr><td colSpan={7} className="p-4 text-center text-[#8C7D6E]">Tidak ada transaksi pada periode ini.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* SUB-HALAMAN 4: RIWAYAT SHIFT */}
              {reportPage === 'shifts' && (
                <div className="data-card overflow-x-auto">
                  <div className="px-3 py-2 bg-[#FAF6EE] border-b border-[#D8C9A8] font-semibold text-[#4A3E33]">Riwayat Shift {state.tenant.name}</div>
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                      <tr>
                        <th className="px-3 py-2">Kasir</th>
                        <th className="px-3 py-2">Buka - Tutup</th>
                        <th className="px-3 py-2 text-right">Kas Awal</th>
                        <th className="px-3 py-2 text-right">Kas Sistem</th>
                        <th className="px-3 py-2 text-right">Kas Fisik</th>
                        <th className="px-3 py-2 text-right">Selisih</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EDE4D3]">
                      {reportData.shift_history.map((s) => (
                        <tr key={s.id}>
                          <td className="px-3 py-1.5 font-medium">{s.kasir_name}</td>
                          <td className="px-3 py-1.5 text-[#625547]">{formatDateTime(s.opened_at)} → {s.closed_at ? formatDateTime(s.closed_at) : 'Aktif'}</td>
                          <td className="px-3 py-1.5 text-right">{formatRp(s.opening_cash)}</td>
                          <td className="px-3 py-1.5 text-right">{s.expected_cash !== null ? formatRp(s.expected_cash) : '-'}</td>
                          <td className="px-3 py-1.5 text-right">{s.closing_cash_physical !== null ? formatRp(s.closing_cash_physical) : '-'}</td>
                          <td className={`px-3 py-1.5 text-right font-semibold ${s.cash_variance && s.cash_variance !== 0 ? 'text-red-600' : ''}`}>
                            {s.cash_variance !== null ? formatRp(s.cash_variance) : '-'}
                          </td>
                          <td className="px-3 py-1.5">{s.status}</td>
                        </tr>
                      ))}
                      {reportData.shift_history.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-[#8C7D6E]">Belum ada shift pada periode ini.</td></tr>}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : (
            <div className="p-4 text-[#625547]">Memuat laporan...</div>
          )}
        </div>
      )}

      {/* TAB: TUTUP SHIFT */}
      {tab === 'close' && state.shift && (
        <form onSubmit={handleCloseShift} className="data-card p-4 space-y-4 max-w-3xl text-xs">
          <div className="font-bold text-sm text-[#231B14]">Tutup Shift &amp; Rekonsiliasi</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded bg-[#FAF6EE] border border-[#D8C9A8]">
            <div><span className="text-[#625547] block">Kas Awal</span><strong>{formatRp(state.shift.opening_cash)}</strong></div>
            <div><span className="text-[#625547] block">Penjualan Tunai</span><strong>{formatRp(dash.shift_stats.cash_sales_shift)}</strong></div>
            <div><span className="text-[#625547] block">Kas Sistem</span><strong>{formatRp(expectedCashNow)}</strong></div>
          </div>

          <div>
            <label className="block text-[#625547] font-medium mb-1">Uang Tunai Fisik di Laci (Rp)</label>
            <input type="number" required min="0" value={closingCash} onChange={(e) => setClosingCash(e.target.value)} className="w-56 px-2.5 py-1.5 rounded border border-[#D8C9A8] font-semibold" placeholder={String(expectedCashNow)} />
            {closingCash !== '' && (
              <div className={`mt-1 font-semibold ${Number(closingCash) - expectedCashNow !== 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                Selisih Kas: {formatRp(Number(closingCash) - expectedCashNow)}
              </div>
            )}
          </div>

          <div className="border border-[#D8C9A8] rounded overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#FAF6EE] text-[#625547] border-b border-[#D8C9A8]">
                <tr>
                  <th className="px-3 py-2">Produk</th>
                  <th className="px-3 py-2 text-right">Awal</th>
                  <th className="px-3 py-2 text-right">Masuk</th>
                  <th className="px-3 py-2 text-right">Terjual</th>
                  <th className="px-3 py-2 text-right">Rusak</th>
                  <th className="px-3 py-2 text-right">Sisa Sistem</th>
                  <th className="px-3 py-2 text-right">Fisik Akhir</th>
                  <th className="px-3 py-2 text-right">Selisih</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDE4D3]">
                {state.products.map((p) => {
                  const phys = Number(closingStocks[p.id] ?? p.current_stock);
                  const diff = phys - p.current_stock;
                  return (
                    <tr key={p.id}>
                      <td className="px-3 py-1.5 font-medium">{p.name}</td>
                      <td className="px-3 py-1.5 text-right">{p.initial_stock}</td>
                      <td className="px-3 py-1.5 text-right">+{p.stock_in}</td>
                      <td className="px-3 py-1.5 text-right">-{p.sold}</td>
                      <td className="px-3 py-1.5 text-right">-{p.damaged_expired}</td>
                      <td className="px-3 py-1.5 text-right font-semibold">{p.current_stock}</td>
                      <td className="px-3 py-1.5 text-right">
                        <input type="number" min="0" required value={closingStocks[p.id] ?? p.current_stock} onChange={(e) => setClosingStocks({ ...closingStocks, [p.id]: e.target.value })} className="w-16 px-2 py-0.5 rounded border border-[#D8C9A8] text-right font-semibold" />
                      </td>
                      <td className={`px-3 py-1.5 text-right font-semibold ${diff !== 0 ? 'text-red-600' : ''}`}>
                        {diff > 0 ? `+${diff}` : diff}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <button type="submit" className="w-full py-2 rounded bg-[#4F5B2A] hover:bg-[#353E1B] text-white font-semibold cursor-pointer">
            Konfirmasi Tutup Shift
          </button>
        </form>
      )}

      {/* RECEIPT MODAL */}
      {receipt && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="data-card max-w-xs w-full p-4 space-y-3 text-xs">
            <div className="text-center border-b border-dashed border-[#D8C9A8] pb-2">
              <div className="font-bold text-sm">Schy Brownies — {state.tenant.name}</div>
              <div className="font-mono text-[#625547]">{receipt.transaction.trx_number}</div>
              <div className="text-[#8C7D6E]">{formatDateTime(receipt.transaction.created_at)}</div>
              {receipt.offline && (
                <div className="mt-1 text-[10px] font-semibold text-amber-700">STRUK OFFLINE (MENUNGGU SINKRONISASI)</div>
              )}
            </div>
            <div className="space-y-1 border-b border-dashed border-[#D8C9A8] pb-2">
              {receipt.items.map((i, idx) => (
                <div key={idx} className="flex justify-between">
                  <span>{i.product_name} ({i.qty}x {formatRp(i.unit_price)})</span>
                  <span className="font-semibold">{formatRp(i.subtotal)}</span>
                </div>
              ))}
            </div>
            <div className="space-y-1">
              <div className="flex justify-between font-bold text-sm">
                <span>Total ({receipt.transaction.payment_method})</span>
                <span>{formatRp(receipt.transaction.total_amount)}</span>
              </div>
              {receipt.payment?.cash_received != null && (
                <div className="flex justify-between text-[#625547]">
                  <span>Tunai: {formatRp(receipt.payment.cash_received)}</span>
                  <span>Kembali: {formatRp(receipt.payment.change_amount)}</span>
                </div>
              )}
            </div>
            <div className="no-print flex gap-2 pt-1">
              <button onClick={() => window.print()} className="flex-1 py-1.5 rounded bg-[#4F5B2A] text-white font-medium cursor-pointer">Cetak</button>
              <button onClick={() => setReceipt(null)} className="flex-1 py-1.5 rounded border border-[#D8C9A8] cursor-pointer">Tutup</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
