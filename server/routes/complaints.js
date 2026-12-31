const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { uploadComplaint } = require('../middleware/upload');
const { generateCode } = require('../utils/security');
const { logAudit, createNotification, notifyUsers } = require('../utils/helpers');

const router = express.Router();
const VALID_STATUSES = ['Submitted', 'Under Review', 'Assigned', 'In Progress', 'Resolved', 'Closed', 'Rejected'];
const HANDLER_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY];

// List complaints + analytics
router.get('/', requireAuth, (req, res) => {
  const { status, priority, category, department_id, search } = req.query;
  const isHandler = HANDLER_ROLES.includes(req.user.role_code);
  let where = ' WHERE 1=1';
  const params = [];

  if (!isHandler) {
    where += ' AND c.submitted_by = ?';
    params.push(req.user.id);
  }
  if (status) { where += ' AND c.status = ?'; params.push(status); }
  if (priority) { where += ' AND c.priority = ?'; params.push(priority); }
  if (category) { where += ' AND c.category = ?'; params.push(category); }
  if (department_id) { where += ' AND c.department_id = ?'; params.push(Number(department_id)); }
  if (search) {
    where += ' AND (c.complaint_code LIKE ? OR c.title LIKE ? OR c.description LIKE ?)';
    const q = `%${search}%`;
    params.push(q, q, q);
  }

  const complaints = db.prepare(`
    SELECT c.*, su.full_name AS submitted_by_name, su.role_code AS submitted_by_role,
           au.full_name AS assigned_to_name, d.code AS dept_code, d.name AS dept_name
    FROM complaints c
    JOIN users su ON su.id = c.submitted_by
    LEFT JOIN users au ON au.id = c.assigned_to
    LEFT JOIN departments d ON d.id = c.department_id
    ${where}
    ORDER BY c.id DESC
  `).all(...params);

  const analytics = {
    total: db.prepare('SELECT COUNT(*) AS c FROM complaints').get().c,
    pending: db.prepare("SELECT COUNT(*) AS c FROM complaints WHERE status NOT IN ('Resolved','Closed','Rejected')").get().c,
    resolved: db.prepare("SELECT COUNT(*) AS c FROM complaints WHERE status IN ('Resolved','Closed')").get().c,
    escalated: db.prepare('SELECT COUNT(*) AS c FROM complaints WHERE escalation_level > 0').get().c,
    by_status: db.prepare('SELECT status, COUNT(*) AS count FROM complaints GROUP BY status').all(),
    by_category: db.prepare('SELECT category, COUNT(*) AS count FROM complaints GROUP BY category').all()
  };

  const staff = isHandler
    ? db.prepare("SELECT id, full_name, role_code FROM users WHERE is_active = 1 AND role_code IN ('super_admin','principal','hod','faculty') ORDER BY full_name").all()
    : [];

  res.json({ complaints, analytics, staff });
});

// Register complaint
router.post('/', requireAuth, uploadComplaint.single('attachment'), (req, res) => {
  const b = req.body;
  if (!b.category || !b.title || !b.description) {
    return res.status(400).json({ error: 'Category, title, and description are required.' });
  }
  const code = generateCode('CMP');
  const attachmentPath = req.file ? `/uploads/complaints/${req.file.filename}` : null;
  const deptId = b.department_id ? Number(b.department_id) : req.user.department_id;

  const id = db.transaction(() => {
    const info = db.prepare(`
      INSERT INTO complaints (complaint_code, submitted_by, category, title, description, department_id, location, priority, attachment_path, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Submitted')
    `).run(code, req.user.id, b.category, b.title, b.description, deptId || null, b.location || null, b.priority || 'medium', attachmentPath);

    db.prepare('INSERT INTO complaint_history (complaint_id, old_status, new_status, changed_by, note) VALUES (?, NULL, ?, ?, ?)')
      .run(info.lastInsertRowid, 'Submitted', req.user.id, 'Complaint submitted');
    return Number(info.lastInsertRowid);
  })();

  const admins = db.prepare("SELECT id FROM users WHERE role_code IN ('super_admin','hod','principal') AND is_active = 1").all().map(u => u.id);
  notifyUsers(admins, {
    title: `New Complaint: ${code}`,
    message: `[${(b.priority || 'medium').toUpperCase()}] ${b.title} (${b.category})`,
    type: b.priority === 'critical' || b.priority === 'high' ? 'danger' : 'warning',
    module: 'complaints', linkHash: '#complaints'
  });

  logAudit({ userId: req.user.id, action: 'COMPLAINT_SUBMITTED', module: 'complaints', entityType: 'complaint', entityId: id, ip: req.ip });
  res.status(201).json({ message: `Complaint ${code} submitted successfully.`, id, complaint_code: code });
});

