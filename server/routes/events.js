const express = require('express');
const QRCode = require('qrcode');
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { generateSecureToken, hashToken, generateCode } = require('../utils/security');
const { logAudit, createNotification, notifyUsers } = require('../utils/helpers');

const router = express.Router();
const ADMIN_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD];
const ORGANIZER_ROLES = [...ADMIN_ROLES, ROLES.FACULTY, ROLES.PLACEMENT_OFFICER];

// List events
router.get('/', requireAuth, (req, res) => {
  const { department_id, status, category } = req.query;
  let where = ' WHERE 1=1';
  const params = [];
  if (department_id) { where += ' AND e.department_id = ?'; params.push(Number(department_id)); }
  if (status) { where += ' AND e.status = ?'; params.push(status); }
  if (category) { where += ' AND e.category = ?'; params.push(category); }

  const events = db.prepare(`
    SELECT e.*, d.code AS dept_code, d.name AS dept_name, u.full_name AS organizer_name,
           c.room_number AS venue_room,
           (SELECT COUNT(*) FROM event_registrations er WHERE er.event_id = e.id) AS registered_count,
           (SELECT COUNT(*) FROM event_registrations er WHERE er.event_id = e.id AND er.checked_in = 1) AS attended_count,
           (SELECT er.id FROM event_registrations er WHERE er.event_id = e.id AND er.user_id = ?) AS my_registration_id,
           (SELECT er.checked_in FROM event_registrations er WHERE er.event_id = e.id AND er.user_id = ?) AS my_checked_in,
           (SELECT er.certificate_code FROM event_registrations er WHERE er.event_id = e.id AND er.user_id = ?) AS my_certificate_code
    FROM events e
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN classrooms c ON c.id = e.venue_classroom_id
    JOIN users u ON u.id = e.organizer_user_id
    ${where}
    ORDER BY e.event_date DESC, e.id DESC
  `).all(req.user.id, req.user.id, req.user.id, ...params);

  res.json({ events });
});

