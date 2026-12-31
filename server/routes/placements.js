const express = require('express');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { uploadResume } = require('../middleware/upload');
const { notifyUsers, createNotification, logAudit } = require('../utils/helpers');

const router = express.Router();
const PLACEMENT_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.PLACEMENT_OFFICER, ROLES.HOD];

function evaluateEligibility(student, drive) {
  const reasons = [];
  if (student.cgpa < drive.min_cgpa) reasons.push(`CGPA ${student.cgpa} is below minimum ${drive.min_cgpa}`);
  if (student.arrears_count > drive.max_arrears) reasons.push(`Active arrears (${student.arrears_count}) exceed limit (${drive.max_arrears})`);
  if (drive.eligible_departments && drive.eligible_departments.trim() !== '') {
    const allowed = drive.eligible_departments.split(',').map(s => s.trim().toUpperCase());
    if (!allowed.includes(String(student.dept_code || '').toUpperCase())) {
      reasons.push(`Department ${student.dept_code} not in eligible list (${drive.eligible_departments})`);
    }
  }
  return { eligible: reasons.length === 0, reasons };
}

function analyzeSkillGap(requiredSkillsStr, studentSkillsStr) {
  const required = (requiredSkillsStr || '').split(',').map(s => s.trim()).filter(Boolean);
  const owned = (studentSkillsStr || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (required.length === 0) return { score: 100, matched: [], missing: [] };
  const matched = [];
  const missing = [];
  for (const r of required) {
    const reqNorm = r.toLowerCase();
    if (owned.some(o => o === reqNorm)) {
      matched.push(r);
    } else {
      missing.push(r);
    }
  }
  const score = Math.round((matched.length / required.length) * 100);
  return { score, matched, missing };
}

// Get companies, drives, applications, stats
router.get('/', requireAuth, (req, res) => {
  const companies = db.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM placement_drives pd WHERE pd.company_id = c.id) AS drive_count
    FROM companies c ORDER BY c.name
  `).all();

  let student = null;
  if (req.user.role_code === ROLES.STUDENT && req.user.student) {
    student = db.prepare(`
      SELECT s.*, d.code AS dept_code FROM students s JOIN departments d ON d.id = s.department_id WHERE s.id = ?
    `).get(req.user.student.id);
  }

  const drives = db.prepare(`
    SELECT pd.*, c.name AS company_name, c.industry, c.location,
           (SELECT COUNT(*) FROM placement_applications pa WHERE pa.drive_id = pd.id) AS applicant_count,
           (SELECT COUNT(*) FROM placement_applications pa WHERE pa.drive_id = pd.id AND pa.result_status = 'selected') AS selected_count
    FROM placement_drives pd
    JOIN companies c ON c.id = pd.company_id
    ORDER BY pd.id DESC
  `).all().map(d => ({
    ...d,
    my_eligibility: student ? evaluateEligibility(student, d) : null
  }));

  let appSql = `
    SELECT pa.*, pd.title AS drive_title, pd.drive_type, pd.package_lpa, pd.stipend, pd.required_skills,
           c.name AS company_name, s.register_number, s.cgpa, s.arrears_count, u.full_name AS student_name, d.code AS dept_code
    FROM placement_applications pa
    JOIN placement_drives pd ON pd.id = pa.drive_id
    JOIN companies c ON c.id = pd.company_id
    JOIN students s ON s.id = pa.student_id
    JOIN users u ON u.id = s.user_id
    JOIN departments d ON d.id = s.department_id
  `;
  const appParams = [];
  if (req.user.role_code === ROLES.STUDENT && req.user.student) {
    appSql += ' WHERE pa.student_id = ?';
    appParams.push(req.user.student.id);
  }
  const applications = db.prepare(appSql + ' ORDER BY pa.id DESC').all(...appParams);

  const deptStats = db.prepare(`
    SELECT d.code, d.name,
           COUNT(DISTINCT s.id) AS total_students,
           COUNT(DISTINCT CASE WHEN pa.result_status = 'selected' THEN pa.student_id END) AS placed_students
    FROM departments d
    LEFT JOIN students s ON s.department_id = d.id AND s.status = 'active'
    LEFT JOIN placement_applications pa ON pa.student_id = s.id
    GROUP BY d.id
  `).all();

  const companyStats = db.prepare(`
    SELECT c.name, COUNT(pa.id) AS total_applications,
           SUM(CASE WHEN pa.result_status = 'selected' THEN 1 ELSE 0 END) AS selected_count
    FROM companies c
    LEFT JOIN placement_drives pd ON pd.company_id = c.id
    LEFT JOIN placement_applications pa ON pa.drive_id = pd.id
    GROUP BY c.id
  `).all();

  res.json({ companies, drives, applications, stats: { dept_stats: deptStats, company_stats: companyStats } });
});

// Register company
router.post('/companies', requireAuth, requireRoles(...PLACEMENT_ROLES), (req, res) => {
  const b = req.body;
  if (!b.name) return res.status(400).json({ error: 'Company name is required.' });
  try {
    const info = db.prepare('INSERT INTO companies (name, industry, website, contact_name, contact_email, contact_phone, location) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(b.name.trim(), b.industry || null, b.website || null, b.contact_name || null, b.contact_email || null, b.contact_phone || null, b.location || null);
    res.status(201).json({ message: 'Company registered.', id: info.lastInsertRowid });
  } catch {
    res.status(409).json({ error: 'Company already exists.' });
  }
});

// Create placement drive
router.post('/drives', requireAuth, requireRoles(...PLACEMENT_ROLES), (req, res) => {
  const b = req.body;
  if (!b.company_id || !b.title) return res.status(400).json({ error: 'Company and job title are required.' });
  const info = db.prepare(`
    INSERT INTO placement_drives (company_id, title, drive_type, package_lpa, stipend, min_cgpa, max_arrears, eligible_departments, required_skills, description, drive_date, deadline, status, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)
  `).run(
    Number(b.company_id), b.title, b.drive_type || 'job', b.package_lpa || null, b.stipend || null,
    Number(b.min_cgpa) || 0, Number(b.max_arrears) || 0, b.eligible_departments || '',
    b.required_skills || '', b.description || null, b.drive_date || null, b.deadline || null, req.user.id
  );

  const studentUsers = db.prepare("SELECT id FROM users WHERE role_code = 'student' AND is_active = 1").all().map(u => u.id);
  notifyUsers(studentUsers, {
    title: `New Placement Drive: ${b.title}`,
    message: `A new ${b.drive_type || 'job'} opportunity is open. Check eligibility & apply.`,
    type: 'info', module: 'placements', linkHash: '#placements'
  });

  res.status(201).json({ message: 'Placement drive announced.', id: info.lastInsertRowid });
});

// Student applies to drive (with resume upload + eligibility check + rule-based skill gap analysis)
router.post('/drives/:id/apply', requireAuth, requireRoles(ROLES.STUDENT), uploadResume.single('resume'), (req, res) => {
  const driveId = Number(req.params.id);
  const drive = db.prepare('SELECT * FROM placement_drives WHERE id = ?').get(driveId);
  if (!drive || drive.status !== 'open') return res.status(400).json({ error: 'Drive is not open for applications.' });

  const student = db.prepare(`
    SELECT s.*, d.code AS dept_code FROM students s JOIN departments d ON d.id = s.department_id WHERE s.id = ?
  `).get(req.user.student?.id);
  if (!student) return res.status(400).json({ error: 'Student profile not found.' });

  const dup = db.prepare('SELECT id FROM placement_applications WHERE drive_id = ? AND student_id = ?').get(driveId, student.id);
  if (dup) return res.status(409).json({ error: 'You have already applied to this drive.' });

  const elig = evaluateEligibility(student, drive);
  const skillsList = req.body.skills_list || '';
  const gap = analyzeSkillGap(drive.required_skills, skillsList);
  const resumePath = req.file ? `/uploads/resumes/${req.file.filename}` : null;

  const resultStatus = elig.eligible ? 'eligible' : 'ineligible';
  const info = db.prepare(`
    INSERT INTO placement_applications (drive_id, student_id, resume_path, skills_list, skill_match_score, missing_skills, result_status, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(driveId, student.id, resumePath, skillsList, gap.score, gap.missing.join(', '), resultStatus, elig.reasons.join('; ') || null);

  res.status(201).json({
    message: elig.eligible ? 'Application submitted! You are eligible.' : 'Application logged as ineligible based on drive criteria.',
    application_id: info.lastInsertRowid,
    eligibility: elig,
    skill_gap: gap
  });
});

// Rule-based skill gap analyzer endpoint (preview before applying)
router.post('/skill-gap', requireAuth, (req, res) => {
  const { drive_id, skills_list } = req.body;
  const drive = db.prepare('SELECT required_skills, title FROM placement_drives WHERE id = ?').get(Number(drive_id));
  if (!drive) return res.status(404).json({ error: 'Drive not found.' });
  res.json({ drive_title: drive.title, ...analyzeSkillGap(drive.required_skills, skills_list) });
});

// Update application status (aptitude score, interview date, selection result)
router.patch('/applications/:id', requireAuth, requireRoles(...PLACEMENT_ROLES), (req, res) => {
  const id = Number(req.params.id);
  const app = db.prepare(`
    SELECT pa.*, s.user_id AS student_user_id, pd.title AS drive_title, c.name AS company_name
    FROM placement_applications pa
    JOIN students s ON s.id = pa.student_id
    JOIN placement_drives pd ON pd.id = pa.drive_id
    JOIN companies c ON c.id = pd.company_id
    WHERE pa.id = ?
  `).get(id);
  if (!app) return res.status(404).json({ error: 'Application not found.' });

  const b = req.body;
  db.prepare(`
    UPDATE placement_applications SET
      aptitude_score = COALESCE(?, aptitude_score),
      interview_date = COALESCE(?, interview_date),
      interview_status = COALESCE(?, interview_status),
      result_status = COALESCE(?, result_status),
      notes = COALESCE(?, notes),
      updated_at = datetime('now')
    WHERE id = ?
  `).run(
    b.aptitude_score !== undefined && b.aptitude_score !== '' ? Number(b.aptitude_score) : null,
    b.interview_date || null, b.interview_status || null, b.result_status || null, b.notes || null, id
  );

  if (b.result_status) {
    createNotification({
      userId: app.student_user_id,
      title: `Placement Update: ${app.company_name}`,
      message: `Your application status for ${app.drive_title} is now "${b.result_status}".`,
      type: b.result_status === 'selected' ? 'success' : b.result_status === 'rejected' ? 'danger' : 'info',
      module: 'placements', linkHash: '#placements'
    });
  }
  logAudit({ userId: req.user.id, action: 'PLACEMENT_APP_UPDATED', module: 'placements', entityType: 'placement_application', entityId: id, details: b, ip: req.ip });
  res.json({ message: 'Application updated.' });
});

module.exports = router;
