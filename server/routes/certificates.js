const express = require('express');
const path = require('path');
const fs = require('fs');
const QRCode = require('qrcode');
const PDFDocument = require('pdfkit');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { uploadCertificateProof } = require('../middleware/upload');
const { generateCode, generateSecureToken, hashToken } = require('../utils/security');
const { notifyUsers, createNotification, logAudit, getSetting } = require('../utils/helpers');

const router = express.Router();

const STAFF_VIEW_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY];
const HOD_ROLES = [ROLES.HOD, ROLES.SUPER_ADMIN];
const PRINCIPAL_ROLES = [ROLES.PRINCIPAL, ROLES.SUPER_ADMIN];

const ALLOWED_TYPES = [
  'Bonafide Certificate',
  'Conduct Certificate',
  'Course Completion Certificate',
  'Transfer Certificate',
  'On-Duty (OD)'
];

// Auto-mark OD in Attendance Management for all sessions covering the approved OD date range
function applyOdToAttendance(certReq, approverUserId) {
  if (certReq.request_type !== 'On-Duty (OD)' || !certReq.od_from_date || !certReq.od_to_date) {
    return 0;
  }

  const student = db.prepare('SELECT id, section_id FROM students WHERE id = ?').get(certReq.student_id);
  if (!student) return 0;

  // Find all attendance sessions on those dates for the student's section or enrolled subjects
  const sessions = db.prepare(`
    SELECT DISTINCT a.id, a.subject_id, a.section_id, a.session_date, a.hour_number
    FROM attendance_sessions a
    LEFT JOIN student_enrollments se ON se.student_id = ? AND se.subject_id = a.subject_id
    WHERE a.session_date BETWEEN ? AND ?
      AND (se.id IS NOT NULL OR a.section_id = ?)
  `).all(student.id, certReq.od_from_date, certReq.od_to_date, student.section_id);

  let affected = 0;
  const upsert = db.prepare(`
    INSERT INTO attendance_records (
      session_id, student_id, subject_id, section_id, session_date, hour_number,
      status, approved_by, approved_at, is_corrected, correction_reason
    ) VALUES (?, ?, ?, ?, ?, ?, 'od', ?, datetime('now'), 1, ?)
    ON CONFLICT(session_id, student_id) DO UPDATE SET
      status = CASE WHEN attendance_records.status IN ('absent','present','excused') THEN 'od' ELSE attendance_records.status END,
      approved_by = excluded.approved_by,
      approved_at = datetime('now'),
      is_corrected = 1,
      correction_reason = excluded.correction_reason
  `);

  const reason = `Auto-marked OD from approved request ${certReq.request_code} (${certReq.certificate_code})`;
  for (const s of sessions) {
    upsert.run(s.id, student.id, s.subject_id, s.section_id, s.session_date, s.hour_number, approverUserId, reason);
    affected++;
  }
  return affected;
}

