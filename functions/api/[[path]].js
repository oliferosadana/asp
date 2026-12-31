import { errJson, getSupabase, json, requireAuth, signJwt, verifyPassword } from './_lib.js';
import { handleSystem } from './_system.js';
import { handleAdmin } from './_admin.js';
import { handlePos } from './_pos.js';

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api/, '');
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  try {
    const sb = getSupabase(env);

    // Public Auth Routes
    if (method === 'POST' && path === '/auth/login') {
      const { email, password } = await request.json();
      if (!email || !password) return errJson('Email dan password wajib diisi');

      const { data: user, error } = await sb
        .from('users')
        .select('*, tenants:tenant_id(name, location)')
        .eq('email', email.trim().toLowerCase())
        .maybeSingle();

      if (error || !user || !verifyPassword(password, user.password_hash)) {
        return errJson('Email atau password salah', 401);
      }
      if (!user.is_active) {
        return errJson('Akun kasir Anda sedang dinonaktifkan oleh Admin User', 403);
      }

      const token = await signJwt({
        id: user.id,
        email: user.email,
        role: user.role,
        tenant_id: user.tenant_id || null,
        admin_user_id: user.admin_user_id || null,
      }, env.JWT_SECRET);

      return json({
        token,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          tenant_id: user.tenant_id,
          tenant_name: user.tenants?.name || null,
          tenant_location: user.tenants?.location || null,
          admin_user_id: user.admin_user_id,
        },
      });
    }

    if (method === 'GET' && path === '/auth/demo-accounts') {
      const [{ data: users }, { data: tenants }] = await Promise.all([
        sb.from('users').select('id, name, email, role, tenant_id').eq('is_active', 1).order('id', { ascending: true }),
        sb.from('tenants').select('id, name'),
      ]);
      const tMap = new Map((tenants || []).map((t) => [t.id, t.name]));
      const order = { admin_sistem: 1, admin_user: 2, kasir: 3 };
      const sorted = (users || [])
        .map((u) => ({ ...u, tenant_name: u.tenant_id ? tMap.get(u.tenant_id) || null : null }))
        .sort((a, b) => (order[a.role] || 9) - (order[b.role] || 9) || a.id - b.id);
      return json(sorted);
    }

    // Protected Routes
    const user = await requireAuth(request, env, sb);

    if (method === 'GET' && path === '/auth/me') {
      return json({ user });
    }

    if (path.startsWith('/system')) {
      return await handleSystem(method, path.slice('/system'.length), request, user, sb);
    }
    if (path.startsWith('/admin')) {
      return await handleAdmin(method, path.slice('/admin'.length), url, request, user, sb);
    }
    if (path.startsWith('/pos')) {
      return await handlePos(method, path.slice('/pos'.length), url, request, user, sb);
    }

    return errJson('Endpoint tidak ditemukan', 404);
  } catch (err) {
    if (err && err.status) {
      return errJson(err.message, err.status);
    }
    return errJson(err?.message || 'Terjadi kesalahan pada server', 500);
  }
}
