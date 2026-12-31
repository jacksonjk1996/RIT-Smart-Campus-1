const express = require('express');
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { generateSecureToken, hashToken, generateNumericPin, safeCompare, generateCode } = require('../utils/security');
const { getIO, logAudit, createNotification, notifyUsers, todayStr, getSetting } = require('../utils/helpers');
const { broadcastClassroomUpdate } = require('../services/classroomStatus');

const router = express.Router();

const FACULTY_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY];
const ADMIN_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD];

function getFacultyForUser(user) {
  if (user.faculty) return user.faculty;
  return db.prepare('SELECT * FROM faculty WHERE user_id = ?').get(user.id) || null;
}

function getSessionStats(sessionId) {
  const session = db.prepare('SELECT * FROM attendance_sessions WHERE id = ?').get(sessionId);
  if (!session) return null;
  const totalRegistered = db.prepare(`
    SELECT COUNT(DISTINCT s.id) AS c
    FROM students s
    LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.subject_id = ?
    WHERE s.status = 'active' AND (se.id IS NOT NULL OR s.section_id = ?)
  `).get(session.subject_id, session.section_id).c;

  const present = db.prepare("SELECT COUNT(*) AS c FROM attendance_records WHERE session_id = ? AND status IN ('present','od','excused')").get(sessionId).c;
  const explicitAbsent = db.prepare("SELECT COUNT(*) AS c FROM attendance_records WHERE session_id = ? AND status = 'absent'").get(sessionId).c;
  const pending = db.prepare("SELECT COUNT(*) AS c FROM attendance_requests WHERE session_id = ? AND status = 'pending'").get(sessionId).c;
  const rejected = db.prepare("SELECT COUNT(*) AS c FROM attendance_requests WHERE session_id = ? AND status = 'rejected'").get(sessionId).c;
  const absent = Math.max(explicitAbsent, totalRegistered - present);
  const pct = totalRegistered > 0 ? Math.round((present / totalRegistered) * 1000) / 10 : 0;

  return {
    total_registered: totalRegistered,
    present,
    pending,
    rejected,
    absent,
    percentage: pct
  };
}

function buildQrPayload(sessionId, rawToken, expiresAt, sessionCode) {
  return JSON.stringify({
    v: 1,
    t: 'scms_att',
    sid: sessionId,
    code: sessionCode,
    tok: rawToken,
    exp: expiresAt
  });
}

async function emitSessionUpdate(sessionId) {
  const io = getIO();
  if (!io) return;
  const stats = getSessionStats(sessionId);
  const requests = db.prepare(`
    SELECT ar.*, s.register_number, u.full_name AS student_name, d.code AS dept_code, sec.section_name
    FROM attendance_requests ar
    JOIN students s ON s.id = ar.student_id
    JOIN users u ON u.id = s.user_id
    JOIN departments d ON d.id = s.department_id
    LEFT JOIN sections sec ON sec.id = s.section_id
    WHERE ar.session_id = ?
    ORDER BY ar.requested_at DESC
  `).all(sessionId);
  io.to(`session:${sessionId}`).emit('attendance:session_updated', { sessionId, stats, requests });
  io.emit('attendance:live_classes_changed');
}

// Get faculty's assigned subjects & today's timetable classes to start from
router.get('/my-classes', requireAuth, requireRoles(...FACULTY_ROLES), (req, res) => {
  const fac = getFacultyForUser(req.user);
  const isAdmin = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL].includes(req.user.role_code);

  let allocSql = `
    SELECT sa.*, sub.code AS subject_code, sub.name AS subject_name, sub.subject_type,
           sec.section_name, sec.year, sec.semester, sec.department_id,
           d.code AS dept_code, d.name AS dept_name,
           u.full_name AS faculty_name, f.id AS fac_id
    FROM subject_allocations sa
    JOIN subjects sub ON sub.id = sa.subject_id
    JOIN sections sec ON sec.id = sa.section_id
    JOIN departments d ON d.id = sec.department_id
    JOIN faculty f ON f.id = sa.faculty_id
    JOIN users u ON u.id = f.user_id
  `;
  const params = [];
  if (!isAdmin && fac) {
    allocSql += ' WHERE sa.faculty_id = ?';
    params.push(fac.id);
  }
  const allocations = db.prepare(allocSql + ' ORDER BY d.code, sub.code').all(...params);

  let ttSql = `
    SELECT t.*, sub.code AS subject_code, sub.name AS subject_name,
           sec.section_name, sec.year, sec.semester, d.code AS dept_code,
           c.room_number, ts.start_time, ts.end_time, ts.label AS slot_label,
           u.full_name AS faculty_name
    FROM timetables t
    JOIN subjects sub ON sub.id = t.subject_id
    JOIN sections sec ON sec.id = t.section_id
    JOIN departments d ON d.id = t.department_id
    JOIN classrooms c ON c.id = t.classroom_id
    JOIN faculty f ON f.id = t.faculty_id
    JOIN users u ON u.id = f.user_id
    LEFT JOIN time_slots ts ON ts.hour_number = t.hour_number
    WHERE t.status = 'published'
  `;
  const ttParams = [];
  if (!isAdmin && fac) {
    ttSql += ' AND t.faculty_id = ?';
    ttParams.push(fac.id);
  }
  const timetable = db.prepare(ttSql + ' ORDER BY t.day_of_week, t.hour_number').all(...ttParams);

  // Active sessions for this faculty (or all for admin)
  let actSql = `
    SELECT a.*, sub.code AS subject_code, sub.name AS subject_name,
           sec.section_name, sec.year, d.code AS dept_code, c.room_number,
           u.full_name AS faculty_name
    FROM attendance_sessions a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN sections sec ON sec.id = a.section_id
    JOIN departments d ON d.id = a.department_id
    JOIN classrooms c ON c.id = a.classroom_id
    JOIN faculty f ON f.id = a.faculty_id
    JOIN users u ON u.id = f.user_id
    WHERE a.status = 'active'
  `;
  const actParams = [];
  if (!isAdmin && fac) {
    actSql += ' AND a.faculty_id = ?';
    actParams.push(fac.id);
  }
  const activeSessions = db.prepare(actSql + ' ORDER BY a.id DESC').all(...actParams).map(s => ({
    ...s,
    stats: getSessionStats(s.id)
  }));

  res.json({ allocations, timetable, active_sessions: activeSessions });
});