// List certificate & OD requests (Students see ONLY their own; HOD sees dept/all; Principal/Admin see all)
router.get('/', requireAuth, requireRoles(...STAFF_VIEW_ROLES, ROLES.STUDENT), (req, res) => {
  const { status, request_type, department_id, search } = req.query;
  let where = ' WHERE 1=1';
  const params = [];

  if (req.user.role_code === ROLES.STUDENT) {
    if (!req.user.student) return res.json({ requests: [], analytics: {} });
    where += ' AND cr.student_id = ?';
    params.push(req.user.student.id);
  } else if (req.user.role_code === ROLES.HOD && req.user.department_id) {
    where += ' AND cr.department_id = ?';
    params.push(req.user.department_id);
  } else if (department_id) {
    where += ' AND cr.department_id = ?';
    params.push(Number(department_id));
  }

  if (status) { where += ' AND cr.status = ?'; params.push(status); }
  if (request_type) { where += ' AND cr.request_type = ?'; params.push(request_type); }
  if (search) {
    where += ' AND (cr.request_code LIKE ? OR cr.certificate_code LIKE ? OR s.register_number LIKE ? OR u.full_name LIKE ? OR cr.purpose LIKE ?)';
    const q = `%${search}%`;
    params.push(q, q, q, q, q);
  }

  const requests = db.prepare(`
    SELECT cr.id, cr.request_code, cr.student_id, cr.department_id, cr.request_type, cr.purpose,
           cr.event_or_org, cr.od_from_date, cr.od_to_date, cr.proof_original_name,
           CASE WHEN cr.proof_filename IS NOT NULL THEN 1 ELSE 0 END AS has_proof,
           cr.status, cr.hod_status, cr.hod_reviewed_at, cr.hod_remarks,
           cr.principal_status, cr.principal_reviewed_at, cr.principal_remarks,
           cr.certificate_code, cr.od_applied_count, cr.issued_at, cr.created_at,
           s.register_number, s.year, s.semester, sec.section_name,
           u.full_name AS student_name, d.code AS dept_code, d.name AS dept_name,
           hu.full_name AS hod_reviewer_name, pu.full_name AS principal_reviewer_name
    FROM certificate_requests cr
    JOIN students s ON s.id = cr.student_id
    JOIN users u ON u.id = s.user_id
    JOIN departments d ON d.id = cr.department_id
    LEFT JOIN sections sec ON sec.id = s.section_id
    LEFT JOIN users hu ON hu.id = cr.hod_reviewed_by
    LEFT JOIN users pu ON pu.id = cr.principal_reviewed_by
    ${where}
    ORDER BY cr.id DESC
  `).all(...params);

  const scopeWhere = req.user.role_code === ROLES.STUDENT && req.user.student
    ? 'WHERE student_id = ?'
    : (req.user.role_code === ROLES.HOD && req.user.department_id ? 'WHERE department_id = ?' : '');
  const scopeParam = req.user.role_code === ROLES.STUDENT && req.user.student
    ? [req.user.student.id]
    : (req.user.role_code === ROLES.HOD && req.user.department_id ? [req.user.department_id] : []);

  const allScoped = db.prepare(`SELECT status, request_type, od_applied_count FROM certificate_requests ${scopeWhere}`).all(...scopeParam);
  const analytics = {
    total: allScoped.length,
    pending_hod: allScoped.filter(r => r.status === 'Pending HOD').length,
    pending_principal: allScoped.filter(r => r.status === 'Pending Principal').length,
    approved: allScoped.filter(r => r.status === 'Approved').length,
    rejected: allScoped.filter(r => r.status === 'Rejected').length,
    od_sessions_marked: allScoped.reduce((sum, r) => sum + (r.od_applied_count || 0), 0)
  };

  res.json({ requests, analytics });
});

