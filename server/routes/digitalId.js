const express = require('express');
const QRCode = require('qrcode');
const PDFDocument = require('pdfkit');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { generateSecureToken, hashToken, generateCode } = require('../utils/security');
const { todayStr, logAudit } = require('../utils/helpers');

const router = express.Router();
const VERIFY_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.SECURITY, ROLES.EXAM_ADMIN, ROLES.FACULTY];

function ensureUserCard(user) {
  let card = db.prepare('SELECT * FROM digital_ids WHERE user_id = ?').get(user.id);
  if (!card) {
    const idType = user.role_code === 'student' ? 'student' : ['faculty', 'hod'].includes(user.role_code) ? 'faculty' : 'staff';
    const cardNumber = user.student?.register_number || user.faculty?.employee_id || `EMP-${String(user.id).padStart(4, '0')}`;
    const publicCode = generateCode('SCID');
    const info = db.prepare(`
      INSERT INTO digital_ids (user_id, card_number, id_type, token_hash, public_code, issued_date, valid_until, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    `).run(user.id, cardNumber, idType, hashToken(generateSecureToken(24)), publicCode, todayStr(), `${new Date().getFullYear() + 3}-06-30`);
    card = db.prepare('SELECT * FROM digital_ids WHERE id = ?').get(info.lastInsertRowid);
  }
  return card;
}

// Get current user's digital ID card with non-sensitive QR code
router.get('/me', requireAuth, async (req, res) => {
  const card = ensureUserCard(req.user);
  // QR exposes ONLY non-sensitive public verification code — no email, phone, DOB, address!
  const qrPayload = JSON.stringify({ v: 1, t: 'scms_id', code: card.public_code });
  const qrDataUrl = await QRCode.toDataURL(qrPayload, { width: 240, margin: 1, color: { dark: '#14213D', light: '#FFFFFF' } });

  res.json({
    card: {
      id: card.id,
      card_number: card.card_number,
      public_code: card.public_code,
      id_type: card.id_type,
      issued_date: card.issued_date,
      valid_until: card.valid_until,
      is_active: card.is_active,
      full_name: req.user.full_name,
      role_name: req.user.role_name,
      department_name: req.user.department_name || 'Administration',
      department_code: req.user.department_code || 'ADMIN',
      academic_year: req.user.student?.academic_year || '2026-2027',
      photo_url: req.user.photo_url
    },
    qr_data_url: qrDataUrl
  });
});

// Admin list of all digital ID cards
router.get('/', requireAuth, requireRoles(ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.SECURITY), (req, res) => {
  const { search } = req.query;
  let where = ' WHERE 1=1';
  const params = [];
  if (search) {
    where += ' AND (di.card_number LIKE ? OR di.public_code LIKE ? OR u.full_name LIKE ?)';
    const q = `%${search}%`;
    params.push(q, q, q);
  }
  const cards = db.prepare(`
    SELECT di.id, di.user_id, di.card_number, di.public_code, di.id_type, di.issued_date, di.valid_until, di.is_active,
           u.full_name, u.role_code, u.photo_url, d.code AS dept_code, d.name AS dept_name
    FROM digital_ids di
    JOIN users u ON u.id = di.user_id
    LEFT JOIN departments d ON d.id = u.department_id
    ${where}
    ORDER BY di.id DESC
  `).all(...params);
  res.json({ cards });
});