// Start a LIVE CLASS session
router.post('/sessions/start', requireAuth, requireRoles(...FACULTY_ROLES), async (req, res) => {
  const { timetable_id, department_id, section_id, subject_id, classroom_id, hour_number, qr_expiry_seconds, notes } = req.body;
  const fac = getFacultyForUser(req.user);

  let deptId = department_id ? Number(department_id) : null;
  let secId = section_id ? Number(section_id) : null;
  let subId = subject_id ? Number(subject_id) : null;
  let roomId = classroom_id ? Number(classroom_id) : null;
  let hr = hour_number ? Number(hour_number) : 1;
  let facId = fac ? fac.id : null;

  if (timetable_id) {
    const tt = db.prepare('SELECT * FROM timetables WHERE id = ?').get(Number(timetable_id));
    if (!tt) return res.status(404).json({ error: 'Timetable entry not found.' });
    deptId = tt.department_id;
    secId = tt.section_id;
    subId = tt.subject_id;
    roomId = tt.classroom_id;
    hr = tt.hour_number;
    if (!facId) facId = tt.faculty_id;
  }

  if (!facId && [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL].includes(req.user.role_code)) {
    const alloc = db.prepare('SELECT faculty_id FROM subject_allocations WHERE subject_id = ? AND section_id = ? LIMIT 1').get(subId, secId);
    facId = alloc ? alloc.faculty_id : (db.prepare('SELECT id FROM faculty LIMIT 1').get()?.id || null);
  }

  if (!deptId || !secId || !subId || !roomId || !facId) {
    return res.status(400).json({ error: 'Department, section, subject, classroom, and faculty are required.' });
  }

  // Verify room isn't already running an active live session
  const roomBusy = db.prepare(`
    SELECT a.id, a.session_code, u.full_name AS faculty_name
    FROM attendance_sessions a JOIN faculty f ON f.id = a.faculty_id JOIN users u ON u.id = f.user_id
    WHERE a.classroom_id = ? AND a.status = 'active'
  `).get(roomId);
  if (roomBusy) {
    return res.status(409).json({ error: `Classroom already has an active live class (${roomBusy.session_code} by ${roomBusy.faculty_name}).` });
  }

  const expirySec = Math.max(15, Math.min(300, Number(qr_expiry_seconds) || Number(getSetting('qr_expiry_seconds', 30))));
  const rawToken = generateSecureToken(24);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + expirySec * 1000).toISOString();
  const joinPin = generateNumericPin(6);
  const pinHash = hashToken(joinPin);
  const sessionCode = generateCode('CLS');

  const info = db.prepare(`
    INSERT INTO attendance_sessions (
      session_code, timetable_id, department_id, section_id, subject_id, faculty_id,
      classroom_id, session_date, hour_number, active_token_hash, token_expires_at,
      join_pin_hash, pin_display_code, qr_expiry_seconds, status, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
  `).run(
    sessionCode, timetable_id ? Number(timetable_id) : null, deptId, secId, subId, facId,
    roomId, todayStr(), hr, tokenHash, expiresAt, pinHash, joinPin, expirySec, notes || null
  );

  const sessionId = Number(info.lastInsertRowid);
  const qrPayload = buildQrPayload(sessionId, rawToken, expiresAt, sessionCode);
  const qrDataUrl = await QRCode.toDataURL(qrPayload, { width: 320, margin: 2, color: { dark: '#14213D', light: '#FFFFFF' } });

  logAudit({ userId: req.user.id, action: 'LIVE_CLASS_STARTED', module: 'attendance', entityType: 'attendance_session', entityId: sessionId, details: { sessionCode, classroom_id: roomId, subject_id: subId }, ip: req.ip });
  broadcastClassroomUpdate();
  emitSessionUpdate(sessionId);

  const session = db.prepare(`
    SELECT a.*, sub.code AS subject_code, sub.name AS subject_name,
           sec.section_name, sec.year, d.code AS dept_code, c.room_number,
           u.full_name AS faculty_name
    FROM attendance_sessions a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN sections sec ON sec.id = a.section_id
    JOIN departments d ON d.id = a.department_id
    JOIN classrooms c ON c.id = a.classroom_id
    JOIN faculty f ON f.id = a.faculty_id
    JOIN users u ON u.id = f.user_id
    WHERE a.id = ?
  `).get(sessionId);

  res.status(201).json({
    message: 'Live class started successfully.',
    session: { ...session, pin_display_code: joinPin },
    qr_data_url: qrDataUrl,
    qr_token_expires_at: expiresAt,
    qr_expiry_seconds: expirySec,
    stats: getSessionStats(sessionId)
  });
});

