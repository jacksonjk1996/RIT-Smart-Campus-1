const express = require('express');
const bcrypt = require('bcrypt');
const { body, validationResult } = require('express-validator');
const rateLimit = require('express-rate-limit');
const { db } = require('../db/database');
const { requireAuth, requireRoles, hydrateUser, ROLES } = require('../middleware/auth');
const { generateSecureToken, hashToken } = require('../utils/security');
const { logAudit, sendEmail, createNotification, getSetting } = require('../utils/helpers');

const router = express.Router();

// Public login-page configuration (Super Admin controlled)
router.get('/public-config', (_req, res) => {
  const showDemoAccess = getSetting('show_demo_access', 'true') === 'true';
  const showDemoPasswords = getSetting('show_demo_passwords', 'true') === 'true';
  const institutionName = getSetting('institution_name', 'Rathinam Institute of Technology, Athipalayam, Coimbatore');

  const baseAccounts = [
    { label: 'Super Admin', id: 'superadmin' },
    { label: 'Principal', id: 'principal' },
    { label: 'HOD CSE (F1001)', id: 'F1001' },
    { label: 'Faculty (F1005)', id: 'F1005' },
    { label: 'Student (S1001)', id: 'S1001' },
    { label: 'Placement', id: 'placement' },
    { label: 'Transport', id: 'transport' },
    { label: 'Exams', id: 'examadmin' },
    { label: 'Security', id: 'security' },
    { label: 'Anti-Ragging Committee', id: 'committee' },
    { label: 'News Incharge', id: 'newsincharge' }
  ];

  // Security: ONLY send password over the API when BOTH toggles are ON
  const demoAccounts = showDemoAccess
    ? baseAccounts.map(a => (showDemoPasswords ? { ...a, password: 'demo123' } : { label: a.label, id: a.id }))
    : [];

  res.json({
    institution_name: institutionName,
    show_demo_access: showDemoAccess,
    show_demo_passwords: showDemoPasswords,
    demo_accounts: demoAccounts
  });
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  message: { error: 'Too many login attempts. Please try again later.' }
});

router.post(
  '/login',
  loginLimiter,
  [
    body('identifier').trim().notEmpty().withMessage('Username, register number, or email is required'),
    body('password').notEmpty().withMessage('Password is required')
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: errors.array()[0].msg, errors: errors.array() });
    }

    const { identifier, password } = req.body;
    const ip = req.ip || req.connection?.remoteAddress || '';
    const ua = req.headers['user-agent'] || '';

    try {
      // Allow login via username, email, student register number, faculty employee ID, or numeric user ID
      const cleanId = String(identifier).trim();
      let user = db.prepare(`
        SELECT * FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)
      `).get(cleanId, cleanId);

      if (!user) {
        const st = db.prepare('SELECT user_id FROM students WHERE LOWER(register_number) = LOWER(?)').get(cleanId);
        if (st) {
          user = db.prepare('SELECT * FROM users WHERE id = ?').get(st.user_id);
        }
      }

      if (!user) {
        const fac = db.prepare('SELECT user_id FROM faculty WHERE LOWER(employee_id) = LOWER(?)').get(cleanId);
        if (fac) {
          user = db.prepare('SELECT * FROM users WHERE id = ?').get(fac.user_id);
        }
      }

      if (!user && /^\d+$/.test(cleanId)) {
        user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(cleanId));
      }

      if (!user) {
        db.prepare(`
          INSERT INTO login_history (user_id, username_attempted, ip_address, user_agent, status, failure_reason)
          VALUES (NULL, ?, ?, ?, 'failed', 'User not found')
        `).run(identifier, ip, ua);
        return res.status(401).json({ error: 'Invalid credentials.' });
      }

      if (!user.is_active) {
        db.prepare(`
          INSERT INTO login_history (user_id, username_attempted, ip_address, user_agent, status, failure_reason)
          VALUES (?, ?, ?, ?, 'locked', 'Account deactivated')
        `).run(user.id, identifier, ip, ua);
        return res.status(403).json({ error: 'Your account has been deactivated. Contact the administrator.' });
      }

      const valid = await bcrypt.compare(password, user.password_hash);
      if (!valid) {
        db.prepare(`
          INSERT INTO login_history (user_id, username_attempted, ip_address, user_agent, status, failure_reason)
          VALUES (?, ?, ?, ?, 'failed', 'Incorrect password')
        `).run(user.id, identifier, ip, ua);
        return res.status(401).json({ error: 'Invalid credentials.' });
      }

      db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(user.id);
      db.prepare(`
        INSERT INTO login_history (user_id, username_attempted, ip_address, user_agent, status)
        VALUES (?, ?, ?, ?, 'success')
      `).run(user.id, identifier, ip, ua);

      req.session.regenerate(err => {
        if (err) return res.status(500).json({ error: 'Session creation failed.' });
        req.session.userId = user.id;
        req.session.roleCode = user.role_code;
        req.session.save(saveErr => {
          if (saveErr) return res.status(500).json({ error: 'Session save failed.' });
          const hydrated = hydrateUser(user.id);
          logAudit({ userId: user.id, action: 'LOGIN', module: 'auth', entityType: 'user', entityId: user.id, ip });
          return res.json({ message: 'Login successful', user: hydrated });
        });
      });
    } catch (err) {
      console.error('Login error:', err);
      return res.status(500).json({ error: 'Internal server error during login.' });
    }
  }
);

