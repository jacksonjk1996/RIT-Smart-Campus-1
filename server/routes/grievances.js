const express = require('express');
const path = require('path');
const fs = require('fs');
const rateLimit = require('express-rate-limit');
const { body, validationResult } = require('express-validator');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { uploadGrievanceEvidence } = require('../middleware/upload');
const { generateCode, generateNumericPin, hashToken, safeCompare } = require('../utils/security');
const { notifyUsers, logAudit, todayStr } = require('../utils/helpers');

const router = express.Router();

// Strictly Principal, Super Admin, and Anti-Ragging Committee ONLY — NEVER Faculty/HOD/Student/Other!
const COMMITTEE_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.ANTI_RAGGING_COMMITTEE];

const submitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  message: { error: 'Too many submissions from this network. Please wait before trying again.' }
});

// ================= ANONYMOUS SUBMIT (WORKS LOGGED-IN OR PUBLIC, ZERO IDENTITY STORED!) =================
router.post(
  '/submit',
  submitLimiter,
  uploadGrievanceEvidence.single('evidence'),
  [
    body('category').trim().notEmpty().withMessage('Category is required'),
    body('title').trim().isLength({ min: 4, max: 180 }).withMessage('Title must be between 4 and 180 characters'),
    body('description').trim().isLength({ min: 10, max: 4000 }).withMessage('Description must be at least 10 characters')
  ],
  (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: errors.array()[0].msg });
    }

    const b = req.body;
    const allowedCategories = [
      'Anti-Ragging', 'Harassment', 'Discrimination', 'Campus Safety',
      'Academic Grievance', 'Hostel / Mess Grievance', 'Administrative / Whistleblower'
    ];
    const category = allowedCategories.includes(b.category) ? b.category : 'Academic Grievance';

    // Anti-ragging and harassment automatically default to critical if not specified higher
    const validSev = ['low', 'medium', 'high', 'critical'];
    let severity = validSev.includes(b.severity) ? b.severity : (category === 'Anti-Ragging' ? 'critical' : 'high');
    if (category === 'Anti-Ragging') severity = 'critical';

    const ticketCode = generateCode('GRV');
    const trackingPin = generateNumericPin(6);
    const pinHash = hashToken(trackingPin);
    const evidenceFile = req.file ? req.file.filename : null;

    // PRIVACY GUARANTEE: Do NOT store req.user.id, student_id, username, email, or req.ip!
    const info = db.transaction(() => {
      const ins = db.prepare(`
        INSERT INTO anonymous_grievances (
          ticket_code, tracking_pin_hash, category, severity, title, description,
          incident_date, location, involved_details, evidence_path, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Submitted')
      `).run(
        ticketCode, pinHash, category, severity,
        b.title.trim(), b.description.trim(),
        b.incident_date || todayStr(),
        b.location ? b.location.trim() : null,
        b.involved_details ? b.involved_details.trim() : null,
        evidenceFile
      );

      db.prepare(`
        INSERT INTO grievance_updates (grievance_id, old_status, new_status, updated_by_user_id, internal_note, public_message)
        VALUES (?, NULL, 'Submitted', NULL, 'Received via anonymous confidential box.', 'Your confidential report has been logged and routed exclusively to the Principal and Anti-Ragging Committee.')
      `).run(ins.lastInsertRowid);
      return Number(ins.lastInsertRowid);
    })();

    // Alert ONLY Principal, Super Admin, and Anti-Ragging Committee (never faculty/HOD/students!)
    const committeeUsers = db.prepare(`
      SELECT id FROM users WHERE is_active = 1 AND role_code IN ('super_admin', 'principal', 'anti_ragging_committee')
    `).all().map(u => u.id);

    notifyUsers(committeeUsers, {
      title: `Confidential Report: ${ticketCode}`,
      message: `[${severity.toUpperCase()}] New anonymous ${category} report submitted. Review in Grievance Box.`,
      type: severity === 'critical' ? 'danger' : 'warning',
      module: 'grievances',
      linkHash: '#grievances'
    });

    // Deliberately NO userId and NO ip passed to audit log for submitter anonymity
    res.status(201).json({
      message: 'Your anonymous report has been securely submitted. Save your Ticket Code and Tracking PIN to check status later.',
      ticket_code: ticketCode,
      tracking_pin: trackingPin,
      category,
      severity,
      status: 'Submitted',
      id: undefined // don't expose sequential DB ID publicly
    });
  }
);