// Refresh dynamic QR token (faculty owner or admin only)
router.post('/sessions/:id/refresh-qr', requireAuth, requireRoles(...FACULTY_ROLES), async (req, res) => {
  const sessionId = Number(req.params.id);
  const session = db.prepare('SELECT * FROM attendance_sessions WHERE id = ?').get(sessionId);
  if (!session) return res.status(404).json({ error: 'Session not found.' });
  if (session.status !== 'active') return res.status(400).json({ error: 'Session is not active.' });

  const fac = getFacultyForUser(req.user);
  const isOwner = fac && fac.id === session.faculty_id;
  if (!isOwner && !ADMIN_ROLES.includes(req.user.role_code)) {
    return res.status(403).json({ error: 'Only the class faculty or admin can refresh this QR code.' });
  }

  const expirySec = Math.max(15, Math.min(300, Number(req.body.qr_expiry_seconds) || session.qr_expiry_seconds || 30));
  const rawToken = generateSecureToken(24);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + expirySec * 1000).toISOString();

  db.prepare('UPDATE attendance_sessions SET active_token_hash = ?, token_expires_at = ?, qr_expiry_seconds = ? WHERE id = ?')
    .run(tokenHash, expiresAt, expirySec, sessionId);

  const qrPayload = buildQrPayload(sessionId, rawToken, expiresAt, session.session_code);
  const qrDataUrl = await QRCode.toDataURL(qrPayload, { width: 320, margin: 2, color: { dark: '#14213D', light: '#FFFFFF' } });

  res.json({
    qr_data_url: qrDataUrl,
    qr_token_expires_at: expiresAt,
    qr_expiry_seconds: expirySec,
    pin_display_code: session.pin_display_code
  });
});

// Get full live session detail, incoming requests, stats
router.get('/sessions/:id', requireAuth, requireRoles(...FACULTY_ROLES), (req, res) => {
  const sessionId = Number(req.params.id);
  const session = db.prepare(`
    SELECT a.*, sub.code AS subject_code, sub.name AS subject_name,
           sec.section_name, sec.year, d.code AS dept_code, c.room_number,
           u.full_name AS faculty_name
    FROM attendance_sessions a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN sections sec ON sec.id = a.section_id
    JOIN departments d ON d.id = a.department_id
    JOIN classrooms c ON c.id = a.classroom_id
    JOIN faculty f ON f.id = a.faculty_id
    JOIN users u ON u.id = f.user_id
    WHERE a.id = ?
  `).get(sessionId);
  if (!session) return res.status(404).json({ error: 'Session not found.' });

  const requests = db.prepare(`
    SELECT ar.*, s.register_number, u.full_name AS student_name, d.code AS dept_code, sec.section_name
    FROM attendance_requests ar
    JOIN students s ON s.id = ar.student_id
    JOIN users u ON u.id = s.user_id
    JOIN departments d ON d.id = s.department_id
    LEFT JOIN sections sec ON sec.id = s.section_id
    WHERE ar.session_id = ?
    ORDER BY ar.requested_at DESC
  `).all(sessionId);

  const records = db.prepare(`
    SELECT r.*, s.register_number, u.full_name AS student_name
    FROM attendance_records r
    JOIN students s ON s.id = r.student_id
    JOIN users u ON u.id = s.user_id
    WHERE r.session_id = ?
    ORDER BY s.register_number
  `).all(sessionId);

  res.json({ session, requests, records, stats: getSessionStats(sessionId) });
});

// Approve or reject individual attendance request (only faculty approval creates PRESENT record)
router.post('/requests/:requestId/review', requireAuth, requireRoles(...FACULTY_ROLES), (req, res) => {
  const reqId = Number(req.params.requestId);
  const { action, note } = req.body;
  if (!['approve', 'reject'].includes(action)) {
    return res.status(400).json({ error: 'Action must be approve or reject.' });
  }

  const attReq = db.prepare(`
    SELECT ar.*, a.faculty_id, a.subject_id, a.section_id, a.session_date, a.hour_number, a.status AS session_status,
           s.user_id AS student_user_id, s.register_number, sub.code AS subject_code, sub.name AS subject_name
    FROM attendance_requests ar
    JOIN attendance_sessions a ON a.id = ar.session_id
    JOIN students s ON s.id = ar.student_id
    JOIN subjects sub ON sub.id = a.subject_id
    WHERE ar.id = ?
  `).get(reqId);
  if (!attReq) return res.status(404).json({ error: 'Attendance request not found.' });

  const fac = getFacultyForUser(req.user);
  if ((!fac || fac.id !== attReq.faculty_id) && !ADMIN_ROLES.includes(req.user.role_code)) {
    return res.status(403).json({ error: 'You are not authorized to review requests for this session.' });
  }

  const newStatus = action === 'approve' ? 'approved' : 'rejected';

  db.transaction(() => {
    db.prepare(`
      UPDATE attendance_requests SET status = ?, reviewed_by = ?, reviewed_at = datetime('now'), review_note = ?
      WHERE id = ?
    `).run(newStatus, req.user.id, note || null, reqId);

    if (action === 'approve') {
      db.prepare(`
        INSERT INTO attendance_records (session_id, student_id, subject_id, section_id, session_date, hour_number, status, marked_from_request_id, approved_by, approved_at)
        VALUES (?, ?, ?, ?, ?, ?, 'present', ?, ?, datetime('now'))
        ON CONFLICT(session_id, student_id) DO UPDATE SET status='present', approved_by=excluded.approved_by, approved_at=datetime('now')
      `).run(attReq.session_id, attReq.student_id, attReq.subject_id, attReq.section_id, attReq.session_date, attReq.hour_number, reqId, req.user.id);
    }
  })();

  logAudit({
    userId: req.user.id,
    action: `ATTENDANCE_REQUEST_${newStatus.toUpperCase()}`,
    module: 'attendance',
    entityType: 'attendance_request',
    entityId: reqId,
    details: { student: attReq.register_number, session_id: attReq.session_id },
    ip: req.ip
  });

  createNotification({
    userId: attReq.student_user_id,
    title: action === 'approve' ? 'Attendance Approved' : 'Attendance Rejected',
    message: `Your attendance request for ${attReq.subject_code} (${attReq.subject_name}) on ${attReq.session_date} was ${newStatus}.${note ? ' Note: ' + note : ''}`,
    type: action === 'approve' ? 'success' : 'danger',
    module: 'attendance',
    linkHash: '#attendance'
  });

  const io = getIO();
  if (io) {
    io.to(`user:${attReq.student_user_id}`).emit('attendance:request_reviewed', { requestId: reqId, sessionId: attReq.session_id, status: newStatus, note });
  }
  emitSessionUpdate(attReq.session_id);
  broadcastClassroomUpdate();

  res.json({ message: `Request ${newStatus}.`, stats: getSessionStats(attReq.session_id) });
});