router.post('/logout', (req, res) => {
  const uid = req.session?.userId || null;
  const ip = req.ip || '';
  const ua = req.headers['user-agent'] || '';
  if (uid) {
    db.prepare(`
      INSERT INTO login_history (user_id, username_attempted, ip_address, user_agent, status)
      VALUES (?, NULL, ?, ?, 'logout')
    `).run(uid, ip, ua);
    logAudit({ userId: uid, action: 'LOGOUT', module: 'auth', entityType: 'user', entityId: uid, ip });
  }
  req.session.destroy(() => {
    res.clearCookie('scms.sid');
    res.json({ message: 'Logged out successfully.' });
  });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

router.post(
  '/change-password',
  requireAuth,
  [
    body('currentPassword').notEmpty().withMessage('Current password is required'),
    body('newPassword').isLength({ min: 8 }).withMessage('New password must be at least 8 characters')
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });

    const { currentPassword, newPassword } = req.body;
    const user = db.prepare('SELECT id, password_hash FROM users WHERE id = ?').get(req.user.id);
    const match = await bcrypt.compare(currentPassword, user.password_hash);
    if (!match) return res.status(400).json({ error: 'Current password is incorrect.' });

    const newHash = await bcrypt.hash(newPassword, 10);
    db.prepare("UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = datetime('now') WHERE id = ?").run(newHash, req.user.id);
    logAudit({ userId: req.user.id, action: 'CHANGE_PASSWORD', module: 'auth', entityType: 'user', entityId: req.user.id, ip: req.ip });
    createNotification({
      userId: req.user.id,
      title: 'Password Updated',
      message: 'Your account password was changed successfully.',
      type: 'success',
      module: 'auth'
    });
    res.json({ message: 'Password updated successfully.' });
  }
);

