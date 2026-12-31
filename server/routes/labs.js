const express = require('express');
const QRCode = require('qrcode');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { logAudit } = require('../utils/helpers');

const router = express.Router();
const LAB_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY];

// List laboratories, equipment, transactions & utilization analytics
router.get('/', requireAuth, (_req, res) => {
  const labs = db.prepare(`
    SELECT l.*, d.code AS dept_code, c.room_number, u.full_name AS incharge_name,
           (SELECT COUNT(*) FROM lab_equipment e WHERE e.lab_id = l.id) AS equipment_types,
           (SELECT COALESCE(SUM(e.quantity),0) FROM lab_equipment e WHERE e.lab_id = l.id) AS total_units
    FROM laboratories l
    JOIN departments d ON d.id = l.department_id
    LEFT JOIN classrooms c ON c.id = l.classroom_id
    LEFT JOIN faculty f ON f.id = l.incharge_faculty_id
    LEFT JOIN users u ON u.id = f.user_id
    ORDER BY l.lab_code
  `).all();

  const equipment = db.prepare(`
    SELECT e.*, l.lab_code, l.name AS lab_name
    FROM lab_equipment e
    JOIN laboratories l ON l.id = e.lab_id
    ORDER BY l.lab_code, e.asset_code
  `).all();

  const transactions = db.prepare(`
    SELECT t.*, e.asset_code, e.name AS equipment_name, l.lab_code,
           u.full_name AS user_name, hu.full_name AS handled_by_name
    FROM lab_equipment_transactions t
    JOIN lab_equipment e ON e.id = t.equipment_id
    JOIN laboratories l ON l.id = e.lab_id
    JOIN users u ON u.id = t.user_id
    LEFT JOIN users hu ON hu.id = t.handled_by
    ORDER BY t.id DESC LIMIT 60
  `).all();

  const analytics = {
    total_labs: labs.length,
    total_assets: equipment.reduce((s, e) => s + e.quantity, 0),
    available_assets: equipment.reduce((s, e) => s + e.available_qty, 0),
    active_issues: transactions.filter(t => t.transaction_type === 'issue' && t.status === 'active').length,
    maintenance_or_damaged: equipment.filter(e => ['maintenance', 'damaged'].includes(e.condition_status)).length
  };

  res.json({ labs, equipment, transactions, analytics });
});

