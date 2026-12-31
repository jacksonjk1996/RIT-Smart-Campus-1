const express = require('express');
const path = require('path');
const fs = require('fs');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { uploadNewsPdf } = require('../middleware/upload');
const { notifyUsers, logAudit, getIO, todayStr } = require('../utils/helpers');

const router = express.Router();
const NEWS_MANAGERS = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.NEWS_INCHARGE];

// List daily news bulletins (ALL authenticated users can browse & search)
router.get('/', requireAuth, (req, res) => {
  const { search, category, date, include_archived } = req.query;
  const isManager = NEWS_MANAGERS.includes(req.user.role_code);

  let where = ' WHERE 1=1';
  const params = [];
  if (!isManager || include_archived !== 'true') {
    where += " AND n.status = 'published'";
  }
  if (category) {
    where += ' AND n.category = ?';
    params.push(category);
  }
  if (date) {
    where += ' AND n.news_date = ?';
    params.push(date);
  }
  if (search) {
    where += ' AND (n.title LIKE ? OR n.summary LIKE ? OR n.category LIKE ?)';
    const q = `%${search}%`;
    params.push(q, q, q);
  }

  const bulletins = db.prepare(`
    SELECT n.*, u.full_name AS uploaded_by_name
    FROM daily_news n
    JOIN users u ON u.id = n.uploaded_by
    ${where}
    ORDER BY n.is_pinned DESC, n.news_date DESC, n.id DESC
  `).all(...params);

  const categories = db.prepare('SELECT DISTINCT category FROM daily_news ORDER BY category').all().map(r => r.category);

  res.json({ bulletins, categories, can_manage: isManager });
});

// Upload new Daily News PDF (News Incharge / Principal / Super Admin only)
router.post('/', requireAuth, requireRoles(...NEWS_MANAGERS), uploadNewsPdf.single('pdf'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'A PDF file is required.' });
  }
  const b = req.body;
  if (!b.title || !b.title.trim()) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: 'Bulletin title is required.' });
  }

  const info = db.prepare(`
    INSERT INTO daily_news (title, news_date, category, summary, pdf_filename, original_filename, file_size, is_pinned, status, uploaded_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'published', ?)
  `).run(
    b.title.trim(),
    b.news_date || todayStr(),
    b.category || 'Campus Bulletin',
    b.summary ? b.summary.trim() : null,
    req.file.filename,
    req.file.originalname,
    req.file.size,
    b.is_pinned === '1' || b.is_pinned === 'true' || b.is_pinned === true ? 1 : 0,
    req.user.id
  );

  // Notify all active users that today's Daily News PDF is published
  const users = db.prepare('SELECT id FROM users WHERE is_active = 1 AND id != ?').all(req.user.id).map(u => u.id);
  notifyUsers(users, {
    title: 'Daily Campus News Published',
    message: `"${b.title.trim()}" (${b.news_date || todayStr()}) is now available to view and download.`,
    type: 'info',
    module: 'daily_news',
    linkHash: '#daily_news'
  });

  const io = getIO();
  if (io) io.emit('news:published', { id: Number(info.lastInsertRowid), title: b.title.trim(), news_date: b.news_date || todayStr() });

  logAudit({ userId: req.user.id, action: 'DAILY_NEWS_UPLOADED', module: 'daily_news', entityType: 'daily_news', entityId: info.lastInsertRowid, ip: req.ip });
  res.status(201).json({ message: 'Daily news PDF published successfully.', id: info.lastInsertRowid });
});

// Inline view PDF (ALL authenticated users) — increments view_count
router.get('/:id/view', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const item = db.prepare('SELECT * FROM daily_news WHERE id = ?').get(id);
  if (!item) return res.status(404).json({ error: 'News bulletin not found.' });
  if (item.status !== 'published' && !NEWS_MANAGERS.includes(req.user.role_code)) {
    return res.status(403).json({ error: 'This bulletin is archived.' });
  }

  const filePath = path.resolve(process.cwd(), 'uploads', 'news', path.basename(item.pdf_filename));
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'PDF file not found on server.' });

  if (req.query.track !== '0') {
    db.prepare('UPDATE daily_news SET view_count = view_count + 1 WHERE id = ?').run(id);
  }
  const safeName = item.original_filename.replace(/["\r\n]/g, '');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
  res.sendFile(filePath);
});

// Download PDF (ALL authenticated users) — increments download_count
router.get('/:id/download', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const item = db.prepare('SELECT * FROM daily_news WHERE id = ?').get(id);
  if (!item) return res.status(404).json({ error: 'News bulletin not found.' });
  if (item.status !== 'published' && !NEWS_MANAGERS.includes(req.user.role_code)) {
    return res.status(403).json({ error: 'This bulletin is archived.' });
  }

  const filePath = path.resolve(process.cwd(), 'uploads', 'news', path.basename(item.pdf_filename));
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'PDF file not found on server.' });

  db.prepare('UPDATE daily_news SET download_count = download_count + 1 WHERE id = ?').run(id);
  res.download(filePath, item.original_filename);
});

// Update metadata / pin / archive (News Incharge / Principal / Super Admin)
router.patch('/:id', requireAuth, requireRoles(...NEWS_MANAGERS), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM daily_news WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'News bulletin not found.' });

  const b = req.body;
  db.prepare(`
    UPDATE daily_news SET
      title = COALESCE(?, title),
      news_date = COALESCE(?, news_date),
      category = COALESCE(?, category),
      summary = COALESCE(?, summary),
      is_pinned = COALESCE(?, is_pinned),
      status = COALESCE(?, status),
      updated_at = datetime('now')
    WHERE id = ?
  `).run(
    b.title || null,
    b.news_date || null,
    b.category || null,
    b.summary !== undefined ? b.summary : null,
    b.is_pinned !== undefined ? (b.is_pinned ? 1 : 0) : null,
    b.status && ['published', 'archived'].includes(b.status) ? b.status : null,
    id
  );

  logAudit({ userId: req.user.id, action: 'DAILY_NEWS_UPDATED', module: 'daily_news', entityType: 'daily_news', entityId: id, ip: req.ip });
  res.json({ message: 'Bulletin updated.' });
});

// Delete bulletin & PDF file (News Incharge / Principal / Super Admin)
router.delete('/:id', requireAuth, requireRoles(...NEWS_MANAGERS), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM daily_news WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'News bulletin not found.' });

  const filePath = path.resolve(process.cwd(), 'uploads', 'news', path.basename(existing.pdf_filename));
  db.prepare('DELETE FROM daily_news WHERE id = ?').run(id);
  if (fs.existsSync(filePath)) fs.unlink(filePath, () => {});

  logAudit({ userId: req.user.id, action: 'DAILY_NEWS_DELETED', module: 'daily_news', entityType: 'daily_news', entityId: id, ip: req.ip });
  res.json({ message: 'Daily news bulletin deleted.' });
});

module.exports = router;
