const express = require('express');
const ExcelJS = require('exceljs');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { logAudit, getSetting, notifyUsers } = require('../utils/helpers');

const router = express.Router();
const ADMIN_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL];

// ================= NOTIFICATIONS =================
router.get('/notifications', requireAuth, (req, res) => {
  const notifications = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(req.user.id);
  const unread_count = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0').get(req.user.id).c;
  res.json({ notifications, unread_count });
});

router.patch('/notifications/:id/read', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
  res.json({ message: 'Marked as read.' });
});

router.post('/notifications/read-all', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
  res.json({ message: 'All notifications marked as read.' });
});

router.post('/notifications/broadcast', requireAuth, requireRoles(ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD), (req, res) => {
  const { title, message, target_role = 'all', type = 'info' } = req.body;
  if (!title || !message) return res.status(400).json({ error: 'Title and message are required.' });
  const users = target_role === 'all'
    ? db.prepare('SELECT id FROM users WHERE is_active = 1').all()
    : db.prepare('SELECT id FROM users WHERE is_active = 1 AND role_code = ?').all(target_role);
  notifyUsers(users.map(u => u.id), { title, message, type, module: 'notifications', linkHash: '#notifications' });
  res.status(201).json({ message: `Broadcast sent to ${users.length} user(s).` });
});

// ================= REPORTS & ANALYTICS =================
router.get('/reports/summary', requireAuth, (req, res) => {
  const threshold = Number(getSetting('attendance_shortage_threshold', 75));

  const departmentOverview = db.prepare(`
    SELECT d.code, d.name,
           (SELECT COUNT(*) FROM students s WHERE s.department_id = d.id AND s.status = 'active') AS students,
           (SELECT COUNT(*) FROM faculty f WHERE f.department_id = d.id AND f.status = 'active') AS faculty,
           (SELECT COUNT(*) FROM subjects sub WHERE sub.department_id = d.id) AS subjects,
           (SELECT COUNT(*) FROM classrooms c WHERE c.department_id = d.id) AS classrooms
    FROM departments d ORDER BY d.code
  `).all();

  const attendanceByDept = db.prepare(`
    SELECT d.code,
           COUNT(ar.id) AS total_records,
           COALESCE(ROUND(100.0 * SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) / NULLIF(COUNT(ar.id),0), 1), 0) AS pct
    FROM departments d
    LEFT JOIN students s ON s.department_id = d.id
    LEFT JOIN attendance_records ar ON ar.student_id = s.id
    GROUP BY d.id
  `).all();

  const complaintsByCategory = db.prepare(`
    SELECT category, COUNT(*) AS total,
           SUM(CASE WHEN status IN ('Resolved','Closed') THEN 1 ELSE 0 END) AS resolved
    FROM complaints GROUP BY category
  `).all();

  const placementsByStatus = db.prepare(`
    SELECT result_status, COUNT(*) AS count FROM placement_applications GROUP BY result_status
  `).all();

  const examPerformance = db.prepare(`
    SELECT sub.code, sub.name,
           ROUND(AVG(er.total_marks), 1) AS avg_marks,
           ROUND(100.0 * SUM(CASE WHEN er.is_pass = 1 THEN 1 ELSE 0 END) / NULLIF(COUNT(*),0), 1) AS pass_pct
    FROM exam_results er JOIN subjects sub ON sub.id = er.subject_id
    GROUP BY sub.id
  `).all();

  const librarySummary = {
    total_titles: db.prepare('SELECT COUNT(*) AS c FROM library_books WHERE is_active = 1').get().c,
    total_copies: db.prepare('SELECT COALESCE(SUM(total_copies),0) AS c FROM library_books WHERE is_active = 1').get().c,
    available_copies: db.prepare('SELECT COALESCE(SUM(available_copies),0) AS c FROM library_books WHERE is_active = 1').get().c,
    issued_now: db.prepare("SELECT COUNT(*) AS c FROM library_transactions WHERE status IN ('issued','overdue')").get().c
  };

  const shortageCount = db.prepare(`
    SELECT COUNT(*) AS c FROM (
      SELECT student_id FROM attendance_records
      GROUP BY student_id
      HAVING (100.0 * SUM(CASE WHEN status IN ('present','od','excused') THEN 1 ELSE 0 END) / COUNT(*)) < ?
    )
  `).get(threshold).c;

  res.json({
    department_overview: departmentOverview,
    attendance_by_dept: attendanceByDept,
    complaints_by_category: complaintsByCategory,
    placements_by_status: placementsByStatus,
    exam_performance: examPerformance,
    library_summary: librarySummary,
    shortage_count: shortageCount,
    threshold
  });
});