// Register lab
router.post('/', requireAuth, requireRoles(...LAB_ROLES), (req, res) => {
  const b = req.body;
  if (!b.lab_code || !b.name || !b.department_id) {
    return res.status(400).json({ error: 'Lab code, name, and department are required.' });
  }
  try {
    const info = db.prepare('INSERT INTO laboratories (lab_code, name, department_id, classroom_id, incharge_faculty_id, capacity, description) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(b.lab_code.trim().toUpperCase(), b.name.trim(), Number(b.department_id), b.classroom_id ? Number(b.classroom_id) : null, b.incharge_faculty_id ? Number(b.incharge_faculty_id) : null, Number(b.capacity) || 40, b.description || null);
    res.status(201).json({ message: 'Laboratory registered.', id: info.lastInsertRowid });
  } catch {
    res.status(409).json({ error: 'Lab code already exists.' });
  }
});

// Add equipment with QR identifier
router.post('/equipment', requireAuth, requireRoles(...LAB_ROLES), (req, res) => {
  const b = req.body;
  if (!b.lab_id || !b.asset_code || !b.name) {
    return res.status(400).json({ error: 'Lab, asset code, and equipment name are required.' });
  }
  const code = b.asset_code.trim().toUpperCase();
  const qty = Math.max(1, Number(b.quantity) || 1);
  try {
    const info = db.prepare(`
      INSERT INTO lab_equipment (lab_id, asset_code, name, category, quantity, available_qty, condition_status, qr_code_value, purchase_date, last_service_date, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(Number(b.lab_id), code, b.name.trim(), b.category || 'General', qty, qty, b.condition_status || 'good', `LABEQ:${code}`, b.purchase_date || null, b.last_service_date || null, b.notes || null);
    res.status(201).json({ message: 'Equipment added.', id: info.lastInsertRowid });
  } catch {
    res.status(409).json({ error: 'Asset code already exists.' });
  }
});

// Generate equipment QR code
router.get('/equipment/:id/qr', requireAuth, async (req, res) => {
  const eq = db.prepare('SELECT asset_code, name, qr_code_value FROM lab_equipment WHERE id = ?').get(Number(req.params.id));
  if (!eq) return res.status(404).json({ error: 'Equipment not found.' });
  const qrDataUrl = await QRCode.toDataURL(eq.qr_code_value, { width: 220, margin: 1 });
  res.json({ equipment: eq, qr_data_url: qrDataUrl });
});

// Issue / Return / Maintenance / Damage transaction
router.post('/transactions', requireAuth, requireRoles(...LAB_ROLES), (req, res) => {
  const { equipment_id, transaction_type, quantity = 1, due_date, remarks } = req.body;
  if (!equipment_id || !['issue', 'return', 'maintenance', 'damage'].includes(transaction_type)) {
    return res.status(400).json({ error: 'Equipment and valid transaction type are required.' });
  }
  const eq = db.prepare('SELECT * FROM lab_equipment WHERE id = ?').get(Number(equipment_id));
  if (!eq) return res.status(404).json({ error: 'Equipment not found.' });
  const qty = Math.max(1, Number(quantity));

  if (transaction_type === 'issue' && eq.available_qty < qty) {
    return res.status(400).json({ error: `Only ${eq.available_qty} unit(s) available.` });
  }

  db.transaction(() => {
    if (transaction_type === 'issue') {
      db.prepare('UPDATE lab_equipment SET available_qty = available_qty - ? WHERE id = ?').run(qty, eq.id);
    } else if (transaction_type === 'return') {
      db.prepare('UPDATE lab_equipment SET available_qty = MIN(quantity, available_qty + ?) WHERE id = ?').run(qty, eq.id);
    } else if (transaction_type === 'maintenance') {
      db.prepare("UPDATE lab_equipment SET condition_status = 'maintenance', last_service_date = date('now') WHERE id = ?").run(eq.id);
    } else if (transaction_type === 'damage') {
      db.prepare("UPDATE lab_equipment SET condition_status = 'damaged' WHERE id = ?").run(eq.id);
    }

    db.prepare(`
      INSERT INTO lab_equipment_transactions (equipment_id, user_id, quantity, transaction_type, due_date, status, remarks, handled_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(eq.id, req.body.user_id ? Number(req.body.user_id) : req.user.id, qty, transaction_type, due_date || null, transaction_type === 'issue' ? 'active' : 'resolved', remarks || null, req.user.id);
  })();

  logAudit({ userId: req.user.id, action: `LAB_EQUIPMENT_${transaction_type.toUpperCase()}`, module: 'labs', entityType: 'lab_equipment', entityId: eq.id, ip: req.ip });
  res.status(201).json({ message: `Equipment ${transaction_type} recorded.` });
});

// Mark issued item returned
router.patch('/transactions/:id/return', requireAuth, requireRoles(...LAB_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const tx = db.prepare('SELECT * FROM lab_equipment_transactions WHERE id = ?').get(id);
  if (!tx || tx.status !== 'active') return res.status(404).json({ error: 'Active issue transaction not found.' });

  db.transaction(() => {
    db.prepare("UPDATE lab_equipment_transactions SET status = 'returned', returned_at = datetime('now') WHERE id = ?").run(id);
    db.prepare('UPDATE lab_equipment SET available_qty = MIN(quantity, available_qty + ?) WHERE id = ?').run(tx.quantity, tx.equipment_id);
  })();
  res.json({ message: 'Equipment marked as returned.' });
});

module.exports = router;
