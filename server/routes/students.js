const express = require('express');
const bcrypt = require('bcrypt');
const { body, validationResult } = require('express-validator');
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const fs = require('fs');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { uploadPhoto, uploadDocument, uploadExcel } = require('../middleware/upload');
const { logAudit, parsePagination, todayStr, createNotification } = require('../utils/helpers');
const { generateSecureToken, hashToken, generateCode } = require('../utils/security');

const router = express.Router();

const STAFF_READ_ROLES = [
  ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY,
  ROLES.PLACEMENT_OFFICER, ROLES.EXAM_ADMIN
];
const MANAGE_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD];

function createDigitalIdForUser(userId, cardNumber, idType = 'student') {
  const existing = db.prepare('SELECT id FROM digital_ids WHERE user_id = ?').get(userId);
  if (existing) return;
  const rawToken = generateSecureToken(24);
  const validUntil = `${new Date().getFullYear() + 3}-06-30`;
  db.prepare(`
    INSERT INTO digital_ids (user_id, card_number, id_type, token_hash, public_code, issued_date, valid_until, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `).run(userId, cardNumber, idType, hashToken(rawToken), generateCode('SCID'), todayStr(), validUntil);
}

// List students with search, filters, pagination
router.get('/', requireAuth, requireRoles(...STAFF_READ_ROLES), (req, res) => {
  const { search, department_id, semester, section_id, status } = req.query;
  const { page, limit, offset } = parsePagination(req.query);

  let where = ' WHERE 1=1';
  const params = [];

  if (search) {
    where += ' AND (s.register_number LIKE ? OR u.full_name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)';
    const q = `%${search}%`;
    params.push(q, q, q, q);
  }
  if (department_id) {
    where += ' AND s.department_id = ?';
    params.push(Number(department_id));
  }
  if (semester) {
    where += ' AND s.semester = ?';
    params.push(Number(semester));
  }
  if (section_id) {
    where += ' AND s.section_id = ?';
    params.push(Number(section_id));
  }
  if (status) {
    where += ' AND s.status = ?';
    params.push(status);
  }

  const total = db.prepare(`
    SELECT COUNT(*) AS c FROM students s JOIN users u ON u.id = s.user_id ${where}
  `).get(...params).c;

  const rows = db.prepare(`
    SELECT s.*, u.full_name, u.email, u.phone, u.photo_url, u.is_active, u.username,
           d.code AS dept_code, d.name AS dept_name,
           sec.section_name,
           mu.full_name AS mentor_name,
           (SELECT ROUND(100.0 * SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) / NULLIF(COUNT(*),0), 1)
            FROM attendance_records ar WHERE ar.student_id = s.id) AS attendance_pct
    FROM students s
    JOIN users u ON u.id = s.user_id
    JOIN departments d ON d.id = s.department_id
    LEFT JOIN sections sec ON sec.id = s.section_id
    LEFT JOIN faculty mf ON mf.id = s.mentor_faculty_id
    LEFT JOIN users mu ON mu.id = mf.user_id
    ${where}
    ORDER BY s.register_number ASC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);

  res.json({ students: rows, pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 } });
});

// Export students to Excel
router.get('/export/excel', requireAuth, requireRoles(...STAFF_READ_ROLES), async (req, res) => {
  const { department_id, semester, section_id } = req.query;
  let where = ' WHERE 1=1';
  const params = [];
  if (department_id) { where += ' AND s.department_id = ?'; params.push(Number(department_id)); }
  if (semester) { where += ' AND s.semester = ?'; params.push(Number(semester)); }
  if (section_id) { where += ' AND s.section_id = ?'; params.push(Number(section_id)); }

  const rows = db.prepare(`
    SELECT s.register_number, u.full_name, u.email, u.phone, d.code AS dept_code,
           s.academic_year, s.year, s.semester, sec.section_name, s.cgpa, s.arrears_count,
           s.parent_name, s.parent_phone, s.emergency_contact, s.status, mu.full_name AS mentor_name
    FROM students s
    JOIN users u ON u.id = s.user_id
    JOIN departments d ON d.id = s.department_id
    LEFT JOIN sections sec ON sec.id = s.section_id
    LEFT JOIN faculty mf ON mf.id = s.mentor_faculty_id
    LEFT JOIN users mu ON mu.id = mf.user_id
    ${where}
    ORDER BY s.register_number
  `).all(...params);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Students');
  ws.columns = [
    { header: 'Register Number', key: 'register_number', width: 18 },
    { header: 'Full Name', key: 'full_name', width: 25 },
    { header: 'Email', key: 'email', width: 28 },
    { header: 'Phone', key: 'phone', width: 16 },
    { header: 'Department', key: 'dept_code', width: 12 },
    { header: 'Academic Year', key: 'academic_year', width: 14 },
    { header: 'Year', key: 'year', width: 8 },
    { header: 'Semester', key: 'semester', width: 10 },
    { header: 'Section', key: 'section_name', width: 10 },
    { header: 'CGPA', key: 'cgpa', width: 8 },
    { header: 'Arrears', key: 'arrears_count', width: 10 },
    { header: 'Mentor', key: 'mentor_name', width: 22 },
    { header: 'Parent Name', key: 'parent_name', width: 22 },
    { header: 'Parent Phone', key: 'parent_phone', width: 16 },
    { header: 'Emergency Contact', key: 'emergency_contact', width: 18 },
    { header: 'Status', key: 'status', width: 12 }
  ];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14213D' } };
  rows.forEach(r => ws.addRow(r));

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="students_export.xlsx"');
  await wb.xlsx.write(res);
  res.end();
});

// Download sample Excel template for bulk import
router.get('/import/template', requireAuth, requireRoles(...MANAGE_ROLES), async (_req, res) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('StudentImportTemplate');
  ws.columns = [
    { header: 'register_number', key: 'register_number', width: 18 },
    { header: 'full_name', key: 'full_name', width: 24 },
    { header: 'email', key: 'email', width: 28 },
    { header: 'phone', key: 'phone', width: 16 },
    { header: 'department_code', key: 'department_code', width: 16 },
    { header: 'academic_year', key: 'academic_year', width: 14 },
    { header: 'year', key: 'year', width: 8 },
    { header: 'semester', key: 'semester', width: 10 },
    { header: 'section_name', key: 'section_name', width: 12 },
    { header: 'parent_name', key: 'parent_name', width: 22 },
    { header: 'parent_phone', key: 'parent_phone', width: 16 },
    { header: 'cgpa', key: 'cgpa', width: 8 }
  ];
  ws.addRow({
    register_number: '21CS099', full_name: 'Sample Student', email: 'sample.cs99@smartcampus.edu',
    phone: '+91-9840099999', department_code: 'CSE', academic_year: '2026-2027',
    year: 3, semester: 5, section_name: 'A', parent_name: 'Parent Name',
    parent_phone: '+91-9444099999', cgpa: 8.2
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="student_import_template.xlsx"');
  await wb.xlsx.write(res);
  res.end();
});

// Bulk student import from Excel
router.post('/import/excel', requireAuth, requireRoles(...MANAGE_ROLES), uploadExcel.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Excel file is required.' });
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(req.file.path);
    const ws = wb.worksheets[0];
    if (!ws) return res.status(400).json({ error: 'Workbook has no sheets.' });

    const headers = [];
    ws.getRow(1).eachCell((cell, col) => {
      headers[col] = String(cell.value || '').trim().toLowerCase();
    });

    const defaultPassHash = await bcrypt.hash('Student@2026!', 10);
    const imported = [];
    const errors = [];

    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const obj = {};
      headers.forEach((h, col) => {
        if (h) obj[h] = row.getCell(col).value !== null && row.getCell(col).value !== undefined ? String(row.getCell(col).value).trim() : '';
      });
      if (!obj.register_number && !obj.email) continue;

      try {
        if (!obj.register_number || !obj.full_name || !obj.email || !obj.department_code) {
          throw new Error('Missing required fields (register_number, full_name, email, department_code)');
        }
        const dup = db.prepare('SELECT id FROM students WHERE LOWER(register_number) = LOWER(?)').get(obj.register_number);
        if (dup) throw new Error(`Duplicate register number: ${obj.register_number}`);
        const dupMail = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(obj.email);
        if (dupMail) throw new Error(`Duplicate email: ${obj.email}`);

        const dept = db.prepare('SELECT id FROM departments WHERE UPPER(code) = UPPER(?)').get(obj.department_code);
        if (!dept) throw new Error(`Unknown department code: ${obj.department_code}`);

        const year = Number(obj.year) || 1;
        const semester = Number(obj.semester) || 1;
        const acadYear = obj.academic_year || '2026-2027';
        const sec = obj.section_name
          ? db.prepare('SELECT id FROM sections WHERE department_id = ? AND semester = ? AND UPPER(section_name) = UPPER(?) LIMIT 1').get(dept.id, semester, obj.section_name)
          : null;

        const tx = db.transaction(() => {
          const uid = db.prepare(`
            INSERT INTO users (username, email, password_hash, role_code, full_name, phone, department_id, must_change_password)
            VALUES (?, ?, ?, 'student', ?, ?, ?, 1)
          `).run(obj.register_number, obj.email, defaultPassHash, obj.full_name, obj.phone || null, dept.id).lastInsertRowid;

          const sid = db.prepare(`
            INSERT INTO students (user_id, register_number, department_id, section_id, academic_year, year, semester, parent_name, parent_phone, cgpa, admission_date)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(uid, obj.register_number, dept.id, sec ? sec.id : null, acadYear, year, semester, obj.parent_name || null, obj.parent_phone || null, Number(obj.cgpa) || 0, todayStr()).lastInsertRowid;

          createDigitalIdForUser(uid, obj.register_number, 'student');
          const subs = db.prepare('SELECT id FROM subjects WHERE department_id = ? AND semester = ?').all(dept.id, semester);
          const insE = db.prepare('INSERT OR IGNORE INTO student_enrollments (student_id, subject_id, academic_year, semester) VALUES (?, ?, ?, ?)');
          for (const sub of subs) insE.run(sid, sub.id, acadYear, semester);
          return sid;
        });
        tx();
        imported.push(obj.register_number);
      } catch (e) {
        errors.push({ row: r, register_number: obj.register_number, error: e.message });
      }
    }

    logAudit({ userId: req.user.id, action: 'BULK_IMPORT', module: 'students', details: { imported: imported.length, failed: errors.length }, ip: req.ip });
    res.json({ message: `Imported ${imported.length} student(s).`, imported_count: imported.length, error_count: errors.length, errors });
  } catch (err) {
    res.status(500).json({ error: `Failed to parse Excel file: ${err.message}` });
  } finally {
    fs.unlink(req.file.path, () => {});
  }
});