// Bulk approve selected requests
router.post('/sessions/:id/bulk-review', requireAuth, requireRoles(...FACULTY_ROLES), (req, res) => {
  const sessionId = Number(req.params.id);
  const { request_ids, action, note } = req.body;
  if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: 'Invalid action.' });

  const session = db.prepare(`
    SELECT a.*, sub.code AS subject_code FROM attendance_sessions a JOIN subjects sub ON sub.id = a.subject_id WHERE a.id = ?
  `).get(sessionId);
  if (!session) return res.status(404).json({ error: 'Session not found.' });

  const fac = getFacultyForUser(req.user);
  if ((!fac || fac.id !== session.faculty_id) && !ADMIN_ROLES.includes(req.user.role_code)) {
    return res.status(403).json({ error: 'Unauthorized to review this session.' });
  }

  let targets = [];
  if (Array.isArray(request_ids) && request_ids.length > 0) {
    const placeholders = request_ids.map(() => '?').join(',');
    targets = db.prepare(`
      SELECT ar.*, s.user_id AS student_user_id
      FROM attendance_requests ar JOIN students s ON s.id = ar.student_id
      WHERE ar.session_id = ? AND ar.id IN (${placeholders}) AND ar.status = 'pending'
    `).all(sessionId, ...request_ids.map(Number));
  } else {
    targets = db.prepare(`
      SELECT ar.*, s.user_id AS student_user_id
      FROM attendance_requests ar JOIN students s ON s.id = ar.student_id
      WHERE ar.session_id = ? AND ar.status = 'pending'
    `).all(sessionId);
  }

  const newStatus = action === 'approve' ? 'approved' : 'rejected';
  db.transaction(() => {
    const upd = db.prepare("UPDATE attendance_requests SET status = ?, reviewed_by = ?, reviewed_at = datetime('now'), review_note = ? WHERE id = ?");
    const ins = db.prepare(`
      INSERT INTO attendance_records (session_id, student_id, subject_id, section_id, session_date, hour_number, status, marked_from_request_id, approved_by, approved_at)
      VALUES (?, ?, ?, ?, ?, ?, 'present', ?, ?, datetime('now'))
      ON CONFLICT(session_id, student_id) DO UPDATE SET status='present', approved_by=excluded.approved_by, approved_at=datetime('now')
    `);
    for (const t of targets) {
      upd.run(newStatus, req.user.id, note || 'Bulk reviewed', t.id);
      if (action === 'approve') {
        ins.run(sessionId, t.student_id, session.subject_id, session.section_id, session.session_date, session.hour_number, t.id, req.user.id);
      }
    }
  })();

  notifyUsers(targets.map(t => t.student_user_id), {
    title: action === 'approve' ? 'Attendance Approved' : 'Attendance Rejected',
    message: `Your attendance for ${session.subject_code} on ${session.session_date} was ${newStatus}.`,
    type: action === 'approve' ? 'success' : 'danger',
    module: 'attendance',
    linkHash: '#attendance'
  });

  logAudit({ userId: req.user.id, action: `ATTENDANCE_BULK_${newStatus.toUpperCase()}`, module: 'attendance', entityType: 'attendance_session', entityId: sessionId, details: { count: targets.length }, ip: req.ip });
  emitSessionUpdate(sessionId);
  res.json({ message: `${targets.length} request(s) ${newStatus}.`, count: targets.length, stats: getSessionStats(sessionId) });
});