router.get('/reports/export/comprehensive', requireAuth, async (_req, res) => {
  const wb = new ExcelJS.Workbook();
  const wsDept = wb.addWorksheet('Departments');
  wsDept.columns = [
    { header: 'Code', key: 'code', width: 12 }, { header: 'Department', key: 'name', width: 32 },
    { header: 'Students', key: 'students', width: 12 }, { header: 'Faculty', key: 'faculty', width: 12 }
  ];
  db.prepare(`
    SELECT d.code, d.name,
           (SELECT COUNT(*) FROM students s WHERE s.department_id = d.id AND s.status = 'active') AS students,
           (SELECT COUNT(*) FROM faculty f WHERE f.department_id = d.id AND f.status = 'active') AS faculty
    FROM departments d
  `).all().forEach(r => wsDept.addRow(r));

  const wsAtt = wb.addWorksheet('StudentAttendance');
  wsAtt.columns = [
    { header: 'Reg No', key: 'register_number', width: 15 }, { header: 'Name', key: 'full_name', width: 24 },
    { header: 'Dept', key: 'code', width: 10 }, { header: 'Total', key: 'total', width: 10 },
    { header: 'Present', key: 'present', width: 10 }, { header: 'Pct', key: 'pct', width: 10 }
  ];
  db.prepare(`
    SELECT s.register_number, u.full_name, d.code, COUNT(*) AS total,
           SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) AS present,
           ROUND(100.0 * SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) / COUNT(*), 1) AS pct
    FROM attendance_records ar JOIN students s ON s.id = ar.student_id
    JOIN users u ON u.id = s.user_id JOIN departments d ON d.id = s.department_id
    GROUP BY s.id
  `).all().forEach(r => wsAtt.addRow(r));

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="smart_campus_report.xlsx"');
  await wb.xlsx.write(res);
  res.end();
});

// ================= SETTINGS & ADMIN =================
router.get('/settings', requireAuth, requireRoles(...ADMIN_ROLES), (_req, res) => {
  const settings = db.prepare('SELECT * FROM academic_settings ORDER BY category, key').all();
  const departments = db.prepare(`
    SELECT d.*, u.full_name AS hod_name,
           (SELECT COUNT(*) FROM students s WHERE s.department_id = d.id) AS student_count,
           (SELECT COUNT(*) FROM faculty f WHERE f.department_id = d.id) AS faculty_count
    FROM departments d LEFT JOIN users u ON u.id = d.hod_user_id ORDER BY d.code
  `).all();
  const users = db.prepare(`
    SELECT u.id, u.username, u.email, u.full_name, u.role_code, u.is_active, u.last_login_at, r.name AS role_name, d.code AS dept_code
    FROM users u JOIN roles r ON r.code = u.role_code LEFT JOIN departments d ON d.id = u.department_id
    ORDER BY u.id DESC LIMIT 200
  `).all();
  const auditLogs = db.prepare(`
    SELECT al.*, u.full_name, u.username FROM audit_logs al LEFT JOIN users u ON u.id = al.user_id ORDER BY al.id DESC LIMIT 100
  `).all();
  const emailLogs = db.prepare('SELECT * FROM email_logs ORDER BY id DESC LIMIT 50').all();
  const timeSlots = db.prepare('SELECT * FROM time_slots ORDER BY hour_number').all();

  res.json({
    settings,
    departments,
    users,
    audit_logs: auditLogs,
    email_logs: emailLogs,
    time_slots: timeSlots,
    email_mode: process.env.SMTP_HOST ? 'smtp' : 'test'
  });
});