// Submit a password reset request (password is NOT changed until Super Admin approves!)
router.post(
  '/forgot-password',
  [
    body('identifier').trim().notEmpty().withMessage('Username, ID, or email is required'),
    body('newPassword').isLength({ min: 8 }).withMessage('New password must be at least 8 characters')
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });

    const cleanId = String(req.body.identifier || req.body.email || '').trim();
    const { newPassword, reason } = req.body;

    let user = db.prepare('SELECT id, username, email, full_name, is_active FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)').get(cleanId, cleanId);
    if (!user) {
      const st = db.prepare('SELECT user_id FROM students WHERE LOWER(register_number) = LOWER(?)').get(cleanId);
      if (st) user = db.prepare('SELECT id, username, email, full_name, is_active FROM users WHERE id = ?').get(st.user_id);
    }
    if (!user) {
      const fac = db.prepare('SELECT user_id FROM faculty WHERE LOWER(employee_id) = LOWER(?)').get(cleanId);
      if (fac) user = db.prepare('SELECT id, username, email, full_name, is_active FROM users WHERE id = ?').get(fac.user_id);
    }
    if (!user && /^\d+$/.test(cleanId)) {
      user = db.prepare('SELECT id, username, email, full_name, is_active FROM users WHERE id = ?').get(Number(cleanId));
    }

    // Return generic success message to avoid account enumeration
    const genericMsg = 'Password reset request sent to the Super Admin. Your password will be updated only after Super Admin approval.';
    if (!user || !user.is_active) {
      return res.json({ message: genericMsg, status: 'pending_approval' });
    }

    // Hash the requested new password immediately (never store plaintext)
    const newHash = await bcrypt.hash(newPassword, 10);
    // Cancel any older pending request for the same user so Super Admin sees the latest request cleanly
    db.prepare("DELETE FROM password_reset_requests WHERE user_id = ? AND status = 'pending'").run(user.id);
    const info = db.prepare(`
      INSERT INTO password_reset_requests (user_id, identifier_used, new_password_hash, reason, status)
      VALUES (?, ?, ?, ?, 'pending')
    `).run(user.id, cleanId, newHash, reason ? String(reason).trim().slice(0, 300) : null);

    // Notify Super Admin(s)
    const admins = db.prepare("SELECT id FROM users WHERE role_code = 'super_admin' AND is_active = 1").all();
    for (const a of admins) {
      createNotification({
        userId: a.id,
        title: 'Password Reset Approval Needed',
        message: `${user.full_name} (${user.username}) requested a password reset. Review in System Settings.`,
        type: 'warning',
        module: 'settings',
        linkHash: '#settings'
      });
    }

    await sendEmail({
      to: user.email,
      subject: 'Smart Campus - Password Reset Request Submitted',
      text: `Hello ${user.full_name},\n\nYour password reset request has been forwarded to the Super Admin for approval. Your existing password remains active until approved.`
    });

    logAudit({ userId: user.id, action: 'PASSWORD_RESET_REQUESTED', module: 'auth', entityType: 'password_reset_request', entityId: info.lastInsertRowid, ip: req.ip });

    res.status(201).json({ message: genericMsg, status: 'pending_approval' });
  }
);

// Direct self-reset disabled — Super Admin approval is mandatory
router.post('/reset-password', (_req, res) => {
  return res.status(403).json({ error: 'Password resets cannot be completed directly. Super Admin approval is required.' });
});

// Super Admin: List password reset requests
router.get('/password-reset-requests', requireAuth, requireRoles(ROLES.SUPER_ADMIN), (_req, res) => {
  const requests = db.prepare(`
    SELECT pr.id, pr.user_id, pr.identifier_used, pr.reason, pr.status,
           pr.reviewed_at, pr.review_remarks, pr.created_at,
           u.username, u.full_name, u.email, r.name AS role_name,
           ru.full_name AS reviewed_by_name
    FROM password_reset_requests pr
    JOIN users u ON u.id = pr.user_id
    JOIN roles r ON r.code = u.role_code
    LEFT JOIN users ru ON ru.id = pr.reviewed_by
    ORDER BY CASE pr.status WHEN 'pending' THEN 0 ELSE 1 END, pr.id DESC
  `).all();
  res.json({ requests, pending_count: requests.filter(x => x.status === 'pending').length });
});

