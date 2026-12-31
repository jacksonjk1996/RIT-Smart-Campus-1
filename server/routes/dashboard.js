const express = require('express');
const { db } = require('../db/database');
const { requireAuth, ROLES } = require('../middleware/auth');
const { getLiveClassroomStatuses } = require('../services/classroomStatus');
const { todayStr, getSetting } = require('../utils/helpers');

const router = express.Router();

router.get('/stats', requireAuth, (req, res) => {
  const today = todayStr();
  const threshold = Number(getSetting('attendance_shortage_threshold', 75));

  const totalStudents = db.prepare("SELECT COUNT(*) AS c FROM students WHERE status = 'active'").get().c;
  const totalFaculty = db.prepare("SELECT COUNT(*) AS c FROM faculty WHERE status = 'active'").get().c;
  const totalDepartments = db.prepare('SELECT COUNT(*) AS c FROM departments').get().c;
  const totalClassrooms = db.prepare('SELECT COUNT(*) AS c FROM classrooms WHERE is_active = 1').get().c;
  const activeSessions = db.prepare("SELECT COUNT(*) AS c FROM attendance_sessions WHERE status = 'active'").get().c;
  const pendingComplaints = db.prepare("SELECT COUNT(*) AS c FROM complaints WHERE status NOT IN ('Resolved','Closed','Rejected')").get().c;
  const upcomingEvents = db.prepare("SELECT COUNT(*) AS c FROM events WHERE status IN ('approved','ongoing') AND event_date >= ?").get(today).c;
  const openDrives = db.prepare("SELECT COUNT(*) AS c FROM placement_drives WHERE status = 'open'").get().c;
  const activeBuses = db.prepare("SELECT COUNT(*) AS c FROM buses WHERE status = 'active'").get().c;
  const activeVisitors = db.prepare("SELECT COUNT(*) AS c FROM visitors WHERE status = 'checked_in'").get().c;
  const overdueBooks = db.prepare("SELECT COUNT(*) AS c FROM library_transactions WHERE status IN ('issued','overdue') AND due_date < ?").get(today).c;
  const unreadNotifications = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0').get(req.user.id).c;
  const pendingBookings = db.prepare("SELECT COUNT(*) AS c FROM classroom_bookings WHERE status = 'pending'").get().c;

  // Overall attendance stats from real records
  const attOverall = db.prepare(`
    SELECT COUNT(*) AS total,
           SUM(CASE WHEN status IN ('present','od','excused') THEN 1 ELSE 0 END) AS present
    FROM attendance_records
  `).get();
  const attendancePct = attOverall.total > 0 ? Math.round((attOverall.present / attOverall.total) * 1000) / 10 : 0;

  // Shortage count
  const shortageRows = db.prepare(`
    SELECT student_id,
           ROUND(100.0 * SUM(CASE WHEN status IN ('present','od','excused') THEN 1 ELSE 0 END) / COUNT(*), 1) AS pct
    FROM attendance_records
    GROUP BY student_id
    HAVING pct < ?
  `).all(threshold);

  // Attendance trend (last 7 active session dates)
  const attendanceTrend = db.prepare(`
    SELECT session_date,
           ROUND(100.0 * SUM(CASE WHEN status IN ('present','od','excused') THEN 1 ELSE 0 END) / COUNT(*), 1) AS pct,
           COUNT(*) AS total
    FROM attendance_records
    GROUP BY session_date
    ORDER BY session_date DESC
    LIMIT 7
  `).all().reverse();

  // Department student distribution
  const deptDistribution = db.prepare(`
    SELECT d.code, d.name, COUNT(s.id) AS student_count
    FROM departments d
    LEFT JOIN students s ON s.department_id = d.id AND s.status = 'active'
    GROUP BY d.id
    ORDER BY d.code
  `).all();

  // Complaint status breakdown
  const complaintBreakdown = db.prepare(`
    SELECT status, COUNT(*) AS count FROM complaints GROUP BY status
  `).all();

  // Live classroom snapshot
  const classroomSummary = getLiveClassroomStatuses().summary;

  // Role-specific personal summary
  let personal = {};
  if (req.user.role_code === ROLES.STUDENT && req.user.student) {
    const sid = req.user.student.id;
    const myAtt = db.prepare(`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN status IN ('present','od','excused') THEN 1 ELSE 0 END) AS present
      FROM attendance_records WHERE student_id = ?
    `).get(sid);
    const mySubjectsAtt = db.prepare(`
      SELECT sub.code, sub.name, COUNT(*) AS total,
             SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) AS present,
             ROUND(100.0 * SUM(CASE WHEN ar.status IN ('present','od','excused') THEN 1 ELSE 0 END) / COUNT(*), 1) AS pct
      FROM attendance_records ar
      JOIN subjects sub ON sub.id = ar.subject_id
      WHERE ar.student_id = ?
      GROUP BY sub.id
    `).all(sid);
    const myBooks = db.prepare("SELECT COUNT(*) AS c FROM library_transactions WHERE student_id = ? AND status IN ('issued','overdue')").get(sid).c;
    const myApps = db.prepare('SELECT COUNT(*) AS c FROM placement_applications WHERE student_id = ?').get(sid).c;
    const myComplaints = db.prepare("SELECT COUNT(*) AS c FROM complaints WHERE submitted_by = ? AND status NOT IN ('Closed','Rejected')").get(req.user.id).c;
    const myBus = db.prepare(`
      SELECT b.bus_number, b.route_name, bs.stop_name, bs.scheduled_time
      FROM bus_allocations ba
      JOIN buses b ON b.id = ba.bus_id
      LEFT JOIN bus_stops bs ON bs.id = ba.stop_id
      WHERE ba.student_id = ? LIMIT 1
    `).get(sid);
    personal = {
      attendance_pct: myAtt.total > 0 ? Math.round((myAtt.present / myAtt.total) * 1000) / 10 : 0,
      classes_attended: myAtt.present || 0,
      classes_total: myAtt.total || 0,
      subject_attendance: mySubjectsAtt,
      borrowed_books: myBooks,
      placement_applications: myApps,
      open_complaints: myComplaints,
      bus_allocation: myBus || null
    };
  } else if ([ROLES.FACULTY, ROLES.HOD].includes(req.user.role_code) && req.user.faculty) {
    const fid = req.user.faculty.id;
    const mySubjects = db.prepare('SELECT COUNT(*) AS c FROM subject_allocations WHERE faculty_id = ?').get(fid).c;
    const myActiveSessions = db.prepare("SELECT COUNT(*) AS c FROM attendance_sessions WHERE faculty_id = ? AND status = 'active'").get(fid).c;
    const myPendingRequests = db.prepare(`
      SELECT COUNT(*) AS c FROM attendance_requests ar
      JOIN attendance_sessions s ON s.id = ar.session_id
      WHERE s.faculty_id = ? AND ar.status = 'pending' AND s.status = 'active'
    `).get(fid).c;
    const myLeaves = db.prepare("SELECT COUNT(*) AS c FROM faculty_leaves WHERE faculty_id = ? AND status = 'pending'").get(fid).c;
    personal = {
      allocated_subjects: mySubjects,
      active_sessions: myActiveSessions,
      pending_attendance_requests: myPendingRequests,
      pending_leaves: myLeaves
    };
  }

  // Recent announcements/activity from audit logs or events
  const recentEvents = db.prepare(`
    SELECT id, title, category, event_date, start_time, venue_text, status
    FROM events WHERE status IN ('approved','ongoing','pending_approval')
    ORDER BY event_date ASC LIMIT 5
  `).all();

  const recentAudit = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD].includes(req.user.role_code)
    ? db.prepare(`
        SELECT al.action, al.module, al.entity_type, al.created_at, u.full_name
        FROM audit_logs al
        LEFT JOIN users u ON u.id = al.user_id
        ORDER BY al.id DESC LIMIT 8
      `).all()
    : [];

  res.json({
    demo_mode: getSetting('demo_data_loaded', 'false') === 'true',
    kpis: {
      total_students: totalStudents,
      total_faculty: totalFaculty,
      total_departments: totalDepartments,
      total_classrooms: totalClassrooms,
      active_sessions: activeSessions,
      attendance_pct: attendancePct,
      shortage_students: shortageRows.length,
      pending_complaints: pendingComplaints,
      upcoming_events: upcomingEvents,
      open_drives: openDrives,
      active_buses: activeBuses,
      active_visitors: activeVisitors,
      overdue_books: overdueBooks,
      unread_notifications: unreadNotifications,
      pending_bookings: pendingBookings
    },
    charts: {
      attendance_trend: attendanceTrend,
      dept_distribution: deptDistribution,
      complaint_breakdown: complaintBreakdown,
      classroom_summary: classroomSummary
    },
    personal,
    recent_events: recentEvents,
    recent_audit: recentAudit
  });
});