// Close live class session (and finalize absent records for non-present registered students)
router.post('/sessions/:id/close', requireAuth, requireRoles(...FACULTY_ROLES), (req, res) => {
  const sessionId = Number(req.params.id);
  const { finalize_absents = true } = req.body;
  const session = db.prepare('SELECT * FROM attendance_sessions WHERE id = ?').get(sessionId);
  if (!session) return res.status(404).json({ error: 'Session not found.' });

  const fac = getFacultyForUser(req.user);
  if ((!fac || fac.id !== session.faculty_id) && !ADMIN_ROLES.includes(req.user.role_code)) {
    return res.status(403).json({ error: 'Unauthorized to close this session.' });
  }

  let markedAbsent = 0;
  db.transaction(() => {
    db.prepare("UPDATE attendance_sessions SET status = 'closed', ended_at = datetime('now'), closed_by = ?, active_token_hash = NULL WHERE id = ?")
      .run(req.user.id, sessionId);

    if (finalize_absents) {
      const registered = db.prepare(`
        SELECT DISTINCT s.id
        FROM students s
        LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.subject_id = ?
        WHERE s.status = 'active' AND (se.id IS NOT NULL OR s.section_id = ?)
      `).all(session.subject_id, session.section_id);

      const check = db.prepare('SELECT id FROM attendance_records WHERE session_id = ? AND student_id = ?');
      const checkApprovedOd = db.prepare(`
        SELECT certificate_code, request_code FROM certificate_requests
        WHERE student_id = ? AND request_type = 'On-Duty (OD)' AND status = 'Approved'
          AND ? BETWEEN od_from_date AND od_to_date
        LIMIT 1
      `);
      const insFinalize = db.prepare(`
        INSERT INTO attendance_records (session_id, student_id, subject_id, section_id, session_date, hour_number, status, approved_by, approved_at, correction_reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
      `);
      for (const st of registered) {
        if (!check.get(sessionId, st.id)) {
          const od = checkApprovedOd.get(st.id, session.session_date);
          if (od) {
            insFinalize.run(sessionId, st.id, session.subject_id, session.section_id, session.session_date, session.hour_number, 'od', req.user.id, `Approved OD (${od.certificate_code || od.request_code})`);
            db.prepare('UPDATE certificate_requests SET od_applied_count = od_applied_count + 1 WHERE certificate_code = ?').run(od.certificate_code);
          } else {
            insFinalize.run(sessionId, st.id, session.subject_id, session.section_id, session.session_date, session.hour_number, 'absent', req.user.id, null);
            markedAbsent++;
          }
        }
      }
    }
  })();

  logAudit({ userId: req.user.id, action: 'LIVE_CLASS_CLOSED', module: 'attendance', entityType: 'attendance_session', entityId: sessionId, details: { markedAbsent }, ip: req.ip });
  broadcastClassroomUpdate();
  emitSessionUpdate(sessionId);

  res.json({ message: 'Live class closed.', marked_absent: markedAbsent, stats: getSessionStats(sessionId) });
});

// ================= STUDENT SIDE =================

// View available live classes for authenticated student
router.get('/live-classes', requireAuth, requireRoles(ROLES.STUDENT), (req, res) => {
  const st = req.user.student;
  if (!st) return res.status(400).json({ error: 'Student profile not found.' });

  const classes = db.prepare(`
    SELECT a.id, a.session_code, a.department_id, a.section_id, a.subject_id, a.hour_number,
           a.session_date, a.started_at, a.status,
           sub.code AS subject_code, sub.name AS subject_name,
           sec.section_name, sec.year, d.code AS dept_code, c.room_number,
           u.full_name AS faculty_name,
           CASE WHEN se.id IS NOT NULL THEN 1 ELSE 0 END AS is_enrolled,
           ar.id AS my_request_id, ar.status AS my_request_status, ar.requested_at AS my_requested_at, ar.review_note AS my_review_note,
           rec.status AS my_attendance_status
    FROM attendance_sessions a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN sections sec ON sec.id = a.section_id
    JOIN departments d ON d.id = a.department_id
    JOIN classrooms c ON c.id = a.classroom_id
    JOIN faculty f ON f.id = a.faculty_id
    JOIN users u ON u.id = f.user_id
    LEFT JOIN student_enrollments se ON se.student_id = ? AND se.subject_id = a.subject_id
    LEFT JOIN attendance_requests ar ON ar.session_id = a.id AND ar.student_id = ?
    LEFT JOIN attendance_records rec ON rec.session_id = a.id AND rec.student_id = ?
    WHERE a.status = 'active' AND (se.id IS NOT NULL OR a.section_id = ?)
    ORDER BY a.id DESC
  `).all(st.id, st.id, st.id, st.section_id);

  // IMPORTANT: Never send active_token_hash, join_pin_hash, or pin_display_code to students!
  res.json({ live_classes: classes });
});

