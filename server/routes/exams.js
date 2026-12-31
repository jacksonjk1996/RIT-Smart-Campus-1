const express = require('express');
const PDFDocument = require('pdfkit');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { computeGrade, notifyUsers, logAudit, getSetting } = require('../utils/helpers');

const router = express.Router();
const EXAM_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.EXAM_ADMIN, ROLES.HOD];
const MARKS_ROLES = [...EXAM_ROLES, ROLES.FACULTY];

// List exams & schedules
router.get('/', requireAuth, (req, res) => {
  const exams = db.prepare(`
    SELECT e.*, d.code AS dept_code,
           (SELECT COUNT(*) FROM exam_schedules es WHERE es.exam_id = e.id) AS schedule_count,
           (SELECT COUNT(*) FROM exam_results er WHERE er.exam_id = e.id) AS results_count
    FROM exams e LEFT JOIN departments d ON d.id = e.department_id
    ORDER BY e.start_date DESC, e.id DESC
  `).all();

  const schedules = db.prepare(`
    SELECT es.*, e.name AS exam_name, sub.code AS subject_code, sub.name AS subject_name,
           (SELECT COUNT(*) FROM exam_seating s WHERE s.exam_schedule_id = es.id) AS seated_count
    FROM exam_schedules es
    JOIN exams e ON e.id = es.exam_id
    JOIN subjects sub ON sub.id = es.subject_id
    ORDER BY es.exam_date ASC, es.start_time ASC
  `).all();

  const seating = db.prepare(`
    SELECT s.*, c.room_number, st.register_number, u.full_name AS student_name,
           fu.full_name AS invigilator_name, sub.code AS subject_code
    FROM exam_seating s
    JOIN exam_schedules es ON es.id = s.exam_schedule_id
    JOIN subjects sub ON sub.id = es.subject_id
    JOIN classrooms c ON c.id = s.classroom_id
    JOIN students st ON st.id = s.student_id
    JOIN users u ON u.id = st.user_id
    LEFT JOIN faculty f ON f.id = s.invigilator_faculty_id
    LEFT JOIN users fu ON fu.id = f.user_id
    ORDER BY c.room_number, s.seat_number
    LIMIT 200
  `).all();

  // Arrears summary
  const arrears = db.prepare(`
    SELECT er.*, st.register_number, u.full_name AS student_name, d.code AS dept_code,
           sub.code AS subject_code, sub.name AS subject_name, e.name AS exam_name
    FROM exam_results er
    JOIN students st ON st.id = er.student_id
    JOIN users u ON u.id = st.user_id
    JOIN departments d ON d.id = st.department_id
    JOIN subjects sub ON sub.id = er.subject_id
    JOIN exams e ON e.id = er.exam_id
    WHERE er.is_arrear = 1
    ORDER BY st.register_number
  `).all();

  // Subject-wise analytics
  const analytics = db.prepare(`
    SELECT sub.code AS subject_code, sub.name AS subject_name, e.name AS exam_name,
           COUNT(*) AS appeared,
           SUM(CASE WHEN er.is_pass = 1 THEN 1 ELSE 0 END) AS passed,
           ROUND(100.0 * SUM(CASE WHEN er.is_pass = 1 THEN 1 ELSE 0 END) / COUNT(*), 1) AS pass_pct,
           ROUND(AVG(er.total_marks), 1) AS avg_marks
    FROM exam_results er
    JOIN subjects sub ON sub.id = er.subject_id
    JOIN exams e ON e.id = er.exam_id
    GROUP BY er.exam_id, er.subject_id
  `).all();

  res.json({ exams, schedules, seating, arrears, analytics });
});