// Student submits Certificate or OD request (with optional proof upload)
router.post('/', requireAuth, requireRoles(ROLES.STUDENT), uploadCertificateProof.single('proof'), (req, res) => {
  const st = req.user.student;
  if (!st) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: 'Student profile not found.' });
  }

  const b = req.body;
  const requestType = ALLOWED_TYPES.includes(b.request_type) ? b.request_type : null;
  if (!requestType) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: 'Invalid certificate / OD request type.' });
  }
  if (!b.purpose || b.purpose.trim().length < 5) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: 'Please provide a clear purpose (at least 5 characters).' });
  }

  if (requestType === 'On-Duty (OD)') {
    if (!b.od_from_date || !b.od_to_date) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'OD From Date and To Date are required for On-Duty requests.' });
    }
    if (b.od_from_date > b.od_to_date) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'OD To Date must be on or after OD From Date.' });
    }
  }

  const requestCode = generateCode('REQ');
  const info = db.prepare(`
    INSERT INTO certificate_requests (
      request_code, student_id, department_id, request_type, purpose,
      event_or_org, od_from_date, od_to_date, proof_filename, proof_original_name,
      status, hod_status, principal_status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending HOD', 'pending', 'waiting')
  `).run(
    requestCode, st.id, st.department_id, requestType, b.purpose.trim(),
    b.event_or_org ? b.event_or_org.trim() : null,
    requestType === 'On-Duty (OD)' ? b.od_from_date : null,
    requestType === 'On-Duty (OD)' ? b.od_to_date : null,
    req.file ? req.file.filename : null,
    req.file ? req.file.originalname : null
  );

  // Notify department HOD(s)
  const hods = db.prepare(`
    SELECT id FROM users WHERE is_active = 1 AND role_code = 'hod' AND (department_id = ? OR department_id IS NULL)
  `).all(st.department_id).map(u => u.id);
  notifyUsers(hods, {
    title: `New ${requestType} Request`,
    message: `${req.user.full_name} (${st.register_number}) submitted ${requestCode} awaiting HOD approval.`,
    type: 'warning',
    module: 'certificates',
    linkHash: '#certificates'
  });

  logAudit({ userId: req.user.id, action: 'CERTIFICATE_REQUEST_SUBMITTED', module: 'certificates', entityType: 'certificate_request', entityId: info.lastInsertRowid, details: { requestCode, requestType }, ip: req.ip });
  res.status(201).json({ message: `Request ${requestCode} submitted! Awaiting HOD approval, then Principal approval.`, id: info.lastInsertRowid, request_code: requestCode });
});

// Protected proof file download (only student owner or authorized staff)
router.get('/:id/proof', requireAuth, (req, res) => {
  const cr = db.prepare(`
    SELECT cr.*, s.user_id AS student_user_id FROM certificate_requests cr JOIN students s ON s.id = cr.student_id WHERE cr.id = ?
  `).get(Number(req.params.id));
  if (!cr || !cr.proof_filename) return res.status(404).json({ error: 'Proof attachment not found.' });

  const isOwner = req.user.id === cr.student_user_id;
  const isStaff = STAFF_VIEW_ROLES.includes(req.user.role_code);
  if (!isOwner && !isStaff) return res.status(403).json({ error: 'Access denied.' });

  const filePath = path.resolve(process.cwd(), 'uploads', 'cert_proofs', path.basename(cr.proof_filename));
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Proof file missing on server.' });
  res.sendFile(filePath);
});

