const { db } = require('../db/database');

const ROLES = {
  SUPER_ADMIN: 'super_admin',
  PRINCIPAL: 'principal',
  HOD: 'hod',
  FACULTY: 'faculty',
  STUDENT: 'student',
  PLACEMENT_OFFICER: 'placement_officer',
  TRANSPORT_ADMIN: 'transport_admin',
  EXAM_ADMIN: 'exam_admin',
  SECURITY: 'security',
  ANTI_RAGGING_COMMITTEE: 'anti_ragging_committee',
  NEWS_INCHARGE: 'news_incharge'
};

// Module-level navigation visibility and access control
const MODULE_PERMISSIONS = {
  dashboard: Object.values(ROLES),
  students: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY, ROLES.PLACEMENT_OFFICER, ROLES.EXAM_ADMIN],
  faculty: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY],
  attendance: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY, ROLES.STUDENT],
  timetable: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY, ROLES.STUDENT, ROLES.EXAM_ADMIN],
  monitoring: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY, ROLES.SECURITY, ROLES.EXAM_ADMIN],
  allocation: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY, ROLES.EXAM_ADMIN],
  booking: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY, ROLES.PLACEMENT_OFFICER, ROLES.EXAM_ADMIN],
  events: Object.values(ROLES),
  certificates: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.STUDENT, ROLES.FACULTY],
  complaints: Object.values(ROLES),
  grievances: Object.values(ROLES), // Submit/track is anonymous for everyone; review inbox is strictly Principal/Super Admin/Committee-only in API
  daily_news: Object.values(ROLES), // View & download for all; upload/edit/delete strictly News Incharge/Principal/Super Admin
  digital_id: Object.values(ROLES),
  buses: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.TRANSPORT_ADMIN, ROLES.SECURITY, ROLES.STUDENT, ROLES.FACULTY, ROLES.HOD],
  exams: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY, ROLES.EXAM_ADMIN, ROLES.STUDENT],
  placements: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.PLACEMENT_OFFICER, ROLES.FACULTY, ROLES.STUDENT],
  labs: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.FACULTY, ROLES.STUDENT],
  library: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.FACULTY, ROLES.STUDENT, ROLES.HOD],
  visitors: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.SECURITY, ROLES.HOD, ROLES.FACULTY],
  notifications: Object.values(ROLES),
  reports: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL, ROLES.HOD, ROLES.EXAM_ADMIN, ROLES.PLACEMENT_OFFICER, ROLES.TRANSPORT_ADMIN, ROLES.FACULTY],
  settings: [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL]
};

function getAllowedModules(roleCode) {
  return Object.entries(MODULE_PERMISSIONS)
    .filter(([, roles]) => roles.includes(roleCode))
    .map(([mod]) => mod);
}

function hydrateUser(userId) {
  const user = db.prepare(`
    SELECT u.id, u.username, u.email, u.role_code, u.full_name, u.phone, u.photo_url,
           u.department_id, u.is_active, u.must_change_password, u.last_login_at,
           r.name AS role_name, r.home_route,
           d.name AS department_name, d.code AS department_code
    FROM users u
    JOIN roles r ON r.code = u.role_code
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE u.id = ?
  `).get(userId);
  if (!user) return null;

  if (user.role_code === ROLES.STUDENT) {
    user.student = db.prepare(`
      SELECT s.*, sec.section_name
      FROM students s
      LEFT JOIN sections sec ON sec.id = s.section_id
      WHERE s.user_id = ?
    `).get(user.id) || null;
  }

  if ([ROLES.FACULTY, ROLES.HOD].includes(user.role_code)) {
    user.faculty = db.prepare('SELECT * FROM faculty WHERE user_id = ?').get(user.id) || null;
  }

  user.allowed_modules = getAllowedModules(user.role_code);
  return user;
}

function requireAuth(req, res, next) {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  const user = hydrateUser(req.session.userId);
  if (!user || !user.is_active) {
    req.session.destroy(() => {});
    return res.status(401).json({ error: 'Account is inactive or no longer exists.' });
  }
  req.user = user;
  next();
}

function requireRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!allowedRoles.includes(req.user.role_code)) {
      return res.status(403).json({
        error: 'Access denied. You do not have permission to perform this action.',
        requiredRoles: allowedRoles
      });
    }
    next();
  };
}

function requireModule(moduleKey) {
  const roles = MODULE_PERMISSIONS[moduleKey] || [ROLES.SUPER_ADMIN];
  return requireRoles(...roles);
}

function requireSensorApiKey(req, res, next) {
  const apiKey = req.headers['x-sensor-api-key'];
  const expected = process.env.ESP32_SENSOR_API_KEY;
  if (!expected || apiKey !== expected) {
    return res.status(401).json({ error: 'Invalid or missing ESP32 sensor API key.' });
  }
  next();
}

module.exports = {
  ROLES,
  MODULE_PERMISSIONS,
  getAllowedModules,
  hydrateUser,
  requireAuth,
  requireRoles,
  requireModule,
  requireSensorApiKey
};
