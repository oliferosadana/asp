const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const { db } = require('./db');
const { signToken, requireAuth } = require('./auth');

const systemRoutes = require('./routes/system');
const adminRoutes = require('./routes/admin');
const posRoutes = require('./routes/pos');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// Auth endpoints
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email dan password wajib diisi' });
  }
  const user = db.prepare(`
    SELECT u.*, t.name AS tenant_name, t.location AS tenant_location
    FROM users u
    LEFT JOIN tenants t ON u.tenant_id = t.id
    WHERE u.email = ?
  `).get(email.trim().toLowerCase());

  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Email atau password salah' });
  }
  if (!user.is_active) {
    return res.status(403).json({ error: 'Akun kasir Anda sedang dinonaktifkan oleh Admin User' });
  }

  const token = signToken(user);
  res.json({
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      tenant_id: user.tenant_id,
      tenant_name: user.tenant_name,
      tenant_location: user.tenant_location,
      admin_user_id: user.admin_user_id,
    },
  });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

app.get('/api/auth/demo-accounts', (req, res) => {
  const users = db.prepare(`
    SELECT u.id, u.name, u.email, u.role, t.name AS tenant_name
    FROM users u
    LEFT JOIN tenants t ON u.tenant_id = t.id
    WHERE u.is_active = 1
    ORDER BY CASE u.role WHEN 'admin_sistem' THEN 1 WHEN 'admin_user' THEN 2 ELSE 3 END, u.id ASC
  `).all();
  res.json(users);
});

// Role-scoped APIs
app.use('/api/system', systemRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/pos', posRoutes);

// Serve built frontend in production
const distDir = path.join(__dirname, '..', 'dist');
const indexHtml = path.join(distDir, 'index.html');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (req, res) => {
    if (req.path.startsWith('/api')) {
      return res.status(404).json({ error: 'Endpoint tidak ditemukan' });
    }
    if (/\.[a-z0-9]+$/i.test(req.path) && !fs.existsSync(path.join(distDir, req.path))) {
      return res.status(404).end();
    }
    if (!fs.existsSync(indexHtml)) {
      return res.status(503).send('Frontend sedang di-build atau belum tersedia. Jalankan npm run build.');
    }
    res.sendFile(indexHtml, (err) => {
      if (err && !res.headersSent) {
        res.status(404).end();
      }
    });
  });
}

app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(500).json({ error: err.message || 'Terjadi kesalahan pada server' });
});

app.listen(PORT, () => {
  console.log(`Schy Brownies POS server berjalan di http://localhost:${PORT}`);
});