// Stage 1: HOD Approve or Reject (moves to 'Pending Principal' on approve)
router.post('/:id/hod-review', requireAuth, requireRoles(...HOD_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const { action, remarks = '' } = req.body;
  if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: 'Action must be approve or reject.' });

  const cr = db.prepare(`
    SELECT cr.*, s.user_id AS student_user_id, s.register_number, u.full_name AS student_name
    FROM certificate_requests cr JOIN students s ON s.id = cr.student_id JOIN users u ON u.id = s.user_id
    WHERE cr.id = ?
  `).get(id);
  if (!cr) return res.status(404).json({ error: 'Request not found.' });
  if (req.user.role_code === ROLES.HOD && req.user.department_id && cr.department_id !== req.user.department_id) {
    return res.status(403).json({ error: 'You can only review requests from your own department.' });
  }
  if (cr.status !== 'Pending HOD') {
    return res.status(400).json({ error: `Cannot perform HOD review on a request with status "${cr.status}".` });
  }

  if (action === 'approve') {
    db.prepare(`
      UPDATE certificate_requests SET
        status = 'Pending Principal', hod_status = 'approved', hod_reviewed_by = ?,
        hod_reviewed_at = datetime('now'), hod_remarks = ?, principal_status = 'pending',
        updated_at = datetime('now')
      WHERE id = ?
    `).run(req.user.id, remarks || 'Approved by HOD', id);

    createNotification({
      userId: cr.student_user_id,
      title: `HOD Approved: ${cr.request_code}`,
      message: `Your ${cr.request_type} request was approved by HOD and forwarded to the Principal for final approval.`,
      type: 'info', module: 'certificates', linkHash: '#certificates'
    });

    const principals = db.prepare("SELECT id FROM users WHERE is_active = 1 AND role_code = 'principal'").all().map(u => u.id);
    notifyUsers(principals, {
      title: `Principal Approval Needed: ${cr.request_code}`,
      message: `${cr.student_name} (${cr.register_number}) — ${cr.request_type} approved by HOD, awaiting your final approval.`,
      type: 'warning', module: 'certificates', linkHash: '#certificates'
    });

    logAudit({ userId: req.user.id, action: 'CERTIFICATE_HOD_APPROVED', module: 'certificates', entityType: 'certificate_request', entityId: id, ip: req.ip });
    return res.json({ message: 'Approved by HOD and forwarded to Principal for final approval.' });
  }

  db.prepare(`
    UPDATE certificate_requests SET
      status = 'Rejected', hod_status = 'rejected', hod_reviewed_by = ?,
      hod_reviewed_at = datetime('now'), hod_remarks = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(req.user.id, remarks || 'Rejected by HOD', id);

  createNotification({
    userId: cr.student_user_id,
    title: `Request Rejected by HOD: ${cr.request_code}`,
    message: `Your ${cr.request_type} request was rejected by HOD.${remarks ? ' Remarks: ' + remarks : ''}`,
    type: 'danger', module: 'certificates', linkHash: '#certificates'
  });

  logAudit({ userId: req.user.id, action: 'CERTIFICATE_HOD_REJECTED', module: 'certificates', entityType: 'certificate_request', entityId: id, ip: req.ip });
  res.json({ message: 'Request rejected by HOD.' });
});

// Stage 2: Principal Final Approve or Reject (generates Certificate Code + QR + auto-marks OD!)
router.post('/:id/principal-review', requireAuth, requireRoles(...PRINCIPAL_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const { action, remarks = '' } = req.body;
  if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: 'Action must be approve or reject.' });

  const cr = db.prepare(`
    SELECT cr.*, s.user_id AS student_user_id, s.register_number
    FROM certificate_requests cr JOIN students s ON s.id = cr.student_id
    WHERE cr.id = ?
  `).get(id);
  if (!cr) return res.status(404).json({ error: 'Request not found.' });
  if (cr.status !== 'Pending Principal' || cr.hod_status !== 'approved') {
    return res.status(400).json({ error: 'HOD approval is strictly required before Principal approval.' });
  }

  if (action === 'approve') {
    const certCode = generateCode('CERT');
    const rawVerifyToken = generateSecureToken(16);
    const tokenHash = hashToken(rawVerifyToken);
    let odApplied = 0;

    db.transaction(() => {
      db.prepare(`
        UPDATE certificate_requests SET
          status = 'Approved', principal_status = 'approved', principal_reviewed_by = ?,
          principal_reviewed_at = datetime('now'), principal_remarks = ?,
          certificate_code = ?, verify_token_hash = ?, issued_at = datetime('now'),
          updated_at = datetime('now')
        WHERE id = ?
      `).run(req.user.id, remarks || 'Approved by Principal', certCode, tokenHash, id);

      if (cr.request_type === 'On-Duty (OD)') {
        const updatedReq = { ...cr, certificate_code: certCode };
        odApplied = applyOdToAttendance(updatedReq, req.user.id);
        db.prepare('UPDATE certificate_requests SET od_applied_count = ? WHERE id = ?').run(odApplied, id);
      }
    })();

    const odMsg = cr.request_type === 'On-Duty (OD)'
      ? ` ${odApplied > 0 ? `${odApplied} attendance session(s) automatically marked as OD.` : 'Any attendance sessions on your approved OD dates will automatically be marked OD.'}`
      : '';

    createNotification({
      userId: cr.student_user_id,
      title: `Certificate Approved: ${certCode}`,
      message: `Your ${cr.request_type} (${cr.request_code}) is approved by both HOD and Principal! Your QR-verifiable PDF is ready to download.${odMsg}`,
      type: 'success', module: 'certificates', linkHash: '#certificates'
    });

    logAudit({ userId: req.user.id, action: 'CERTIFICATE_PRINCIPAL_APPROVED', module: 'certificates', entityType: 'certificate_request', entityId: id, details: { certCode, odApplied }, ip: req.ip });
    return res.json({
      message: `Final approval granted! Certificate ${certCode} issued.${odMsg}`,
      certificate_code: certCode,
      od_applied_count: odApplied
    });
  }

  db.prepare(`
    UPDATE certificate_requests SET
      status = 'Rejected', principal_status = 'rejected', principal_reviewed_by = ?,
      principal_reviewed_at = datetime('now'), principal_remarks = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(req.user.id, remarks || 'Rejected by Principal', id);

  createNotification({
    userId: cr.student_user_id,
    title: `Request Rejected by Principal: ${cr.request_code}`,
    message: `Your ${cr.request_type} request was rejected by the Principal.${remarks ? ' Remarks: ' + remarks : ''}`,
    type: 'danger', module: 'certificates', linkHash: '#certificates'
  });

  logAudit({ userId: req.user.id, action: 'CERTIFICATE_PRINCIPAL_REJECTED', module: 'certificates', entityType: 'certificate_request', entityId: id, ip: req.ip });
  res.json({ message: 'Request rejected by Principal.' });
});