// Super Admin: Approve or Reject a password reset request
router.patch('/password-reset-requests/:id', requireAuth, requireRoles(ROLES.SUPER_ADMIN), (req, res) => {
  const id = Number(req.params.id);
  const { action, remarks = '' } = req.body;
  if (!['approve', 'reject'].includes(action)) {
    return res.status(400).json({ error: 'Action must be approve or reject.' });
  }

  const pr = db.prepare(`
    SELECT pr.*, u.full_name, u.username, u.email FROM password_reset_requests pr JOIN users u ON u.id = pr.user_id WHERE pr.id = ?
  `).get(id);
  if (!pr) return res.status(404).json({ error: 'Password reset request not found.' });
  if (pr.status !== 'pending') return res.status(400).json({ error: `This request has already been ${pr.status}.` });

  if (action === 'approve') {
    db.transaction(() => {
      db.prepare("UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = datetime('now') WHERE id = ?")
        .run(pr.new_password_hash, pr.user_id);
      db.prepare("UPDATE password_reset_requests SET status = 'approved', reviewed_by = ?, reviewed_at = datetime('now'), review_remarks = ? WHERE id = ?")
        .run(req.user.id, remarks || 'Approved by Super Admin', id);
    })();

    createNotification({
      userId: pr.user_id,
      title: 'Password Reset Approved',
      message: 'The Super Admin approved your password reset request. You can now log in with your new password.',
      type: 'success',
      module: 'auth'
    });
    logAudit({ userId: req.user.id, action: 'PASSWORD_RESET_APPROVED', module: 'auth', entityType: 'user', entityId: pr.user_id, details: { target: pr.username }, ip: req.ip });
    return res.json({ message: `Password reset approved for ${pr.full_name} (${pr.username}). New password is now active.` });
  }

  db.prepare("UPDATE password_reset_requests SET status = 'rejected', reviewed_by = ?, reviewed_at = datetime('now'), review_remarks = ? WHERE id = ?")
    .run(req.user.id, remarks || 'Rejected by Super Admin', id);

  createNotification({
    userId: pr.user_id,
    title: 'Password Reset Rejected',
    message: `Your password reset request was rejected by the Super Admin.${remarks ? ' Remarks: ' + remarks : ''} Your previous password remains unchanged.`,
    type: 'danger',
    module: 'auth'
  });
  logAudit({ userId: req.user.id, action: 'PASSWORD_RESET_REJECTED', module: 'auth', entityType: 'user', entityId: pr.user_id, details: { target: pr.username }, ip: req.ip });
  res.json({ message: `Password reset rejected for ${pr.full_name} (${pr.username}). Existing password was not changed.` });
});

router.get('/login-history', requireAuth, (req, res) => {
  const isAdmin = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL].includes(req.user.role_code);
  const limit = Math.min(200, parseInt(req.query.limit, 10) || 50);
  if (isAdmin && req.query.scope === 'all') {
    const rows = db.prepare(`
      SELECT lh.*, u.full_name, u.username, u.role_code
      FROM login_history lh
      LEFT JOIN users u ON u.id = lh.user_id
      ORDER BY lh.id DESC LIMIT ?
    `).all(limit);
    return res.json({ history: rows });
  }
  const rows = db.prepare(`
    SELECT lh.*, u.full_name, u.username, u.role_code
    FROM login_history lh
    LEFT JOIN users u ON u.id = lh.user_id
    WHERE lh.user_id = ?
    ORDER BY lh.id DESC LIMIT ?
  `).all(req.user.id, limit);
  res.json({ history: rows });
});

router.patch('/users/:id/status', requireAuth, requireRoles(ROLES.SUPER_ADMIN), (req, res) => {
  const targetId = Number(req.params.id);
  const { is_active } = req.body;
  if (targetId === req.user.id && !is_active) {
    return res.status(400).json({ error: 'You cannot deactivate your own Super Admin account.' });
  }
  db.prepare("UPDATE users SET is_active = ?, updated_at = datetime('now') WHERE id = ?").run(is_active ? 1 : 0, targetId);
  logAudit({ userId: req.user.id, action: is_active ? 'USER_ACTIVATED' : 'USER_DEACTIVATED', module: 'auth', entityType: 'user', entityId: targetId, ip: req.ip });
  res.json({ message: `Account ${is_active ? 'activated' : 'deactivated'}.` });
});

router.get('/roles', requireAuth, (_req, res) => {
  res.json({ roles: db.prepare('SELECT * FROM roles ORDER BY name').all() });
});

module.exports = router;