// Get single student full profile
router.get('/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const isSelf = req.user.role_code === ROLES.STUDENT && req.user.student && req.user.student.id === id;
  if (!isSelf && !STAFF_READ_ROLES.includes(req.user.role_code)) {
    return res.status(403).json({ error: 'Access denied.' });
  }

  const student = db.prepare(`
    SELECT s.*, u.full_name, u.email, u.phone, u.photo_url, u.is_active, u.username, u.last_login_at,
           d.code AS dept_code, d.name AS dept_name,
           sec.section_name,
           mu.full_name AS mentor_name, mf.employee_id AS mentor_employee_id
    FROM students s
    JOIN users u ON u.id = s.user_id
    JOIN departments d ON d.id = s.department_id
    LEFT JOIN sections sec ON sec.id = s.section_id
    LEFT JOIN faculty mf ON mf.id = s.mentor_faculty_id
    LEFT JOIN users mu ON mu.id = mf.user_id
    WHERE s.id = ?
  `).get(id);
  if (!student) return res.status(404).json({ error: 'Student not found.' });

  const records = db.prepare('SELECT * FROM student_records WHERE student_id = ? ORDER BY record_date DESC, id DESC').all(id);
  const enrollments = db.prepare(`
    SELECT se.*, sub.code, sub.name, sub.subject_type, sub.credits
    FROM student_enrollments se
    JOIN subjects sub ON sub.id = se.subject_id
    WHERE se.student_id = ?
    ORDER BY sub.code
  `).all(id);
  const attendanceSummary = db.prepare(`
    SELECT sub.code, sub.name, COUNT(*) AS total,
           SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) AS present,
           ROUND(100.0 * SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) / COUNT(*), 1) AS pct
    FROM attendance_records ar
    JOIN subjects sub ON sub.id = ar.subject_id
    WHERE ar.student_id = ?
    GROUP BY sub.id
  `).all(id);
  const results = db.prepare(`
    SELECT er.*, ex.name AS exam_name, sub.code AS subject_code, sub.name AS subject_name
    FROM exam_results er
    JOIN exams ex ON ex.id = er.exam_id
    JOIN subjects sub ON sub.id = er.subject_id
    WHERE er.student_id = ?
    ORDER BY ex.id DESC, sub.code
  `).all(id);

  res.json({ student, records, enrollments, attendance_summary: attendanceSummary, exam_results: results });
});

