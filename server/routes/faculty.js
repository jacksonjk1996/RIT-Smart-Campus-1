const express = require('express');
const bcrypt = require('bcrypt');
const { body, validationResult } = require('express-validator');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { logAudit, todayStr, createNotification } = require('../utils/helpers');
const { generateSecureToken, hashToken, generateCode } = require('../utils/security');

const router = express.Router();

const MANAGE_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD];

function createFacultyId(userId, employeeId) {
  const existing = db.prepare('SELECT id FROM digital_ids WHERE user_id = ?').get(userId);
  if (existing) return;
  db.prepare(`
    INSERT INTO digital_ids (user_id, card_number, id_type, token_hash, public_code, issued_date, valid_until, is_active)
    VALUES (?, ?, 'faculty', ?, ?, ?, ?, 1)
  `).run(userId, employeeId, hashToken(generateSecureToken(24)), generateCode('SCID'), todayStr(), `${new Date().getFullYear() + 5}-06-30`);
}

// List faculty with calculated workload
router.get('/', requireAuth, requireRoles(ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY), (req, res) => {
  const { search, department_id, status } = req.query;
  let where = ' WHERE 1=1';
  const params = [];
  if (search) {
    where += ' AND (f.employee_id LIKE ? OR u.full_name LIKE ? OR u.email LIKE ? OR f.specialization LIKE ?)';
    const q = `%${search}%`;
    params.push(q, q, q, q);
  }
  if (department_id) { where += ' AND f.department_id = ?'; params.push(Number(department_id)); }
  if (status) { where += ' AND f.status = ?'; params.push(status); }

  const rows = db.prepare(`
    SELECT f.*, u.full_name, u.email, u.phone, u.photo_url, u.role_code, u.is_active,
           d.code AS dept_code, d.name AS dept_name,
           (SELECT COUNT(*) FROM timetables t WHERE t.faculty_id = f.id AND t.status = 'published') AS weekly_scheduled_hours,
           (SELECT COUNT(*) FROM subject_allocations sa WHERE sa.faculty_id = f.id) AS allocated_subjects_count,
           (SELECT COUNT(*) FROM students s WHERE s.mentor_faculty_id = f.id AND s.status = 'active') AS mentee_count
    FROM faculty f
    JOIN users u ON u.id = f.user_id
    JOIN departments d ON d.id = f.department_id
    ${where}
    ORDER BY d.code, f.employee_id
  `).all(...params);

  res.json({ faculty: rows });
});