// Shared lookup data for dropdowns across all pages
router.get('/lookups', requireAuth, (_req, res) => {
  res.json({
    departments: db.prepare('SELECT id, code, name, building FROM departments ORDER BY name').all(),
    sections: db.prepare(`
      SELECT sec.*, d.code AS dept_code, d.name AS dept_name
      FROM sections sec
      JOIN departments d ON d.id = sec.department_id
      ORDER BY d.code, sec.year, sec.section_name
    `).all(),
    subjects: db.prepare(`
      SELECT s.*, d.code AS dept_code
      FROM subjects s
      JOIN departments d ON d.id = s.department_id
      WHERE s.is_active = 1
      ORDER BY d.code, s.semester, s.code
    `).all(),
    classrooms: db.prepare(`
      SELECT c.id, c.room_number, c.building, c.floor, c.room_type, c.capacity,
             c.has_projector, c.has_smart_board, c.has_ac, c.has_computers,
             c.maintenance_status, d.code AS dept_code, c.department_id
      FROM classrooms c
      LEFT JOIN departments d ON d.id = c.department_id
      WHERE c.is_active = 1
      ORDER BY c.building, c.floor, c.room_number
    `).all(),
    faculty: db.prepare(`
      SELECT f.id, f.user_id, f.employee_id, f.department_id, f.designation,
             u.full_name, u.email, d.code AS dept_code
      FROM faculty f
      JOIN users u ON u.id = f.user_id
      JOIN departments d ON d.id = f.department_id
      WHERE f.status = 'active'
      ORDER BY u.full_name
    `).all(),
    time_slots: db.prepare('SELECT * FROM time_slots ORDER BY hour_number').all(),
    roles: db.prepare('SELECT * FROM roles ORDER BY name').all(),
    current_academic_year: getSetting('current_academic_year', '2026-2027')
  });
});

