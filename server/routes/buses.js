const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { getIO, haversineDistanceKm, createNotification, notifyUsers, logAudit } = require('../utils/helpers');

const router = express.Router();
const TRANSPORT_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.TRANSPORT_ADMIN];

function computeBusPayload(bus) {
  const stops = db.prepare('SELECT * FROM bus_stops WHERE bus_id = ? ORDER BY stop_order ASC').all(bus.id);
  const allocCount = db.prepare("SELECT COUNT(*) AS c FROM bus_allocations WHERE bus_id = ? AND status = 'active'").get(bus.id).c;

  // Estimate ETA to Campus Main Gate (last stop) and nearest stop deviation
  let etaMinutes = null;
  let deviationAlert = false;
  let minDistToRoute = null;

  if (bus.last_lat && bus.last_lng && stops.length > 0) {
    const dest = stops[stops.length - 1];
    const distToDest = haversineDistanceKm(bus.last_lat, bus.last_lng, dest.latitude, dest.longitude);
    const speedKmh = bus.last_speed && bus.last_speed > 5 ? bus.last_speed : 28;
    etaMinutes = Math.max(1, Math.round((distToDest / speedKmh) * 60));

    for (const s of stops) {
      const d = haversineDistanceKm(bus.last_lat, bus.last_lng, s.latitude, s.longitude);
      if (minDistToRoute === null || d < minDistToRoute) minDistToRoute = d;
    }
    deviationAlert = minDistToRoute !== null && minDistToRoute > 4.0;
  }

  return {
    ...bus,
    stops,
    allocated_students: allocCount,
    eta_minutes: etaMinutes,
    deviation_alert: deviationAlert,
    distance_from_route_km: minDistToRoute !== null ? Math.round(minDistToRoute * 100) / 100 : null
  };
}

// List all buses with stops, ETA & live coordinates
router.get('/', requireAuth, (req, res) => {
  const buses = db.prepare('SELECT * FROM buses ORDER BY bus_number').all().map(computeBusPayload);
  const allocations = db.prepare(`
    SELECT ba.*, b.bus_number, s.register_number, u.full_name AS student_name, bs.stop_name, bs.scheduled_time
    FROM bus_allocations ba
    JOIN buses b ON b.id = ba.bus_id
    JOIN students s ON s.id = ba.student_id
    JOIN users u ON u.id = s.user_id
    LEFT JOIN bus_stops bs ON bs.id = ba.stop_id
    ORDER BY b.bus_number, s.register_number
  `).all();
  const maintenance = db.prepare(`
    SELECT bm.*, b.bus_number FROM bus_maintenance_logs bm JOIN buses b ON b.id = bm.bus_id ORDER BY bm.maintenance_date DESC LIMIT 30
  `).all();
  const students = TRANSPORT_ROLES.includes(req.user.role_code)
    ? db.prepare("SELECT s.id, s.register_number, u.full_name FROM students s JOIN users u ON u.id = s.user_id WHERE s.status = 'active' ORDER BY s.register_number").all()
    : [];

  res.json({ buses, allocations, maintenance, students });
});