// Student submits attendance request via scanned QR payload OR live-class PIN verification
router.post('/request', requireAuth, requireRoles(ROLES.STUDENT), (req, res) => {
  const st = req.user.student;
  if (!st) return res.status(400).json({ error: 'Student profile not found.' });

  const { method, qr_payload, session_id, pin } = req.body;
  let session = null;
  let verificationResult = 'FAILED';
  let verificationDetails = '';

  if (method === 'qr') {
    if (!qr_payload) return res.status(400).json({ error: 'QR payload is required.' });
    let parsed;
    try {
      parsed = typeof qr_payload === 'string' ? JSON.parse(qr_payload) : qr_payload;
    } catch {
      return res.status(400).json({ error: 'Invalid QR code format.' });
    }
    if (!parsed || parsed.t !== 'scms_att' || !parsed.sid || !parsed.tok) {
      return res.status(400).json({ error: 'Unrecognized attendance QR code.' });
    }

    session = db.prepare('SELECT * FROM attendance_sessions WHERE id = ?').get(Number(parsed.sid));
    if (!session || session.status !== 'active') {
      return res.status(400).json({ error: 'This live class session is closed or no longer exists.' });
    }
    if (!session.active_token_hash || !session.token_expires_at) {
      return res.status(400).json({ error: 'No active QR token found for this session.' });
    }
    if (new Date(session.token_expires_at).getTime() < Date.now()) {
      return res.status(400).json({ error: 'QR code has expired. Ask your faculty to display the latest QR code.' });
    }
    const providedHash = hashToken(parsed.tok);
    if (!safeCompare(providedHash, session.active_token_hash)) {
      return res.status(400).json({ error: 'Invalid or superseded QR token. Scan the current QR code on screen.' });
    }
    verificationResult = 'QR_VERIFIED';
    verificationDetails = 'Dynamic cryptographic QR token validated server-side.';
  } else if (method === 'live_list') {
    if (!session_id || !pin) {
      return res.status(400).json({ error: 'Session and classroom verification PIN are required.' });
    }
    session = db.prepare('SELECT * FROM attendance_sessions WHERE id = ?').get(Number(session_id));
    if (!session || session.status !== 'active') {
      return res.status(400).json({ error: 'This live class session is closed or unavailable.' });
    }
    const providedPinHash = hashToken(String(pin).trim());
    if (!safeCompare(providedPinHash, session.join_pin_hash)) {
      return res.status(400).json({ error: 'Incorrect classroom verification PIN. Check the PIN displayed by faculty.' });
    }
    verificationResult = 'PIN_VERIFIED';
    verificationDetails = 'Selected from live classes and verified with faculty classroom PIN.';
  } else {
    return res.status(400).json({ error: 'Invalid attendance request method.' });
  }

  // Subject registration / section eligibility check
  const enrolled = db.prepare('SELECT id FROM student_enrollments WHERE student_id = ? AND subject_id = ?').get(st.id, session.subject_id);
  const sameSection = st.section_id === session.section_id;
  if (!enrolled && !sameSection) {
    return res.status(403).json({ error: 'You are not registered for this subject or section.' });
  }

  // Duplicate attendance / request prevention
  const existingRecord = db.prepare('SELECT id, status FROM attendance_records WHERE session_id = ? AND student_id = ?').get(session.id, st.id);
  if (existingRecord) {
    return res.status(409).json({ error: `Attendance is already finalized for you (${existingRecord.status}).` });
  }
  const existingReq = db.prepare('SELECT id, status FROM attendance_requests WHERE session_id = ? AND student_id = ?').get(session.id, st.id);
  if (existingReq) {
    return res.status(409).json({ error: `You have already submitted an attendance request (Status: ${existingReq.status}).` });
  }

  // CRITICAL: Only faculty approval can create a PRESENT record — this ONLY inserts a PENDING request.
  const info = db.prepare(`
    INSERT INTO attendance_requests (session_id, student_id, method, verification_result, verification_details, status)
    VALUES (?, ?, ?, ?, ?, 'pending')
  `).run(session.id, st.id, method, verificationResult, verificationDetails);

  const facUser = db.prepare('SELECT user_id FROM faculty WHERE id = ?').get(session.faculty_id)?.user_id;
  if (facUser) {
    createNotification({
      userId: facUser,
      title: 'Attendance Request Received',
      message: `${req.user.full_name} (${st.register_number}) requested attendance (${verificationResult}).`,
      type: 'info',
      module: 'attendance',
      linkHash: '#attendance'
    });
  }

  emitSessionUpdate(session.id);
  logAudit({ userId: req.user.id, action: 'ATTENDANCE_REQUEST_SUBMITTED', module: 'attendance', entityType: 'attendance_request', entityId: info.lastInsertRowid, details: { session_id: session.id, method, verificationResult }, ip: req.ip });

  res.status(201).json({
    message: 'Attendance request submitted. Waiting for faculty approval.',
    request_id: info.lastInsertRowid,
    status: 'pending',
    verification_result: verificationResult
  });
});

// Student's own attendance history & subject percentages
router.get('/my-history', requireAuth, requireRoles(ROLES.STUDENT), (req, res) => {
  const st = req.user.student;
  if (!st) return res.status(400).json({ error: 'Student profile not found.' });

  const subjectSummary = db.prepare(`
    SELECT sub.code, sub.name, COUNT(*) AS total,
           SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) AS present,
           SUM(CASE WHEN ar.status = 'absent' THEN 1 ELSE 0 END) AS absent,
           ROUND(100.0 * SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) / COUNT(*), 1) AS pct
    FROM attendance_records ar
    JOIN subjects sub ON sub.id = ar.subject_id
    WHERE ar.student_id = ?
    GROUP BY sub.id
    ORDER BY sub.code
  `).all(st.id);

  const records = db.prepare(`
    SELECT ar.*, sub.code AS subject_code, sub.name AS subject_name, u.full_name AS faculty_name
    FROM attendance_records ar
    JOIN subjects sub ON sub.id = ar.subject_id
    JOIN attendance_sessions a ON a.id = ar.session_id
    JOIN faculty f ON f.id = a.faculty_id
    JOIN users u ON u.id = f.user_id
    WHERE ar.student_id = ?
    ORDER BY ar.session_date DESC, ar.hour_number DESC
    LIMIT 100
  `).all(st.id);

  const pendingRequests = db.prepare(`
    SELECT req.*, sub.code AS subject_code, sub.name AS subject_name, a.session_date, a.hour_number
    FROM attendance_requests req
    JOIN attendance_sessions a ON a.id = req.session_id
    JOIN subjects sub ON sub.id = a.subject_id
    WHERE req.student_id = ?
    ORDER BY req.requested_at DESC LIMIT 30
  `).all(st.id);

  res.json({ subject_summary: subjectSummary, records, pending_requests: pendingRequests });
});

// ================= CORRECTIONS =================
router.get('/corrections', requireAuth, requireRoles(...FACULTY_ROLES), (req, res) => {
  const rows = db.prepare(`
    SELECT ac.*, s.register_number, u.full_name AS student_name,
           sub.code AS subject_code, a.session_date, a.hour_number,
           ru.full_name AS requested_by_name, au.full_name AS approved_by_name
    FROM attendance_corrections ac
    JOIN students s ON s.id = ac.student_id
    JOIN users u ON u.id = s.user_id
    JOIN attendance_sessions a ON a.id = ac.session_id
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN users ru ON ru.id = ac.requested_by
    LEFT JOIN users au ON au.id = ac.approved_by
    ORDER BY ac.id DESC
  `).all();
  res.json({ corrections: rows });
});