// Global search across real DB records (respects role)
router.get('/search', requireAuth, (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ results: [] });
  const like = `%${q}%`;
  const results = [];

  if ([ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY, ROLES.PLACEMENT_OFFICER, ROLES.EXAM_ADMIN].includes(req.user.role_code)) {
    const students = db.prepare(`
      SELECT s.id, s.register_number, u.full_name, d.code AS dept_code
      FROM students s
      JOIN users u ON u.id = s.user_id
      JOIN departments d ON d.id = s.department_id
      WHERE s.register_number LIKE ? OR u.full_name LIKE ? OR u.email LIKE ?
      LIMIT 5
    `).all(like, like, like);
    for (const st of students) {
      results.push({ type: 'Student', title: `${st.full_name} (${st.register_number})`, subtitle: st.dept_code, hash: '#students', id: st.id });
    }
  }

  const faculty = db.prepare(`
    SELECT f.id, f.employee_id, u.full_name, d.code AS dept_code
    FROM faculty f JOIN users u ON u.id = f.user_id JOIN departments d ON d.id = f.department_id
    WHERE f.employee_id LIKE ? OR u.full_name LIKE ?
    LIMIT 4
  `).all(like, like);
  for (const f of faculty) {
    results.push({ type: 'Faculty', title: `${f.full_name} (${f.employee_id})`, subtitle: f.dept_code, hash: '#faculty', id: f.id });
  }

  const rooms = db.prepare('SELECT id, room_number, building, room_type FROM classrooms WHERE room_number LIKE ? OR building LIKE ? LIMIT 4').all(like, like);
  for (const r of rooms) {
    results.push({ type: 'Classroom', title: r.room_number, subtitle: `${r.building} • ${r.room_type}`, hash: '#monitoring', id: r.id });
  }

  const books = db.prepare('SELECT id, title, author, accession_no FROM library_books WHERE title LIKE ? OR author LIKE ? OR accession_no LIKE ? LIMIT 4').all(like, like, like);
  for (const b of books) {
    results.push({ type: 'Book', title: b.title, subtitle: `${b.author} (${b.accession_no})`, hash: '#library', id: b.id });
  }

  const events = db.prepare('SELECT id, title, event_date FROM events WHERE title LIKE ? LIMIT 3').all(like);
  for (const e of events) {
    results.push({ type: 'Event', title: e.title, subtitle: e.event_date, hash: '#events', id: e.id });
  }

  res.json({ results });
});

module.exports = router;