// ================= ANONYMOUS TICKET TRACKING (NO LOGIN NEEDED, REQUIRES CODE + PIN) =================
router.post('/track', submitLimiter, (req, res) => {
  const ticketCode = String(req.body.ticket_code || '').trim().toUpperCase();
  const trackingPin = String(req.body.tracking_pin || '').trim();
  if (!ticketCode || !trackingPin) {
    return res.status(400).json({ error: 'Both Ticket Code and 6-digit Tracking PIN are required.' });
  }

  const g = db.prepare(`
    SELECT id, ticket_code, tracking_pin_hash, category, severity, title, incident_date, location,
           status, public_response, created_at, updated_at, resolved_at
    FROM anonymous_grievances WHERE UPPER(ticket_code) = ?
  `).get(ticketCode);

  if (!g || !safeCompare(hashToken(trackingPin), g.tracking_pin_hash)) {
    return res.status(404).json({ error: 'No matching report found for that Ticket Code and PIN.' });
  }

  // Expose ONLY public status updates — never internal_note or committee member identity!
  const updates = db.prepare(`
    SELECT old_status, new_status, public_message, created_at
    FROM grievance_updates
    WHERE grievance_id = ? AND public_message IS NOT NULL
    ORDER BY id ASC
  `).all(g.id);

  res.json({
    ticket: {
      ticket_code: g.ticket_code,
      category: g.category,
      severity: g.severity,
      title: g.title,
      incident_date: g.incident_date,
      location: g.location,
      status: g.status,
      public_response: g.public_response,
      created_at: g.created_at,
      updated_at: g.updated_at,
      resolved_at: g.resolved_at
    },
    updates
  });
});

// ================= STRICTLY PRINCIPAL / SUPER ADMIN / COMMITTEE ONLY =================

router.get('/', requireAuth, requireRoles(...COMMITTEE_ROLES), (req, res) => {
  const { status, category, severity, search } = req.query;
  let where = ' WHERE 1=1';
  const params = [];
  if (status) { where += ' AND g.status = ?'; params.push(status); }
  if (category) { where += ' AND g.category = ?'; params.push(category); }
  if (severity) { where += ' AND g.severity = ?'; params.push(severity); }
  if (search) {
    where += ' AND (g.ticket_code LIKE ? OR g.title LIKE ? OR g.description LIKE ?)';
    const q = `%${search}%`;
    params.push(q, q, q);
  }

  const grievances = db.prepare(`
    SELECT g.id, g.ticket_code, g.category, g.severity, g.title, g.description, g.incident_date,
           g.location, g.involved_details, g.status, g.assigned_to_user_id, g.committee_notes,
           g.public_response, g.created_at, g.updated_at, g.resolved_at,
           CASE WHEN g.evidence_path IS NOT NULL THEN 1 ELSE 0 END AS has_evidence,
           u.full_name AS assigned_to_name
    FROM anonymous_grievances g
    LEFT JOIN users u ON u.id = g.assigned_to_user_id
    ${where}
    ORDER BY CASE g.severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, g.id DESC
  `).all(...params);

  const analytics = {
    total: db.prepare('SELECT COUNT(*) AS c FROM anonymous_grievances').get().c,
    open: db.prepare("SELECT COUNT(*) AS c FROM anonymous_grievances WHERE status NOT IN ('Resolved','Closed')").get().c,
    critical: db.prepare("SELECT COUNT(*) AS c FROM anonymous_grievances WHERE severity = 'critical' AND status NOT IN ('Resolved','Closed')").get().c,
    anti_ragging: db.prepare("SELECT COUNT(*) AS c FROM anonymous_grievances WHERE category = 'Anti-Ragging'").get().c,
    resolved: db.prepare("SELECT COUNT(*) AS c FROM anonymous_grievances WHERE status IN ('Resolved','Closed')").get().c,
    by_category: db.prepare('SELECT category, COUNT(*) AS count FROM anonymous_grievances GROUP BY category').all()
  };

  const committeeMembers = db.prepare(`
    SELECT id, full_name, role_code FROM users
    WHERE is_active = 1 AND role_code IN ('super_admin', 'principal', 'anti_ragging_committee')
    ORDER BY full_name
  `).all();

  res.json({ grievances, analytics, committee_members: committeeMembers });
});