router.post('/corrections', requireAuth, requireRoles(...FACULTY_ROLES), (req, res) => {
  const { attendance_record_id, new_status, reason } = req.body;
  if (!attendance_record_id || !new_status || !reason) {
    return res.status(400).json({ error: 'Record, new status, and reason are required.' });
  }
  const rec = db.prepare('SELECT * FROM attendance_records WHERE id = ?').get(Number(attendance_record_id));
  if (!rec) return res.status(404).json({ error: 'Attendance record not found.' });

  const info = db.prepare(`
    INSERT INTO attendance_corrections (attendance_record_id, session_id, student_id, old_status, new_status, reason, requested_by, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
  `).run(rec.id, rec.session_id, rec.student_id, rec.status, new_status, reason, req.user.id);

  logAudit({ userId: req.user.id, action: 'ATTENDANCE_CORRECTION_REQUESTED', module: 'attendance', entityType: 'attendance_correction', entityId: info.lastInsertRowid, ip: req.ip });
  res.status(201).json({ message: 'Correction request submitted for HOD/Admin approval.' });
});

router.patch('/corrections/:id', requireAuth, requireRoles(...ADMIN_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const { status } = req.body;
  if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Invalid status.' });

  const corr = db.prepare('SELECT * FROM attendance_corrections WHERE id = ?').get(id);
  if (!corr) return res.status(404).json({ error: 'Correction not found.' });

  db.transaction(() => {
    db.prepare("UPDATE attendance_corrections SET status = ?, approved_by = ?, resolved_at = datetime('now') WHERE id = ?")
      .run(status, req.user.id, id);
    if (status === 'approved') {
      db.prepare('UPDATE attendance_records SET status = ?, is_corrected = 1, correction_reason = ? WHERE id = ?')
        .run(corr.new_status, corr.reason, corr.attendance_record_id);
    }
  })();

  logAudit({ userId: req.user.id, action: `ATTENDANCE_CORRECTION_${status.toUpperCase()}`, module: 'attendance', entityType: 'attendance_correction', entityId: id, ip: req.ip });
  res.json({ message: `Correction ${status}.` });
});

// ================= REPORTS & EXPORTS =================
router.get('/reports', requireAuth, requireRoles(...FACULTY_ROLES), (req, res) => {
  const { type = 'student', department_id, section_id, subject_id, from_date, to_date } = req.query;
  const threshold = Number(getSetting('attendance_shortage_threshold', 75));

  let where = ' WHERE 1=1';
  const params = [];
  if (department_id) { where += ' AND s.department_id = ?'; params.push(Number(department_id)); }
  if (section_id) { where += ' AND ar.section_id = ?'; params.push(Number(section_id)); }
  if (subject_id) { where += ' AND ar.subject_id = ?'; params.push(Number(subject_id)); }
  if (from_date) { where += ' AND ar.session_date >= ?'; params.push(from_date); }
  if (to_date) { where += ' AND ar.session_date <= ?'; params.push(to_date); }

  let rows = [];
  if (type === 'daily') {
    rows = db.prepare(`
      SELECT ar.session_date, sub.code AS subject_code, sub.name AS subject_name, d.code AS dept_code,
             sec.section_name, COUNT(*) AS total,
             SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) AS present,
             SUM(CASE WHEN ar.status = 'absent' THEN 1 ELSE 0 END) AS absent,
             ROUND(100.0 * SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) / COUNT(*), 1) AS pct
      FROM attendance_records ar
      JOIN students s ON s.id = ar.student_id
      JOIN subjects sub ON sub.id = ar.subject_id
      JOIN departments d ON d.id = s.department_id
      LEFT JOIN sections sec ON sec.id = ar.section_id
      ${where}
      GROUP BY ar.session_date, ar.subject_id, ar.section_id
      ORDER BY ar.session_date DESC
    `).all(...params);
  } else if (type === 'subject') {
    rows = db.prepare(`
      SELECT sub.code AS subject_code, sub.name AS subject_name, d.code AS dept_code,
             COUNT(DISTINCT ar.session_id) AS sessions_count, COUNT(*) AS total,
             SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) AS present,
             ROUND(100.0 * SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) / COUNT(*), 1) AS pct
      FROM attendance_records ar
      JOIN students s ON s.id = ar.student_id
      JOIN subjects sub ON sub.id = ar.subject_id
      JOIN departments d ON d.id = s.department_id
      ${where}
      GROUP BY sub.id
      ORDER BY pct ASC
    `).all(...params);
  } else if (type === 'department') {
    rows = db.prepare(`
      SELECT d.code AS dept_code, d.name AS dept_name, COUNT(DISTINCT ar.student_id) AS students_count,
             COUNT(*) AS total,
             SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) AS present,
             ROUND(100.0 * SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) / COUNT(*), 1) AS pct
      FROM attendance_records ar
      JOIN students s ON s.id = ar.student_id
      JOIN departments d ON d.id = s.department_id
      ${where}
      GROUP BY d.id
    `).all(...params);
  } else if (type === 'monthly') {
    rows = db.prepare(`
      SELECT strftime('%Y-%m', ar.session_date) AS month, COUNT(*) AS total,
             SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) AS present,
             ROUND(100.0 * SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) / COUNT(*), 1) AS pct
      FROM attendance_records ar
      JOIN students s ON s.id = ar.student_id
      ${where}
      GROUP BY month
      ORDER BY month DESC
    `).all(...params);
  } else {
    rows = db.prepare(`
      SELECT s.register_number, u.full_name AS student_name, d.code AS dept_code, sec.section_name,
             COUNT(*) AS total,
             SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) AS present,
             SUM(CASE WHEN ar.status = 'absent' THEN 1 ELSE 0 END) AS absent,
             ROUND(100.0 * SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) / COUNT(*), 1) AS pct
      FROM attendance_records ar
      JOIN students s ON s.id = ar.student_id
      JOIN users u ON u.id = s.user_id
      JOIN departments d ON d.id = s.department_id
      LEFT JOIN sections sec ON sec.id = s.section_id
      ${where}
      GROUP BY s.id
      ${type === 'shortage' ? 'HAVING pct < ' + threshold : ''}
      ORDER BY pct ASC, s.register_number ASC
    `).all(...params);
  }

  // Recent sessions history
  const sessions = db.prepare(`
    SELECT a.id, a.session_code, a.session_date, a.hour_number, a.status,
           sub.code AS subject_code, sub.name AS subject_name, sec.section_name,
           d.code AS dept_code, c.room_number, u.full_name AS faculty_name
    FROM attendance_sessions a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN sections sec ON sec.id = a.section_id
    JOIN departments d ON d.id = a.department_id
    JOIN classrooms c ON c.id = a.classroom_id
    JOIN faculty f ON f.id = a.faculty_id
    JOIN users u ON u.id = f.user_id
    ORDER BY a.id DESC LIMIT 30
  `).all().map(s => ({ ...s, stats: getSessionStats(s.id) }));

  res.json({ type, threshold, rows, sessions });
});

