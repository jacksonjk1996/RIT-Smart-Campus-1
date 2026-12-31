const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { logAudit, getSetting, notifyUsers } = require('../utils/helpers');
const { broadcastClassroomUpdate } = require('../services/classroomStatus');

const router = express.Router();
const ADMIN_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD];

function detectConflicts({ section_id, faculty_id, classroom_id, day_of_week, hour_number, exclude_id = null }) {
  const conflicts = [];
  const exClause = exclude_id ? ' AND t.id != ?' : '';
  const exParams = exclude_id ? [Number(exclude_id)] : [];

  const secConflict = db.prepare(`
    SELECT t.*, sub.code AS subject_code, sec.section_name
    FROM timetables t JOIN subjects sub ON sub.id = t.subject_id JOIN sections sec ON sec.id = t.section_id
    WHERE t.section_id = ? AND t.day_of_week = ? AND t.hour_number = ? ${exClause}
  `).get(Number(section_id), day_of_week, Number(hour_number), ...exParams);
  if (secConflict) {
    conflicts.push({ type: 'section', message: `Section ${secConflict.section_name} already has ${secConflict.subject_code} on ${day_of_week} Hour ${hour_number}.` });
  }

  const facConflict = db.prepare(`
    SELECT t.*, u.full_name AS faculty_name, sec.section_name, sub.code AS subject_code
    FROM timetables t JOIN faculty f ON f.id = t.faculty_id JOIN users u ON u.id = f.user_id
    JOIN sections sec ON sec.id = t.section_id JOIN subjects sub ON sub.id = t.subject_id
    WHERE t.faculty_id = ? AND t.day_of_week = ? AND t.hour_number = ? ${exClause}
  `).get(Number(faculty_id), day_of_week, Number(hour_number), ...exParams);
  if (facConflict) {
    conflicts.push({ type: 'faculty', message: `${facConflict.faculty_name} is already teaching ${facConflict.subject_code} to Sec ${facConflict.section_name} on ${day_of_week} Hour ${hour_number}.` });
  }

  const roomConflict = db.prepare(`
    SELECT t.*, c.room_number, sub.code AS subject_code, sec.section_name
    FROM timetables t JOIN classrooms c ON c.id = t.classroom_id JOIN subjects sub ON sub.id = t.subject_id JOIN sections sec ON sec.id = t.section_id
    WHERE t.classroom_id = ? AND t.day_of_week = ? AND t.hour_number = ? ${exClause}
  `).get(Number(classroom_id), day_of_week, Number(hour_number), ...exParams);
  if (roomConflict) {
    conflicts.push({ type: 'classroom', message: `Room ${roomConflict.room_number} is already booked for ${roomConflict.subject_code} (Sec ${roomConflict.section_name}) on ${day_of_week} Hour ${hour_number}.` });
  }

  return conflicts;
}

// Get timetable with filters (department, section, faculty, semester, student auto-filter)
router.get('/', requireAuth, (req, res) => {
  const { department_id, section_id, faculty_id, semester, status } = req.query;
  let where = ' WHERE 1=1';
  const params = [];

  if (department_id) { where += ' AND t.department_id = ?'; params.push(Number(department_id)); }
  if (section_id) { where += ' AND t.section_id = ?'; params.push(Number(section_id)); }
  if (faculty_id) { where += ' AND t.faculty_id = ?'; params.push(Number(faculty_id)); }
  if (semester) { where += ' AND t.semester = ?'; params.push(Number(semester)); }
  if (status) { where += ' AND t.status = ?'; params.push(status); }

  // Default students to their own section if no filter provided
  if (req.user.role_code === ROLES.STUDENT && !section_id && req.user.student?.section_id) {
    where += ' AND t.section_id = ?';
    params.push(req.user.student.section_id);
  }

  const entries = db.prepare(`
    SELECT t.*, sub.code AS subject_code, sub.name AS subject_name, sub.subject_type,
           u.full_name AS faculty_name, f.employee_id,
           sec.section_name, sec.year, d.code AS dept_code,
           c.room_number, c.room_type, ts.start_time, ts.end_time, ts.label AS slot_label
    FROM timetables t
    JOIN subjects sub ON sub.id = t.subject_id
    JOIN faculty f ON f.id = t.faculty_id
    JOIN users u ON u.id = f.user_id
    JOIN sections sec ON sec.id = t.section_id
    JOIN departments d ON d.id = t.department_id
    JOIN classrooms c ON c.id = t.classroom_id
    LEFT JOIN time_slots ts ON ts.hour_number = t.hour_number
    ${where}
    ORDER BY t.day_of_week, t.hour_number
  `).all(...params);

  const timeSlots = db.prepare('SELECT * FROM time_slots ORDER BY hour_number').all();
  const workingDays = getSetting('working_days', 'Monday,Tuesday,Wednesday,Thursday,Friday').split(',').map(s => s.trim());

  res.json({ entries, time_slots: timeSlots, working_days: workingDays });
});

