import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { apiFetch, setToken } from '../lib/api';

const REMEMBER_KEY = 'asp_remembered_email';

export default function LoginView({ onLogin }) {
  const [email, setEmail] = useState(() => localStorage.getItem(REMEMBER_KEY) || 'schy.admin@brownies.id');
  const [password, setPassword] = useState('123456');
  const [showPass, setShowPass] = useState(false);
  const [rememberMe, setRememberMe] = useState(() => Boolean(localStorage.getItem(REMEMBER_KEY)));
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [demoAccounts, setDemoAccounts] = useState([]);
  const [ssoModalOpen, setSsoModalOpen] = useState(false);

  useEffect(() => {
    apiFetch('/api/auth/demo-accounts').then(setDemoAccounts).catch(() => {});
  }, []);

  async function doLogin(targetEmail, targetPass) {
    setError('');
    setInfoMsg('');
    setLoading(true);
    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: targetEmail, password: targetPass }),
      });
      if (rememberMe) {
        localStorage.setItem(REMEMBER_KEY, targetEmail);
      } else {
        localStorage.removeItem(REMEMBER_KEY);
      }
      setToken(data.token);
      onLogin(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen lg:h-screen w-full bg-[#FAF7F0] flex flex-col lg:flex-row overflow-x-hidden lg:overflow-hidden">
      {/* LEFT HALF: Transparent Amanda Showcase Chiller PNG (Desktop only) */}
      <div className="hidden lg:flex relative lg:w-1/2 lg:h-full shrink-0 items-center justify-center p-8 bg-gradient-to-br from-[#F3EFE4] via-[#FAF7F0] to-[#FAF7F0]">
        <img
          src="/assets/asp/png/showcase-chiller.png"
          alt="Amanda Brownies Showcase Chiller"
          className="max-h-[84vh] w-auto object-contain drop-shadow-[0_18px_28px_rgba(20,61,40,0.16)]"
        />
      </div>

      {/* RIGHT HALF: Clean Cream Login Panel */}
      <div className="flex-1 flex flex-col justify-center items-center px-6 py-4 sm:px-10 lg:px-12 bg-[#FAF7F0]">
        <div className="w-full max-w-[370px] space-y-3.5">
          {/* Brand Header using extracted PNG logos */}
          <div className="text-center space-y-1.5">
            <img
              src="/assets/asp/png/logo-amanda-new.png"
              alt="1999 AMANDA"
              className="h-9 sm:h-11 w-auto mx-auto object-contain"
            />
            <img
              src="/assets/asp/png/logo-asp-full.png"
              alt="ASP — Amanda Showcase Partner"
              className="h-24 sm:h-28 w-auto mx-auto object-contain"
            />
          </div>

          {/* Login Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              doLogin(email, password);
            }}
            className="space-y-3"
          >
            <div className="relative">
              <img
                src="/assets/asp/png/icon-user.png"
                alt=""
                className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 opacity-75 pointer-events-none"
              />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email / Username"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-[#B8C2BC] bg-white text-sm text-[#1F2A24] placeholder:text-[#7A8780] focus:outline-none focus:border-[#14472E] focus:ring-1 focus:ring-[#14472E]"
              />
            </div>

            <div className="relative">
              <img
                src="/assets/asp/png/icon-lock.png"
                alt=""
                className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 opacity-75 pointer-events-none"
              />
              <input
                type={showPass ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="w-full pl-10 pr-10 py-2.5 rounded-lg border border-[#B8C2BC] bg-white text-sm text-[#1F2A24] placeholder:text-[#7A8780] focus:outline-none focus:border-[#14472E] focus:ring-1 focus:ring-[#14472E]"
              />
              <button
                type="button"
                onClick={() => setShowPass(!showPass)}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 opacity-70 hover:opacity-100 cursor-pointer"
                title={showPass ? 'Sembunyikan Password' : 'Lihat Password'}
              >
                <img src="/assets/asp/png/icon-eye.png" alt="Lihat" className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between text-xs pt-0.5">
              <label className="inline-flex items-center gap-1.5 text-[#3B4A42] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="rounded border-[#B8C2BC] accent-[#14472E]"
                />
                Ingat saya
              </label>
              <button
                type="button"
                onClick={() => setInfoMsg('Password default akun demo adalah 123456. Hubungi Admin Sistem untuk reset akun.')}
                className="text-[#14472E] hover:underline font-medium cursor-pointer"
              >
                Lupa password?
              </button>
            </div>

            {error && (
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs">
                {error}
              </div>
            )}
            {infoMsg && (
              <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[#14472E] text-xs">
                {infoMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-full bg-[#14472E] hover:bg-[#0E3321] text-white font-semibold text-sm transition flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-60 mt-1"
            >
              <img src="/assets/asp/png/icon-login.png" alt="" className="w-4 h-4 brightness-0 invert" />
              {loading ? 'Memproses...' : 'Masuk'}
            </button>
          </form>

          {/* Footer: Powered by A6 Marketing Division | V0.1.0 */}
          <div className="pt-4 flex flex-col items-center gap-2.5">
            <div className="flex items-center justify-center gap-3 text-xs text-[#3B4A42]">
              <span>Powered by A6 Marketing Division</span>
              <span className="text-[#B8C2BC]">|</span>
              <span className="px-2.5 py-0.5 rounded-full bg-[#14472E] text-white text-[11px] font-bold tracking-wide">
                V0.1.0
              </span>
            </div>

            <button
              type="button"
              onClick={() => setSsoModalOpen(true)}
              className="text-[11px] text-[#625547] hover:text-[#14472E] underline cursor-pointer"
            >
              Pilih Akun Demo (Admin / Kasir)
            </button>
          </div>
        </div>
      </div>

      {/* Demo Account Quick Picker Modal */}
      {ssoModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full border border-[#D8C9A8] shadow-2xl overflow-hidden">
            <div className="px-4 py-3 bg-[#FAF6EE] border-b border-[#D8C9A8] flex items-center justify-between">
              <span className="font-bold text-xs text-[#143D28]">Pilih Akun Demo (Password: 123456)</span>
              <button onClick={() => setSsoModalOpen(false)} className="text-[#625547] hover:text-[#231B14] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="divide-y divide-[#EDE4D3] max-h-80 overflow-y-auto">
              {demoAccounts.map((acc) => (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => {
                    setSsoModalOpen(false);
                    doLogin(acc.email, '123456');
                  }}
                  className="w-full text-left px-4 py-2.5 hover:bg-[#FAF6EE] flex items-center justify-between text-xs cursor-pointer"
                >
                  <div>
                    <div className="font-semibold text-[#231B14]">{acc.name}</div>
                    <div className="text-[#625547]">{acc.email} {acc.tenant_name ? `• ${acc.tenant_name}` : ''}</div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-[#F4ECDF] border border-[#D8C9A8] text-[#14472E] font-mono text-[11px]">
                    {acc.role}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
