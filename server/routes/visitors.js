const express = require('express');
const QRCode = require('qrcode');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { generateSecureToken, hashToken, generateCode } = require('../utils/security');
const { todayStr, createNotification, logAudit } = require('../utils/helpers');

const router = express.Router();
const VISITOR_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.SECURITY, ROLES.HOD, ROLES.FACULTY];

// List visitors
router.get('/', requireAuth, requireRoles(...VISITOR_ROLES), (req, res) => {
  const { status, search, date } = req.query;
  let where = ' WHERE 1=1';
  const params = [];
  if (status) { where += ' AND v.status = ?'; params.push(status); }
  if (date) { where += ' AND v.expected_date = ?'; params.push(date); }
  if (search) {
    where += ' AND (v.pass_code LIKE ? OR v.visitor_name LIKE ? OR v.phone LIKE ? OR v.organization LIKE ?)';
    const q = `%${search}%`;
    params.push(q, q, q, q);
  }

  const visitors = db.prepare(`
    SELECT v.*, fu.full_name AS host_name, d.code AS dept_code, au.full_name AS approved_by_name
    FROM visitors v
    LEFT JOIN faculty f ON f.id = v.host_faculty_id
    LEFT JOIN users fu ON fu.id = f.user_id
    LEFT JOIN departments d ON d.id = v.department_id
    LEFT JOIN users au ON au.id = v.approved_by
    ${where}
    ORDER BY v.id DESC LIMIT 100
  `).all(...params);

  const stats = {
    total_today: db.prepare('SELECT COUNT(*) AS c FROM visitors WHERE expected_date = ?').get(todayStr()).c,
    currently_inside: db.prepare("SELECT COUNT(*) AS c FROM visitors WHERE status = 'checked_in'").get().c,
    pending_approval: db.prepare("SELECT COUNT(*) AS c FROM visitors WHERE status = 'pending'").get().c
  };

  res.json({ visitors, stats });
});

// Register visitor & generate QR pass
router.post('/', requireAuth, requireRoles(...VISITOR_ROLES), async (req, res) => {
  const b = req.body;
  if (!b.visitor_name || !b.phone || !b.purpose) {
    return res.status(400).json({ error: 'Visitor name, phone, and purpose are required.' });
  }
  const passCode = generateCode('VIS');
  const rawToken = generateSecureToken(16);
  const autoApprove = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD].includes(req.user.role_code);
  let hostUserId = null;
  if (b.host_faculty_id) {
    hostUserId = db.prepare('SELECT user_id FROM faculty WHERE id = ?').get(Number(b.host_faculty_id))?.user_id || null;
  }

  const info = db.prepare(`
    INSERT INTO visitors (pass_code, visitor_name, phone, email, organization, id_proof_type, id_proof_number, purpose, host_faculty_id, host_user_id, department_id, vehicle_no, qr_token_hash, status, expected_date, approved_by, logged_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    passCode, b.visitor_name, b.phone, b.email || null, b.organization || null,
    b.id_proof_type || null, b.id_proof_number || null, b.purpose,
    b.host_faculty_id ? Number(b.host_faculty_id) : null, hostUserId,
    b.department_id ? Number(b.department_id) : null, b.vehicle_no || null,
    hashToken(rawToken), autoApprove ? 'approved' : 'pending', b.expected_date || todayStr(),
    autoApprove ? req.user.id : null, req.user.id
  );

  if (hostUserId) {
    createNotification({
      userId: hostUserId,
      title: `Visitor Pass: ${passCode}`,
      message: `${b.visitor_name} (${b.organization || 'Guest'}) is visiting for: ${b.purpose}.`,
      type: 'info', module: 'visitors', linkHash: '#visitors'
    });
  }

  const qrPayload = JSON.stringify({ t: 'scms_visitor', code: passCode, tok: rawToken });
  const qrDataUrl = await QRCode.toDataURL(qrPayload, { width: 220, margin: 1 });
  logAudit({ userId: req.user.id, action: 'VISITOR_REGISTERED', module: 'visitors', entityType: 'visitor', entityId: info.lastInsertRowid, ip: req.ip });

  res.status(201).json({ message: `Visitor pass ${passCode} created.`, id: info.lastInsertRowid, pass_code: passCode, qr_data_url: qrDataUrl });
});

// Approve / Reject / Check-In / Check-Out
router.patch('/:id/action', requireAuth, requireRoles(...VISITOR_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const { action } = req.body;
  const v = db.prepare('SELECT * FROM visitors WHERE id = ?').get(id);
  if (!v) return res.status(404).json({ error: 'Visitor record not found.' });

  if (action === 'approve') {
    db.prepare("UPDATE visitors SET status = 'approved', approved_by = ? WHERE id = ?").run(req.user.id, id);
  } else if (action === 'reject') {
    db.prepare("UPDATE visitors SET status = 'rejected', approved_by = ? WHERE id = ?").run(req.user.id, id);
  } else if (action === 'check_in') {
    db.prepare("UPDATE visitors SET status = 'checked_in', entry_time = datetime('now') WHERE id = ?").run(id);
  } else if (action === 'check_out') {
    db.prepare("UPDATE visitors SET status = 'checked_out', exit_time = datetime('now') WHERE id = ?").run(id);
  } else {
    return res.status(400).json({ error: 'Invalid visitor action.' });
  }

  logAudit({ userId: req.user.id, action: `VISITOR_${action.toUpperCase()}`, module: 'visitors', entityType: 'visitor', entityId: id, ip: req.ip });
  res.json({ message: `Visitor ${action.replace('_', ' ')} completed.` });
});

// Verify QR visitor pass code
router.post('/verify-pass', requireAuth, requireRoles(...VISITOR_ROLES), (req, res) => {
  let code = String(req.body.code || '').trim();
  if (code.startsWith('{')) {
    try { const p = JSON.parse(code); if (p.code) code = p.code; } catch { /* raw */ }
  }
  const v = db.prepare(`
    SELECT v.id, v.pass_code, v.visitor_name, v.organization, v.purpose, v.status, v.expected_date, v.entry_time, v.exit_time, fu.full_name AS host_name
    FROM visitors v LEFT JOIN faculty f ON f.id = v.host_faculty_id LEFT JOIN users fu ON fu.id = f.user_id
    WHERE UPPER(v.pass_code) = UPPER(?)
  `).get(code);
  if (!v) return res.status(404).json({ valid: false, error: 'Visitor pass not found.' });
  res.json({ valid: true, visitor: v });
});

module.exports = router;