router.put('/settings', requireAuth, requireRoles(...ADMIN_ROLES), (req, res) => {
  const updates = req.body.settings || req.body;
  const superAdminOnlyKeys = ['show_demo_access', 'show_demo_passwords'];
  if (Object.keys(updates).some(k => superAdminOnlyKeys.includes(k)) && req.user.role_code !== ROLES.SUPER_ADMIN) {
    return res.status(403).json({ error: 'Only the Super Admin can change login page demo access or password visibility settings.' });
  }
  const stmt = db.prepare(`
    INSERT INTO academic_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `);
  db.transaction(() => {
    for (const [k, v] of Object.entries(updates)) {
      stmt.run(k, String(v));
    }
  })();
  logAudit({ userId: req.user.id, action: 'SETTINGS_UPDATED', module: 'settings', details: updates, ip: req.ip });
  res.json({ message: 'System settings saved.' });
});

router.post('/departments', requireAuth, requireRoles(ROLES.SUPER_ADMIN), (req, res) => {
  const { code, name, building } = req.body;
  if (!code || !name) return res.status(400).json({ error: 'Department code and name are required.' });
  try {
    const info = db.prepare('INSERT INTO departments (code, name, building) VALUES (?, ?, ?)').run(code.trim().toUpperCase(), name.trim(), building || null);
    res.status(201).json({ message: 'Department created.', id: info.lastInsertRowid });
  } catch {
    res.status(409).json({ error: 'Department code already exists.' });
  }
});

// Assign / change department HOD (Principal or Super Admin)
router.patch('/departments/:id/hod', requireAuth, requireRoles(...ADMIN_ROLES), (req, res) => {
  const deptId = Number(req.params.id);
  const { faculty_id } = req.body;
  const dept = db.prepare('SELECT * FROM departments WHERE id = ?').get(deptId);
  if (!dept) return res.status(404).json({ error: 'Department not found.' });
  if (!faculty_id) return res.status(400).json({ error: 'Please select a faculty member.' });

  const fac = db.prepare('SELECT f.*, u.full_name, u.id AS uid FROM faculty f JOIN users u ON u.id = f.user_id WHERE f.id = ?').get(Number(faculty_id));
  if (!fac) return res.status(404).json({ error: 'Faculty member not found.' });

  db.transaction(() => {
    // Demote previous HOD of this department back to faculty if different
    if (dept.hod_user_id && dept.hod_user_id !== fac.uid) {
      db.prepare("UPDATE users SET role_code = 'faculty', updated_at = datetime('now') WHERE id = ? AND role_code = 'hod'").run(dept.hod_user_id);
      db.prepare("UPDATE faculty SET designation = 'Professor', updated_at = datetime('now') WHERE user_id = ? AND designation = 'Professor & HOD'").run(dept.hod_user_id);
    }
    db.prepare("UPDATE users SET role_code = 'hod', department_id = ?, updated_at = datetime('now') WHERE id = ?").run(deptId, fac.uid);
    db.prepare("UPDATE faculty SET department_id = ?, designation = 'Professor & HOD', updated_at = datetime('now') WHERE id = ?").run(deptId, fac.id);
    db.prepare('UPDATE departments SET hod_user_id = ? WHERE id = ?').run(fac.uid, deptId);
  })();

  logAudit({ userId: req.user.id, action: 'DEPARTMENT_HOD_ASSIGNED', module: 'settings', entityType: 'department', entityId: deptId, details: { hod: fac.employee_id, name: fac.full_name }, ip: req.ip });
  res.json({ message: `${fac.full_name} (${fac.employee_id}) assigned as HOD of ${dept.code}.` });
});

module.exports = router;
