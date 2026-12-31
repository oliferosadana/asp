import { createClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';

const enc = new TextEncoder();

export function getSupabase(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di Environment Variables Cloudflare Pages');
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function b64urlEncode(bytes) {
  const bin = typeof bytes === 'string' ? bytes : String.fromCharCode(...new Uint8Array(bytes));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function getHmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    enc.encode(secret || 'schy-brownies-pos-secret-2026'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signJwt(payload, secret) {
  const header = b64urlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64urlEncode(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 86400 }));
  const data = `${header}.${body}`;
  const key = await getHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return `${data}.${b64urlEncode(sig)}`;
}

export async function verifyJwt(token, secret) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Invalid token');
  const [h, b, s] = parts;
  const key = await getHmacKey(secret);
  const ok = await crypto.subtle.verify('HMAC', key, b64urlDecode(s), enc.encode(`${h}.${b}`));
  if (!ok) throw new Error('Invalid signature');
  const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(b)));
  if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) throw new Error('Token expired');
  return payload;
}

export function hashPassword(pw) {
  return bcrypt.hashSync(pw, 10);
}

export function verifyPassword(pw, hash) {
  return bcrypt.compareSync(pw, hash);
}

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders },
  });
}

export function errJson(message, status = 400) {
  return json({ error: message }, status);
}

export async function requireAuth(request, env, sb) {
  const authHeader = request.headers.get('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) throw { status: 401, message: 'Token autentikasi diperlukan' };
  let payload;
  try {
    payload = await verifyJwt(token, env.JWT_SECRET);
  } catch {
    throw { status: 401, message: 'Sesi tidak valid atau telah berakhir' };
  }
  const { data: user, error } = await sb
    .from('users')
    .select('id, name, email, role, admin_user_id, tenant_id, is_active, tenants:tenant_id(name, location)')
    .eq('id', payload.id)
    .single();
  if (error || !user || !user.is_active) {
    throw { status: 401, message: 'Akun tidak aktif atau tidak ditemukan' };
  }
  return {
    ...user,
    tenant_name: user.tenants?.name || null,
    tenant_location: user.tenants?.location || null,
  };
}

export async function logAudit(sb, userId, action, entityType, entityId, details) {
  await sb.from('audit_logs').insert({
    user_id: userId,
    action,
    entity_type: entityType,
    entity_id: entityId ?? null,
    details: typeof details === 'string' ? details : JSON.stringify(details),
  });
}

export function dateOnly(ts) {
  return ts ? String(ts).slice(0, 10) : '';
}

export function inDateRange(ts, startDate, endDate) {
  const d = dateOnly(ts);
  if (startDate && d < startDate) return false;
  if (endDate && d > endDate) return false;
  return true;
}