router.get('/reports/export/excel', requireAuth, requireRoles(...FACULTY_ROLES), async (req, res) => {
  const { department_id, section_id, subject_id, shortage_only } = req.query;
  const threshold = Number(getSetting('attendance_shortage_threshold', 75));
  let where = ' WHERE 1=1';
  const params = [];
  if (department_id) { where += ' AND s.department_id = ?'; params.push(Number(department_id)); }
  if (section_id) { where += ' AND ar.section_id = ?'; params.push(Number(section_id)); }
  if (subject_id) { where += ' AND ar.subject_id = ?'; params.push(Number(subject_id)); }

  const rows = db.prepare(`
    SELECT s.register_number, u.full_name AS student_name, d.code AS dept_code, sec.section_name,
           COUNT(*) AS total,
           SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) AS present,
           SUM(CASE WHEN ar.status = 'absent' THEN 1 ELSE 0 END) AS absent,
           ROUND(100.0 * SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) / COUNT(*), 1) AS pct
    FROM attendance_records ar
    JOIN students s ON s.id = ar.student_id
    JOIN users u ON u.id = s.user_id
    JOIN departments d ON d.id = s.department_id
    LEFT JOIN sections sec ON sec.id = s.section_id
    ${where}
    GROUP BY s.id
    ${shortage_only === 'true' ? 'HAVING pct < ' + threshold : ''}
    ORDER BY s.register_number
  `).all(...params);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('AttendanceReport');
  ws.columns = [
    { header: 'Register No', key: 'register_number', width: 16 },
    { header: 'Student Name', key: 'student_name', width: 24 },
    { header: 'Dept', key: 'dept_code', width: 10 },
    { header: 'Section', key: 'section_name', width: 10 },
    { header: 'Total Classes', key: 'total', width: 14 },
    { header: 'Present', key: 'present', width: 12 },
    { header: 'Absent', key: 'absent', width: 12 },
    { header: 'Attendance %', key: 'pct', width: 14 }
  ];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14213D' } };
  rows.forEach(r => ws.addRow(r));

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="attendance_report.xlsx"');
  await wb.xlsx.write(res);
  res.end();
});

router.get('/reports/export/pdf', requireAuth, requireRoles(...FACULTY_ROLES), (req, res) => {
  const rows = db.prepare(`
    SELECT s.register_number, u.full_name AS student_name, d.code AS dept_code,
           COUNT(*) AS total,
           SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) AS present,
           ROUND(100.0 * SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) / COUNT(*), 1) AS pct
    FROM attendance_records ar
    JOIN students s ON s.id = ar.student_id
    JOIN users u ON u.id = s.user_id
    JOIN departments d ON d.id = s.department_id
    GROUP BY s.id
    ORDER BY pct ASC, s.register_number
  `).all();

  const doc = new PDFDocument({ margin: 40 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="attendance_report.pdf"');
  doc.pipe(res);

  doc.rect(0, 0, doc.page.width, 70).fill('#14213D');
  doc.fillColor('#FFFFFF').fontSize(18).text('SMART CAMPUS - ATTENDANCE REPORT', 40, 22);
  doc.fontSize(10).fillColor('#CBD5E1').text(`Generated: ${new Date().toLocaleString()}`, 40, 46);

  let y = 90;
  doc.fillColor('#14213D').font('Helvetica-Bold').fontSize(10);
  doc.text('Reg No', 40, y);
  doc.text('Student Name', 130, y);
  doc.text('Dept', 310, y);
  doc.text('Present/Total', 380, y);
  doc.text('Percentage', 480, y);
  y += 18;
  doc.moveTo(40, y - 4).lineTo(555, y - 4).stroke('#2563EB');

  doc.font('Helvetica').fontSize(9.5);
  for (const r of rows) {
    if (y > 750) { doc.addPage(); y = 50; }
    doc.fillColor(r.pct < 75 ? '#DC2626' : '#1E293B');
    doc.text(r.register_number, 40, y);
    doc.text(r.student_name, 130, y);
    doc.text(r.dept_code, 310, y);
    doc.text(`${r.present} / ${r.total}`, 380, y);
    doc.text(`${r.pct}%`, 480, y);
    y += 18;
  }
  doc.end();
});

module.exports = router;