router.get('/:id', requireAuth, requireRoles(...COMMITTEE_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const g = db.prepare(`
    SELECT g.id, g.ticket_code, g.category, g.severity, g.title, g.description, g.incident_date,
           g.location, g.involved_details, g.status, g.assigned_to_user_id, g.committee_notes,
           g.public_response, g.created_at, g.updated_at, g.resolved_at,
           CASE WHEN g.evidence_path IS NOT NULL THEN 1 ELSE 0 END AS has_evidence,
           u.full_name AS assigned_to_name
    FROM anonymous_grievances g
    LEFT JOIN users u ON u.id = g.assigned_to_user_id
    WHERE g.id = ?
  `).get(id);
  if (!g) return res.status(404).json({ error: 'Grievance ticket not found.' });

  const updates = db.prepare(`
    SELECT gu.*, u.full_name AS updated_by_name
    FROM grievance_updates gu
    LEFT JOIN users u ON u.id = gu.updated_by_user_id
    WHERE gu.grievance_id = ?
    ORDER BY gu.id ASC
  `).all(id);

  res.json({ grievance: g, updates });
});

// Download/view evidence strictly for Principal / Super Admin / Committee
router.get('/:id/evidence', requireAuth, requireRoles(...COMMITTEE_ROLES), (req, res) => {
  const g = db.prepare('SELECT evidence_path, ticket_code FROM anonymous_grievances WHERE id = ?').get(Number(req.params.id));
  if (!g || !g.evidence_path) return res.status(404).json({ error: 'No evidence attached to this report.' });
  const filePath = path.resolve(process.cwd(), 'uploads', 'grievances', path.basename(g.evidence_path));
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Evidence file not found on disk.' });
  res.sendFile(filePath);
});

router.patch('/:id', requireAuth, requireRoles(...COMMITTEE_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM anonymous_grievances WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Grievance ticket not found.' });

  const validStatuses = ['Submitted', 'Under Review', 'Investigating', 'Action Taken', 'Resolved', 'Closed'];
  const nextStatus = req.body.status && validStatuses.includes(req.body.status) ? req.body.status : existing.status;
  const assignedTo = req.body.assigned_to_user_id !== undefined
    ? (req.body.assigned_to_user_id ? Number(req.body.assigned_to_user_id) : null)
    : existing.assigned_to_user_id;
  const committeeNotes = req.body.committee_notes !== undefined ? req.body.committee_notes : existing.committee_notes;
  const publicResponse = req.body.public_response !== undefined ? req.body.public_response : existing.public_response;
  const internalNote = req.body.internal_note || null;
  const publicMessage = req.body.public_message || (req.body.public_response ? req.body.public_response : null);

  db.transaction(() => {
    db.prepare(`
      UPDATE anonymous_grievances SET
        status = ?, assigned_to_user_id = ?, committee_notes = ?, public_response = ?,
        resolved_at = CASE WHEN ? IN ('Resolved','Closed') AND resolved_at IS NULL THEN datetime('now') ELSE resolved_at END,
        updated_at = datetime('now')
      WHERE id = ?
    `).run(nextStatus, assignedTo, committeeNotes, publicResponse, nextStatus, id);

    db.prepare(`
      INSERT INTO grievance_updates (grievance_id, old_status, new_status, updated_by_user_id, internal_note, public_message)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, existing.status, nextStatus, req.user.id, internalNote || `Status updated to ${nextStatus}`, publicMessage);
  })();

  logAudit({
    userId: req.user.id,
    action: 'GRIEVANCE_REVIEWED',
    module: 'grievances',
    entityType: 'anonymous_grievance',
    entityId: existing.ticket_code,
    details: { status: nextStatus },
    ip: req.ip
  });

  res.json({ message: `Ticket ${existing.ticket_code} updated to ${nextStatus}.` });
});

module.exports = router;
