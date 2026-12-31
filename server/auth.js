const jwt = require('jsonwebtoken');
const { db } = require('./db');

const JWT_SECRET = process.env.JWT_SECRET || 'schy-brownies-pos-secret-2026';

function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role,
      tenant_id: user.tenant_id || null,
      admin_user_id: user.admin_user_id || null,
    },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'Token autentikasi diperlukan' });
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.prepare(
      `SELECT u.id, u.name, u.email, u.role, u.admin_user_id, u.tenant_id, u.is_active, t.name AS tenant_name, t.location AS tenant_location
       FROM users u
       LEFT JOIN tenants t ON u.tenant_id = t.id
       WHERE u.id = ?`
    ).get(payload.id);

    if (!user || !user.is_active) {
      return res.status(401).json({ error: 'Akun tidak aktif atau tidak ditemukan' });
    }
    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Sesi tidak valid atau telah berakhir' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Akses ditolak untuk peran Anda' });
    }
    next();
  };
}

module.exports = { signToken, requireAuth, requireRole };
