const { db } = require('../db/database');
const nodemailer = require('nodemailer');

let ioInstance = null;

function setIO(io) {
  ioInstance = io;
}

function getIO() {
  return ioInstance;
}

function logAudit({ userId = null, action, module, entityType = null, entityId = null, details = null, ip = null }) {
  try {
    db.prepare(`
      INSERT INTO audit_logs (user_id, action, module, entity_type, entity_id, details_json, ip_address)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      action,
      module,
      entityType,
      entityId !== null ? String(entityId) : null,
      details ? JSON.stringify(details) : null,
      ip
    );
  } catch (err) {
    console.error('Audit log error:', err.message);
  }
}

function createNotification({ userId, title, message, type = 'info', module = 'system', linkHash = null }) {
  try {
    const info = db.prepare(`
      INSERT INTO notifications (user_id, title, message, type, module, link_hash)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(userId, title, message, type, module, linkHash);
    const notif = db.prepare('SELECT * FROM notifications WHERE id = ?').get(info.lastInsertRowid);
    if (ioInstance && notif) {
      ioInstance.to(`user:${userId}`).emit('notification:new', notif);
    }
    return notif;
  } catch (err) {
    console.error('Notification error:', err.message);
    return null;
  }
}

function notifyUsers(userIds, payload) {
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  for (const uid of uniqueIds) {
    createNotification({ userId: uid, ...payload });
  }
}

async function sendEmail({ to, subject, html, text }) {
  const host = process.env.SMTP_HOST;
  const from = process.env.SMTP_FROM || 'Smart Campus <noreply@smartcampus.edu>';
  const body = html || text || '';

  if (!host) {
    db.prepare(`
      INSERT INTO email_logs (recipient, subject, body, mode, status)
      VALUES (?, ?, ?, 'test', 'logged')
    `).run(to, subject, body);
    return { mode: 'test', status: 'logged', message: 'SMTP not configured; email recorded in Test Mode log.' };
  }

  try {
    const transporter = nodemailer.createTransport({
      host,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined
    });
    const info = await transporter.sendMail({ from, to, subject, html: html || undefined, text: text || undefined });
    db.prepare(`
      INSERT INTO email_logs (recipient, subject, body, mode, status)
      VALUES (?, ?, ?, 'smtp', 'sent')
    `).run(to, subject, body);
    return { mode: 'smtp', status: 'sent', messageId: info.messageId };
  } catch (err) {
    db.prepare(`
      INSERT INTO email_logs (recipient, subject, body, mode, status, error_message)
      VALUES (?, ?, ?, 'smtp', 'failed', ?)
    `).run(to, subject, body, err.message);
    return { mode: 'smtp', status: 'failed', error: err.message };
  }
}

function getDayName(date = new Date()) {
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return days[date.getDay()];
}

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function currentTimeStr() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM academic_settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function computeGrade(percentage) {
  if (percentage >= 90) return { grade: 'O', pass: 1 };
  if (percentage >= 80) return { grade: 'A+', pass: 1 };
  if (percentage >= 70) return { grade: 'A', pass: 1 };
  if (percentage >= 60) return { grade: 'B+', pass: 1 };
  if (percentage >= 50) return { grade: 'B', pass: 1 };
  return { grade: 'U', pass: 0 };
}

function parsePagination(query) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 20));
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}

module.exports = {
  setIO,
  getIO,
  logAudit,
  createNotification,
  notifyUsers,
  sendEmail,
  getDayName,
  todayStr,
  currentTimeStr,
  getSetting,
  haversineDistanceKm,
  computeGrade,
  parsePagination
};
