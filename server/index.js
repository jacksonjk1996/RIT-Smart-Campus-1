const path = require('path');
const http = require('http');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Server } = require('socket.io');
require('dotenv').config();

const SQLiteSessionStore = require('./middleware/sessionStore');
const { runSeed } = require('./db/seed');
const { setIO } = require('./utils/helpers');
const { requireAuth } = require('./middleware/auth');

const app = express();
const server = http.createServer(app);
const PORT = Number(process.env.PORT || 3000);

// Security headers (configured to allow Bootstrap/Chart/Leaflet local assets + QR camera + OSM tiles)
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      styleSrcAttr: ["'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https://*.tile.openstreetmap.org'],
      connectSrc: ["'self'", 'ws:', 'wss:', 'https://*.tile.openstreetmap.org'],
      fontSrc: ["'self'", 'data:'],
      mediaSrc: ["'self'", 'blob:'],
      frameSrc: ["'self'", 'blob:'],
      objectSrc: ["'self'", 'blob:'],
      upgradeInsecureRequests: null
    }
  },
  crossOriginEmbedderPolicy: false
}));

// Body parsing
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// Session middleware backed by SQLite
const sessionMiddleware = session({
  name: 'scms.sid',
  secret: process.env.SESSION_SECRET || 'scms_dev_secret_change_in_production',
  resave: false,
  saveUninitialized: false,
  store: new SQLiteSessionStore({ ttl: 86400 }),
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production' && process.env.HTTPS_ENABLED === 'true',
    maxAge: 24 * 60 * 60 * 1000
  }
});
app.use(sessionMiddleware);

// General API rate limit
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false
});
app.use('/api/', apiLimiter);

// Socket.IO with session sharing
const io = new Server(server, {
  cors: { origin: false }
});
io.engine.use(sessionMiddleware);
io.on('connection', socket => {
  const sess = socket.request.session;
  if (sess && sess.userId) {
    socket.join(`user:${sess.userId}`);
    if (sess.roleCode) socket.join(`role:${sess.roleCode}`);
  }
  socket.on('session:join', sessionId => {
    if (sess && sess.userId && sessionId) {
      socket.join(`session:${Number(sessionId)}`);
    }
  });
  socket.on('session:leave', sessionId => {
    if (sessionId) socket.leave(`session:${Number(sessionId)}`);
  });
});
setIO(io);

// Serve local vendor libraries (zero broken CDNs, works offline!)
const nm = name => path.join(__dirname, '..', 'node_modules', name);
app.use('/vendor/bootstrap', express.static(nm('bootstrap/dist')));
app.use('/vendor/bootstrap-icons', express.static(nm('bootstrap-icons/font')));
app.use('/vendor/chartjs', express.static(nm('chart.js/dist')));
app.use('/vendor/leaflet', express.static(nm('leaflet/dist')));
app.use('/vendor/html5-qrcode', express.static(nm('html5-qrcode')));

// Block direct static access to confidential grievance evidence (served strictly via committee-only API!)
app.use('/uploads/grievances', (_req, res) => res.status(403).json({ error: 'Confidential evidence is restricted to the Principal and Anti-Ragging Committee.' }));
app.use('/uploads/cert_proofs', (_req, res) => res.status(403).json({ error: 'Certificate proof attachments must be accessed through /api/certificates/:id/proof.' }));
// Static public assets & authenticated uploads
app.use('/uploads', requireAuth, express.static(path.join(__dirname, '..', 'uploads')));
app.use(express.static(path.join(__dirname, '..', 'public')));

// API Routes
app.get('/api/health', (_req, res) => res.json({ status: 'ok', app: 'Smart Campus Management System', time: new Date().toISOString() }));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/dashboard', require('./routes/dashboard'));
app.use('/api/students', require('./routes/students'));
app.use('/api/faculty', require('./routes/faculty'));
app.use('/api/attendance', require('./routes/attendance'));
app.use('/api/timetable', require('./routes/timetable'));
app.use('/api/monitoring', require('./routes/monitoring'));
app.use('/api/bookings', require('./routes/bookings'));
app.use('/api/events', require('./routes/events'));
app.use('/api/complaints', require('./routes/complaints'));
app.use('/api/grievances', require('./routes/grievances'));
app.use('/api/daily-news', require('./routes/dailyNews'));
app.use('/api/certificates', require('./routes/certificates'));
app.use('/api/digital-id', require('./routes/digitalId'));
app.use('/api/buses', require('./routes/buses'));
app.use('/api/exams', require('./routes/exams'));
app.use('/api/placements', require('./routes/placements'));
app.use('/api/labs', require('./routes/labs'));
app.use('/api/library', require('./routes/library'));
app.use('/api/visitors', require('./routes/visitors'));
app.use('/api/system', require('./routes/system'));

// API 404 handler
app.use('/api/*', (_req, res) => res.status(404).json({ error: 'API endpoint not found.' }));

// Multer & global error handler
app.use((err, _req, res, _next) => {
  console.error('[ERROR]', err.message);
  if (err.name === 'MulterError' || err.message?.startsWith('Invalid file type')) {
    return res.status(400).json({ error: err.message });
  }
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});

// SPA fallback
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

async function start() {
  await runSeed();
  server.listen(PORT, () => {
    console.log(`\n=========================================================`);
    console.log(`  SMART CAMPUS MANAGEMENT SYSTEM`);
    console.log(`  Server running at: http://localhost:${PORT}`);
    console.log(`  Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log(`  Email Mode: ${process.env.SMTP_HOST ? 'Live SMTP' : 'Test Mode (logged to DB)'}`);
    console.log(`=========================================================\n`);
  });
}

start().catch(err => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});

module.exports = { app, server };