// Download PDF student profile
router.get('/:id/pdf', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const isSelf = req.user.role_code === ROLES.STUDENT && req.user.student && req.user.student.id === id;
  if (!isSelf && !STAFF_READ_ROLES.includes(req.user.role_code)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const s = db.prepare(`
    SELECT s.*, u.full_name, u.email, u.phone, d.name AS dept_name, d.code AS dept_code,
           sec.section_name, mu.full_name AS mentor_name
    FROM students s
    JOIN users u ON u.id = s.user_id
    JOIN departments d ON d.id = s.department_id
    LEFT JOIN sections sec ON sec.id = s.section_id
    LEFT JOIN faculty mf ON mf.id = s.mentor_faculty_id
    LEFT JOIN users mu ON mu.id = mf.user_id
    WHERE s.id = ?
  `).get(id);
  if (!s) return res.status(404).json({ error: 'Student not found.' });

  const att = db.prepare(`
    SELECT sub.code, sub.name, COUNT(*) AS total,
           SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) AS present
    FROM attendance_records ar JOIN subjects sub ON sub.id = ar.subject_id
    WHERE ar.student_id = ? GROUP BY sub.id
  `).all(id);
  const recs = db.prepare('SELECT * FROM student_records WHERE student_id = ? ORDER BY record_date DESC LIMIT 10').all(id);

  const doc = new PDFDocument({ margin: 45 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="student_${s.register_number}.pdf"`);
  doc.pipe(res);

  doc.rect(0, 0, doc.page.width, 80).fill('#14213D');
  doc.fillColor('#FFFFFF').fontSize(20).text('SMART CAMPUS MANAGEMENT SYSTEM', 45, 22);
  doc.fontSize(11).fillColor('#CBD5E1').text('Official Student Academic Profile', 45, 48);

  doc.moveDown(3);
  doc.fillColor('#14213D').fontSize(16).text(s.full_name, 45, 100);
  doc.fillColor('#2563EB').fontSize(11).text(`Register No: ${s.register_number}  |  ${s.dept_name} (${s.dept_code})`, 45, 122);

  doc.moveTo(45, 145).lineTo(550, 145).stroke('#E9EEF5');
  doc.fillColor('#1E293B').fontSize(10);
  let y = 160;
  const fields = [
    ['Email', s.email], ['Phone', s.phone || '-'],
    ['Academic Year', s.academic_year], ['Year / Semester / Section', `Year ${s.year} / Sem ${s.semester} / Sec ${s.section_name || '-'}`],
    ['CGPA', String(s.cgpa || 0)], ['Active Arrears', String(s.arrears_count || 0)],
    ['Mentor', s.mentor_name || 'Unassigned'], ['Status', s.status],
    ['Blood Group', s.blood_group || '-'], ['DOB', s.dob || '-'],
    ['Parent Name', s.parent_name || '-'], ['Parent Phone', s.parent_phone || '-'],
    ['Emergency Contact', s.emergency_contact || '-'], ['Address', s.address || '-']
  ];
  for (let i = 0; i < fields.length; i += 2) {
    doc.font('Helvetica-Bold').text(`${fields[i][0]}:`, 45, y);
    doc.font('Helvetica').text(fields[i][1], 150, y, { width: 140 });
    if (fields[i + 1]) {
      doc.font('Helvetica-Bold').text(`${fields[i + 1][0]}:`, 300, y);
      doc.font('Helvetica').text(fields[i + 1][1], 420, y, { width: 140 });
    }
    y += 22;
  }

  y += 15;
  doc.fillColor('#14213D').font('Helvetica-Bold').fontSize(13).text('Attendance Summary', 45, y);
  y += 22;
  doc.fontSize(10);
  if (att.length === 0) {
    doc.font('Helvetica').fillColor('#64748B').text('No attendance records yet.', 45, y);
    y += 18;
  } else {
    for (const a of att) {
      const pct = ((a.present / a.total) * 100).toFixed(1);
      doc.font('Helvetica').fillColor('#1E293B').text(`${a.code} - ${a.name}: ${a.present}/${a.total} (${pct}%)`, 45, y);
      y += 18;
    }
  }

  y += 15;
  doc.fillColor('#14213D').font('Helvetica-Bold').fontSize(13).text('Achievements & Certifications', 45, y);
  y += 22;
  doc.fontSize(10);
  if (recs.length === 0) {
    doc.font('Helvetica').fillColor('#64748B').text('No records added.', 45, y);
  } else {
    for (const r of recs) {
      doc.font('Helvetica-Bold').fillColor('#1E293B').text(`[${r.record_type.toUpperCase()}] ${r.title}`, 45, y);
      y += 14;
      doc.font('Helvetica').fillColor('#475569').text(`${r.issuer_or_org || ''} ${r.record_date ? '• ' + r.record_date : ''}`, 55, y);
      y += 18;
    }
  }

  doc.fontSize(8).fillColor('#94A3B8').text(`Generated by Smart Campus Management System on ${new Date().toLocaleString()}`, 45, 760);
  doc.end();
});

// Create student
router.post(
  '/',
  requireAuth,
  requireRoles(...MANAGE_ROLES),
  [
    body('register_number').trim().notEmpty().withMessage('Register number is required'),
    body('full_name').trim().notEmpty().withMessage('Full name is required'),
    body('email').isEmail().withMessage('Valid email is required'),
    body('department_id').isInt().withMessage('Department is required')
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });

    const b = req.body;
    const dupReg = db.prepare('SELECT id FROM students WHERE LOWER(register_number) = LOWER(?)').get(b.register_number);
    if (dupReg) return res.status(409).json({ error: 'A student with this register number already exists.' });
    const dupEmail = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)').get(b.email, b.register_number);
    if (dupEmail) return res.status(409).json({ error: 'Email or username is already in use.' });

    const password = b.password || 'Student@2026!';
    const passHash = await bcrypt.hash(password, 10);

    try {
      const created = db.transaction(() => {
        const uid = db.prepare(`
          INSERT INTO users (username, email, password_hash, role_code, full_name, phone, department_id, must_change_password)
          VALUES (?, ?, ?, 'student', ?, ?, ?, 1)
        `).run(b.register_number, b.email, passHash, b.full_name, b.phone || null, Number(b.department_id)).lastInsertRowid;

        const year = Number(b.year) || 1;
        const semester = Number(b.semester) || 1;
        const academicYear = b.academic_year || '2026-2027';

        const sid = db.prepare(`
          INSERT INTO students (
            user_id, register_number, department_id, section_id, academic_year, year, semester,
            dob, gender, blood_group, address, parent_name, parent_phone, parent_email,
            emergency_contact, mentor_faculty_id, cgpa, arrears_count, admission_date, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
        `).run(
          uid, b.register_number, Number(b.department_id), b.section_id ? Number(b.section_id) : null,
          academicYear, year, semester, b.dob || null, b.gender || null, b.blood_group || null,
          b.address || null, b.parent_name || null, b.parent_phone || null, b.parent_email || null,
          b.emergency_contact || null, b.mentor_faculty_id ? Number(b.mentor_faculty_id) : null,
          Number(b.cgpa) || 0, Number(b.arrears_count) || 0, b.admission_date || todayStr()
        ).lastInsertRowid;

        createDigitalIdForUser(uid, b.register_number, 'student');

        // Auto-enroll in department semester subjects
        const subs = db.prepare('SELECT id FROM subjects WHERE department_id = ? AND semester = ? AND is_active = 1').all(Number(b.department_id), semester);
        const insE = db.prepare('INSERT OR IGNORE INTO student_enrollments (student_id, subject_id, academic_year, semester) VALUES (?, ?, ?, ?)');
        for (const sub of subs) insE.run(sid, sub.id, academicYear, semester);

        return { id: sid, user_id: uid };
      })();

      logAudit({ userId: req.user.id, action: 'STUDENT_CREATED', module: 'students', entityType: 'student', entityId: created.id, details: { register_number: b.register_number }, ip: req.ip });
      createNotification({
        userId: created.user_id,
        title: 'Welcome to Smart Campus',
        message: `Your student profile (${b.register_number}) has been created.`,
        type: 'success',
        module: 'students',
        linkHash: '#digital_id'
      });

      res.status(201).json({ message: 'Student created successfully.', id: created.id, default_password_hint: b.password ? undefined : 'Student@2026!' });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

// Update student (Admin, HOD, and Faculty)
router.put('/:id', requireAuth, requireRoles(...MANAGE_ROLES, ROLES.FACULTY), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Student not found.' });

  const b = req.body;
  if (b.email) {
    const dupMail = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?').get(b.email, existing.user_id);
    if (dupMail) return res.status(409).json({ error: 'Email already used by another account.' });
  }
  if (b.register_number) {
    const dupReg = db.prepare('SELECT id FROM students WHERE LOWER(register_number) = LOWER(?) AND id != ?').get(b.register_number, id);
    if (dupReg) return res.status(409).json({ error: 'Register number already used by another student.' });
  }

  db.transaction(() => {
    db.prepare(`
      UPDATE users SET full_name = COALESCE(?, full_name), email = COALESCE(?, email),
        phone = COALESCE(?, phone), department_id = COALESCE(?, department_id),
        is_active = COALESCE(?, is_active), updated_at = datetime('now')
      WHERE id = ?
    `).run(
      b.full_name || null, b.email || null, b.phone !== undefined ? b.phone : null,
      b.department_id ? Number(b.department_id) : null,
      b.status ? (b.status === 'active' ? 1 : 0) : null,
      existing.user_id
    );

    db.prepare(`
      UPDATE students SET
        register_number = COALESCE(?, register_number),
        department_id = COALESCE(?, department_id),
        section_id = ?,
        academic_year = COALESCE(?, academic_year),
        year = COALESCE(?, year),
        semester = COALESCE(?, semester),
        dob = ?, gender = ?, blood_group = ?, address = ?,
        parent_name = ?, parent_phone = ?, parent_email = ?,
        emergency_contact = ?, mentor_faculty_id = ?,
        cgpa = COALESCE(?, cgpa), arrears_count = COALESCE(?, arrears_count),
        status = COALESCE(?, status), updated_at = datetime('now')
      WHERE id = ?
    `).run(
      b.register_number || null,
      b.department_id ? Number(b.department_id) : null,
      b.section_id !== undefined ? (b.section_id ? Number(b.section_id) : null) : existing.section_id,
      b.academic_year || null,
      b.year ? Number(b.year) : null,
      b.semester ? Number(b.semester) : null,
      b.dob !== undefined ? b.dob : existing.dob,
      b.gender !== undefined ? b.gender : existing.gender,
      b.blood_group !== undefined ? b.blood_group : existing.blood_group,
      b.address !== undefined ? b.address : existing.address,
      b.parent_name !== undefined ? b.parent_name : existing.parent_name,
      b.parent_phone !== undefined ? b.parent_phone : existing.parent_phone,
      b.parent_email !== undefined ? b.parent_email : existing.parent_email,
      b.emergency_contact !== undefined ? b.emergency_contact : existing.emergency_contact,
      b.mentor_faculty_id !== undefined ? (b.mentor_faculty_id ? Number(b.mentor_faculty_id) : null) : existing.mentor_faculty_id,
      b.cgpa !== undefined ? Number(b.cgpa) : null,
      b.arrears_count !== undefined ? Number(b.arrears_count) : null,
      b.status || null,
      id
    );
  })();

  logAudit({ userId: req.user.id, action: 'STUDENT_UPDATED', module: 'students', entityType: 'student', entityId: id, ip: req.ip });
  res.json({ message: 'Student updated successfully.' });
});

// Deactivate student account
router.delete('/:id', requireAuth, requireRoles(...MANAGE_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id, user_id, register_number FROM students WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Student not found.' });

  db.transaction(() => {
    db.prepare("UPDATE students SET status = 'inactive', updated_at = datetime('now') WHERE id = ?").run(id);
    db.prepare("UPDATE users SET is_active = 0, updated_at = datetime('now') WHERE id = ?").run(existing.user_id);
    db.prepare('UPDATE digital_ids SET is_active = 0 WHERE user_id = ?').run(existing.user_id);
  })();

  logAudit({ userId: req.user.id, action: 'STUDENT_DEACTIVATED', module: 'students', entityType: 'student', entityId: id, ip: req.ip });
  res.json({ message: `Student ${existing.register_number} deactivated.` });
});

// Upload student photograph
router.post('/:id/photo', requireAuth, requireRoles(...MANAGE_ROLES), uploadPhoto.single('photo'), (req, res) => {
  const id = Number(req.params.id);
  const student = db.prepare('SELECT user_id FROM students WHERE id = ?').get(id);
  if (!student) return res.status(404).json({ error: 'Student not found.' });
  if (!req.file) return res.status(400).json({ error: 'Photo file is required.' });

  const photoUrl = `/uploads/photos/${req.file.filename}`;
  db.prepare('UPDATE users SET photo_url = ? WHERE id = ?').run(photoUrl, student.user_id);
  res.json({ message: 'Photo uploaded.', photo_url: photoUrl });
});

// Add student record (achievement, certification, document, academic_history, activity)
router.post('/:id/records', requireAuth, requireRoles(...MANAGE_ROLES, ROLES.FACULTY), uploadDocument.single('file'), (req, res) => {
  const id = Number(req.params.id);
  const student = db.prepare('SELECT id FROM students WHERE id = ?').get(id);
  if (!student) return res.status(404).json({ error: 'Student not found.' });

  const { record_type, title, description, issuer_or_org, record_date } = req.body;
  if (!record_type || !title) return res.status(400).json({ error: 'Record type and title are required.' });
  const filePath = req.file ? `/uploads/documents/${req.file.filename}` : null;

  const info = db.prepare(`
    INSERT INTO student_records (student_id, record_type, title, description, issuer_or_org, record_date, file_path)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, record_type, title, description || null, issuer_or_org || null, record_date || todayStr(), filePath);

  res.status(201).json({ message: 'Record added.', id: info.lastInsertRowid });
});

router.delete('/:id/records/:recordId', requireAuth, requireRoles(...MANAGE_ROLES, ROLES.FACULTY), (req, res) => {
  db.prepare('DELETE FROM student_records WHERE id = ? AND student_id = ?').run(Number(req.params.recordId), Number(req.params.id));
  res.json({ message: 'Record deleted.' });
});

module.exports = router;