// Register bus
router.post('/', requireAuth, requireRoles(...TRANSPORT_ROLES), (req, res) => {
  const b = req.body;
  if (!b.bus_number || !b.registration_no || !b.driver_name || !b.driver_phone || !b.route_name) {
    return res.status(400).json({ error: 'All bus details are required.' });
  }
  try {
    const info = db.prepare(`
      INSERT INTO buses (bus_number, registration_no, capacity, driver_name, driver_phone, route_name, status, maintenance_due_date, last_lat, last_lng, is_simulated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(b.bus_number.toUpperCase(), b.registration_no.toUpperCase(), Number(b.capacity) || 50, b.driver_name, b.driver_phone, b.route_name, b.status || 'active', b.maintenance_due_date || null, 13.0125, 80.1850);
    res.status(201).json({ message: 'Bus registered.', id: info.lastInsertRowid });
  } catch (err) {
    res.status(409).json({ error: 'Bus number or registration already exists.' });
  }
});

// Add bus stop
router.post('/:id/stops', requireAuth, requireRoles(...TRANSPORT_ROLES), (req, res) => {
  const { stop_name, stop_order, latitude, longitude, scheduled_time } = req.body;
  if (!stop_name || latitude === undefined || longitude === undefined) {
    return res.status(400).json({ error: 'Stop name and GPS coordinates are required.' });
  }
  const info = db.prepare('INSERT INTO bus_stops (bus_id, stop_name, stop_order, latitude, longitude, scheduled_time) VALUES (?, ?, ?, ?, ?, ?)')
    .run(Number(req.params.id), stop_name, Number(stop_order) || 1, Number(latitude), Number(longitude), scheduled_time || null);
  res.status(201).json({ message: 'Stop added.', id: info.lastInsertRowid });
});

// Update GPS location (real GPS OR clearly labeled Simulated GPS mode)
router.post('/:id/location', requireAuth, requireRoles(...TRANSPORT_ROLES, ROLES.SECURITY), (req, res) => {
  const busId = Number(req.params.id);
  const { latitude, longitude, speed = 30, is_simulated = false } = req.body;
  if (latitude === undefined || longitude === undefined) {
    return res.status(400).json({ error: 'Latitude and longitude are required.' });
  }
  const bus = db.prepare('SELECT * FROM buses WHERE id = ?').get(busId);
  if (!bus) return res.status(404).json({ error: 'Bus not found.' });

  db.prepare(`
    UPDATE buses SET last_lat = ?, last_lng = ?, last_speed = ?, is_simulated = ?, last_location_at = datetime('now')
    WHERE id = ?
  `).run(Number(latitude), Number(longitude), Number(speed), is_simulated ? 1 : 0, busId);

  const updated = computeBusPayload(db.prepare('SELECT * FROM buses WHERE id = ?').get(busId));
  db.prepare('INSERT INTO bus_location_logs (bus_id, latitude, longitude, speed, is_simulated, deviation_alert) VALUES (?, ?, ?, ?, ?, ?)')
    .run(busId, Number(latitude), Number(longitude), Number(speed), is_simulated ? 1 : 0, updated.deviation_alert ? 1 : 0);

  if (updated.deviation_alert) {
    const admins = db.prepare("SELECT id FROM users WHERE role_code IN ('transport_admin','super_admin') AND is_active = 1").all().map(u => u.id);
    notifyUsers(admins, {
      title: `Route Deviation Alert: ${updated.bus_number}`,
      message: `${updated.bus_number} is ${updated.distance_from_route_km} km away from its scheduled route.`,
      type: 'danger', module: 'buses', linkHash: '#buses'
    });
  }

  const io = getIO();
  if (io) io.emit('bus:location_updated', updated);

  res.json({ message: 'Location updated.', bus: updated });
});

// Advance simulated GPS step along route stops
router.post('/:id/simulate-step', requireAuth, requireRoles(...TRANSPORT_ROLES), (req, res) => {
  const busId = Number(req.params.id);
  const bus = db.prepare('SELECT * FROM buses WHERE id = ?').get(busId);
  if (!bus) return res.status(404).json({ error: 'Bus not found.' });
  const stops = db.prepare('SELECT * FROM bus_stops WHERE bus_id = ? ORDER BY stop_order ASC').all(busId);
  if (stops.length < 2) return res.status(400).json({ error: 'Add at least 2 stops to simulate route movement.' });

  const curLat = bus.last_lat ?? stops[0].latitude;
  const curLng = bus.last_lng ?? stops[0].longitude;
  // Find nearest stop and move 35% toward next stop (wrap back to stop 0 at end)
  let nearestIdx = 0;
  let minD = Infinity;
  stops.forEach((s, idx) => {
    const d = haversineDistanceKm(curLat, curLng, s.latitude, s.longitude);
    if (d < minD) { minD = d; nearestIdx = idx; }
  });
  const targetIdx = nearestIdx < stops.length - 1 ? nearestIdx + 1 : 0;
  const target = stops[targetIdx];
  const nextLat = curLat + (target.latitude - curLat) * 0.45;
  const nextLng = curLng + (target.longitude - curLng) * 0.45;
  const speed = 26 + Math.floor(Math.random() * 14);

  db.prepare("UPDATE buses SET last_lat = ?, last_lng = ?, last_speed = ?, is_simulated = 1, last_location_at = datetime('now') WHERE id = ?")
    .run(nextLat, nextLng, speed, busId);

  const updated = computeBusPayload(db.prepare('SELECT * FROM buses WHERE id = ?').get(busId));
  db.prepare('INSERT INTO bus_location_logs (bus_id, latitude, longitude, speed, is_simulated, deviation_alert) VALUES (?, ?, ?, ?, 1, ?)')
    .run(busId, nextLat, nextLng, speed, updated.deviation_alert ? 1 : 0);

  const io = getIO();
  if (io) io.emit('bus:location_updated', updated);
  res.json({ message: `Simulated GPS step toward ${target.stop_name}.`, bus: updated });
});

// Allocate student to bus & stop
router.post('/allocations', requireAuth, requireRoles(...TRANSPORT_ROLES), (req, res) => {
  const { bus_id, student_id, stop_id, academic_year = '2026-2027' } = req.body;
  if (!bus_id || !student_id) return res.status(400).json({ error: 'Bus and student are required.' });
  db.prepare(`
    INSERT INTO bus_allocations (bus_id, student_id, stop_id, academic_year, status)
    VALUES (?, ?, ?, ?, 'active')
    ON CONFLICT(student_id, academic_year) DO UPDATE SET bus_id=excluded.bus_id, stop_id=excluded.stop_id
  `).run(Number(bus_id), Number(student_id), stop_id ? Number(stop_id) : null, academic_year);

  const stu = db.prepare('SELECT user_id FROM students WHERE id = ?').get(Number(student_id));
  const bus = db.prepare('SELECT bus_number, route_name FROM buses WHERE id = ?').get(Number(bus_id));
  if (stu && bus) {
    createNotification({
      userId: stu.user_id,
      title: 'Bus Allocation Updated',
      message: `You have been assigned to ${bus.bus_number} (${bus.route_name}).`,
      type: 'info', module: 'buses', linkHash: '#buses'
    });
  }
  res.status(201).json({ message: 'Student allocated to bus.' });
});

// Log bus maintenance
router.post('/:id/maintenance', requireAuth, requireRoles(...TRANSPORT_ROLES), (req, res) => {
  const { maintenance_date, description, cost = 0, status = 'completed' } = req.body;
  if (!maintenance_date || !description) return res.status(400).json({ error: 'Date and description are required.' });
  db.prepare('INSERT INTO bus_maintenance_logs (bus_id, maintenance_date, description, cost, status, created_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run(Number(req.params.id), maintenance_date, description, Number(cost), status, req.user.id);
  logAudit({ userId: req.user.id, action: 'BUS_MAINTENANCE_LOGGED', module: 'buses', entityType: 'bus', entityId: req.params.id, ip: req.ip });
  res.status(201).json({ message: 'Maintenance record saved.' });
});

module.exports = router;
