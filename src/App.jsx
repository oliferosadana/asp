import { useEffect, useState } from 'react';
import { LogOut } from 'lucide-react';
import { apiFetch, getToken, setToken } from './lib/api';
import LoginView from './components/LoginView';
import AdminSistemView from './components/AdminSistemView';
import AdminUserView from './components/AdminUserView';
import KasirView from './components/KasirView';

export default function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setChecking(false);
      return;
    }
    apiFetch('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setToken(null))
      .finally(() => setChecking(false));
  }, []);

  function handleLogout() {
    setToken(null);
    setUser(null);
  }

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F5EFE3] text-[#625547] text-xs">
        Memuat...
      </div>
    );
  }

  if (!user) {
    return <LoginView onLogin={setUser} />;
  }

  const roleLabel = {
    admin_sistem: 'Admin Sistem',
    admin_user: 'Admin User',
    kasir: `Kasir (${user.tenant_name || 'Tenant'})`,
  }[user.role];

  return (
    <div className="min-h-screen bg-[#F5EFE3] text-[#231B14] flex flex-col">
      <header className="no-print sticky top-0 z-30 bg-[#FAF6EE] border-b border-[#D8C9A8] px-4 py-2 min-h-12 flex items-center">
        <div className="max-w-7xl w-full mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-bold text-sm text-[#231B14] tracking-tight whitespace-nowrap">Schy Brownies POS</span>
            <span className="px-2 py-0.5 rounded bg-[#4F5B2A] text-[#FAF6EE] text-[11px] font-medium truncate max-w-[160px] sm:max-w-none">
              {roleLabel}
            </span>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span className="hidden sm:inline text-[#4A3E33]">
              {user.name} <span className="text-[#8C7D6E]">({user.email})</span>
            </span>
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#D8C9A8] bg-white hover:bg-[#EDE4D3] text-[#231B14] font-medium cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Keluar
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-4">
        {user.role === 'admin_sistem' && <AdminSistemView />}
        {user.role === 'admin_user' && <AdminUserView />}
        {user.role === 'kasir' && <KasirView />}
      </main>
    </div>
  );
}