// Add manual timetable entry with conflict checking
router.post('/', requireAuth, requireRoles(...ADMIN_ROLES), (req, res) => {
  const { section_id, day_of_week, hour_number, subject_id, faculty_id, classroom_id, status = 'published' } = req.body;
  if (!section_id || !day_of_week || !hour_number || !subject_id || !faculty_id || !classroom_id) {
    return res.status(400).json({ error: 'All timetable slot fields are required.' });
  }

  const sec = db.prepare('SELECT * FROM sections WHERE id = ?').get(Number(section_id));
  if (!sec) return res.status(404).json({ error: 'Section not found.' });

  const conflicts = detectConflicts({ section_id, faculty_id, classroom_id, day_of_week, hour_number });
  if (conflicts.length > 0) {
    return res.status(409).json({ error: conflicts[0].message, conflicts });
  }

  const info = db.prepare(`
    INSERT INTO timetables (department_id, section_id, academic_year, semester, day_of_week, hour_number, subject_id, faculty_id, classroom_id, status, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(sec.department_id, sec.id, sec.academic_year, sec.semester, day_of_week, Number(hour_number), Number(subject_id), Number(faculty_id), Number(classroom_id), status, req.user.id);

  logAudit({ userId: req.user.id, action: 'TIMETABLE_ENTRY_ADDED', module: 'timetable', entityType: 'timetable', entityId: info.lastInsertRowid, ip: req.ip });
  broadcastClassroomUpdate();
  res.status(201).json({ message: 'Timetable entry added.', id: info.lastInsertRowid });
});

// Update timetable entry with conflict check
router.put('/:id', requireAuth, requireRoles(...ADMIN_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM timetables WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Timetable entry not found.' });

  const next = {
    section_id: req.body.section_id || existing.section_id,
    day_of_week: req.body.day_of_week || existing.day_of_week,
    hour_number: req.body.hour_number || existing.hour_number,
    subject_id: req.body.subject_id || existing.subject_id,
    faculty_id: req.body.faculty_id || existing.faculty_id,
    classroom_id: req.body.classroom_id || existing.classroom_id,
    status: req.body.status || existing.status
  };

  const conflicts = detectConflicts({ ...next, exclude_id: id });
  if (conflicts.length > 0) {
    return res.status(409).json({ error: conflicts[0].message, conflicts });
  }

  db.prepare(`
    UPDATE timetables SET section_id=?, day_of_week=?, hour_number=?, subject_id=?, faculty_id=?, classroom_id=?, status=?, version=version+1, updated_at=datetime('now')
    WHERE id = ?
  `).run(Number(next.section_id), next.day_of_week, Number(next.hour_number), Number(next.subject_id), Number(next.faculty_id), Number(next.classroom_id), next.status, id);

  broadcastClassroomUpdate();
  res.json({ message: 'Timetable entry updated.' });
});

router.delete('/:id', requireAuth, requireRoles(...ADMIN_ROLES), (req, res) => {
  db.prepare('DELETE FROM timetables WHERE id = ?').run(Number(req.params.id));
  broadcastClassroomUpdate();
  res.json({ message: 'Timetable entry removed.' });
});

// Publish draft timetable entries for a section and notify students/faculty
router.post('/publish', requireAuth, requireRoles(...ADMIN_ROLES), (req, res) => {
  const { section_id } = req.body;
  const info = section_id
    ? db.prepare("UPDATE timetables SET status = 'published', updated_at = datetime('now') WHERE section_id = ?").run(Number(section_id))
    : db.prepare("UPDATE timetables SET status = 'published', updated_at = datetime('now') WHERE status = 'draft'").run();

  if (section_id) {
    const stuUsers = db.prepare("SELECT user_id FROM students WHERE section_id = ? AND status = 'active'").all(Number(section_id)).map(s => s.user_id);
    const facUsers = db.prepare('SELECT DISTINCT f.user_id FROM timetables t JOIN faculty f ON f.id = t.faculty_id WHERE t.section_id = ?').all(Number(section_id)).map(f => f.user_id);
    notifyUsers([...stuUsers, ...facUsers], {
      title: 'Timetable Published',
      message: 'An updated timetable has been published for your section. View it in Timetable Management.',
      type: 'info',
      module: 'timetable',
      linkHash: '#timetable'
    });
  }

  broadcastClassroomUpdate();
  logAudit({ userId: req.user.id, action: 'TIMETABLE_PUBLISHED', module: 'timetable', details: { section_id, updated: info.changes }, ip: req.ip });
  res.json({ message: `Published ${info.changes} timetable slot(s).` });
});

// Constraint-based Automated Timetable Generator
router.post('/generate', requireAuth, requireRoles(...ADMIN_ROLES), (req, res) => {
  const { section_id, clear_existing = true, publish_immediately = false } = req.body;
  if (!section_id) return res.status(400).json({ error: 'Section is required to generate a timetable.' });

  const section = db.prepare('SELECT * FROM sections WHERE id = ?').get(Number(section_id));
  if (!section) return res.status(404).json({ error: 'Section not found.' });

  const allocations = db.prepare(`
    SELECT sa.*, sub.code AS subject_code, sub.name AS subject_name, sub.weekly_hours, sub.requires_lab, sub.subject_type,
           f.max_weekly_hours, u.full_name AS faculty_name
    FROM subject_allocations sa
    JOIN subjects sub ON sub.id = sa.subject_id
    JOIN faculty f ON f.id = sa.faculty_id
    JOIN users u ON u.id = f.user_id
    WHERE sa.section_id = ?
    ORDER BY sub.requires_lab DESC, sub.weekly_hours DESC
  `).all(section.id);

  if (allocations.length === 0) {
    return res.status(400).json({ error: 'No subjects allocated to this section yet. Allocate faculty & subjects first.' });
  }

  const workingDays = getSetting('working_days', 'Monday,Tuesday,Wednesday,Thursday,Friday').split(',').map(s => s.trim());
  const teachingSlots = db.prepare('SELECT hour_number FROM time_slots WHERE is_break = 0 ORDER BY hour_number').all().map(s => s.hour_number);

  const suitableRooms = db.prepare(`
    SELECT * FROM classrooms
    WHERE is_active = 1 AND maintenance_status = 'operational' AND capacity >= ?
    ORDER BY CASE WHEN department_id = ? THEN 0 ELSE 1 END, capacity ASC
  `).all(Math.max(30, section.strength - 10), section.department_id);

  const generated = [];
  const conflicts = [];

  db.transaction(() => {
    if (clear_existing) {
      db.prepare('DELETE FROM timetables WHERE section_id = ?').run(section.id);
    }

    // Track current bookings in memory + DB
    const existingAll = db.prepare('SELECT day_of_week, hour_number, section_id, faculty_id, classroom_id FROM timetables').all();
    const secBusy = new Set(existingAll.filter(e => e.section_id === section.id).map(e => `${e.day_of_week}:${e.hour_number}`));
    const facBusy = new Set(existingAll.map(e => `${e.faculty_id}:${e.day_of_week}:${e.hour_number}`));
    const roomBusy = new Set(existingAll.map(e => `${e.classroom_id}:${e.day_of_week}:${e.hour_number}`));
    const facWorkload = new Map();
    for (const e of existingAll) {
      facWorkload.set(e.faculty_id, (facWorkload.get(e.faculty_id) || 0) + 1);
    }

    const ins = db.prepare(`
      INSERT INTO timetables (department_id, section_id, academic_year, semester, day_of_week, hour_number, subject_id, faculty_id, classroom_id, status, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const status = publish_immediately ? 'published' : 'draft';

    // Track per-day subject counts to spread subjects across week
    const subjectDayCount = new Map();

    for (const alloc of allocations) {
      let hoursRemaining = alloc.weekly_hours || 3;
      const roomsForSub = alloc.requires_lab
        ? suitableRooms.filter(r => r.room_type === 'lab')
        : suitableRooms.filter(r => r.room_type === 'classroom' || r.room_type === 'seminar_hall');

      if (roomsForSub.length === 0) {
        conflicts.push({
          subject: alloc.subject_code,
          reason: `No operational ${alloc.requires_lab ? 'laboratory' : 'classroom'} with sufficient capacity (${section.strength}) is available.`
        });
        continue;
      }

      // First pass: max 1 period/day for theory; up to 2 for labs
      const maxPerDay = alloc.requires_lab ? 2 : 1;
      for (const day of workingDays) {
        if (hoursRemaining <= 0) break;
        const sdKey = `${alloc.subject_id}:${day}`;
        let placedToday = subjectDayCount.get(sdKey) || 0;

        for (const hr of teachingSlots) {
          if (hoursRemaining <= 0 || placedToday >= maxPerDay) break;
          if ((facWorkload.get(alloc.faculty_id) || 0) >= alloc.max_weekly_hours) {
            conflicts.push({ subject: alloc.subject_code, reason: `${alloc.faculty_name} reached max weekly workload (${alloc.max_weekly_hours} hrs).` });
            hoursRemaining = 0;
            break;
          }
          if (secBusy.has(`${day}:${hr}`)) continue;
          if (facBusy.has(`${alloc.faculty_id}:${day}:${hr}`)) continue;

          const freeRoom = roomsForSub.find(r => !roomBusy.has(`${r.id}:${day}:${hr}`));
          if (!freeRoom) continue;

          ins.run(section.department_id, section.id, section.academic_year, section.semester, day, hr, alloc.subject_id, alloc.faculty_id, freeRoom.id, status, req.user.id);
          secBusy.add(`${day}:${hr}`);
          facBusy.add(`${alloc.faculty_id}:${day}:${hr}`);
          roomBusy.add(`${freeRoom.id}:${day}:${hr}`);
          facWorkload.set(alloc.faculty_id, (facWorkload.get(alloc.faculty_id) || 0) + 1);
          placedToday++;
          subjectDayCount.set(sdKey, placedToday);
          hoursRemaining--;
          generated.push({ day, hour_number: hr, subject_code: alloc.subject_code, faculty: alloc.faculty_name, room: freeRoom.room_number });
        }
      }

      // Second pass if hours still remain
      if (hoursRemaining > 0) {
        for (const day of workingDays) {
          for (const hr of teachingSlots) {
            if (hoursRemaining <= 0) break;
            if (secBusy.has(`${day}:${hr}`) || facBusy.has(`${alloc.faculty_id}:${day}:${hr}`)) continue;
            const freeRoom = roomsForSub.find(r => !roomBusy.has(`${r.id}:${day}:${hr}`));
            if (!freeRoom) continue;
            ins.run(section.department_id, section.id, section.academic_year, section.semester, day, hr, alloc.subject_id, alloc.faculty_id, freeRoom.id, status, req.user.id);
            secBusy.add(`${day}:${hr}`);
            facBusy.add(`${alloc.faculty_id}:${day}:${hr}`);
            roomBusy.add(`${freeRoom.id}:${day}:${hr}`);
            hoursRemaining--;
            generated.push({ day, hour_number: hr, subject_code: alloc.subject_code, faculty: alloc.faculty_name, room: freeRoom.room_number });
          }
        }
      }

      if (hoursRemaining > 0) {
        conflicts.push({
          subject: alloc.subject_code,
          reason: `Could not schedule ${hoursRemaining} remaining hour(s) for ${alloc.subject_name} due to faculty or classroom constraints.`
        });
      }
    }
  })();

  logAudit({ userId: req.user.id, action: 'TIMETABLE_AUTO_GENERATED', module: 'timetable', details: { section_id, scheduled: generated.length, conflicts: conflicts.length }, ip: req.ip });
  broadcastClassroomUpdate();

  res.json({
    message: `Generated ${generated.length} timetable slot(s)${conflicts.length ? ` with ${conflicts.length} constraint notice(s)` : ' with zero conflicts'}.`,
    scheduled_count: generated.length,
    conflicts,
    generated
  });
});