// Complaint details with full history
router.get('/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const complaint = db.prepare(`
    SELECT c.*, su.full_name AS submitted_by_name, au.full_name AS assigned_to_name, d.code AS dept_code
    FROM complaints c
    JOIN users su ON su.id = c.submitted_by
    LEFT JOIN users au ON au.id = c.assigned_to
    LEFT JOIN departments d ON d.id = c.department_id
    WHERE c.id = ?
  `).get(id);
  if (!complaint) return res.status(404).json({ error: 'Complaint not found.' });
  if (complaint.submitted_by !== req.user.id && !HANDLER_ROLES.includes(req.user.role_code)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const history = db.prepare(`
    SELECT ch.*, u.full_name AS changed_by_name, u.role_code
    FROM complaint_history ch JOIN users u ON u.id = ch.changed_by
    WHERE ch.complaint_id = ? ORDER BY ch.id ASC
  `).all(id);
  res.json({ complaint, history });
});

// Update status / assign / escalate
router.patch('/:id', requireAuth, requireRoles(...HANDLER_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM complaints WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Complaint not found.' });

  const { status, assigned_to, priority, resolution_notes, note, escalate } = req.body;
  const nextStatus = status && VALID_STATUSES.includes(status) ? status : existing.status;
  const nextEscalation = escalate ? existing.escalation_level + 1 : existing.escalation_level;

  db.transaction(() => {
    db.prepare(`
      UPDATE complaints SET
        status = ?, assigned_to = ?, priority = COALESCE(?, priority),
        resolution_notes = COALESCE(?, resolution_notes),
        escalation_level = ?,
        resolved_at = CASE WHEN ? IN ('Resolved','Closed') AND resolved_at IS NULL THEN datetime('now') ELSE resolved_at END,
        updated_at = datetime('now')
      WHERE id = ?
    `).run(
      nextStatus,
      assigned_to !== undefined ? (assigned_to ? Number(assigned_to) : null) : existing.assigned_to,
      priority || null,
      resolution_notes !== undefined ? resolution_notes : null,
      nextEscalation,
      nextStatus,
      id
    );

    const logNote = escalate
      ? `Escalated to level ${nextEscalation}. ${note || ''}`
      : (note || resolution_notes || `Status updated to ${nextStatus}`);
    db.prepare('INSERT INTO complaint_history (complaint_id, old_status, new_status, changed_by, note) VALUES (?, ?, ?, ?, ?)')
      .run(id, existing.status, nextStatus, req.user.id, logNote);
  })();

  createNotification({
    userId: existing.submitted_by,
    title: `Complaint ${existing.complaint_code} Updated`,
    message: `Status changed to "${nextStatus}".${resolution_notes ? ' Resolution: ' + resolution_notes : ''}`,
    type: nextStatus === 'Resolved' || nextStatus === 'Closed' ? 'success' : nextStatus === 'Rejected' ? 'danger' : 'info',
    module: 'complaints', linkHash: '#complaints'
  });

  if (assigned_to && Number(assigned_to) !== existing.assigned_to) {
    createNotification({
      userId: Number(assigned_to),
      title: `Complaint Assigned: ${existing.complaint_code}`,
      message: `You have been assigned: "${existing.title}".`,
      type: 'warning', module: 'complaints', linkHash: '#complaints'
    });
  }

  logAudit({ userId: req.user.id, action: 'COMPLAINT_UPDATED', module: 'complaints', entityType: 'complaint', entityId: id, details: { status: nextStatus, escalate }, ip: req.ip });
  res.json({ message: 'Complaint updated.' });
});

// Resolution feedback by submitter
router.post('/:id/feedback', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const comp = db.prepare('SELECT * FROM complaints WHERE id = ?').get(id);
  if (!comp || comp.submitted_by !== req.user.id) {
    return res.status(403).json({ error: 'Only the complaint submitter can submit feedback.' });
  }
  const { rating, comment } = req.body;
  if (!rating || rating < 1 || rating > 5) return res.status(400).json({ error: 'Rating 1-5 is required.' });
  db.prepare("UPDATE complaints SET feedback_rating = ?, feedback_comment = ?, updated_at = datetime('now') WHERE id = ?")
    .run(Number(rating), comment || null, id);
  res.json({ message: 'Feedback submitted. Thank you!' });
});

module.exports = router;