// Create event
router.post('/', requireAuth, requireRoles(...ORGANIZER_ROLES), (req, res) => {
  const b = req.body;
  if (!b.title || !b.event_date || !b.start_time || !b.end_time) {
    return res.status(400).json({ error: 'Title, date, start time, and end time are required.' });
  }
  const autoApprove = ADMIN_ROLES.includes(req.user.role_code);
  const info = db.prepare(`
    INSERT INTO events (title, description, category, department_id, venue_classroom_id, venue_text, event_date, start_time, end_time, max_participants, registration_deadline, organizer_user_id, status, approved_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    b.title, b.description || null, b.category || 'Technical',
    b.department_id ? Number(b.department_id) : null,
    b.venue_classroom_id ? Number(b.venue_classroom_id) : null,
    b.venue_text || null, b.event_date, b.start_time, b.end_time,
    Number(b.max_participants) || 200, b.registration_deadline || b.event_date,
    req.user.id, autoApprove ? 'approved' : 'pending_approval', autoApprove ? req.user.id : null
  );

  if (autoApprove) {
    const allUsers = db.prepare("SELECT id FROM users WHERE is_active = 1 AND role_code IN ('student','faculty') LIMIT 100").all().map(u => u.id);
    notifyUsers(allUsers, {
      title: `New Event: ${b.title}`,
      message: `Scheduled on ${b.event_date} (${b.start_time}-${b.end_time}). Register online now.`,
      type: 'info', module: 'events', linkHash: '#events'
    });
  }

  logAudit({ userId: req.user.id, action: 'EVENT_CREATED', module: 'events', entityType: 'event', entityId: info.lastInsertRowid, ip: req.ip });
  res.status(201).json({ message: autoApprove ? 'Event created and approved.' : 'Event submitted for approval.', id: info.lastInsertRowid });
});

// Update / Approve / Cancel event
router.patch('/:id', requireAuth, requireRoles(...ORGANIZER_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(id);
  if (!ev) return res.status(404).json({ error: 'Event not found.' });
  const b = req.body;

  if (b.status && ['approved', 'completed'].includes(b.status) && !ADMIN_ROLES.includes(req.user.role_code)) {
    return res.status(403).json({ error: 'Only administrators/HODs can approve events.' });
  }

  db.prepare(`
    UPDATE events SET
      title = COALESCE(?, title), description = COALESCE(?, description),
      category = COALESCE(?, category), event_date = COALESCE(?, event_date),
      start_time = COALESCE(?, start_time), end_time = COALESCE(?, end_time),
      venue_text = COALESCE(?, venue_text), max_participants = COALESCE(?, max_participants),
      status = COALESCE(?, status), approved_by = CASE WHEN ? = 'approved' THEN ? ELSE approved_by END
    WHERE id = ?
  `).run(
    b.title || null, b.description !== undefined ? b.description : null,
    b.category || null, b.event_date || null, b.start_time || null, b.end_time || null,
    b.venue_text !== undefined ? b.venue_text : null, b.max_participants ? Number(b.max_participants) : null,
    b.status || null, b.status || null, req.user.id, id
  );

  res.json({ message: 'Event updated.' });
});

// Online registration + QR pass generation
router.post('/:id/register', requireAuth, async (req, res) => {
  const eventId = Number(req.params.id);
  const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
  if (!ev || !['approved', 'ongoing'].includes(ev.status)) {
    return res.status(400).json({ error: 'Event is not open for registration.' });
  }

  const count = db.prepare('SELECT COUNT(*) AS c FROM event_registrations WHERE event_id = ?').get(eventId).c;
  if (count >= ev.max_participants) {
    return res.status(400).json({ error: 'Event has reached maximum participant capacity.' });
  }

  const existing = db.prepare('SELECT id FROM event_registrations WHERE event_id = ? AND user_id = ?').get(eventId, req.user.id);
  if (existing) return res.status(409).json({ error: 'You are already registered for this event.' });

  const rawToken = generateSecureToken(18);
  const certCode = generateCode('CERT');
  const studentId = req.user.student ? req.user.student.id : null;
  const info = db.prepare(`
    INSERT INTO event_registrations (event_id, user_id, student_id, checkin_token_hash, certificate_code)
    VALUES (?, ?, ?, ?, ?)
  `).run(eventId, req.user.id, studentId, hashToken(rawToken), certCode);

  const qrPayload = JSON.stringify({ t: 'scms_event', eid: eventId, rid: Number(info.lastInsertRowid), tok: rawToken });
  const qrDataUrl = await QRCode.toDataURL(qrPayload, { width: 260 });

  createNotification({
    userId: req.user.id,
    title: 'Event Registration Confirmed',
    message: `You are registered for "${ev.title}" on ${ev.event_date}.`,
    type: 'success', module: 'events', linkHash: '#events'
  });

  res.status(201).json({ message: 'Registered successfully.', registration_id: info.lastInsertRowid, qr_data_url: qrDataUrl, qr_token: rawToken });
});

// Get participants for an event
router.get('/:id/participants', requireAuth, requireRoles(...ORGANIZER_ROLES), (req, res) => {
  const rows = db.prepare(`
    SELECT er.*, u.full_name, u.email, u.role_code, s.register_number, d.code AS dept_code
    FROM event_registrations er
    JOIN users u ON u.id = er.user_id
    LEFT JOIN students s ON s.id = er.student_id
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE er.event_id = ?
    ORDER BY er.registered_at DESC
  `).all(Number(req.params.id));
  res.json({ participants: rows });
});

// QR Check-in (by QR payload OR manual toggle by organizer)
router.post('/:id/checkin', requireAuth, requireRoles(...ORGANIZER_ROLES, ROLES.SECURITY), (req, res) => {
  const eventId = Number(req.params.id);
  const { registration_id, qr_payload } = req.body;
  let reg = null;

  if (qr_payload) {
    let parsed;
    try { parsed = typeof qr_payload === 'string' ? JSON.parse(qr_payload) : qr_payload; }
    catch { return res.status(400).json({ error: 'Invalid QR code format.' }); }
    if (!parsed || parsed.t !== 'scms_event' || Number(parsed.eid) !== eventId) {
      return res.status(400).json({ error: 'QR code does not belong to this event.' });
    }
    reg = db.prepare('SELECT * FROM event_registrations WHERE id = ? AND event_id = ?').get(Number(parsed.rid), eventId);
    if (!reg || reg.checkin_token_hash !== hashToken(parsed.tok)) {
      return res.status(400).json({ error: 'Invalid check-in QR token.' });
    }
  } else if (registration_id) {
    reg = db.prepare('SELECT * FROM event_registrations WHERE id = ? AND event_id = ?').get(Number(registration_id), eventId);
  }

  if (!reg) return res.status(404).json({ error: 'Registration not found.' });
  db.prepare("UPDATE event_registrations SET checked_in = 1, checked_in_at = datetime('now') WHERE id = ?").run(reg.id);
  res.json({ message: 'Participant checked in successfully.' });
});

// Feedback submission
router.post('/:id/feedback', requireAuth, (req, res) => {
  const { rating, comment } = req.body;
  if (!rating || rating < 1 || rating > 5) return res.status(400).json({ error: 'Rating between 1 and 5 is required.' });
  const info = db.prepare('UPDATE event_registrations SET feedback_rating = ?, feedback_comment = ? WHERE event_id = ? AND user_id = ?')
    .run(Number(rating), comment || null, Number(req.params.id), req.user.id);
  if (info.changes === 0) return res.status(404).json({ error: 'Registration not found.' });
  res.json({ message: 'Thank you for your feedback!' });
});

// Digital Certificate PDF
router.get('/:id/certificate', requireAuth, (req, res) => {
  const eventId = Number(req.params.id);
  const targetUserId = req.query.user_id && ORGANIZER_ROLES.includes(req.user.role_code) ? Number(req.query.user_id) : req.user.id;
  const reg = db.prepare(`
    SELECT er.*, e.title, e.event_date, e.category, u.full_name, s.register_number, d.name AS dept_name
    FROM event_registrations er
    JOIN events e ON e.id = er.event_id
    JOIN users u ON u.id = er.user_id
    LEFT JOIN students s ON s.id = er.student_id
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE er.event_id = ? AND er.user_id = ?
  `).get(eventId, targetUserId);
  if (!reg) return res.status(404).json({ error: 'Registration not found.' });
  if (!reg.checked_in) return res.status(400).json({ error: 'Certificate is issued after event check-in/attendance.' });

  const doc = new PDFDocument({ layout: 'landscape', size: 'A4', margin: 50 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="certificate_${reg.certificate_code}.pdf"`);
  doc.pipe(res);

  doc.rect(20, 20, doc.page.width - 40, doc.page.height - 40).lineWidth(4).stroke('#14213D');
  doc.rect(30, 30, doc.page.width - 60, doc.page.height - 60).lineWidth(1.5).stroke('#0D9488');

  doc.fillColor('#14213D').font('Helvetica-Bold').fontSize(26).text('CERTIFICATE OF PARTICIPATION', 0, 95, { align: 'center' });
  doc.fillColor('#0D9488').fontSize(13).text('SMART CAMPUS MANAGEMENT SYSTEM', 0, 132, { align: 'center' });

  doc.fillColor('#475569').font('Helvetica').fontSize(14).text('This is proudly presented to', 0, 195, { align: 'center' });
  doc.fillColor('#2563EB').font('Helvetica-Bold').fontSize(28).text(reg.full_name, 0, 225, { align: 'center' });
  if (reg.register_number) {
    doc.fillColor('#64748B').font('Helvetica').fontSize(12).text(`Register No: ${reg.register_number}  ${reg.dept_name ? '• ' + reg.dept_name : ''}`, 0, 265, { align: 'center' });
  }
  doc.fillColor('#1E293B').font('Helvetica').fontSize(14).text('for actively participating in the ' + reg.category + ' event', 0, 305, { align: 'center' });
  doc.fillColor('#14213D').font('Helvetica-Bold').fontSize(20).text(`"${reg.title}"`, 0, 335, { align: 'center' });
  doc.fillColor('#475569').font('Helvetica').fontSize(13).text(`held on ${reg.event_date}.`, 0, 375, { align: 'center' });

  doc.fontSize(10).fillColor('#64748B').text(`Certificate ID: ${reg.certificate_code}`, 60, 485);
  doc.text('Authorized Signatory', doc.page.width - 210, 485);
  doc.moveTo(doc.page.width - 230, 480).lineTo(doc.page.width - 70, 480).stroke('#14213D');
  doc.end();
});