// Create exam
router.post('/', requireAuth, requireRoles(...EXAM_ROLES), (req, res) => {
  const b = req.body;
  if (!b.name || !b.exam_type || !b.semester || !b.start_date || !b.end_date) {
    return res.status(400).json({ error: 'All exam details are required.' });
  }
  const info = db.prepare(`
    INSERT INTO exams (name, exam_type, academic_year, semester, department_id, start_date, end_date, status, published, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled', 0, ?)
  `).run(b.name, b.exam_type, b.academic_year || '2026-2027', Number(b.semester), b.department_id ? Number(b.department_id) : null, b.start_date, b.end_date, req.user.id);
  logAudit({ userId: req.user.id, action: 'EXAM_CREATED', module: 'exams', entityType: 'exam', entityId: info.lastInsertRowid, ip: req.ip });
  res.status(201).json({ message: 'Examination created.', id: info.lastInsertRowid });
});

// Add exam schedule
router.post('/:id/schedules', requireAuth, requireRoles(...EXAM_ROLES), (req, res) => {
  const { subject_id, exam_date, start_time, end_time, max_marks = 100, pass_marks = 50 } = req.body;
  if (!subject_id || !exam_date || !start_time || !end_time) {
    return res.status(400).json({ error: 'Subject, date, and time are required.' });
  }
  try {
    const info = db.prepare(`
      INSERT INTO exam_schedules (exam_id, subject_id, exam_date, start_time, end_time, max_marks, pass_marks)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(Number(req.params.id), Number(subject_id), exam_date, start_time, end_time, Number(max_marks), Number(pass_marks));
    res.status(201).json({ message: 'Exam schedule added.', id: info.lastInsertRowid });
  } catch (err) {
    res.status(409).json({ error: 'This subject is already scheduled for this exam.' });
  }
});

// Automatic seating arrangement algorithm (configurable students per hall)
router.post('/schedules/:scheduleId/auto-seat', requireAuth, requireRoles(...EXAM_ROLES), (req, res) => {
  const scheduleId = Number(req.params.scheduleId);
  const perHall = Math.max(10, Math.min(100, Number(req.body.students_per_hall) || Number(getSetting('exam_students_per_room', 30))));
  const sched = db.prepare('SELECT es.*, e.semester, e.department_id FROM exam_schedules es JOIN exams e ON e.id = es.exam_id WHERE es.id = ?').get(scheduleId);
  if (!sched) return res.status(404).json({ error: 'Exam schedule not found.' });

  // Enrolled students or department/semester students
  let students = db.prepare(`
    SELECT DISTINCT s.id, s.register_number
    FROM students s
    LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.subject_id = ?
    WHERE s.status = 'active' AND (se.id IS NOT NULL OR s.semester = ?)
    ORDER BY s.register_number
  `).all(sched.subject_id, sched.semester);

  if (students.length === 0) return res.status(400).json({ error: 'No eligible students found for seating.' });

  const halls = db.prepare("SELECT * FROM classrooms WHERE is_active = 1 AND maintenance_status = 'operational' AND room_type IN ('classroom','seminar_hall') ORDER BY capacity DESC, room_number").all();
  const invigilators = db.prepare("SELECT id FROM faculty WHERE status = 'active' ORDER BY id").all();

  let assigned = 0;
  db.transaction(() => {
    db.prepare('DELETE FROM exam_seating WHERE exam_schedule_id = ?').run(scheduleId);
    const ins = db.prepare('INSERT INTO exam_seating (exam_schedule_id, classroom_id, student_id, seat_number, invigilator_faculty_id) VALUES (?, ?, ?, ?, ?)');
    let hallIdx = 0;
    let seatInHall = 0;
    for (const st of students) {
      if (hallIdx >= halls.length) break;
      const hall = halls[hallIdx];
      const maxInHall = Math.min(perHall, hall.capacity);
      if (seatInHall >= maxInHall) {
        hallIdx++;
        seatInHall = 0;
        if (hallIdx >= halls.length) break;
      }
      seatInHall++;
      const currentHall = halls[hallIdx];
      const invig = invigilators.length > 0 ? invigilators[hallIdx % invigilators.length].id : null;
      ins.run(scheduleId, currentHall.id, st.id, `S${String(seatInHall).padStart(2, '0')}`, invig);
      assigned++;
    }
  })();

  logAudit({ userId: req.user.id, action: 'EXAM_SEATING_GENERATED', module: 'exams', entityType: 'exam_schedule', entityId: scheduleId, details: { assigned, perHall }, ip: req.ip });
  res.json({ message: `Seated ${assigned} student(s) across halls (max ${perHall}/hall).`, assigned });
});

// Enter/update marks
router.post('/results', requireAuth, requireRoles(...MARKS_ROLES), (req, res) => {
  const { exam_id, subject_id, student_id, internal_marks = 0, external_marks = 0, max_marks = 100, remarks } = req.body;
  if (!exam_id || !subject_id || !student_id) {
    return res.status(400).json({ error: 'Exam, subject, and student are required.' });
  }
  const total = Number(internal_marks) + Number(external_marks);
  const pct = (total / Number(max_marks)) * 100;
  const { grade, pass } = computeGrade(pct);

  db.prepare(`
    INSERT INTO exam_results (exam_id, subject_id, student_id, internal_marks, external_marks, total_marks, max_marks, grade, is_pass, is_arrear, remarks, entered_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(exam_id, subject_id, student_id) DO UPDATE SET
      internal_marks=excluded.internal_marks, external_marks=excluded.external_marks, total_marks=excluded.total_marks,
      max_marks=excluded.max_marks, grade=excluded.grade, is_pass=excluded.is_pass, is_arrear=excluded.is_arrear,
      remarks=excluded.remarks, entered_by=excluded.entered_by, updated_at=datetime('now')
  `).run(Number(exam_id), Number(subject_id), Number(student_id), Number(internal_marks), Number(external_marks), total, Number(max_marks), grade, pass, pass ? 0 : 1, remarks || null, req.user.id);

  // Sync student arrears count
  const arrearCount = db.prepare('SELECT COUNT(*) AS c FROM exam_results WHERE student_id = ? AND is_arrear = 1').get(Number(student_id)).c;
  db.prepare('UPDATE students SET arrears_count = ? WHERE id = ?').run(arrearCount, Number(student_id));

  res.status(201).json({ message: 'Marks saved.', total_marks: total, grade, is_pass: Boolean(pass) });
});

// Get results (student sees only published own results)
router.get('/results/list', requireAuth, (req, res) => {
  const { exam_id, subject_id } = req.query;
  let where = ' WHERE 1=1';
  const params = [];
  if (req.user.role_code === ROLES.STUDENT && req.user.student) {
    where += ' AND er.student_id = ? AND e.published = 1';
    params.push(req.user.student.id);
  }
  if (exam_id) { where += ' AND er.exam_id = ?'; params.push(Number(exam_id)); }
  if (subject_id) { where += ' AND er.subject_id = ?'; params.push(Number(subject_id)); }

  const results = db.prepare(`
    SELECT er.*, e.name AS exam_name, e.published, sub.code AS subject_code, sub.name AS subject_name,
           st.register_number, u.full_name AS student_name, d.code AS dept_code
    FROM exam_results er
    JOIN exams e ON e.id = er.exam_id
    JOIN subjects sub ON sub.id = er.subject_id
    JOIN students st ON st.id = er.student_id
    JOIN users u ON u.id = st.user_id
    JOIN departments d ON d.id = st.department_id
    ${where}
    ORDER BY e.id DESC, st.register_number, sub.code
  `).all(...params);
  res.json({ results });
});

// Publish results
router.patch('/:id/publish', requireAuth, requireRoles(...EXAM_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(id);
  if (!exam) return res.status(404).json({ error: 'Exam not found.' });
  db.prepare("UPDATE exams SET published = 1, status = 'published' WHERE id = ?").run(id);

  const studentUsers = db.prepare(`
    SELECT DISTINCT s.user_id FROM exam_results er JOIN students s ON s.id = er.student_id WHERE er.exam_id = ?
  `).all(id).map(r => r.user_id);
  notifyUsers(studentUsers, {
    title: 'Exam Results Published',
    message: `Results for "${exam.name}" are now available in Examination Management.`,
    type: 'info', module: 'exams', linkHash: '#exams'
  });

  logAudit({ userId: req.user.id, action: 'EXAM_RESULTS_PUBLISHED', module: 'exams', entityType: 'exam', entityId: id, ip: req.ip });
  res.json({ message: 'Exam results published and students notified.' });
});

// Generate PDF Hall Ticket
router.get('/:id/hall-ticket', requireAuth, (req, res) => {
  const examId = Number(req.params.id);
  const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId);
  if (!exam) return res.status(404).json({ error: 'Exam not found.' });

  let student = null;
  if (req.user.role_code === ROLES.STUDENT && req.user.student) {
    student = db.prepare(`
      SELECT s.*, u.full_name, d.name AS dept_name FROM students s JOIN users u ON u.id = s.user_id JOIN departments d ON d.id = s.department_id WHERE s.id = ?
    `).get(req.user.student.id);
  } else if (req.query.student_id) {
    student = db.prepare(`
      SELECT s.*, u.full_name, d.name AS dept_name FROM students s JOIN users u ON u.id = s.user_id JOIN departments d ON d.id = s.department_id WHERE s.id = ?
    `).get(Number(req.query.student_id));
  }
  if (!student) return res.status(404).json({ error: 'Student not found for hall ticket.' });

  const schedules = db.prepare(`
    SELECT es.*, sub.code AS subject_code, sub.name AS subject_name, c.room_number, seat.seat_number
    FROM exam_schedules es
    JOIN subjects sub ON sub.id = es.subject_id
    LEFT JOIN exam_seating seat ON seat.exam_schedule_id = es.id AND seat.student_id = ?
    LEFT JOIN classrooms c ON c.id = seat.classroom_id
    WHERE es.exam_id = ?
    ORDER BY es.exam_date, es.start_time
  `).all(student.id, examId);

  const doc = new PDFDocument({ margin: 45 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="hall_ticket_${student.register_number}.pdf"`);
  doc.pipe(res);

  doc.rect(0, 0, doc.page.width, 75).fill('#14213D');
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(18).text('EXAMINATION HALL TICKET', 45, 22);
  doc.font('Helvetica').fontSize(10).fillColor('#CBD5E1').text(exam.name + '  |  Academic Year: ' + exam.academic_year, 45, 48);

  doc.fillColor('#14213D').font('Helvetica-Bold').fontSize(12).text(`${student.full_name} (${student.register_number})`, 45, 95);
  doc.font('Helvetica').fontSize(10).fillColor('#475569').text(`${student.dept_name}  •  Year ${student.year} / Semester ${student.semester}`, 45, 114);

  let y = 150;
  doc.fillColor('#14213D').font('Helvetica-Bold').fontSize(10);
  doc.text('Date', 45, y);
  doc.text('Time', 120, y);
  doc.text('Subject', 210, y);
  doc.text('Hall / Seat', 450, y);
  y += 16;
  doc.moveTo(45, y - 2).lineTo(550, y - 2).stroke('#2563EB');

  doc.font('Helvetica').fontSize(9.5).fillColor('#1E293B');
  for (const s of schedules) {
    doc.text(s.exam_date, 45, y);
    doc.text(`${s.start_time}-${s.end_time}`, 120, y);
    doc.text(`${s.subject_code} - ${s.subject_name}`, 210, y, { width: 230 });
    doc.text(s.room_number ? `${s.room_number} / ${s.seat_number}` : 'TBA', 450, y);
    y += 22;
  }

  doc.fontSize(9).fillColor('#64748B').text('Instructions: Carry your Digital ID card. Arrive 15 minutes before exam start.', 45, 680);
  doc.text('Controller of Examinations', 400, 720);
  doc.end();
});

module.exports = router;