// Subjects CRUD
router.post('/subjects', requireAuth, requireRoles(...ADMIN_ROLES), (req, res) => {
  const { code, name, department_id, semester, subject_type = 'theory', credits = 3, weekly_hours = 4, requires_lab = 0 } = req.body;
  if (!code || !name || !department_id || !semester) return res.status(400).json({ error: 'Code, name, department and semester are required.' });
  try {
    const info = db.prepare(`
      INSERT INTO subjects (code, name, department_id, semester, subject_type, credits, weekly_hours, requires_lab)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(code.trim().toUpperCase(), name.trim(), Number(department_id), Number(semester), subject_type, Number(credits), Number(weekly_hours), requires_lab ? 1 : 0);
    res.status(201).json({ message: 'Subject created.', id: info.lastInsertRowid });
  } catch (err) {
    res.status(409).json({ error: 'Subject code already exists.' });
  }
});

// Sections CRUD
router.post('/sections', requireAuth, requireRoles(...ADMIN_ROLES), (req, res) => {
  const { department_id, academic_year = '2026-2027', year, semester, section_name, advisor_faculty_id, strength = 60 } = req.body;
  if (!department_id || !year || !semester || !section_name) return res.status(400).json({ error: 'All section fields are required.' });
  try {
    const info = db.prepare(`
      INSERT INTO sections (department_id, academic_year, year, semester, section_name, advisor_faculty_id, strength)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(Number(department_id), academic_year, Number(year), Number(semester), section_name.trim().toUpperCase(), advisor_faculty_id ? Number(advisor_faculty_id) : null, Number(strength));
    res.status(201).json({ message: 'Section created.', id: info.lastInsertRowid });
  } catch (err) {
    res.status(409).json({ error: 'Section already exists for this semester.' });
  }
});

module.exports = router;