// Excel export of event participants
router.get('/:id/participants/export', requireAuth, requireRoles(...ORGANIZER_ROLES), async (req, res) => {
  const rows = db.prepare(`
    SELECT u.full_name, u.email, u.role_code, s.register_number, d.code AS dept_code,
           CASE WHEN er.checked_in = 1 THEN 'Present' ELSE 'Registered' END AS attendance,
           er.checked_in_at, er.feedback_rating, er.feedback_comment, er.certificate_code
    FROM event_registrations er
    JOIN users u ON u.id = er.user_id
    LEFT JOIN students s ON s.id = er.student_id
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE er.event_id = ?
  `).all(Number(req.params.id));

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Participants');
  ws.columns = [
    { header: 'Name', key: 'full_name', width: 24 },
    { header: 'Register No', key: 'register_number', width: 16 },
    { header: 'Role', key: 'role_code', width: 14 },
    { header: 'Dept', key: 'dept_code', width: 10 },
    { header: 'Email', key: 'email', width: 26 },
    { header: 'Attendance', key: 'attendance', width: 14 },
    { header: 'Check-In Time', key: 'checked_in_at', width: 20 },
    { header: 'Rating', key: 'feedback_rating', width: 10 },
    { header: 'Certificate', key: 'certificate_code', width: 18 }
  ];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14213D' } };
  rows.forEach(r => ws.addRow(r));

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="event_${req.params.id}_participants.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

module.exports = router;