// Faculty details, allocations, timetable, attendance, leaves, achievements
router.get('/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const faculty = db.prepare(`
    SELECT f.*, u.full_name, u.email, u.phone, u.photo_url, u.role_code, u.is_active,
           d.code AS dept_code, d.name AS dept_name
    FROM faculty f JOIN users u ON u.id = f.user_id JOIN departments d ON d.id = f.department_id
    WHERE f.id = ?
  `).get(id);
  if (!faculty) return res.status(404).json({ error: 'Faculty not found.' });

  const allocations = db.prepare(`
    SELECT sa.*, sub.code AS subject_code, sub.name AS subject_name, sub.weekly_hours, sub.subject_type,
           sec.section_name, sec.year, sec.semester, d.code AS dept_code
    FROM subject_allocations sa
    JOIN subjects sub ON sub.id = sa.subject_id
    JOIN sections sec ON sec.id = sa.section_id
    JOIN departments d ON d.id = sec.department_id
    WHERE sa.faculty_id = ?
  `).all(id);

  const timetable = db.prepare(`
    SELECT t.*, sub.code AS subject_code, sub.name AS subject_name,
           sec.section_name, sec.year, d.code AS dept_code,
           c.room_number, ts.start_time, ts.end_time, ts.label AS slot_label
    FROM timetables t
    JOIN subjects sub ON sub.id = t.subject_id
    JOIN sections sec ON sec.id = t.section_id
    JOIN departments d ON d.id = t.department_id
    JOIN classrooms c ON c.id = t.classroom_id
    LEFT JOIN time_slots ts ON ts.hour_number = t.hour_number
    WHERE t.faculty_id = ?
    ORDER BY t.day_of_week, t.hour_number
  `).all(id);

  const attendance = db.prepare('SELECT * FROM faculty_attendance WHERE faculty_id = ? ORDER BY date DESC LIMIT 30').all(id);
  const leaves = db.prepare('SELECT * FROM faculty_leaves WHERE faculty_id = ? ORDER BY id DESC LIMIT 20').all(id);
  const records = db.prepare('SELECT * FROM faculty_records WHERE faculty_id = ? ORDER BY record_date DESC, id DESC').all(id);
  const sessionsHeld = db.prepare('SELECT COUNT(*) AS c FROM attendance_sessions WHERE faculty_id = ?').get(id).c;

  res.json({
    faculty,
    workload: {
      weekly_scheduled_hours: timetable.length,
      max_weekly_hours: faculty.max_weekly_hours,
      utilization_pct: Math.round((timetable.length / Math.max(1, faculty.max_weekly_hours)) * 100),
      sessions_held: sessionsHeld
    },
    allocations,
    timetable,
    attendance,
    leaves,
    records
  });
});

// Register new faculty
router.post(
  '/',
  requireAuth,
  requireRoles(...MANAGE_ROLES),
  [
    body('employee_id').trim().notEmpty(),
    body('full_name').trim().notEmpty(),
    body('email').isEmail(),
    body('department_id').isInt()
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });

    const b = req.body;
    const dupEmp = db.prepare('SELECT id FROM faculty WHERE LOWER(employee_id) = LOWER(?)').get(b.employee_id);
    if (dupEmp) return res.status(409).json({ error: 'Employee ID already exists.' });
    const dupMail = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)').get(b.email, b.employee_id);
    if (dupMail) return res.status(409).json({ error: 'Email or username already exists.' });

    const requestedRole = [ROLES.FACULTY, ROLES.HOD].includes(b.role_code) ? b.role_code : ROLES.FACULTY;
    if (requestedRole === ROLES.HOD && ![ROLES.PRINCIPAL, ROLES.SUPER_ADMIN].includes(req.user.role_code)) {
      return res.status(403).json({ error: 'Only the Principal or Super Admin can create an HOD account.' });
    }
    const roleCode = requestedRole;
    const passHash = await bcrypt.hash(b.password || 'demo123', 10);

    const created = db.transaction(() => {
      const uid = db.prepare(`
        INSERT INTO users (username, email, password_hash, role_code, full_name, phone, department_id, must_change_password)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0)
      `).run(b.employee_id, b.email, passHash, roleCode, b.full_name, b.phone || null, Number(b.department_id)).lastInsertRowid;

      const designation = b.designation || (roleCode === ROLES.HOD ? 'Professor & HOD' : 'Assistant Professor');
      const fid = db.prepare(`
        INSERT INTO faculty (user_id, employee_id, department_id, designation, qualification, specialization, joining_date, max_weekly_hours, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')
      `).run(uid, b.employee_id, Number(b.department_id), designation, b.qualification || null, b.specialization || null, b.joining_date || todayStr(), Number(b.max_weekly_hours) || (roleCode === ROLES.HOD ? 12 : 18)).lastInsertRowid;

      if (roleCode === ROLES.HOD) {
        db.prepare('UPDATE departments SET hod_user_id = ? WHERE id = ?').run(uid, Number(b.department_id));
      }

      createFacultyId(uid, b.employee_id);
      return fid;
    })();

    logAudit({ userId: req.user.id, action: roleCode === ROLES.HOD ? 'HOD_CREATED' : 'FACULTY_CREATED', module: 'faculty', entityType: 'faculty', entityId: created, details: { employee_id: b.employee_id, department_id: b.department_id }, ip: req.ip });
    res.status(201).json({ message: roleCode === ROLES.HOD ? `HOD ${b.full_name} (${b.employee_id}) created and assigned to department.` : 'Faculty registered successfully.', id: created });
  }
);

// Update faculty
router.put('/:id', requireAuth, requireRoles(...MANAGE_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM faculty WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Faculty not found.' });
  const b = req.body;

  db.transaction(() => {
    db.prepare(`
      UPDATE users SET full_name = COALESCE(?, full_name), email = COALESCE(?, email),
        phone = COALESCE(?, phone), department_id = COALESCE(?, department_id),
        is_active = COALESCE(?, is_active), updated_at = datetime('now')
      WHERE id = ?
    `).run(b.full_name || null, b.email || null, b.phone !== undefined ? b.phone : null,
      b.department_id ? Number(b.department_id) : null, b.status ? (b.status === 'inactive' ? 0 : 1) : null, existing.user_id);

    db.prepare(`
      UPDATE faculty SET department_id = COALESCE(?, department_id), designation = COALESCE(?, designation),
        qualification = COALESCE(?, qualification), specialization = COALESCE(?, specialization),
        max_weekly_hours = COALESCE(?, max_weekly_hours), status = COALESCE(?, status), updated_at = datetime('now')
      WHERE id = ?
    `).run(b.department_id ? Number(b.department_id) : null, b.designation || null, b.qualification !== undefined ? b.qualification : null,
      b.specialization !== undefined ? b.specialization : null, b.max_weekly_hours ? Number(b.max_weekly_hours) : null, b.status || null, id);
  })();

  logAudit({ userId: req.user.id, action: 'FACULTY_UPDATED', module: 'faculty', entityType: 'faculty', entityId: id, ip: req.ip });
  res.json({ message: 'Faculty updated.' });
});

// Deactivate faculty
router.delete('/:id', requireAuth, requireRoles(...MANAGE_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const f = db.prepare('SELECT id, user_id FROM faculty WHERE id = ?').get(id);
  if (!f) return res.status(404).json({ error: 'Faculty not found.' });
  db.transaction(() => {
    db.prepare("UPDATE faculty SET status = 'inactive' WHERE id = ?").run(id);
    db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(f.user_id);
  })();
  res.json({ message: 'Faculty deactivated.' });
});

// Subject allocation
router.get('/allocations/list', requireAuth, (_req, res) => {
  const rows = db.prepare(`
    SELECT sa.*, u.full_name AS faculty_name, f.employee_id,
           sub.code AS subject_code, sub.name AS subject_name, sub.subject_type, sub.weekly_hours,
           sec.section_name, sec.year, d.code AS dept_code
    FROM subject_allocations sa
    JOIN faculty f ON f.id = sa.faculty_id
    JOIN users u ON u.id = f.user_id
    JOIN subjects sub ON sub.id = sa.subject_id
    JOIN sections sec ON sec.id = sa.section_id
    JOIN departments d ON d.id = sec.department_id
    ORDER BY d.code, sec.year, sec.section_name, sub.code
  `).all();
  res.json({ allocations: rows });
});

router.post('/allocations', requireAuth, requireRoles(...MANAGE_ROLES), (req, res) => {
  const { faculty_id, subject_id, section_id, academic_year, semester } = req.body;
  if (!faculty_id || !subject_id || !section_id) {
    return res.status(400).json({ error: 'Faculty, subject, and section are required.' });
  }
  const acad = academic_year || '2026-2027';
  const sem = Number(semester) || db.prepare('SELECT semester FROM sections WHERE id = ?').get(Number(section_id))?.semester || 1;
  db.prepare(`
    INSERT INTO subject_allocations (faculty_id, subject_id, section_id, academic_year, semester)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(subject_id, section_id, academic_year) DO UPDATE SET faculty_id = excluded.faculty_id
  `).run(Number(faculty_id), Number(subject_id), Number(section_id), acad, sem);

  logAudit({ userId: req.user.id, action: 'SUBJECT_ALLOCATED', module: 'faculty', details: req.body, ip: req.ip });
  res.status(201).json({ message: 'Subject allocated to faculty.' });
});

router.delete('/allocations/:id', requireAuth, requireRoles(...MANAGE_ROLES), (req, res) => {
  db.prepare('DELETE FROM subject_allocations WHERE id = ?').run(Number(req.params.id));
  res.json({ message: 'Allocation removed.' });
});

// Mark faculty attendance
router.post('/attendance', requireAuth, requireRoles(...MANAGE_ROLES), (req, res) => {
  const { faculty_id, date, status, check_in, check_out, remarks } = req.body;
  if (!faculty_id || !status) return res.status(400).json({ error: 'Faculty and status are required.' });
  db.prepare(`
    INSERT INTO faculty_attendance (faculty_id, date, status, check_in, check_out, remarks, marked_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(faculty_id, date) DO UPDATE SET status=excluded.status, check_in=excluded.check_in, check_out=excluded.check_out, remarks=excluded.remarks, marked_by=excluded.marked_by
  `).run(Number(faculty_id), date || todayStr(), status, check_in || null, check_out || null, remarks || null, req.user.id);
  res.json({ message: 'Faculty attendance saved.' });
});

// Leave requests
router.get('/leaves/list', requireAuth, (req, res) => {
  const isAdmin = MANAGE_ROLES.includes(req.user.role_code);
  let sql = `
    SELECT fl.*, f.employee_id, u.full_name AS faculty_name, d.code AS dept_code, ru.full_name AS reviewed_by_name
    FROM faculty_leaves fl
    JOIN faculty f ON f.id = fl.faculty_id
    JOIN users u ON u.id = f.user_id
    JOIN departments d ON d.id = f.department_id
    LEFT JOIN users ru ON ru.id = fl.reviewed_by
  `;
  const params = [];
  if (!isAdmin && req.user.faculty) {
    sql += ' WHERE fl.faculty_id = ?';
    params.push(req.user.faculty.id);
  }
  sql += ' ORDER BY fl.id DESC';
  res.json({ leaves: db.prepare(sql).all(...params) });
});

router.post('/leaves', requireAuth, requireRoles(ROLES.FACULTY, ROLES.HOD), (req, res) => {
  const fid = req.user.faculty?.id;
  if (!fid) return res.status(400).json({ error: 'No faculty profile linked to this account.' });
  const { leave_type, start_date, end_date, reason } = req.body;
  if (!leave_type || !start_date || !end_date || !reason) {
    return res.status(400).json({ error: 'All leave fields are required.' });
  }
  const info = db.prepare(`
    INSERT INTO faculty_leaves (faculty_id, leave_type, start_date, end_date, reason, status)
    VALUES (?, ?, ?, ?, ?, 'pending')
  `).run(fid, leave_type, start_date, end_date, reason);

  const principals = db.prepare("SELECT id FROM users WHERE role_code = 'principal' AND is_active = 1").all();
  principals.forEach(p => createNotification({
    userId: p.id,
    title: 'New Faculty Leave Request',
    message: `${req.user.full_name} requested ${leave_type} (${start_date} to ${end_date}). Awaiting Principal approval.`,
    type: 'warning',
    module: 'faculty',
    linkHash: '#faculty'
  }));

  res.status(201).json({ message: 'Leave request submitted for Principal approval.', id: info.lastInsertRowid });
});

router.patch('/leaves/:id', requireAuth, requireRoles(ROLES.PRINCIPAL, ROLES.SUPER_ADMIN), (req, res) => {
  const id = Number(req.params.id);
  const { status, remarks } = req.body;
  if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Invalid status.' });

  const leave = db.prepare(`
    SELECT fl.*, f.user_id FROM faculty_leaves fl JOIN faculty f ON f.id = fl.faculty_id WHERE fl.id = ?
  `).get(id);
  if (!leave) return res.status(404).json({ error: 'Leave request not found.' });

  db.prepare("UPDATE faculty_leaves SET status = ?, remarks = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?")
    .run(status, remarks || null, req.user.id, id);

  createNotification({
    userId: leave.user_id,
    title: `Leave Request ${status === 'approved' ? 'Approved' : 'Rejected'}`,
    message: `Your ${leave.leave_type} request (${leave.start_date} to ${leave.end_date}) was ${status}.`,
    type: status === 'approved' ? 'success' : 'danger',
    module: 'faculty',
    linkHash: '#faculty'
  });

  res.json({ message: `Leave request ${status}.` });
});

// Faculty achievements / publications
router.post('/:id/records', requireAuth, requireRoles(...MANAGE_ROLES, ROLES.FACULTY), (req, res) => {
  const { record_type, title, description, record_date } = req.body;
  if (!record_type || !title) return res.status(400).json({ error: 'Type and title are required.' });
  const info = db.prepare('INSERT INTO faculty_records (faculty_id, record_type, title, description, record_date) VALUES (?, ?, ?, ?, ?)')
    .run(Number(req.params.id), record_type, title, description || null, record_date || todayStr());
  res.status(201).json({ message: 'Record added.', id: info.lastInsertRowid });
});

module.exports = router;
