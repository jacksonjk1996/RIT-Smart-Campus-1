const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { logAudit, getDayName, createNotification } = require('../utils/helpers');
const { broadcastClassroomUpdate } = require('../services/classroomStatus');

const router = express.Router();
const ADMIN_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD];

function timeOverlaps(startA, endA, startB, endB) {
  return startA < endB && endA > startB;
}

// Classroom catalog CRUD
router.get('/classrooms', requireAuth, (_req, res) => {
  const rooms = db.prepare(`
    SELECT c.*, d.code AS dept_code, d.name AS dept_name
    FROM classrooms c LEFT JOIN departments d ON d.id = c.department_id
    WHERE c.is_active = 1
    ORDER BY c.building, c.floor, c.room_number
  `).all();
  res.json({ classrooms: rooms });
});

router.post('/classrooms', requireAuth, requireRoles(...ADMIN_ROLES), (req, res) => {
  const b = req.body;
  if (!b.room_number || !b.building || !b.capacity) {
    return res.status(400).json({ error: 'Room number, building, and capacity are required.' });
  }
  try {
    const info = db.prepare(`
      INSERT INTO classrooms (room_number, building, floor, department_id, room_type, capacity, has_projector, has_smart_board, has_ac, has_computers, equipment_notes, sensor_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      b.room_number.trim().toUpperCase(), b.building.trim(), Number(b.floor) || 1,
      b.department_id ? Number(b.department_id) : null, b.room_type || 'classroom',
      Number(b.capacity), b.has_projector ? 1 : 0, b.has_smart_board ? 1 : 0,
      b.has_ac ? 1 : 0, b.has_computers ? 1 : 0, b.equipment_notes || null, b.sensor_id || null
    );
    broadcastClassroomUpdate();
    res.status(201).json({ message: 'Classroom added.', id: info.lastInsertRowid });
  } catch (err) {
    res.status(409).json({ error: 'Room number or sensor ID already exists.' });
  }
});

// Automated Classroom Allocation & Ranking Algorithm
router.post('/recommend', requireAuth, (req, res) => {
  const { booking_date, start_time, end_time, expected_attendees = 30, required_projector = false, required_smart_board = false, required_lab = false, preferred_department_id } = req.body;
  if (!booking_date || !start_time || !end_time || start_time >= end_time) {
    return res.status(400).json({ error: 'Valid booking date, start time, and end time are required.' });
  }

  const dayName = getDayName(new Date(`${booking_date}T00:00:00`));
  const rooms = db.prepare(`
    SELECT c.*, d.code AS dept_code, d.name AS dept_name
    FROM classrooms c LEFT JOIN departments d ON d.id = c.department_id
    WHERE c.is_active = 1 AND c.maintenance_status = 'operational'
  `).all();

  const existingBookings = db.prepare(`
    SELECT classroom_id, start_time, end_time, purpose FROM classroom_bookings
    WHERE booking_date = ? AND status IN ('approved','pending')
  `).all(booking_date);

  const ttSlots = db.prepare(`
    SELECT t.classroom_id, ts.start_time, ts.end_time, sub.code AS subject_code
    FROM timetables t
    JOIN subjects sub ON sub.id = t.subject_id
    LEFT JOIN time_slots ts ON ts.hour_number = t.hour_number
    WHERE t.day_of_week = ? AND t.status = 'published'
  `).all(dayName);

  const evaluated = rooms.map(room => {
    const conflicts = [];
    for (const b of existingBookings.filter(x => x.classroom_id === room.id)) {
      if (timeOverlaps(start_time, end_time, b.start_time, b.end_time)) {
        conflicts.push(`Booking conflict (${b.start_time}-${b.end_time}: ${b.purpose})`);
      }
    }
    for (const t of ttSlots.filter(x => x.classroom_id === room.id)) {
      if (t.start_time && t.end_time && timeOverlaps(start_time, end_time, t.start_time, t.end_time)) {
        conflicts.push(`Timetable conflict (${t.start_time}-${t.end_time}: ${t.subject_code})`);
      }
    }

    const meetsCapacity = room.capacity >= Number(expected_attendees);
    const meetsProjector = !required_projector || room.has_projector === 1;
    const meetsSmartBoard = !required_smart_board || room.has_smart_board === 1;
    const meetsLab = !required_lab || room.room_type === 'lab';
    const available = conflicts.length === 0;

    // Score suitable rooms (higher is better)
    let score = 100;
    if (!available) score -= 100;
    if (!meetsCapacity) score -= 40;
    if (!meetsProjector) score -= 25;
    if (!meetsSmartBoard) score -= 20;
    if (!meetsLab) score -= 35;

    // Reward tight capacity fit to avoid wasting an auditorium on 25 students
    if (meetsCapacity) {
      const waste = room.capacity - Number(expected_attendees);
      score -= Math.min(20, Math.floor(waste / 20));
    }
    if (preferred_department_id && room.department_id === Number(preferred_department_id)) {
      score += 10;
    }

    return {
      ...room,
      available,
      suitable: available && meetsCapacity && meetsProjector && meetsSmartBoard && meetsLab,
      score,
      conflicts,
      missing_requirements: [
        !meetsCapacity ? `Capacity ${room.capacity} < ${expected_attendees}` : null,
        !meetsProjector ? 'No Projector' : null,
        !meetsSmartBoard ? 'No Smart Board' : null,
        !meetsLab ? 'Not a Lab' : null
      ].filter(Boolean)
    };
  });

  evaluated.sort((a, b) => Number(b.suitable) - Number(a.suitable) || b.score - a.score);
  res.json({
    day_of_week: dayName,
    best_recommendation: evaluated.find(r => r.suitable) || null,
    rooms: evaluated
  });
});

// List bookings
router.get('/', requireAuth, (req, res) => {
  const { status, date, classroom_id } = req.query;
  let where = ' WHERE 1=1';
  const params = [];
  if (status) { where += ' AND b.status = ?'; params.push(status); }
  if (date) { where += ' AND b.booking_date = ?'; params.push(date); }
  if (classroom_id) { where += ' AND b.classroom_id = ?'; params.push(Number(classroom_id)); }

  const bookings = db.prepare(`
    SELECT b.*, c.room_number, c.building, c.capacity, u.full_name AS booked_by_name,
           d.code AS dept_code, au.full_name AS approved_by_name
    FROM classroom_bookings b
    JOIN classrooms c ON c.id = b.classroom_id
    JOIN users u ON u.id = b.booked_by_user_id
    LEFT JOIN departments d ON d.id = b.department_id
    LEFT JOIN users au ON au.id = b.approved_by
    ${where}
    ORDER BY b.booking_date DESC, b.start_time ASC
  `).all(...params);
  res.json({ bookings });
});

// Create booking request (prevents double booking)
router.post('/', requireAuth, (req, res) => {
  const b = req.body;
  if (!b.classroom_id || !b.booking_date || !b.start_time || !b.end_time || !b.purpose) {
    return res.status(400).json({ error: 'Classroom, date, time range, and purpose are required.' });
  }
  if (b.start_time >= b.end_time) {
    return res.status(400).json({ error: 'End time must be after start time.' });
  }

  const room = db.prepare('SELECT * FROM classrooms WHERE id = ?').get(Number(b.classroom_id));
  if (!room || room.maintenance_status === 'maintenance') {
    return res.status(400).json({ error: 'Selected classroom is unavailable or under maintenance.' });
  }

  // Check overlapping bookings
  const existing = db.prepare(`
    SELECT * FROM classroom_bookings
    WHERE classroom_id = ? AND booking_date = ? AND status IN ('approved','pending')
  `).all(Number(b.classroom_id), b.booking_date);
  const overlap = existing.find(e => timeOverlaps(b.start_time, b.end_time, e.start_time, e.end_time));
  if (overlap) {
    return res.status(409).json({ error: `Room is already booked from ${overlap.start_time} to ${overlap.end_time} (${overlap.purpose}).` });
  }

  // Check timetable conflicts
  const dayName = getDayName(new Date(`${b.booking_date}T00:00:00`));
  const ttConflict = db.prepare(`
    SELECT t.*, ts.start_time, ts.end_time, sub.code AS subject_code
    FROM timetables t JOIN subjects sub ON sub.id = t.subject_id
    LEFT JOIN time_slots ts ON ts.hour_number = t.hour_number
    WHERE t.classroom_id = ? AND t.day_of_week = ? AND t.status = 'published'
  `).all(Number(b.classroom_id), dayName).find(t => t.start_time && t.end_time && timeOverlaps(b.start_time, b.end_time, t.start_time, t.end_time));

  if (ttConflict) {
    return res.status(409).json({ error: `Timetable conflict: ${ttConflict.subject_code} is scheduled from ${ttConflict.start_time} to ${ttConflict.end_time}.` });
  }

  const autoApprove = ADMIN_ROLES.includes(req.user.role_code);
  const info = db.prepare(`
    INSERT INTO classroom_bookings (
      classroom_id, booked_by_user_id, department_id, booking_date, start_time, end_time,
      purpose, expected_attendees, required_projector, required_smart_board, required_lab,
      status, approved_by, approved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    Number(b.classroom_id), req.user.id, b.department_id ? Number(b.department_id) : req.user.department_id,
    b.booking_date, b.start_time, b.end_time, b.purpose, Number(b.expected_attendees) || 30,
    b.required_projector ? 1 : 0, b.required_smart_board ? 1 : 0, b.required_lab ? 1 : 0,
    autoApprove ? 'approved' : 'pending', autoApprove ? req.user.id : null, autoApprove ? new Date().toISOString() : null
  );

  logAudit({ userId: req.user.id, action: 'CLASSROOM_BOOKED', module: 'booking', entityType: 'classroom_booking', entityId: info.lastInsertRowid, ip: req.ip });
  broadcastClassroomUpdate();
  res.status(201).json({ message: autoApprove ? 'Classroom booked and approved.' : 'Booking request submitted for approval.', id: info.lastInsertRowid });
});

// Approve / Reject / Cancel booking
router.patch('/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const { status, remarks } = req.body;
  const booking = db.prepare('SELECT b.*, c.room_number FROM classroom_bookings b JOIN classrooms c ON c.id = b.classroom_id WHERE b.id = ?').get(id);
  if (!booking) return res.status(404).json({ error: 'Booking not found.' });

  if (status === 'cancelled') {
    if (booking.booked_by_user_id !== req.user.id && !ADMIN_ROLES.includes(req.user.role_code)) {
      return res.status(403).json({ error: 'You cannot cancel this booking.' });
    }
  } else if (['approved', 'rejected'].includes(status)) {
    if (!ADMIN_ROLES.includes(req.user.role_code)) {
      return res.status(403).json({ error: 'Only administrators/HODs can approve or reject bookings.' });
    }
  } else {
    return res.status(400).json({ error: 'Invalid status.' });
  }

  db.prepare("UPDATE classroom_bookings SET status = ?, remarks = ?, approved_by = ?, approved_at = datetime('now') WHERE id = ?")
    .run(status, remarks || null, req.user.id, id);

  createNotification({
    userId: booking.booked_by_user_id,
    title: `Booking ${status.charAt(0).toUpperCase() + status.slice(1)}`,
    message: `Your booking for ${booking.room_number} on ${booking.booking_date} (${booking.start_time}-${booking.end_time}) is now ${status}.`,
    type: status === 'approved' ? 'success' : status === 'rejected' ? 'danger' : 'info',
    module: 'booking',
    linkHash: '#booking'
  });

  broadcastClassroomUpdate();
  res.json({ message: `Booking ${status}.` });
});

module.exports = router;
