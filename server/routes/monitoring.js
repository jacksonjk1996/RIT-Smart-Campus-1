const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireRoles, requireSensorApiKey, ROLES } = require('../middleware/auth');
const { getLiveClassroomStatuses, broadcastClassroomUpdate } = require('../services/classroomStatus');

const router = express.Router();

// Live status of all classrooms
router.get('/classrooms', requireAuth, (req, res) => {
  const { department_id, floor, status, search } = req.query;
  const data = getLiveClassroomStatuses({ department_id, floor, status, search });
  res.json(data);
});

// Toggle classroom maintenance status
router.patch('/classrooms/:id/maintenance', requireAuth, requireRoles(ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD), (req, res) => {
  const id = Number(req.params.id);
  const { maintenance_status, equipment_notes } = req.body;
  if (!['operational', 'maintenance'].includes(maintenance_status)) {
    return res.status(400).json({ error: 'Invalid maintenance status.' });
  }
  db.prepare('UPDATE classrooms SET maintenance_status = ?, equipment_notes = COALESCE(?, equipment_notes) WHERE id = ?')
    .run(maintenance_status, equipment_notes || null, id);
  broadcastClassroomUpdate();
  res.json({ message: `Classroom marked as ${maintenance_status}.` });
});

// ESP32 Physical Occupancy Sensor Integration Endpoint (requires X-Sensor-API-Key header)
router.post('/sensor/heartbeat', requireSensorApiKey, (req, res) => {
  const { sensor_id, occupied } = req.body;
  if (!sensor_id || occupied === undefined) {
    return res.status(400).json({ error: 'sensor_id and occupied (boolean/0/1) are required.' });
  }
  const room = db.prepare('SELECT id, room_number FROM classrooms WHERE sensor_id = ?').get(sensor_id);
  if (!room) return res.status(404).json({ error: `No classroom mapped to sensor_id ${sensor_id}.` });

  db.prepare("UPDATE classrooms SET sensor_occupied = ?, sensor_updated_at = datetime('now') WHERE id = ?")
    .run(occupied ? 1 : 0, room.id);

  broadcastClassroomUpdate();
  res.json({ message: 'Sensor state updated.', room_number: room.room_number, sensor_occupied: Boolean(occupied) });
});

// Test mode simulation for ESP32 sensor (Super Admin / Principal only, clearly labeled)
router.post('/sensor/simulate/:roomId', requireAuth, requireRoles(ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD), (req, res) => {
  const roomId = Number(req.params.roomId);
  const { occupied } = req.body;
  const room = db.prepare('SELECT id, sensor_id, room_number FROM classrooms WHERE id = ?').get(roomId);
  if (!room) return res.status(404).json({ error: 'Classroom not found.' });
  if (!room.sensor_id) {
    const autoSensor = `ESP32-${room.room_number.replace(/[^A-Z0-9]/gi, '')}`;
    db.prepare('UPDATE classrooms SET sensor_id = ? WHERE id = ?').run(autoSensor, roomId);
  }
  db.prepare("UPDATE classrooms SET sensor_occupied = ?, sensor_updated_at = datetime('now') WHERE id = ?")
    .run(occupied ? 1 : 0, roomId);
  broadcastClassroomUpdate();
  res.json({ message: 'Simulated ESP32 sensor state updated (Test Mode).', simulated: true });
});

module.exports = router;