// Server-side QR verification (returns minimal non-sensitive verification result)
router.post('/verify', requireAuth, requireRoles(...VERIFY_ROLES), (req, res) => {
  let code = String(req.body.code || '').trim();
  if (code.startsWith('{')) {
    try {
      const parsed = JSON.parse(code);
      if (parsed.t === 'scms_id' && parsed.code) code = parsed.code;
    } catch { /* use raw */ }
  }
  if (!code) return res.status(400).json({ error: 'Public ID code or QR payload is required.' });

  const card = db.prepare(`
    SELECT di.card_number, di.public_code, di.id_type, di.issued_date, di.valid_until, di.is_active,
           u.full_name, u.is_active AS user_active, u.photo_url, r.name AS role_name, d.name AS dept_name, d.code AS dept_code
    FROM digital_ids di
    JOIN users u ON u.id = di.user_id
    JOIN roles r ON r.code = u.role_code
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE UPPER(di.public_code) = UPPER(?) OR UPPER(di.card_number) = UPPER(?)
  `).get(code, code);

  if (!card) return res.status(404).json({ valid: false, error: 'Digital ID not found in campus registry.' });
  const isValid = Boolean(card.is_active && card.user_active && card.valid_until >= todayStr());
  res.json({
    valid: isValid,
    status: isValid ? 'VERIFIED_ACTIVE' : (!card.is_active || !card.user_active ? 'DEACTIVATED' : 'EXPIRED'),
    holder: {
      full_name: card.full_name,
      card_number: card.card_number,
      public_code: card.public_code,
      id_type: card.id_type,
      role_name: card.role_name,
      department: card.dept_name || 'Administration',
      valid_until: card.valid_until,
      photo_url: card.photo_url
    }
  });
});

// Activate / Deactivate Digital ID
router.patch('/:id/status', requireAuth, requireRoles(ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD), (req, res) => {
  const id = Number(req.params.id);
  const { is_active } = req.body;
  db.prepare('UPDATE digital_ids SET is_active = ? WHERE id = ?').run(is_active ? 1 : 0, id);
  logAudit({ userId: req.user.id, action: is_active ? 'DIGITAL_ID_ACTIVATED' : 'DIGITAL_ID_DEACTIVATED', module: 'digital_id', entityType: 'digital_id', entityId: id, ip: req.ip });
  res.json({ message: `Digital ID ${is_active ? 'activated' : 'deactivated'}.` });
});

// Download printable PDF ID card
router.get('/me/pdf', requireAuth, async (req, res) => {
  const card = ensureUserCard(req.user);
  const qrPayload = JSON.stringify({ v: 1, t: 'scms_id', code: card.public_code });
  const qrBuffer = await QRCode.toBuffer(qrPayload, { width: 160, margin: 1 });

  const doc = new PDFDocument({ size: [260, 410], margin: 0 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="digital_id_${card.card_number}.pdf"`);
  doc.pipe(res);

  doc.rect(0, 0, 260, 92).fill('#14213D');
  doc.rect(0, 92, 260, 6).fill('#0D9488');
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(13).text('SMART CAMPUS ID CARD', 0, 24, { align: 'center' });
  const instName = require('../utils/helpers').getSetting('institution_name', 'Rathinam Institute of Technology, Athipalayam, Coimbatore');
  doc.font('Helvetica').fontSize(7).fillColor('#CBD5E1').text(instName, 10, 44, { width: 240, align: 'center' });
  doc.fontSize(8).fillColor('#93C5FD').text(card.id_type.toUpperCase() + ' IDENTITY PASS', 0, 64, { align: 'center' });

  doc.fillColor('#14213D').font('Helvetica-Bold').fontSize(14).text(req.user.full_name, 16, 122, { width: 228, align: 'center' });
  doc.fillColor('#2563EB').font('Helvetica-Bold').fontSize(11).text(card.card_number, 16, 148, { width: 228, align: 'center' });
  doc.fillColor('#475569').font('Helvetica').fontSize(9.5).text(req.user.department_name || 'Administration', 16, 168, { width: 228, align: 'center' });
  doc.text(`Role: ${req.user.role_name}`, 16, 184, { width: 228, align: 'center' });

  doc.image(qrBuffer, 70, 208, { width: 120, height: 120 });

  doc.fillColor('#64748B').font('Helvetica').fontSize(8).text(`Verify Code: ${card.public_code}`, 0, 336, { align: 'center' });
  doc.text(`Valid Until: ${card.valid_until}`, 0, 350, { align: 'center' });
  doc.rect(0, 376, 260, 34).fill('#F5F7FB');
  doc.fillColor('#14213D').fontSize(7.5).text(card.is_active ? 'STATUS: ACTIVE' : 'STATUS: DEACTIVATED', 0, 389, { align: 'center' });
  doc.end();
});

module.exports = router;