// Download official QR-verifiable PDF Certificate (STRICTLY locked until BOTH HOD & Principal approve!)
router.get('/:id/pdf', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const cr = db.prepare(`
    SELECT cr.*, s.register_number, s.year, s.semester, s.academic_year, s.user_id AS student_user_id,
           u.full_name AS student_name, d.name AS dept_name, d.code AS dept_code, sec.section_name,
           hu.full_name AS hod_name, pu.full_name AS principal_name
    FROM certificate_requests cr
    JOIN students s ON s.id = cr.student_id
    JOIN users u ON u.id = s.user_id
    JOIN departments d ON d.id = cr.department_id
    LEFT JOIN sections sec ON sec.id = s.section_id
    LEFT JOIN users hu ON hu.id = cr.hod_reviewed_by
    LEFT JOIN users pu ON pu.id = cr.principal_reviewed_by
    WHERE cr.id = ?
  `).get(id);

  if (!cr) return res.status(404).json({ error: 'Certificate request not found.' });
  const isOwner = req.user.id === cr.student_user_id;
  if (!isOwner && !STAFF_VIEW_ROLES.includes(req.user.role_code)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  if (cr.status !== 'Approved' || cr.hod_status !== 'approved' || cr.principal_status !== 'approved') {
    return res.status(403).json({ error: 'Certificate PDF can only be downloaded after BOTH HOD and Principal approval.' });
  }

  const instName = getSetting('institution_name', 'Rathinam Institute of Technology, Athipalayam, Coimbatore');
  const qrPayload = JSON.stringify({ v: 1, t: 'scms_cert', code: cr.certificate_code });
  const qrBuffer = await QRCode.toBuffer(qrPayload, { width: 130, margin: 1, color: { dark: '#14213D', light: '#FFFFFF' } });

  const doc = new PDFDocument({ size: 'A4', margin: 50 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${cr.certificate_code}_${cr.register_number}.pdf"`);
  doc.pipe(res);

  // Ornamental Double Border
  doc.rect(24, 24, doc.page.width - 48, doc.page.height - 48).lineWidth(3).stroke('#14213D');
  doc.rect(32, 32, doc.page.width - 64, doc.page.height - 64).lineWidth(1).stroke('#0D9488');

  // Header Banner
  doc.rect(32, 32, doc.page.width - 64, 108).fill('#14213D');
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(18).text(instName.toUpperCase(), 45, 58, { width: doc.page.width - 90, align: 'center' });
  doc.font('Helvetica').fontSize(10).fillColor('#CBD5E1').text('SMART CAMPUS MANAGEMENT SYSTEM  •  OFFICE OF ACADEMIC AFFAIRS', 45, 86, { width: doc.page.width - 90, align: 'center' });
  doc.fillColor('#5EEAD4').font('Helvetica-Bold').fontSize(10).text('OFFICIALLY ISSUED & QR-VERIFIABLE CERTIFICATE', 45, 108, { width: doc.page.width - 90, align: 'center' });

  // Metadata row
  doc.fillColor('#475569').font('Helvetica').fontSize(10);
  doc.text(`Certificate No: ${cr.certificate_code}`, 55, 162);
  doc.text(`Issued Date: ${(cr.issued_at || '').slice(0, 10) || new Date().toISOString().slice(0, 10)}`, 390, 162, { width: 150, align: 'right' });

  // Certificate Title
  doc.fillColor('#2563EB').font('Helvetica-Bold').fontSize(22).text(cr.request_type.toUpperCase(), 45, 202, { width: doc.page.width - 90, align: 'center' });
  doc.moveTo(150, 232).lineTo(doc.page.width - 150, 232).lineWidth(2).stroke('#0D9488');

  // Body Content
  let statement = '';
  if (cr.request_type === 'Bonafide Certificate') {
    statement = `This is to certify that ${cr.student_name} (Register No: ${cr.register_number}) is a bonafide student of this institution, currently studying in Year ${cr.year}, Semester ${cr.semester}${cr.section_name ? ' (Section ' + cr.section_name + ')' : ''}, Department of ${cr.dept_name}, during the academic year ${cr.academic_year}.`;
  } else if (cr.request_type === 'Conduct Certificate') {
    statement = `This is to certify that ${cr.student_name} (Register No: ${cr.register_number}), pursuing Year ${cr.year}, Semester ${cr.semester} in the Department of ${cr.dept_name} during academic year ${cr.academic_year}, bears a GOOD character and conduct to the best of our knowledge and records.`;
  } else if (cr.request_type === 'On-Duty (OD)') {
    statement = `This is to certify that ${cr.student_name} (Register No: ${cr.register_number}), Department of ${cr.dept_name} (Year ${cr.year}, Semester ${cr.semester}), has been officially granted ON-DUTY (OD) permission from ${cr.od_from_date} to ${cr.od_to_date}${cr.event_or_org ? ' for ' + cr.event_or_org : ''}. Authorized attendance sessions within this period are marked as OD.`;
  } else if (cr.request_type === 'Course Completion Certificate') {
    statement = `This is to certify that ${cr.student_name} (Register No: ${cr.register_number}), Department of ${cr.dept_name} (Academic Year ${cr.academic_year}), has satisfactorily fulfilled academic requirements for the current course milestone as recorded by the institution.`;
  } else {
    statement = `This Transfer Certificate verification document certifies that ${cr.student_name} (Register No: ${cr.register_number}) of the Department of ${cr.dept_name} (Academic Year ${cr.academic_year}) has received departmental and institutional clearance for Transfer Certificate issuance.`;
  }

  doc.fillColor('#1E293B').font('Helvetica').fontSize(12.5).text(statement, 60, 270, { width: doc.page.width - 120, lineGap: 7, align: 'justify' });

  doc.moveDown(1.5);
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#14213D').text(`Purpose: `, 60, 395, { continued: true });
  doc.font('Helvetica').fillColor('#334155').text(cr.purpose, { width: doc.page.width - 120 });

  if (cr.request_type === 'On-Duty (OD)') {
    doc.font('Helvetica-Bold').fillColor('#0D9488').text(`OD Period: ${cr.od_from_date} to ${cr.od_to_date}  |  Sessions Marked OD: ${cr.od_applied_count}`, 60, 445);
  }

  // Two-stage Approval Verification Box
  doc.rect(58, 495, doc.page.width - 116, 108).fillAndStroke('#F8FAFC', '#CBD5E1');
  doc.fillColor('#14213D').font('Helvetica-Bold').fontSize(10.5).text('ELECTRONICALLY VERIFIED APPROVALS', 74, 509);
  doc.font('Helvetica').fontSize(10).fillColor('#16A34A').text('✓ HOD APPROVED', 74, 535);
  doc.fillColor('#334155').text(cr.hod_name || 'Head of Department', 74, 552);
  doc.fontSize(8.5).fillColor('#64748B').text(`Approved At: ${(cr.hod_reviewed_at || '').slice(0, 19) || 'Verified'}`, 74, 568);

  doc.font('Helvetica').fontSize(10).fillColor('#16A34A').text('✓ PRINCIPAL APPROVED', 310, 535);
  doc.fillColor('#334155').text(cr.principal_name || 'Principal', 310, 552);
  doc.fontSize(8.5).fillColor('#64748B').text(`Approved At: ${(cr.principal_reviewed_at || '').slice(0, 19) || 'Verified'}`, 310, 568);

  // QR Code & Signatures Footer
  doc.image(qrBuffer, 60, 635, { width: 105, height: 105 });
  doc.fillColor('#14213D').font('Helvetica-Bold').fontSize(9.5).text('Scan QR or Enter Code to Verify', 180, 655);
  doc.font('Helvetica').fontSize(9).fillColor('#475569').text(`Verification Code: ${cr.certificate_code}`, 180, 672);
  doc.text(`Request Ref: ${cr.request_code}`, 180, 688);
  doc.text('Verify at Smart Campus Portal → Certificates & OD → Verify', 180, 704);

  doc.moveTo(395, 718).lineTo(535, 718).stroke('#14213D');
  doc.fillColor('#14213D').font('Helvetica-Bold').fontSize(9.5).text('Principal / Authorized Seal', 395, 725, { width: 140, align: 'center' });

  doc.fontSize(8).fillColor('#94A3B8').text('System-generated QR-verifiable document • Smart Campus Management System', 0, 792, { align: 'center' });
  doc.end();
});

// Public / Authenticated Server-Side Certificate QR Verification
router.post('/verify', (req, res) => {
  let code = String(req.body.code || '').trim();
  if (code.startsWith('{')) {
    try {
      const p = JSON.parse(code);
      if (p.t === 'scms_cert' && p.code) code = p.code;
    } catch { /* treat as raw code */ }
  }
  if (!code) return res.status(400).json({ valid: false, error: 'Certificate code or QR payload is required.' });

  const cr = db.prepare(`
    SELECT cr.certificate_code, cr.request_code, cr.request_type, cr.purpose, cr.od_from_date, cr.od_to_date,
           cr.status, cr.hod_reviewed_at, cr.principal_reviewed_at, cr.issued_at,
           s.register_number, u.full_name AS student_name, d.name AS dept_name,
           hu.full_name AS hod_name, pu.full_name AS principal_name
    FROM certificate_requests cr
    JOIN students s ON s.id = cr.student_id
    JOIN users u ON u.id = s.user_id
    JOIN departments d ON d.id = cr.department_id
    LEFT JOIN users hu ON hu.id = cr.hod_reviewed_by
    LEFT JOIN users pu ON pu.id = cr.principal_reviewed_by
    WHERE UPPER(cr.certificate_code) = UPPER(?)
  `).get(code);

  if (!cr || cr.status !== 'Approved') {
    return res.status(404).json({ valid: false, error: 'Certificate not found or not validly approved.' });
  }

  res.json({
    valid: true,
    certificate: {
      certificate_code: cr.certificate_code,
      request_type: cr.request_type,
      student_name: cr.student_name,
      register_number: cr.register_number,
      department: cr.dept_name,
      purpose: cr.purpose,
      od_from_date: cr.od_from_date,
      od_to_date: cr.od_to_date,
      hod_name: cr.hod_name,
      hod_reviewed_at: cr.hod_reviewed_at,
      principal_name: cr.principal_name,
      principal_reviewed_at: cr.principal_reviewed_at,
      issued_at: cr.issued_at
    }
  });
});

module.exports = router;
