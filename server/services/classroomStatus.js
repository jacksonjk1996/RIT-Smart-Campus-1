const { db } = require('../db/database');
const { getDayName, todayStr, currentTimeStr, getIO } = require('../utils/helpers');

function getLiveClassroomStatuses({ department_id, floor, status, search } = {}) {
  const dayName = getDayName();
  const today = todayStr();
  const nowTime = currentTimeStr();

  const timeSlots = db.prepare('SELECT * FROM time_slots ORDER BY hour_number').all();
  const currentSlot = timeSlots.find(s => !s.is_break && nowTime >= s.start_time && nowTime <= s.end_time) || null;
  const upcomingSlot = timeSlots.find(s => !s.is_break && s.start_time > nowTime) || null;

  let roomSql = `
    SELECT c.*, d.name AS department_name, d.code AS department_code
    FROM classrooms c
    LEFT JOIN departments d ON d.id = c.department_id
    WHERE c.is_active = 1
  `;
  const params = [];
  if (department_id) {
    roomSql += ' AND c.department_id = ?';
    params.push(Number(department_id));
  }
  if (floor !== undefined && floor !== '') {
    roomSql += ' AND c.floor = ?';
    params.push(Number(floor));
  }
  if (search) {
    roomSql += ' AND (c.room_number LIKE ? OR c.building LIKE ? OR d.name LIKE ?)';
    const q = `%${search}%`;
    params.push(q, q, q);
  }
  roomSql += ' ORDER BY c.building, c.floor, c.room_number';

  const rooms = db.prepare(roomSql).all(...params);

  // Active live attendance sessions
  const activeSessions = db.prepare(`
    SELECT a.*, s.name AS subject_name, s.code AS subject_code,
           u.full_name AS faculty_name, sec.section_name, sec.year, sec.semester,
           d.code AS dept_code, ts.start_time, ts.end_time,
           (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = a.id AND ar.status = 'present') AS present_count,
           (SELECT COUNT(*) FROM attendance_requests arq WHERE arq.session_id = a.id AND arq.status = 'pending') AS pending_count
    FROM attendance_sessions a
    JOIN subjects s ON s.id = a.subject_id
    JOIN faculty f ON f.id = a.faculty_id
    JOIN users u ON u.id = f.user_id
    JOIN sections sec ON sec.id = a.section_id
    JOIN departments d ON d.id = a.department_id
    LEFT JOIN time_slots ts ON ts.hour_number = a.hour_number
    WHERE a.status = 'active'
  `).all();
  const activeByRoom = new Map(activeSessions.map(s => [s.classroom_id, s]));

  // Today's approved bookings
  const bookings = db.prepare(`
    SELECT b.*, u.full_name AS booked_by_name, d.code AS dept_code
    FROM classroom_bookings b
    JOIN users u ON u.id = b.booked_by_user_id
    LEFT JOIN departments d ON d.id = b.department_id
    WHERE b.booking_date = ? AND b.status = 'approved'
    ORDER BY b.start_time
  `).all(today);

  // Today's timetable entries
  const timetableEntries = db.prepare(`
    SELECT t.*, s.name AS subject_name, s.code AS subject_code,
           u.full_name AS faculty_name, sec.section_name, sec.year, sec.semester,
           ts.start_time, ts.end_time, ts.label AS slot_label
    FROM timetables t
    JOIN subjects s ON s.id = t.subject_id
    JOIN faculty f ON f.id = t.faculty_id
    JOIN users u ON u.id = f.user_id
    JOIN sections sec ON sec.id = t.section_id
    LEFT JOIN time_slots ts ON ts.hour_number = t.hour_number
    WHERE t.day_of_week = ? AND t.status = 'published'
    ORDER BY t.hour_number
  `).all(dayName);

  const enriched = rooms.map(room => {
    const activeSession = activeByRoom.get(room.id) || null;
    const roomBookings = bookings.filter(b => b.classroom_id === room.id);
    const activeBooking = roomBookings.find(b => nowTime >= b.start_time && nowTime <= b.end_time) || null;
    const upcomingBooking = roomBookings.find(b => b.start_time > nowTime) || null;
    const roomTT = timetableEntries.filter(t => t.classroom_id === room.id);
    const currentTT = currentSlot ? roomTT.find(t => t.hour_number === currentSlot.hour_number) || null : null;
    const upcomingTT = upcomingSlot ? roomTT.find(t => t.hour_number === upcomingSlot.hour_number) || null : null;

    let liveStatus = 'NOT SCHEDULED';
    let statusSource = 'timetable';
    let activeInfo = null;

    if (room.maintenance_status === 'maintenance') {
      liveStatus = 'MAINTENANCE';
      statusSource = 'maintenance';
    } else if (activeSession) {
      liveStatus = 'OCCUPIED';
      statusSource = 'live_session';
      activeInfo = {
        subject: `${activeSession.subject_code} - ${activeSession.subject_name}`,
        faculty: activeSession.faculty_name,
        section: `${activeSession.dept_code} Y${activeSession.year}-${activeSession.section_name}`,
        hour_number: activeSession.hour_number,
        scheduled_time: activeSession.start_time ? `${activeSession.start_time} - ${activeSession.end_time}` : `Hour ${activeSession.hour_number}`,
        session_code: activeSession.session_code,
        session_id: activeSession.id,
        present_count: activeSession.present_count,
        pending_count: activeSession.pending_count
      };
    } else if (activeBooking) {
      liveStatus = 'BOOKED';
      statusSource = 'booking';
      activeInfo = {
        purpose: activeBooking.purpose,
        booked_by: activeBooking.booked_by_name,
        scheduled_time: `${activeBooking.start_time} - ${activeBooking.end_time}`,
        booking_id: activeBooking.id
      };
    } else if (currentTT) {
      liveStatus = 'OCCUPIED';
      statusSource = 'timetable_scheduled';
      activeInfo = {
        subject: `${currentTT.subject_code} - ${currentTT.subject_name}`,
        faculty: currentTT.faculty_name,
        section: `Y${currentTT.year}-${currentTT.section_name}`,
        hour_number: currentTT.hour_number,
        scheduled_time: currentTT.start_time ? `${currentTT.start_time} - ${currentTT.end_time}` : `Hour ${currentTT.hour_number}`
      };
    } else if (upcomingTT || upcomingBooking) {
      liveStatus = 'UPCOMING';
      statusSource = upcomingTT ? 'timetable' : 'booking';
      if (upcomingTT) {
        activeInfo = {
          subject: `${upcomingTT.subject_code} - ${upcomingTT.subject_name}`,
          faculty: upcomingTT.faculty_name,
          section: `Y${upcomingTT.year}-${upcomingTT.section_name}`,
          hour_number: upcomingTT.hour_number,
          scheduled_time: upcomingTT.start_time ? `${upcomingTT.start_time} - ${upcomingTT.end_time}` : `Hour ${upcomingTT.hour_number}`
        };
      } else {
        activeInfo = {
          purpose: upcomingBooking.purpose,
          booked_by: upcomingBooking.booked_by_name,
          scheduled_time: `${upcomingBooking.start_time} - ${upcomingBooking.end_time}`
        };
      }
    } else if (roomTT.length === 0 && roomBookings.length === 0) {
      liveStatus = 'AVAILABLE';
      statusSource = 'timetable';
    } else {
      liveStatus = 'AVAILABLE';
      statusSource = 'timetable';
    }

    // Distinguish sensor-detected occupancy from timetable/session-derived occupancy
    let sensorStatus = 'not_installed';
    if (room.sensor_id) {
      sensorStatus = room.sensor_occupied === 1 ? 'occupied' : room.sensor_occupied === 0 ? 'empty' : 'awaiting_signal';
    }

    return {
      ...room,
      live_status: liveStatus,
      status_source: statusSource,
      active_info: activeInfo,
      has_active_session: Boolean(activeSession),
      sensor_status: sensorStatus,
      today_schedule_count: roomTT.length,
      today_bookings_count: roomBookings.length,
      day_schedule: roomTT
    };
  });

  const filtered = status ? enriched.filter(r => r.live_status === status) : enriched;

  const summary = {
    total: enriched.length,
    occupied: enriched.filter(r => r.live_status === 'OCCUPIED').length,
    available: enriched.filter(r => r.live_status === 'AVAILABLE').length,
    upcoming: enriched.filter(r => r.live_status === 'UPCOMING').length,
    booked: enriched.filter(r => r.live_status === 'BOOKED').length,
    maintenance: enriched.filter(r => r.live_status === 'MAINTENANCE').length,
    not_scheduled: enriched.filter(r => r.live_status === 'NOT SCHEDULED').length,
    active_live_sessions: activeSessions.length,
    day: dayName,
    date: today,
    current_time: nowTime,
    current_slot: currentSlot
  };

  return { classrooms: filtered, summary };
}

function broadcastClassroomUpdate() {
  const io = getIO();
  if (!io) return;
  try {
    const payload = getLiveClassroomStatuses();
    io.emit('classroom:status_updated', payload);
  } catch (err) {
    console.error('Broadcast classroom update error:', err.message);
  }
}

module.exports = { getLiveClassroomStatuses, broadcastClassroomUpdate };
