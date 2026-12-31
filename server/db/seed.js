const path = require('path');
const fs = require('fs');
const bcrypt = require('bcrypt');
const PDFDocument = require('pdfkit');
const { db } = require('./database');
const { initializeSchema } = require('./schema');
const { hashToken, generateSecureToken, generateCode } = require('../utils/security');
const { todayStr } = require('../utils/helpers');
require('dotenv').config();

function dateOffset(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function generateBulletinPdf({ filename, title, editionDate, category, headlines }) {
  const newsDir = path.resolve(process.cwd(), 'uploads', 'news');
  if (!fs.existsSync(newsDir)) fs.mkdirSync(newsDir, { recursive: true });
  const filePath = path.join(newsDir, filename);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);

    doc.rect(0, 0, doc.page.width, 96).fill('#14213D');
    doc.rect(0, 96, doc.page.width, 5).fill('#0D9488');
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(20).text('RATHINAM CAMPUS DAILY BULLETIN', 48, 24);
    doc.font('Helvetica').fontSize(9.5).fillColor('#CBD5E1')
      .text(`${category}  |  Edition: ${editionDate}  |  Rathinam Institute of Technology, Athipalayam, Coimbatore`, 48, 56);

    doc.fillColor('#2563EB').font('Helvetica-Bold').fontSize(15).text(title, 48, 122, { width: doc.page.width - 96 });
    doc.moveTo(48, 148).lineTo(doc.page.width - 48, 148).strokeColor('#0D9488').lineWidth(1.5).stroke();

    let y = 166;
    for (const [heading, body] of headlines) {
      doc.fillColor('#14213D').font('Helvetica-Bold').fontSize(11.8).text(heading, 48, y, { width: doc.page.width - 96 });
      y += 17;
      doc.fillColor('#334155').font('Helvetica').fontSize(10).text(body, 48, y, { width: doc.page.width - 96, lineGap: 3 });
      y = doc.y + 18;
    }

    doc.rect(48, doc.page.height - 90, doc.page.width - 96, 44).fillAndStroke('#F5F7FB', '#CBD5E1');
    doc.fillColor('#475569').font('Helvetica').fontSize(8.8)
      .text('Published by the Office of Daily Campus News  |  Smart Campus Management System (Demonstration Edition)', 60, doc.page.height - 74, { width: doc.page.width - 120, align: 'center' });

    doc.end();
    stream.on('finish', () => resolve(fs.statSync(filePath).size));
    stream.on('error', reject);
  });
}

function ensureDigitalId(userId, idType, cardNumber) {
  const existing = db.prepare('SELECT id FROM digital_ids WHERE user_id = ?').get(userId);
  if (existing) return existing.id;
  const rawToken = generateSecureToken(24);
  const publicCode = generateCode('SCID');
  const today = todayStr();
  const validUntil = `${new Date().getFullYear() + 3}-06-30`;
  const info = db.prepare(`
    INSERT INTO digital_ids (user_id, card_number, id_type, token_hash, public_code, issued_date, valid_until, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `).run(userId, cardNumber, idType, hashToken(rawToken), publicCode, today, validUntil);
  return info.lastInsertRowid;
}

async function ensureBaseData() {
  initializeSchema();

  const roles = [
    ['super_admin', 'Super Admin', 'Full system administration, department creation, and password reset approvals', 'dashboard'],
    ['principal', 'Principal / Management', 'Executive oversight, HOD creation, faculty leave approval, and final approvals', 'dashboard'],
    ['hod', 'Head of Department', 'Department management, timetable generation, stage-1 certificate/OD approvals', 'dashboard'],
    ['faculty', 'Faculty', 'Live QR attendance, student editing & mentoring, timetable, marks, placements, labs', 'attendance'],
    ['student', 'Student', 'Attendance, timetable, certificates/OD, news PDFs, exams, placements, bus, library', 'dashboard'],
    ['placement_officer', 'Placement Officer', 'Companies, placement drives, eligibility, interviews and skill-gap analytics', 'placements'],
    ['transport_admin', 'Transport Administrator', 'Fleet, routes, stops, allocations, GPS tracking and maintenance', 'buses'],
    ['exam_admin', 'Examination Administrator', 'Exam scheduling, seating allocation, invigilators and result publishing', 'exams'],
    ['security', 'Security Personnel', 'Visitor passes, QR verification, entry/exit logging and monitoring', 'visitors'],
    ['anti_ragging_committee', 'Anti-Ragging & Grievance Committee', 'Confidential Principal/committee-only access to anonymous grievance & anti-ragging tickets', 'grievances'],
    ['news_incharge', 'Daily News Incharge', 'Upload, publish, edit, and manage daily campus news PDF bulletins', 'daily_news']
  ];

  const insertRole = db.prepare(`
    INSERT INTO roles (code, name, description, home_route) VALUES (?, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET name=excluded.name, description=excluded.description, home_route=excluded.home_route
  `);
  for (const r of roles) insertRole.run(...r);

  const settings = [
    ['institution_name', process.env.INSTITUTION_NAME || 'Rathinam Institute of Technology, Athipalayam, Coimbatore', 'general', 'Institution display name'],
    ['institution_code', process.env.INSTITUTION_CODE || 'RIT', 'general', 'Short institution code'],
    ['current_academic_year', '2026-2027', 'academic', 'Active academic year'],
    ['current_semester_type', 'Odd', 'academic', 'Odd or Even semester'],
    ['qr_expiry_seconds', String(process.env.QR_EXPIRY_SECONDS || 30), 'attendance', 'Default dynamic QR token expiry in seconds'],
    ['attendance_shortage_threshold', '75', 'attendance', 'Minimum required attendance percentage'],
    ['library_loan_days', '14', 'library', 'Standard borrowing duration in days'],
    ['library_fine_per_day', '5', 'library', 'Overdue fine per day (INR)'],
    ['working_days', 'Monday,Tuesday,Wednesday,Thursday,Friday', 'timetable', 'Comma-separated working days'],
    ['hours_per_day', '7', 'timetable', 'Teaching hours per day excluding breaks'],
    ['exam_students_per_room', '30', 'exams', 'Default maximum students seated per exam hall'],
    ['show_demo_access', 'true', 'security', 'Show or hide Demo Accounts section on the login page (Super Admin controlled)'],
    ['show_demo_passwords', 'true', 'security', 'Allow demo pills on login page to reveal/auto-fill passwords (OFF = User ID only)'],
    ['demo_data_loaded', 'false', 'system', 'Indicates whether initial demonstration sample data was seeded']
  ];
  const insertSetting = db.prepare(`
    INSERT OR IGNORE INTO academic_settings (key, value, category, description) VALUES (?, ?, ?, ?)
  `);
  for (const s of settings) insertSetting.run(...s);

  const slotCount = db.prepare('SELECT COUNT(*) AS c FROM time_slots').get().c;
  if (slotCount === 0) {
    const slots = [
      [1, 'Hour 1', '09:00', '09:50', 0],
      [2, 'Hour 2', '09:50', '10:40', 0],
      [3, 'Short Break', '10:40', '10:55', 1],
      [4, 'Hour 3', '10:55', '11:45', 0],
      [5, 'Hour 4', '11:45', '12:35', 0],
      [6, 'Lunch Break', '12:35', '13:30', 1],
      [7, 'Hour 5', '13:30', '14:20', 0],
      [8, 'Hour 6', '14:20', '15:10', 0],
      [9, 'Hour 7', '15:10', '16:00', 0]
    ];
    const insSlot = db.prepare('INSERT INTO time_slots (hour_number, label, start_time, end_time, is_break) VALUES (?, ?, ?, ?, ?)');
    for (const s of slots) insSlot.run(...s);
  }

  const adminExists = db.prepare("SELECT id FROM users WHERE role_code = 'super_admin' LIMIT 1").get();
  if (!adminExists) {
    const username = process.env.DEFAULT_ADMIN_USERNAME || 'superadmin';
    const email = process.env.DEFAULT_ADMIN_EMAIL || 'admin@smartcampus.edu';
    const password = process.env.DEFAULT_ADMIN_PASSWORD || 'demo123';
    const name = process.env.DEFAULT_ADMIN_NAME || 'System Super Administrator';
    const hash = await bcrypt.hash(password, 10);
    const info = db.prepare(`
      INSERT INTO users (username, email, password_hash, role_code, full_name, phone, is_active, must_change_password)
      VALUES (?, ?, ?, 'super_admin', ?, '+91-9000000001', 1, 0)
    `).run(username, email, hash, name);
    ensureDigitalId(info.lastInsertRowid, 'staff', 'ADMIN-001');
    console.log(`[SEED] Created Super Admin (${username}).`);
  }
}

async function seedDemoData() {
  const deptCount = db.prepare('SELECT COUNT(*) AS c FROM departments').get().c;
  if (deptCount > 0) return false;

  console.log('[SEED] Seeding clean professional dataset...');
  const passHash = await bcrypt.hash('demo123', 10);
  const academicYear = '2026-2027';
  const today = todayStr();

  // 1. Departments
  const insDept = db.prepare('INSERT INTO departments (code, name, building) VALUES (?, ?, ?)');
  const cseId = insDept.run('CSE', 'Computer Science & Engineering', 'Turing Block').lastInsertRowid;
  const eceId = insDept.run('ECE', 'Electronics & Communication Engineering', 'Tesla Block').lastInsertRowid;
  const itId = insDept.run('IT', 'Information Technology', 'Shannon Block').lastInsertRowid;
  const mechId = insDept.run('MECH', 'Mechanical Engineering', 'Newton Block').lastInsertRowid;

  const insUser = db.prepare(`
    INSERT INTO users (username, email, password_hash, role_code, full_name, phone, department_id, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `);

  // 2. Administrative Roles
  const principalId = insUser.run('principal', 'principal@smartcampus.edu', passHash, 'principal', 'Dr. Rajeshwar Nair', '+91-9840011001', null).lastInsertRowid;
  const placementId = insUser.run('placement', 'placement@smartcampus.edu', passHash, 'placement_officer', 'Ms. Priya Venkat', '+91-9840011004', null).lastInsertRowid;
  const transportId = insUser.run('transport', 'transport@smartcampus.edu', passHash, 'transport_admin', 'Mr. Murugan Subramani', '+91-9840011005', null).lastInsertRowid;
  const examAdminId = insUser.run('examadmin', 'exams@smartcampus.edu', passHash, 'exam_admin', 'Dr. Kavitha Ramanathan', '+91-9840011006', null).lastInsertRowid;
  const securityId = insUser.run('security', 'security@smartcampus.edu', passHash, 'security', 'Mr. Ramesh Kumar', '+91-9840011008', null).lastInsertRowid;
  const committeeId = insUser.run('committee', 'antiragging@smartcampus.edu', passHash, 'anti_ragging_committee', 'Dr. Padma Narayanan', '+91-9840011009', null).lastInsertRowid;
  const newsInchargeId = insUser.run('newsincharge', 'news@smartcampus.edu', passHash, 'news_incharge', 'Mr. Sathish Kumar', '+91-9840011010', null).lastInsertRowid;

  [
    [principalId, 'EMP-PR01'], [placementId, 'EMP-PL01'], [transportId, 'EMP-TR01'],
    [examAdminId, 'EMP-EX01'], [securityId, 'EMP-SC01'], [committeeId, 'EMP-AR01'], [newsInchargeId, 'EMP-NW01']
  ].forEach(([uid, code]) => ensureDigitalId(uid, 'staff', code));

  // 3. Faculty & HODs (F1001 - F1012)
  const insFac = db.prepare(`
    INSERT INTO faculty (user_id, employee_id, department_id, designation, qualification, specialization, joining_date, max_weekly_hours)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const facDefs = [
    ['F1001', 'hod', 'Dr. Meenakshi Sundaram', 'hod.cse@smartcampus.edu', cseId, 'Professor & HOD', 'Ph.D. (CSE)', 'Distributed Systems', '2014-07-01', 12],
    ['F1002', 'hod', 'Dr. Anand Kumar', 'hod.ece@smartcampus.edu', eceId, 'Professor & HOD', 'Ph.D. (ECE)', 'VLSI & Signal Processing', '2015-06-15', 12],
    ['F1003', 'hod', 'Dr. Ramesh Srinivasan', 'hod.it@smartcampus.edu', itId, 'Professor & HOD', 'Ph.D. (IT)', 'Cloud & DevSecOps', '2015-08-01', 12],
    ['F1004', 'hod', 'Dr. Vijayalakshmi N', 'hod.mech@smartcampus.edu', mechId, 'Professor & HOD', 'Ph.D. (MECH)', 'Thermal Engineering', '2016-06-01', 12],
    ['F1005', 'faculty', 'Prof. Arun Prakash', 'arun.cse@smartcampus.edu', cseId, 'Associate Professor', 'M.E., Ph.D.', 'Database Systems', '2017-08-01', 18],
    ['F1006', 'faculty', 'Dr. Divya Bharathi', 'divya.cse@smartcampus.edu', cseId, 'Assistant Professor', 'Ph.D. (CS)', 'Computer Networks', '2019-06-10', 18],
    ['F1007', 'faculty', 'Prof. Karthik Subramanian', 'karthik.cse@smartcampus.edu', cseId, 'Assistant Professor', 'M.E. (CSE)', 'Software Engineering', '2020-07-20', 18],
    ['F1008', 'faculty', 'Prof. Sneha Iyer', 'sneha.it@smartcampus.edu', itId, 'Assistant Professor', 'M.Tech (IT)', 'Cloud Computing', '2021-01-12', 18],
    ['F1009', 'faculty', 'Dr. Vikram Menon', 'vikram.ece@smartcampus.edu', eceId, 'Associate Professor', 'Ph.D. (ECE)', 'Embedded Systems & IoT', '2018-05-03', 18],
    ['F1010', 'faculty', 'Prof. Gayathri Balaji', 'gayathri.ece@smartcampus.edu', eceId, 'Assistant Professor', 'M.E. (AE)', 'Communication Systems', '2021-07-01', 18],
    ['F1011', 'faculty', 'Prof. Deepak Raj', 'deepak.it@smartcampus.edu', itId, 'Assistant Professor', 'M.Tech (IT)', 'Web Engineering & Security', '2022-01-10', 18],
    ['F1012', 'faculty', 'Prof. Senthil Nathan', 'senthil.mech@smartcampus.edu', mechId, 'Associate Professor', 'M.E., Ph.D.', 'CAD/CAM & Robotics', '2019-02-14', 18]
  ];

  const facMap = {};
  facDefs.forEach((f, idx) => {
    const [code, role, name, email, dept, desig, qual, spec, jdate, maxH] = f;
    const uid = insUser.run(code, email, passHash, role, name, `+91-9840022${String(101 + idx)}`, dept).lastInsertRowid;
    const fid = insFac.run(uid, code, dept, desig, qual, spec, jdate, maxH).lastInsertRowid;
    ensureDigitalId(uid, 'faculty', code);
    facMap[code] = { id: fid, userId: uid, name, dept };
  });

  db.prepare('UPDATE departments SET hod_user_id = ? WHERE id = ?').run(facMap.F1001.userId, cseId);
  db.prepare('UPDATE departments SET hod_user_id = ? WHERE id = ?').run(facMap.F1002.userId, eceId);
  db.prepare('UPDATE departments SET hod_user_id = ? WHERE id = ?').run(facMap.F1003.userId, itId);
  db.prepare('UPDATE departments SET hod_user_id = ? WHERE id = ?').run(facMap.F1004.userId, mechId);

  // Faculty records
  const insFRec = db.prepare('INSERT INTO faculty_records (faculty_id, record_type, title, description, record_date) VALUES (?, ?, ?, ?, ?)');
  insFRec.run(facMap.F1001.id, 'publication', 'Fault-Tolerant Edge Consensus Protocols', 'Published in IEEE Transactions on Parallel & Distributed Systems.', dateOffset(-45));
  insFRec.run(facMap.F1005.id, 'achievement', 'Best Faculty Mentor Award 2026', 'Recognized for 100% placement mentorship in CSE Section A.', dateOffset(-22));
  insFRec.run(facMap.F1009.id, 'publication', 'Low-Power ESP32 Occupancy Sensing in Smart Campuses', 'Presented at International Conference on IoT Systems.', dateOffset(-15));

  // 4. Sections
  const insSec = db.prepare(`
    INSERT INTO sections (department_id, academic_year, year, semester, section_name, advisor_faculty_id, strength)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const secCseA = insSec.run(cseId, academicYear, 3, 5, 'A', facMap.F1005.id, 60).lastInsertRowid;
  const secCseB = insSec.run(cseId, academicYear, 3, 5, 'B', facMap.F1007.id, 60).lastInsertRowid;
  const secEceA = insSec.run(eceId, academicYear, 3, 5, 'A', facMap.F1009.id, 55).lastInsertRowid;
  const secItA = insSec.run(itId, academicYear, 2, 3, 'A', facMap.F1008.id, 58).lastInsertRowid;
  const secMechA = insSec.run(mechId, academicYear, 3, 5, 'A', facMap.F1012.id, 55).lastInsertRowid;

  // 5. Classrooms & Labs (15 rooms)
  const insRoom = db.prepare(`
    INSERT INTO classrooms (room_number, building, floor, department_id, room_type, capacity, has_projector, has_smart_board, has_ac, has_computers, equipment_notes, maintenance_status, sensor_id, sensor_occupied)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const rCS101 = insRoom.run('CS-101', 'Turing Block', 1, cseId, 'classroom', 65, 1, 1, 1, 0, '4K laser projector, smart board, dual mics', 'operational', 'ESP32-CS101', 1).lastInsertRowid;
  const rCS102 = insRoom.run('CS-102', 'Turing Block', 1, cseId, 'classroom', 65, 1, 0, 0, 0, 'Ceiling projector, glass whiteboard', 'operational', 'ESP32-CS102', 0).lastInsertRowid;
  const rCS201 = insRoom.run('CS-201', 'Turing Block', 2, cseId, 'classroom', 70, 1, 1, 1, 0, 'Interactive flat panel, lecture capture', 'operational', 'ESP32-CS201', 0).lastInsertRowid;
  const rCSLab1 = insRoom.run('CS-LAB1', 'Turing Block', 2, cseId, 'lab', 60, 1, 1, 1, 1, '60 Dell OptiPlex dual-boot systems, Gigabit LAN', 'operational', 'ESP32-CSLAB1', 0).lastInsertRowid;
  const rCSLab2 = insRoom.run('CS-LAB2', 'Turing Block', 3, cseId, 'lab', 45, 1, 0, 1, 1, '45 Systems, Cisco networking rack', 'operational', null, null).lastInsertRowid;
  const rEC101 = insRoom.run('EC-101', 'Tesla Block', 1, eceId, 'classroom', 60, 1, 0, 0, 0, 'Projector & PA audio system', 'operational', 'ESP32-EC101', 0).lastInsertRowid;
  const rECLab1 = insRoom.run('EC-LAB1', 'Tesla Block', 2, eceId, 'lab', 45, 1, 0, 1, 1, 'CROs, ESP32/STM32 IoT kits, function generators', 'operational', null, null).lastInsertRowid;
  const rIT101 = insRoom.run('IT-101', 'Shannon Block', 1, itId, 'classroom', 62, 1, 1, 1, 0, 'Smart board & Wi-Fi 6 AP', 'operational', null, null).lastInsertRowid;
  const rITLab1 = insRoom.run('IT-LAB1', 'Shannon Block', 2, itId, 'lab', 50, 1, 1, 1, 1, '50 Workstations, Cloud sandbox cluster', 'operational', null, null).lastInsertRowid;
  const rME101 = insRoom.run('ME-101', 'Newton Block', 1, mechId, 'classroom', 60, 1, 0, 0, 0, 'Ceiling projector, drafting wall', 'operational', null, null).lastInsertRowid;
  const rME102 = insRoom.run('ME-102', 'Newton Block', 1, mechId, 'classroom', 60, 1, 0, 0, 0, 'Scheduled projector bulb replacement', 'maintenance', null, null).lastInsertRowid;
  const rMELab1 = insRoom.run('ME-LAB1', 'Newton Block', 2, mechId, 'lab', 40, 1, 0, 1, 1, 'CAD/CAM workstations, 3D printer station', 'operational', null, null).lastInsertRowid;
  const rSem1 = insRoom.run('SEM-HALL-1', 'Turing Block', 3, cseId, 'seminar_hall', 150, 1, 1, 1, 0, 'Dual projectors, stage lighting, PA', 'operational', null, null).lastInsertRowid;
  const rSem2 = insRoom.run('SEM-HALL-2', 'Tesla Block', 3, eceId, 'seminar_hall', 120, 1, 1, 1, 0, 'Conference audio, hybrid video wall', 'operational', null, null).lastInsertRowid;
  const rAud = insRoom.run('AUDITORIUM', 'Main Block', 1, null, 'auditorium', 500, 1, 1, 1, 0, 'Main auditorium with 4K LED wall & acoustics', 'operational', null, null).lastInsertRowid;

  // 6. Subjects (16 subjects across all 4 departments)
  const insSub = db.prepare(`
    INSERT INTO subjects (code, name, department_id, semester, subject_type, credits, weekly_hours, requires_lab)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const sDbms = insSub.run('CS3501', 'Database Management Systems', cseId, 5, 'theory', 4, 4, 0).lastInsertRowid;
  const sCn = insSub.run('CS3502', 'Computer Networks', cseId, 5, 'theory', 4, 4, 0).lastInsertRowid;
  const sSe = insSub.run('CS3503', 'Software Engineering', cseId, 5, 'theory', 3, 3, 0).lastInsertRowid;
  const sOs = insSub.run('CS3504', 'Operating Systems', cseId, 5, 'theory', 3, 3, 0).lastInsertRowid;
  const sDbmsLab = insSub.run('CS3511', 'DBMS Laboratory', cseId, 5, 'lab', 2, 2, 1).lastInsertRowid;
  const sCnLab = insSub.run('CS3512', 'Networks Laboratory', cseId, 5, 'lab', 2, 2, 1).lastInsertRowid;

  const sVlsi = insSub.run('EC3501', 'VLSI Design', eceId, 5, 'theory', 4, 4, 0).lastInsertRowid;
  const sEmb = insSub.run('EC3502', 'Embedded Systems & IoT', eceId, 5, 'theory', 4, 4, 0).lastInsertRowid;
  const sComm = insSub.run('EC3503', 'Digital Communication', eceId, 5, 'theory', 3, 3, 0).lastInsertRowid;
  const sIotLab = insSub.run('EC3511', 'Embedded & IoT Laboratory', eceId, 5, 'lab', 2, 2, 1).lastInsertRowid;

  const sCloud = insSub.run('IT3301', 'Cloud Computing Fundamentals', itId, 3, 'theory', 4, 4, 0).lastInsertRowid;
  const sWeb = insSub.run('IT3302', 'Full-Stack Web Engineering', itId, 3, 'theory', 3, 3, 0).lastInsertRowid;
  const sItLab = insSub.run('IT3311', 'Cloud & Web Lab', itId, 3, 'lab', 2, 2, 1).lastInsertRowid;

  const sThermo = insSub.run('ME3501', 'Applied Thermodynamics', mechId, 5, 'theory', 4, 4, 0).lastInsertRowid;
  const sCad = insSub.run('ME3502', 'CAD/CAM & Automation', mechId, 5, 'theory', 3, 3, 0).lastInsertRowid;
  const sCadLab = insSub.run('ME3511', 'CAD/CAM Laboratory', mechId, 5, 'lab', 2, 2, 1).lastInsertRowid;

  // 7. Subject Allocations
  const insAlloc = db.prepare(`
    INSERT INTO subject_allocations (faculty_id, subject_id, section_id, academic_year, semester)
    VALUES (?, ?, ?, ?, ?)
  `);
  [
    [facMap.F1005.id, sDbms, secCseA, 5], [facMap.F1006.id, sCn, secCseA, 5],
    [facMap.F1007.id, sSe, secCseA, 5], [facMap.F1001.id, sOs, secCseA, 5],
    [facMap.F1005.id, sDbmsLab, secCseA, 5], [facMap.F1006.id, sCnLab, secCseA, 5],
    [facMap.F1005.id, sDbms, secCseB, 5], [facMap.F1006.id, sCn, secCseB, 5],
    [facMap.F1007.id, sSe, secCseB, 5], [facMap.F1001.id, sOs, secCseB, 5],
    [facMap.F1002.id, sVlsi, secEceA, 5], [facMap.F1009.id, sEmb, secEceA, 5],
    [facMap.F1010.id, sComm, secEceA, 5], [facMap.F1009.id, sIotLab, secEceA, 5],
    [facMap.F1003.id, sCloud, secItA, 3], [facMap.F1011.id, sWeb, secItA, 3],
    [facMap.F1008.id, sItLab, secItA, 3],
    [facMap.F1004.id, sThermo, secMechA, 5], [facMap.F1012.id, sCad, secMechA, 5],
    [facMap.F1012.id, sCadLab, secMechA, 5]
  ].forEach(([fid, sub, sec, sem]) => insAlloc.run(fid, sub, sec, academicYear, sem));

  // 8. 40 Realistic Students (S1001 - S1040)
  const studentProfiles = [
    // CSE-A (10)
    ['S1001', 'Aarav Krishnan', cseId, secCseA, 3, 5, 'Male', 'O+', 9.1, 0, 'Krishnan R'],
    ['S1002', 'Ananya Sharma', cseId, secCseA, 3, 5, 'Female', 'A+', 9.3, 0, 'Rajeev Sharma'],
    ['S1003', 'Bala Murugan', cseId, secCseA, 3, 5, 'Male', 'B+', 7.4, 1, 'Murugan P'],
    ['S1004', 'Deepika Rajesh', cseId, secCseA, 3, 5, 'Female', 'AB+', 8.6, 0, 'Rajesh K'],
    ['S1005', 'Gokul Nath', cseId, secCseA, 3, 5, 'Male', 'O-', 6.7, 2, 'Natarajan S'],
    ['S1006', 'Harini Venkat', cseId, secCseA, 3, 5, 'Female', 'A-', 8.8, 0, 'Venkataraman L'],
    ['S1007', 'Ishaan Patel', cseId, secCseA, 3, 5, 'Male', 'B+', 8.2, 0, 'Mahesh Patel'],
    ['S1008', 'Janani Mohan', cseId, secCseA, 3, 5, 'Female', 'O+', 9.0, 0, 'Mohan G'],
    ['S1009', 'Kishore Kumar', cseId, secCseA, 3, 5, 'Male', 'A+', 7.9, 0, 'Kumar V'],
    ['S1010', 'Lakshmi Narayanan', cseId, secCseA, 3, 5, 'Female', 'B-', 8.4, 0, 'Narayanan T'],
    // CSE-B (8)
    ['S1011', 'Manoj Prabhu', cseId, secCseB, 3, 5, 'Male', 'O+', 7.7, 0, 'Prabhu M'],
    ['S1012', 'Nithya Shree', cseId, secCseB, 3, 5, 'Female', 'A+', 8.9, 0, 'Srinivasan K'],
    ['S1013', 'Pranav Rao', cseId, secCseB, 3, 5, 'Male', 'B+', 8.1, 0, 'Rao P'],
    ['S1014', 'Roshni Menon', cseId, secCseB, 3, 5, 'Female', 'O+', 9.2, 0, 'Arvind Menon'],
    ['S1015', 'Karthikeyan S', cseId, secCseB, 3, 5, 'Male', 'A+', 7.3, 1, 'Suresh N'],
    ['S1016', 'Keerthana Devi', cseId, secCseB, 3, 5, 'Female', 'B+', 8.5, 0, 'Devaraj R'],
    ['S1017', 'Naveen Kumar', cseId, secCseB, 3, 5, 'Male', 'O+', 8.0, 0, 'Senthil K'],
    ['S1018', 'Priyadharshini V', cseId, secCseB, 3, 5, 'Female', 'AB+', 8.7, 0, 'Vijayan P'],
    // ECE-A (8)
    ['S1019', 'Santhosh V', eceId, secEceA, 3, 5, 'Male', 'A+', 8.2, 0, 'Velayudham R'],
    ['S1020', 'Swathi Ramesh', eceId, secEceA, 3, 5, 'Female', 'B+', 8.6, 0, 'Ramesh T'],
    ['S1021', 'Tarun Adithya', eceId, secEceA, 3, 5, 'Male', 'O+', 7.1, 1, 'Adithya M'],
    ['S1022', 'Divya Lakshmi', eceId, secEceA, 3, 5, 'Female', 'A-', 8.9, 0, 'Subbu R'],
    ['S1023', 'Arjun Krishnan', eceId, secEceA, 3, 5, 'Male', 'B+', 7.8, 0, 'Krishnan M'],
    ['S1024', 'Bhavana Nair', eceId, secEceA, 3, 5, 'Female', 'O+', 9.1, 0, 'Gopakumar Nair'],
    ['S1025', 'Raghavendra K', eceId, secEceA, 3, 5, 'Male', 'A+', 8.0, 0, 'Kannan S'],
    ['S1026', 'Shruthi Raman', eceId, secEceA, 3, 5, 'Female', 'B-', 8.4, 0, 'Ramanathan V'],
    // IT-A (7)
    ['S1027', 'Vaishnavi K', itId, secItA, 2, 3, 'Female', 'A+', 8.9, 0, 'Kandasamy R'],
    ['S1028', 'Yashwanth S', itId, secItA, 2, 3, 'Male', 'B+', 7.9, 0, 'Srinivas B'],
    ['S1029', 'Zoya Fathima', itId, secItA, 2, 3, 'Female', 'AB+', 9.4, 0, 'Mohammed Iqbal'],
    ['S1030', 'Abhishek Verma', itId, secItA, 2, 3, 'Male', 'O+', 8.2, 0, 'Suresh Verma'],
    ['S1031', 'Charumathi S', itId, secItA, 2, 3, 'Female', 'A+', 8.7, 0, 'Sundar G'],
    ['S1032', 'Dinesh Babu', itId, secItA, 2, 3, 'Male', 'B+', 7.5, 0, 'Babu R'],
    ['S1033', 'Eshwari M', itId, secItA, 2, 3, 'Female', 'O-', 8.6, 0, 'Mani K'],
    // MECH-A (7)
    ['S1034', 'Prakash Raj', mechId, secMechA, 3, 5, 'Male', 'O+', 7.8, 0, 'Rajendran S'],
    ['S1035', 'Vigneshwaran P', mechId, secMechA, 3, 5, 'Male', 'A+', 8.1, 0, 'Palanisamy V'],
    ['S1036', 'Ashwin Kumar', mechId, secMechA, 3, 5, 'Male', 'B+', 7.2, 1, 'Kumar M'],
    ['S1037', 'Harish Shankar', mechId, secMechA, 3, 5, 'Male', 'O+', 8.4, 0, 'Shankar R'],
    ['S1038', 'Madhan Gopal', mechId, secMechA, 3, 5, 'Male', 'A-', 7.9, 0, 'Gopal T'],
    ['S1039', 'Nandhini K', mechId, secMechA, 3, 5, 'Female', 'AB+', 8.8, 0, 'Karuppiah N'],
    ['S1040', 'Saravanan D', mechId, secMechA, 3, 5, 'Male', 'B+', 7.6, 0, 'Durairaj P']
  ];

  const insStudent = db.prepare(`
    INSERT INTO students (
      user_id, register_number, department_id, section_id, academic_year, year, semester,
      dob, gender, blood_group, address, parent_name, parent_phone, parent_email,
      emergency_contact, mentor_faculty_id, cgpa, arrears_count, admission_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insEnroll = db.prepare('INSERT OR IGNORE INTO student_enrollments (student_id, subject_id, academic_year, semester) VALUES (?, ?, ?, ?)');

  const students = [];
  const areas = ['Anna Nagar', 'Adyar', 'Velachery', 'T. Nagar', 'Tambaram', 'Chromepet', 'Porur', 'Guindy'];
  for (let i = 0; i < studentProfiles.length; i++) {
    const [reg, name, dept, sec, yr, sem, gender, bg, cgpa, arrears, parentName] = studentProfiles[i];
    const email = `${name.toLowerCase().replace(/[^a-z]+/g, '.')}.${reg.toLowerCase()}@smartcampus.edu`;
    const uid = insUser.run(reg, email, passHash, 'student', name, `+91-98401${String(10000 + i)}`, dept).lastInsertRowid;
    const mentor = dept === cseId ? (sec === secCseA ? facMap.F1005.id : facMap.F1007.id)
      : dept === eceId ? facMap.F1009.id
      : dept === itId ? facMap.F1008.id
      : facMap.F1012.id;
    const sid = insStudent.run(
      uid, reg, dept, sec, academicYear, yr, sem,
      `200${yr === 3 ? 4 : 5}-0${(i % 9) + 1}-${String(10 + (i % 18))}`,
      gender, bg, `${14 + i}, ${areas[i % areas.length]}, Chennai - 6000${10 + (i % 80)}`,
      parentName, `+91-94440${String(10000 + i)}`, `parent.${reg.toLowerCase()}@example.com`,
      `+91-94440${String(20000 + i)}`, mentor, cgpa, arrears, `${yr === 3 ? 2024 : 2025}-08-01`
    ).lastInsertRowid;
    ensureDigitalId(uid, 'student', reg);
    students.push({ id: sid, userId: uid, reg, name, dept, sec, sem });

    const subs = db.prepare('SELECT id FROM subjects WHERE department_id = ? AND semester = ?').all(dept, sem);
    for (const s of subs) insEnroll.run(sid, s.id, academicYear, sem);
  }

  // Student achievements & certifications
  const insSRec = db.prepare('INSERT INTO student_records (student_id, record_type, title, description, issuer_or_org, record_date) VALUES (?, ?, ?, ?, ?, ?)');
  insSRec.run(students[0].id, 'achievement', 'Smart India Hackathon Finalist', 'Led team developing real-time campus energy telemetry.', 'MoE Innovation Cell', dateOffset(-38));
  insSRec.run(students[0].id, 'certification', 'AWS Certified Cloud Practitioner', 'Validated cloud architecture, IAM, and deployment fundamentals.', 'Amazon Web Services', dateOffset(-70));
  insSRec.run(students[1].id, 'achievement', 'National Coding Olympiad — Rank 4', 'Top 1% among 15,000 undergraduate engineering participants.', 'CodeArena India', dateOffset(-25));
  insSRec.run(students[1].id, 'certification', 'Oracle Certified SQL Associate', 'Relational modeling, SQL tuning, and transactions.', 'Oracle University', dateOffset(-60));
  insSRec.run(students[18].id, 'achievement', 'IEEE Embedded Systems Design Winner', 'First prize for automated ESP32 classroom occupancy node.', 'IEEE Madras Section', dateOffset(-20));
  insSRec.run(students[26].id, 'certification', 'Google Cloud Digital Leader', 'Enterprise cloud concepts and security governance.', 'Google Cloud', dateOffset(-18));

  // 9. Conflict-Free Weekly Timetables (Mon-Fri across all 5 sections)
  const insTT = db.prepare(`
    INSERT INTO timetables (department_id, section_id, academic_year, semester, day_of_week, hour_number, subject_id, faculty_id, classroom_id, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'published')
  `);
  const tt = [
    // CSE-A (CS-101, CS-LAB1, CS-LAB2)
    [cseId, secCseA, 5, 'Monday', 1, sDbms, facMap.F1005.id, rCS101],
    [cseId, secCseA, 5, 'Monday', 2, sCn, facMap.F1006.id, rCS101],
    [cseId, secCseA, 5, 'Monday', 4, sSe, facMap.F1007.id, rCS101],
    [cseId, secCseA, 5, 'Monday', 5, sOs, facMap.F1001.id, rCS101],
    [cseId, secCseA, 5, 'Monday', 7, sDbmsLab, facMap.F1005.id, rCSLab1],
    [cseId, secCseA, 5, 'Monday', 8, sDbmsLab, facMap.F1005.id, rCSLab1],

    [cseId, secCseA, 5, 'Tuesday', 1, sCn, facMap.F1006.id, rCS101],
    [cseId, secCseA, 5, 'Tuesday', 2, sDbms, facMap.F1005.id, rCS101],
    [cseId, secCseA, 5, 'Tuesday', 4, sOs, facMap.F1001.id, rCS101],
    [cseId, secCseA, 5, 'Tuesday', 5, sSe, facMap.F1007.id, rCS101],

    [cseId, secCseA, 5, 'Wednesday', 1, sSe, facMap.F1007.id, rCS101],
    [cseId, secCseA, 5, 'Wednesday', 2, sOs, facMap.F1001.id, rCS101],
    [cseId, secCseA, 5, 'Wednesday', 4, sDbms, facMap.F1005.id, rCS101],
    [cseId, secCseA, 5, 'Wednesday', 5, sCn, facMap.F1006.id, rCS101],
    [cseId, secCseA, 5, 'Wednesday', 7, sCnLab, facMap.F1006.id, rCSLab2],
    [cseId, secCseA, 5, 'Wednesday', 8, sCnLab, facMap.F1006.id, rCSLab2],

    [cseId, secCseA, 5, 'Thursday', 1, sDbms, facMap.F1005.id, rCS101],
    [cseId, secCseA, 5, 'Thursday', 2, sSe, facMap.F1007.id, rCS101],
    [cseId, secCseA, 5, 'Thursday', 4, sCn, facMap.F1006.id, rCS101],
    [cseId, secCseA, 5, 'Thursday', 5, sOs, facMap.F1001.id, rCS101],

    [cseId, secCseA, 5, 'Friday', 1, sOs, facMap.F1001.id, rCS101],
    [cseId, secCseA, 5, 'Friday', 2, sDbms, facMap.F1005.id, rCS101],
    [cseId, secCseA, 5, 'Friday', 4, sCn, facMap.F1006.id, rCS101],
    [cseId, secCseA, 5, 'Friday', 5, sSe, facMap.F1007.id, rCS101],

    // CSE-B (CS-102, zero clashes with CSE-A)
    [cseId, secCseB, 5, 'Monday', 1, sSe, facMap.F1007.id, rCS102],
    [cseId, secCseB, 5, 'Monday', 2, sDbms, facMap.F1005.id, rCS102],
    [cseId, secCseB, 5, 'Monday', 4, sCn, facMap.F1006.id, rCS102],
    [cseId, secCseB, 5, 'Tuesday', 1, sDbms, facMap.F1005.id, rCS102],
    [cseId, secCseB, 5, 'Tuesday', 2, sCn, facMap.F1006.id, rCS102],
    [cseId, secCseB, 5, 'Wednesday', 1, sCn, facMap.F1006.id, rCS102],
    [cseId, secCseB, 5, 'Thursday', 1, sSe, facMap.F1007.id, rCS102],
    [cseId, secCseB, 5, 'Friday', 2, sCn, facMap.F1006.id, rCS102],

    // ECE-A (EC-101, EC-LAB1)
    [eceId, secEceA, 5, 'Monday', 1, sVlsi, facMap.F1002.id, rEC101],
    [eceId, secEceA, 5, 'Monday', 2, sEmb, facMap.F1009.id, rEC101],
    [eceId, secEceA, 5, 'Monday', 4, sComm, facMap.F1010.id, rEC101],
    [eceId, secEceA, 5, 'Tuesday', 1, sEmb, facMap.F1009.id, rEC101],
    [eceId, secEceA, 5, 'Tuesday', 2, sComm, facMap.F1010.id, rEC101],
    [eceId, secEceA, 5, 'Wednesday', 1, sVlsi, facMap.F1002.id, rEC101],
    [eceId, secEceA, 5, 'Wednesday', 7, sIotLab, facMap.F1009.id, rECLab1],
    [eceId, secEceA, 5, 'Wednesday', 8, sIotLab, facMap.F1009.id, rECLab1],
    [eceId, secEceA, 5, 'Thursday', 1, sComm, facMap.F1010.id, rEC101],
    [eceId, secEceA, 5, 'Friday', 1, sEmb, facMap.F1009.id, rEC101],

    // IT-A (IT-101, IT-LAB1)
    [itId, secItA, 3, 'Monday', 1, sCloud, facMap.F1003.id, rIT101],
    [itId, secItA, 3, 'Monday', 2, sWeb, facMap.F1011.id, rIT101],
    [itId, secItA, 3, 'Tuesday', 2, sCloud, facMap.F1003.id, rIT101],
    [itId, secItA, 3, 'Wednesday', 4, sWeb, facMap.F1011.id, rIT101],
    [itId, secItA, 3, 'Thursday', 4, sCloud, facMap.F1003.id, rIT101],
    [itId, secItA, 3, 'Thursday', 7, sItLab, facMap.F1008.id, rITLab1],
    [itId, secItA, 3, 'Thursday', 8, sItLab, facMap.F1008.id, rITLab1],

    // MECH-A (ME-101, ME-LAB1)
    [mechId, secMechA, 5, 'Monday', 1, sThermo, facMap.F1004.id, rME101],
    [mechId, secMechA, 5, 'Monday', 2, sCad, facMap.F1012.id, rME101],
    [mechId, secMechA, 5, 'Tuesday', 1, sCad, facMap.F1012.id, rME101],
    [mechId, secMechA, 5, 'Wednesday', 2, sThermo, facMap.F1004.id, rME101],
    [mechId, secMechA, 5, 'Friday', 7, sCadLab, facMap.F1012.id, rMELab1],
    [mechId, secMechA, 5, 'Friday', 8, sCadLab, facMap.F1012.id, rMELab1]
  ];
  for (const r of tt) insTT.run(r[0], r[1], academicYear, r[2], r[3], r[4], r[5], r[6], r[7]);

  // 10. Rich 3-Week Attendance History (CSE-A & ECE-A, including realistic shortage students)
  const insSess = db.prepare(`
    INSERT INTO attendance_sessions (session_code, department_id, section_id, subject_id, faculty_id, classroom_id, session_date, hour_number, status, started_at, ended_at, closed_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'closed', ?, ?, ?)
  `);
  const insRec = db.prepare(`
    INSERT INTO attendance_records (session_id, student_id, subject_id, section_id, session_date, hour_number, status, approved_by, approved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const cseAStus = students.filter(s => s.sec === secCseA);
  const eceAStus = students.filter(s => s.sec === secEceA);

  for (let d = 1; d <= 18; d++) {
    const dt = new Date();
    dt.setDate(dt.getDate() - d);
    if (dt.getDay() === 0 || dt.getDay() === 6) continue;
    const ds = dt.toISOString().slice(0, 10);

    // CSE-A 3 subjects/day
    const cseSubjects = [
      [sDbms, facMap.F1005.id, facMap.F1005.userId, 1, rCS101],
      [sCn, facMap.F1006.id, facMap.F1006.userId, 2, rCS101],
      [sSe, facMap.F1007.id, facMap.F1007.userId, 4, rCS101]
    ];
    for (const [subId, fid, fuid, hr, room] of cseSubjects) {
      const sid = insSess.run(`SES-${ds.replace(/-/g, '')}-${subId}`, cseId, secCseA, subId, fid, room, ds, hr, `${ds} 09:00:00`, `${ds} 09:50:00`, fuid).lastInsertRowid;
      cseAStus.forEach((st, idx) => {
        let status = 'present';
        if (idx === 4 && d % 2 === 0) status = 'absent';       // Gokul < 75%
        else if (idx === 2 && d % 3 === 0) status = 'absent';  // Bala ~68%
        else if (idx === 8 && d % 5 === 0) status = 'absent';
        else if (idx === 0 && d === 3) status = 'od';          // Aarav OD day
        else if (idx === 1 && d === 6) status = 'od';
        insRec.run(sid, st.id, subId, secCseA, ds, hr, status, fuid, `${ds} 09:49:00`);
      });
    }

    // ECE-A 1 subject/day
    if (d <= 10) {
      const sid = insSess.run(`SES-${ds.replace(/-/g, '')}-EC${d}`, eceId, secEceA, sEmb, facMap.F1009.id, rEC101, ds, 2, `${ds} 09:50:00`, `${ds} 10:40:00`, facMap.F1009.userId).lastInsertRowid;
      eceAStus.forEach((st, idx) => {
        const status = (idx === 2 && d % 2 === 0) ? 'absent' : 'present'; // Tarun shortage
        insRec.run(sid, st.id, sEmb, secEceA, ds, 2, status, facMap.F1009.userId, `${ds} 10:39:00`);
      });
    }
  }

  // Faculty attendance & 2 realistic pending leave requests for Principal
  const insFacAtt = db.prepare('INSERT OR IGNORE INTO faculty_attendance (faculty_id, date, status, check_in, check_out, marked_by) VALUES (?, ?, ?, ?, ?, ?)');
  Object.values(facMap).forEach((f, idx) => {
    insFacAtt.run(f.id, today, idx === 9 ? 'leave' : 'present', idx === 9 ? null : '08:45', idx === 9 ? null : '16:15', principalId);
  });
  db.prepare(`INSERT INTO faculty_leaves (faculty_id, leave_type, start_date, end_date, reason, status) VALUES (?, 'Casual Leave', ?, ?, 'Attending family wedding in Coimbatore', 'pending')`).run(facMap.F1006.id, dateOffset(3), dateOffset(4));
  db.prepare(`INSERT INTO faculty_leaves (faculty_id, leave_type, start_date, end_date, reason, status) VALUES (?, 'On Duty', ?, ?, 'External viva examiner at Anna University', 'pending')`).run(facMap.F1009.id, dateOffset(5), dateOffset(5));

  // 11. Classroom Bookings
  db.prepare(`
    INSERT INTO classroom_bookings (classroom_id, booked_by_user_id, department_id, booking_date, start_time, end_time, purpose, expected_attendees, required_projector, required_smart_board, status, approved_by, approved_at)
    VALUES (?, ?, ?, ?, '14:00', '16:00', 'Industry Expert Talk: Distributed Cloud Architecture', 120, 1, 1, 'approved', ?, datetime('now'))
  `).run(rSem1, facMap.F1005.userId, cseId, dateOffset(2), facMap.F1001.userId);
  db.prepare(`
    INSERT INTO classroom_bookings (classroom_id, booked_by_user_id, department_id, booking_date, start_time, end_time, purpose, expected_attendees, required_projector, required_smart_board, status)
    VALUES (?, ?, ?, ?, '10:00', '12:00', 'IEEE Student Chapter Workshop on Edge IoT', 90, 1, 1, 'pending')
  `).run(rSem2, facMap.F1009.userId, eceId, dateOffset(4));
  db.prepare(`
    INSERT INTO classroom_bookings (classroom_id, booked_by_user_id, department_id, booking_date, start_time, end_time, purpose, expected_attendees, required_projector, required_smart_board, status, approved_by, approved_at)
    VALUES (?, ?, ?, ?, '09:30', '12:30', 'Pre-Placement Aptitude Mock Test (Zoho & TCS)', 350, 1, 1, 'approved', ?, datetime('now'))
  `).run(rAud, placementId, null, dateOffset(6), principalId);

  // 12. Events & Registrations
  const insEv = db.prepare(`
    INSERT INTO events (title, description, category, department_id, venue_classroom_id, venue_text, event_date, start_time, end_time, max_participants, registration_deadline, organizer_user_id, status, approved_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const ev1 = insEv.run('InnovateX 2027 — National Tech Symposium', 'Flagship inter-collegiate hackathon, paper presentations, and coding arena.', 'Technical', cseId, rAud, 'Main Auditorium', dateOffset(10), '09:30', '16:30', 450, dateOffset(7), facMap.F1005.userId, 'approved', principalId).lastInsertRowid;
  const ev2 = insEv.run('Campus Placement Readiness Bootcamp', 'Resume crafting, system design fundamentals, and mock HR interviews.', 'Workshop', null, rSem1, 'Seminar Hall 1', dateOffset(5), '10:00', '13:30', 140, dateOffset(3), placementId, 'approved', principalId).lastInsertRowid;
  insEv.run('Robotics & Embedded Systems Expo', 'Live demonstrations of ESP32, autonomous rovers, and smart campus prototypes.', 'Technical', eceId, rSem2, 'Seminar Hall 2', dateOffset(12), '09:30', '15:00', 120, dateOffset(9), facMap.F1009.userId, 'approved', principalId);
  insEv.run('Annual Sports & Cultural Carnival', 'Inter-department athletics, music fest, and drama showcase.', 'Cultural', null, rAud, 'Main Ground & Auditorium', dateOffset(20), '09:00', '18:00', 500, dateOffset(15), facMap.F1004.userId, 'pending_approval', null);

  const insEvReg = db.prepare('INSERT INTO event_registrations (event_id, user_id, student_id, checkin_token_hash, checked_in, checked_in_at, certificate_code, feedback_rating, feedback_comment) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  insEvReg.run(ev1, students[0].userId, students[0].id, hashToken(generateSecureToken(16)), 1, new Date().toISOString(), 'CERT-EV-1001', 5, 'Well organized and inspiring keynote.');
  insEvReg.run(ev1, students[1].userId, students[1].id, hashToken(generateSecureToken(16)), 1, new Date().toISOString(), 'CERT-EV-1002', 5, 'Great hackathon problem statements.');
  insEvReg.run(ev2, students[0].userId, students[0].id, hashToken(generateSecureToken(16)), 0, null, 'CERT-EV-1003', null, null);
  insEvReg.run(ev2, students[2].userId, students[2].id, hashToken(generateSecureToken(16)), 0, null, 'CERT-EV-1004', null, null);

  // 13. Complaints (5 realistic tickets across statuses)
  const insComp = db.prepare(`
    INSERT INTO complaints (complaint_code, submitted_by, category, title, description, department_id, location, priority, status, assigned_to, resolution_notes, resolved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insCHist = db.prepare('INSERT INTO complaint_history (complaint_id, old_status, new_status, changed_by, note) VALUES (?, ?, ?, ?, ?)');
  const c1 = insComp.run('CMP-1001', students[0].userId, 'Infrastructure', 'Projector HDMI intermittent in CS-101', 'The ceiling projector flickers during morning DBMS lectures.', cseId, 'Turing Block - CS-101', 'high', 'Assigned', facMap.F1005.userId, null, null).lastInsertRowid;
  insCHist.run(c1, null, 'Submitted', students[0].userId, 'Complaint submitted');
  insCHist.run(c1, 'Submitted', 'Assigned', facMap.F1001.userId, 'Assigned to lab maintenance coordinator');

  const c2 = insComp.run('CMP-1002', students[2].userId, 'Network / Wi-Fi', 'Packet loss in CS-LAB2 row 4', 'Wi-Fi and LAN ports on systems 32-38 drop connections intermittently.', cseId, 'Turing Block - CS-LAB2', 'medium', 'In Progress', facMap.F1006.userId, 'Network switch patch cable replacement underway.', null).lastInsertRowid;
  insCHist.run(c2, null, 'Submitted', students[2].userId, 'Complaint submitted');
  insCHist.run(c2, 'Submitted', 'In Progress', facMap.F1006.userId, 'IT support inspecting switch port');

  const c3 = insComp.run('CMP-1003', students[18].userId, 'Laboratory', 'Faulty oscilloscope probe in EC-LAB1', 'Bench #6 oscilloscope Channel 2 probe shows noise offset.', eceId, 'Tesla Block - EC-LAB1', 'medium', 'Resolved', facMap.F1009.userId, 'Replaced with calibrated Keysight probe.', new Date().toISOString()).lastInsertRowid;
  insCHist.run(c3, null, 'Submitted', students[18].userId, 'Complaint submitted');
  insCHist.run(c3, 'Submitted', 'Resolved', facMap.F1009.userId, 'Replaced with calibrated probe.');

  const c4 = insComp.run('CMP-1004', students[26].userId, 'Library', 'Request additional copies of Cloud Computing texts', 'High demand before Internal Assessment II.', itId, 'Central Library', 'low', 'Under Review', principalId, null, null).lastInsertRowid;
  insCHist.run(c4, null, 'Submitted', students[26].userId, 'Complaint submitted');
  insCHist.run(c4, 'Submitted', 'Under Review', principalId, 'Reviewed with procurement desk');

  const c5 = insComp.run('CMP-1005', students[33].userId, 'Infrastructure', 'AC unit cooling low in ME-101', 'Air conditioning in Newton Block Room 101 needs filter cleaning.', mechId, 'Newton Block - ME-101', 'medium', 'Submitted', null, null, null).lastInsertRowid;
  insCHist.run(c5, null, 'Submitted', students[33].userId, 'Complaint submitted');

  // 14. Anonymous Grievance & Anti-Ragging Tickets (ZERO identity columns)
  const g1 = db.prepare(`
    INSERT INTO anonymous_grievances (ticket_code, tracking_pin_hash, category, severity, title, description, incident_date, location, status, assigned_to_user_id, committee_notes, public_response)
    VALUES ('GRV-2026-1001', ?, 'Anti-Ragging', 'critical', 'Late-evening verbal intimidation near Hostel Block B', 'Group of senior students reportedly shouted at and obstructed first-year students returning from the library around 9:15 PM.', ?, 'Hostel Block B Corridor', 'Under Review', ?, 'Security patrol shift logs requested for verification.', 'Your report has been received confidentially by the Anti-Ragging Committee. Security patrol review is actively underway.')
  `).run(hashToken('246810'), dateOffset(-1), committeeId).lastInsertRowid;
  db.prepare('INSERT INTO grievance_updates (grievance_id, old_status, new_status, updated_by_user_id, internal_note, public_message) VALUES (?, NULL, ?, ?, ?, ?)').run(g1, 'Under Review', committeeId, 'Assigned to Committee Chair for confidential inquiry.', 'Your report has been received confidentially by the Anti-Ragging Committee. Security patrol review is actively underway.');

  const g2 = db.prepare(`
    INSERT INTO anonymous_grievances (ticket_code, tracking_pin_hash, category, severity, title, description, incident_date, location, status, assigned_to_user_id, public_response, resolved_at)
    VALUES ('GRV-2026-1002', ?, 'Campus Safety', 'high', 'Insufficient lighting near rear bicycle parking', 'Two LED pole lamps behind Newton Block remain switched off after 6:30 PM, creating a safety hazard.', ?, 'Newton Block Rear Parking', 'Resolved', ?, 'Maintenance replaced both LED fixtures and enabled automatic dusk timers.', datetime('now'))
  `).run(hashToken('135790'), dateOffset(-5), principalId).lastInsertRowid;
  db.prepare('INSERT INTO grievance_updates (grievance_id, old_status, new_status, updated_by_user_id, internal_note, public_message) VALUES (?, NULL, ?, ?, ?, ?)').run(g2, 'Resolved', principalId, 'Electrical team completed fixture replacement.', 'Maintenance replaced both LED fixtures and enabled automatic dusk timers.');

  // 15. Daily Campus News PDF Bulletins (3 real generated PDF files!)
  const bulletins = [
    {
      filename: 'campus-bulletin-today.pdf',
      orig: `Campus_Daily_Bulletin_${today}.pdf`,
      title: 'InnovateX 2027, Placement Drives & Extended Library Hours',
      date: today,
      category: 'Campus Bulletin',
      summary: 'Symposium registrations open, Zoho/TCS/Infosys placement schedule released, and library extends evening hours for assessments.',
      pinned: 1,
      views: 42,
      downloads: 19,
      headlines: [
        ['1. InnovateX 2027 Symposium Registrations Open', 'Students across CSE, ECE, IT, and MECH can register online via Event Management. Team slots for the 24-hour hackathon close this Friday.'],
        ['2. Placement Drive Schedule — Zoho, Infosys & TCS Digital', 'Final-year and pre-final-year students are advised to verify CGPA/arrear eligibility and upload updated resumes through Placement Management.'],
        ['3. Extended Central Library Hours', 'Starting Monday, the Central Library stays open until 8:00 PM on weekdays to support Internal Assessment preparation.'],
        ['4. Dynamic QR Smart Attendance Reminder', 'Faculty display rotating QR codes and 6-digit classroom PINs during lectures. Students must submit attendance requests before sessions close.']
      ]
    },
    {
      filename: 'exam-schedule-notice.pdf',
      orig: `Exam_Circular_${dateOffset(-2)}.pdf`,
      title: 'Model Examination Timetable & Hall Ticket Guidelines',
      date: dateOffset(-2),
      category: 'Exam Update',
      summary: 'Important instructions on automated seating allocation, Digital ID verification, and hall ticket PDF downloads.',
      pinned: 0,
      views: 68,
      downloads: 34,
      headlines: [
        ['1. Automated Seating & Hall Allocations', 'Hall and seat numbers for Model Examinations will be published 48 hours prior to the first exam in Examination Management.'],
        ['2. Mandatory Digital ID & Printed Hall Ticket', 'Candidates must carry their Smart Campus Digital ID card (QR verifiable) along with their downloaded PDF Hall Ticket.'],
        ['3. On-Duty (OD) Attendance Synchronization', 'Approved OD requests (HOD + Principal) automatically update Attendance records; students with shortages must meet their department HOD.']
      ]
    },
    {
      filename: 'placement-prep-digest.pdf',
      orig: `Placement_Digest_${dateOffset(-5)}.pdf`,
      title: 'Placement Readiness & Pre-Placement Workshop Highlights',
      date: dateOffset(-5),
      category: 'Placement News',
      summary: 'Highlights from the Career Readiness Bootcamp, rule-based skill gap analyzer usage, and upcoming Qualcomm internship roles.',
      pinned: 0,
      views: 51,
      downloads: 27,
      headlines: [
        ['1. Qualcomm Embedded Systems Internship Open', 'Students proficient in C, Embedded C, RTOS, and IoT with CGPA >= 7.5 can apply directly via Placement Management.'],
        ['2. Use the Rule-Based Skill Gap Analyzer', 'Before applying to any drive, run the built-in Skill Gap Analyzer to inspect matched vs missing technical skills.'],
        ['3. Mock Aptitude & Technical Rounds', 'Pre-placement mock tests are scheduled in the Main Auditorium this week. Check Event Management for seating details.']
      ]
    }
  ];

  const insNews = db.prepare(`
    INSERT INTO daily_news (title, news_date, category, summary, pdf_filename, original_filename, file_size, is_pinned, status, uploaded_by, view_count, download_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'published', ?, ?, ?)
  `);
  for (const b of bulletins) {
    const fsize = await generateBulletinPdf({
      filename: b.filename, title: b.title, editionDate: b.date, category: b.category, headlines: b.headlines
    });
    insNews.run(b.title, b.date, b.category, b.summary, b.filename, b.orig, fsize, b.pinned, newsInchargeId, b.views, b.downloads);
  }

  // 16. Bonafide, Conduct & OD Certificates (all 2-stage workflow states demoable!)
  const insCert = db.prepare(`
    INSERT INTO certificate_requests (
      request_code, student_id, department_id, request_type, purpose, event_or_org,
      od_from_date, od_to_date, status, hod_status, hod_reviewed_by, hod_reviewed_at, hod_remarks,
      principal_status, principal_reviewed_by, principal_reviewed_at, principal_remarks,
      certificate_code, verify_token_hash, od_applied_count, issued_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  // Approved Bonafide (S1001)
  insCert.run('REQ-2026-1001', students[0].id, cseId, 'Bonafide Certificate', 'Passport application and education loan verification', null, null, null, 'Approved',
    'approved', facMap.F1001.userId, dateOffset(-4) + ' 10:15:00', 'Verified enrollment and academic standing.',
    'approved', principalId, dateOffset(-3) + ' 14:20:00', 'Approved for official issuance.',
    'CERT-RIT-2026-001', hashToken('RIT-CERT-001'), 0, dateOffset(-3) + ' 14:20:00');
  // Approved Conduct (S1002)
  insCert.run('REQ-2026-1002', students[1].id, cseId, 'Conduct Certificate', 'Higher studies scholarship application', null, null, null, 'Approved',
    'approved', facMap.F1001.userId, dateOffset(-6) + ' 09:40:00', 'Exemplary conduct and attendance record.',
    'approved', principalId, dateOffset(-5) + ' 11:10:00', 'Approved.',
    'CERT-RIT-2026-002', hashToken('RIT-CERT-002'), 0, dateOffset(-5) + ' 11:10:00');
  // Approved On-Duty (S1001, matching OD day already recorded 3 days ago)
  insCert.run('REQ-2026-1003', students[0].id, cseId, 'On-Duty (OD)', 'Smart India Hackathon National Finals', 'MoE Innovation Cell', dateOffset(-3), dateOffset(-3), 'Approved',
    'approved', facMap.F1001.userId, dateOffset(-5) + ' 10:00:00', 'Invitation letter verified.',
    'approved', principalId, dateOffset(-4) + ' 16:00:00', 'OD granted.',
    'CERT-RIT-2026-003', hashToken('RIT-CERT-003'), 3, dateOffset(-4) + ' 16:00:00');
  // Pending Principal (S1019)
  insCert.run('REQ-2026-1004', students[18].id, eceId, 'Bonafide Certificate', 'Internship verification letter for Qualcomm India', null, null, null, 'Pending Principal',
    'approved', facMap.F1002.userId, dateOffset(-1) + ' 11:30:00', 'Verified with department records.',
    'pending', null, null, null, null, null, 0, null);
  // Pending HOD (S1003)
  insCert.run('REQ-2026-1005', students[2].id, cseId, 'On-Duty (OD)', 'Inter-college Paper Presentation on Distributed Databases', 'NIT Trichy Pragyan', dateOffset(3), dateOffset(4), 'Pending HOD',
    'pending', null, null, null, 'waiting', null, null, null, null, null, 0, null);

  // 17. Buses, Routes, Stops, Allocations & Maintenance (4 buses)
  const insBus = db.prepare(`
    INSERT INTO buses (bus_number, registration_no, capacity, driver_name, driver_phone, route_name, status, last_lat, last_lng, last_speed, is_simulated, last_location_at, maintenance_due_date)
    VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, 1, datetime('now'), ?)
  `);
  const b1 = insBus.run('BUS-01', 'TN-01-SC-1001', 55, 'Mr. Selvam R', '+91-9840900001', 'Route 1: Adyar - Guindy - Campus', 13.0067, 80.2206, 32, dateOffset(45)).lastInsertRowid;
  const b2 = insBus.run('BUS-02', 'TN-01-SC-1002', 50, 'Mr. Velu M', '+91-9840900002', 'Route 2: Tambaram - Chromepet - Campus', 12.9516, 80.1462, 28, dateOffset(30)).lastInsertRowid;
  const b3 = insBus.run('BUS-03', 'TN-01-SC-1003', 52, 'Mr. Arjun T', '+91-9840900003', 'Route 3: Anna Nagar - Koyambedu - Campus', 13.0694, 80.1948, 25, dateOffset(60)).lastInsertRowid;
  const b4 = insBus.run('BUS-04', 'TN-01-SC-1004', 48, 'Mr. Babu N', '+91-9840900004', 'Route 4: Velachery - Saidapet - Campus', 12.9815, 80.2180, 30, dateOffset(20)).lastInsertRowid;

  const insStop = db.prepare('INSERT INTO bus_stops (bus_id, stop_name, stop_order, latitude, longitude, scheduled_time) VALUES (?, ?, ?, ?, ?, ?)');
  const st1a = insStop.run(b1, 'Adyar Depot', 1, 13.0012, 80.2565, '07:20').lastInsertRowid;
  insStop.run(b1, 'Guindy Kathipara', 2, 13.0067, 80.2056, '07:45');
  insStop.run(b1, 'Saidapet', 3, 13.0213, 80.2231, '08:00');
  insStop.run(b1, 'Campus Main Gate', 4, 13.0125, 80.1850, '08:30');

  const st2a = insStop.run(b2, 'Tambaram Sanatorium', 1, 12.9249, 80.1000, '07:15').lastInsertRowid;
  insStop.run(b2, 'Chromepet', 2, 12.9516, 80.1462, '07:35');
  insStop.run(b2, 'Pallavaram', 3, 12.9675, 80.1491, '07:50');
  insStop.run(b2, 'Campus Main Gate', 4, 13.0125, 80.1850, '08:30');

  const st3a = insStop.run(b3, 'Anna Nagar Roundtana', 1, 13.0850, 80.2101, '07:25').lastInsertRowid;
  insStop.run(b3, 'Koyambedu', 2, 13.0694, 80.1948, '07:45');
  insStop.run(b3, 'Vadapalani', 3, 13.0500, 80.2121, '08:00');
  insStop.run(b3, 'Campus Main Gate', 4, 13.0125, 80.1850, '08:30');

  insStop.run(b4, 'Velachery Vijayanagar', 1, 12.9766, 80.2212, '07:30');
  insStop.run(b4, 'Little Mount', 2, 13.0149, 80.2248, '07:55');
  insStop.run(b4, 'Campus Main Gate', 3, 13.0125, 80.1850, '08:30');

  const insBA = db.prepare('INSERT INTO bus_allocations (bus_id, student_id, stop_id, academic_year) VALUES (?, ?, ?, ?)');
  insBA.run(b1, students[0].id, st1a, academicYear);
  insBA.run(b1, students[1].id, st1a, academicYear);
  insBA.run(b2, students[2].id, st2a, academicYear);
  insBA.run(b3, students[18].id, st3a, academicYear);
  insBA.run(b3, students[26].id, st3a, academicYear);

  db.prepare('INSERT INTO bus_maintenance_logs (bus_id, maintenance_date, description, cost, status, created_by) VALUES (?, ?, ?, ?, ?, ?)').run(b1, dateOffset(-20), 'Brake pad replacement & engine oil service', 6500, 'completed', transportId);
  db.prepare('INSERT INTO bus_maintenance_logs (bus_id, maintenance_date, description, cost, status, created_by) VALUES (?, ?, ?, ?, ?, ?)').run(b2, dateOffset(-10), 'Rear tyre alignment & AC filter service', 4200, 'completed', transportId);

  // 18. Examinations, Schedules, Seating & Results
  const ex1 = db.prepare(`
    INSERT INTO exams (name, exam_type, academic_year, semester, department_id, start_date, end_date, status, published, created_by)
    VALUES ('Internal Assessment I — Odd 2026', 'internal1', ?, 5, ?, ?, ?, 'published', 1, ?)
  `).run(academicYear, cseId, dateOffset(-25), dateOffset(-20), examAdminId).lastInsertRowid;

  const ex2 = db.prepare(`
    INSERT INTO exams (name, exam_type, academic_year, semester, department_id, start_date, end_date, status, published, created_by)
    VALUES ('Model Examination — Odd 2026', 'model', ?, 5, ?, ?, ?, 'scheduled', 0, ?)
  `).run(academicYear, cseId, dateOffset(14), dateOffset(18), examAdminId).lastInsertRowid;

  db.prepare('INSERT INTO exam_schedules (exam_id, subject_id, exam_date, start_time, end_time, max_marks, pass_marks) VALUES (?, ?, ?, ?, ?, 100, 50)').run(ex1, sDbms, dateOffset(-25), '09:30', '11:30');
  db.prepare('INSERT INTO exam_schedules (exam_id, subject_id, exam_date, start_time, end_time, max_marks, pass_marks) VALUES (?, ?, ?, ?, ?, 100, 50)').run(ex1, sCn, dateOffset(-24), '09:30', '11:30');
  const schModelDbms = db.prepare('INSERT INTO exam_schedules (exam_id, subject_id, exam_date, start_time, end_time, max_marks, pass_marks) VALUES (?, ?, ?, ?, ?, 100, 50)').run(ex2, sDbms, dateOffset(14), '09:30', '12:30').lastInsertRowid;
  db.prepare('INSERT INTO exam_schedules (exam_id, subject_id, exam_date, start_time, end_time, max_marks, pass_marks) VALUES (?, ?, ?, ?, ?, 100, 50)').run(ex2, sCn, dateOffset(15), '09:30', '12:30');

  const insRes = db.prepare(`
    INSERT INTO exam_results (exam_id, subject_id, student_id, internal_marks, external_marks, total_marks, max_marks, grade, is_pass, is_arrear, entered_by)
    VALUES (?, ?, ?, ?, ?, ?, 100, ?, ?, ?, ?)
  `);
  const gradeOf = s => s >= 90 ? 'O' : s >= 80 ? 'A+' : s >= 70 ? 'A' : s >= 60 ? 'B+' : s >= 50 ? 'B' : 'U';
  cseAStus.forEach((st, idx) => {
    const dbScore = idx === 4 ? 38 : Math.min(97, 68 + ((idx * 5) % 28));
    const cnScore = idx === 2 ? 42 : Math.min(95, 65 + ((idx * 4) % 29));
    insRes.run(ex1, sDbms, st.id, Math.round(dbScore * 0.4), dbScore - Math.round(dbScore * 0.4), dbScore, gradeOf(dbScore), dbScore >= 50 ? 1 : 0, dbScore >= 50 ? 0 : 1, examAdminId);
    insRes.run(ex1, sCn, st.id, Math.round(cnScore * 0.4), cnScore - Math.round(cnScore * 0.4), cnScore, gradeOf(cnScore), cnScore >= 50 ? 1 : 0, cnScore >= 50 ? 0 : 1, examAdminId);
  });

  // Seating plan for Model Exam DBMS
  const insSeat = db.prepare('INSERT INTO exam_seating (exam_schedule_id, classroom_id, student_id, seat_number, invigilator_faculty_id) VALUES (?, ?, ?, ?, ?)');
  cseAStus.forEach((st, idx) => {
    insSeat.run(schModelDbms, rCS201, st.id, `S${String(idx + 1).padStart(2, '0')}`, facMap.F1006.id);
  });

  // 19. Companies, Placement Drives & Applications
  const insCo = db.prepare('INSERT INTO companies (name, industry, website, contact_name, contact_email, contact_phone, location) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const coZoho = insCo.run('Zoho Corporation', 'SaaS & Enterprise Software', 'https://www.zoho.com', 'Campus Hiring Team', 'campus@zohocorp.example', '+91-44-67447070', 'Chennai').lastInsertRowid;
  const coInfosys = insCo.run('Infosys Limited', 'IT Services & Consulting', 'https://www.infosys.com', 'University Relations', 'careers@infosys.example', '+91-80-28520261', 'Bengaluru').lastInsertRowid;
  const coQualcomm = insCo.run('Qualcomm India', 'Semiconductors & Wireless', 'https://www.qualcomm.com', 'Talent Acquisition', 'india.campus@qualcomm.example', '+91-44-42900000', 'Chennai / Hyderabad').lastInsertRowid;
  const coTcs = insCo.run('TCS Digital', 'Enterprise Technology', 'https://www.tcs.com', 'Academic Interface', 'campus@tcs.example', '+91-44-66162222', 'Chennai').lastInsertRowid;
  const coLnt = insCo.run('L&T Technology Services', 'Engineering R&D', 'https://www.ltts.com', 'Graduate Hiring', 'careers@ltts.example', '+91-22-67525656', 'Chennai / Vadodara').lastInsertRowid;

  const insDr = db.prepare(`
    INSERT INTO placement_drives (company_id, title, drive_type, package_lpa, stipend, min_cgpa, max_arrears, eligible_departments, required_skills, description, drive_date, deadline, status, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)
  `);
  const d1 = insDr.run(coZoho, 'Software Developer Engineer', 'job', '8.5 LPA', null, 7.5, 0, 'CSE,IT', 'Java,SQL,Data Structures,JavaScript,System Design', 'Full-time product engineering role building distributed cloud applications.', dateOffset(12), dateOffset(8), placementId).lastInsertRowid;
  const d2 = insDr.run(coInfosys, 'Systems Engineer Specialist', 'job', '6.5 LPA', null, 6.5, 1, 'CSE,IT,ECE', 'Python,SQL,Git,Communication', 'Enterprise modernization and cloud software engineering.', dateOffset(16), dateOffset(11), placementId).lastInsertRowid;
  const d3 = insDr.run(coQualcomm, 'Embedded Systems Intern', 'internship', null, '₹35,000 / month', 7.5, 0, 'ECE,CSE', 'C,Embedded C,RTOS,IoT', '6-month internship working on next-gen wireless chipsets.', dateOffset(14), dateOffset(9), placementId).lastInsertRowid;
  const d4 = insDr.run(coTcs, 'Digital Full-Stack Engineer', 'job', '7.2 LPA', null, 7.0, 0, 'CSE,IT,ECE', 'JavaScript,Node.js,SQL,REST API,Git', 'Cloud-native digital platform engineering across global clients.', dateOffset(18), dateOffset(13), placementId).lastInsertRowid;
  insDr.run(coLnt, 'CAD/CAE Design Engineer', 'job', '6.0 LPA', null, 7.0, 0, 'MECH', 'AutoCAD,SolidWorks,ANSYS,Thermodynamics', 'Mechanical design and thermal simulation for industrial systems.', dateOffset(21), dateOffset(15), placementId);

  const insApp = db.prepare(`
    INSERT INTO placement_applications (drive_id, student_id, skills_list, skill_match_score, missing_skills, aptitude_score, interview_date, result_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insApp.run(d1, students[0].id, 'Java,SQL,Data Structures,JavaScript', 80, 'System Design', 88, dateOffset(12), 'shortlisted');
  insApp.run(d1, students[1].id, 'Java,SQL,Data Structures,JavaScript,System Design', 100, '', 94, dateOffset(12), 'selected');
  insApp.run(d2, students[3].id, 'Python,SQL,Git,Communication', 100, '', 85, dateOffset(16), 'selected');
  insApp.run(d2, students[5].id, 'Python,SQL,Git', 75, 'Communication', 78, dateOffset(16), 'shortlisted');
  insApp.run(d3, students[18].id, 'C,Embedded C,IoT', 75, 'RTOS', 86, dateOffset(14), 'interview_scheduled');
  insApp.run(d3, students[23].id, 'C,Embedded C,RTOS,IoT', 100, '', 91, dateOffset(14), 'selected');
  insApp.run(d4, students[26].id, 'JavaScript,Node.js,SQL,Git', 80, 'REST API', 84, dateOffset(18), 'aptitude_passed');
  insApp.run(d4, students[28].id, 'JavaScript,Node.js,SQL,REST API,Git', 100, '', 92, dateOffset(18), 'shortlisted');

  // 20. Laboratories & Equipment (4 labs, 12 assets)
  const insLab = db.prepare('INSERT INTO laboratories (lab_code, name, department_id, classroom_id, incharge_faculty_id, capacity, description) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const l1 = insLab.run('LAB-CSE-DB', 'Database & Cloud Systems Lab', cseId, rCSLab1, facMap.F1005.id, 60, 'Linux, Docker, SQLite, and distributed DB systems lab.').lastInsertRowid;
  const l2 = insLab.run('LAB-CSE-NET', 'Computer Networks & Security Lab', cseId, rCSLab2, facMap.F1006.id, 45, 'Cisco switches, routers, packet analyzers, and firewall racks.').lastInsertRowid;
  const l3 = insLab.run('LAB-ECE-IOT', 'Embedded Systems & IoT Lab', eceId, rECLab1, facMap.F1009.id, 45, 'ESP32, STM32, Raspberry Pi boards, oscilloscopes, and sensors.').lastInsertRowid;
  const l4 = insLab.run('LAB-ME-CAD', 'CAD/CAM & Robotics Lab', mechId, rMELab1, facMap.F1012.id, 40, 'SolidWorks workstations, CNC simulators, and 3D printer bay.').lastInsertRowid;

  const insEq = db.prepare(`
    INSERT INTO lab_equipment (lab_id, asset_code, name, category, quantity, available_qty, condition_status, qr_code_value, purchase_date, last_service_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const eq1 = insEq.run(l1, 'EQ-CS-001', 'Dell OptiPlex 7010 Workstation', 'Computer', 60, 58, 'good', 'LABEQ:EQ-CS-001', '2025-03-10', dateOffset(-45)).lastInsertRowid;
  insEq.run(l1, 'EQ-CS-002', 'Synology NAS Storage Server', 'Storage', 2, 2, 'good', 'LABEQ:EQ-CS-002', '2025-06-15', dateOffset(-30));
  insEq.run(l2, 'EQ-CN-001', 'Cisco Catalyst 2960 Switch', 'Networking', 6, 6, 'good', 'LABEQ:EQ-CN-001', '2025-03-10', dateOffset(-50));
  insEq.run(l2, 'EQ-CN-002', 'Cisco ISR 4321 Router', 'Networking', 4, 4, 'good', 'LABEQ:EQ-CN-002', '2025-04-01', dateOffset(-40));
  const eq5 = insEq.run(l3, 'EQ-EC-001', 'ESP32-WROOM-32 DevKit', 'IoT Board', 30, 26, 'good', 'LABEQ:EQ-EC-001', '2026-01-18', dateOffset(-20)).lastInsertRowid;
  insEq.run(l3, 'EQ-EC-002', 'Keysight Digital Oscilloscope', 'Measurement', 10, 9, 'fair', 'LABEQ:EQ-EC-002', '2024-06-22', dateOffset(-60));
  insEq.run(l3, 'EQ-EC-003', 'Raspberry Pi 5 (8GB Kit)', 'SBC', 15, 13, 'good', 'LABEQ:EQ-EC-003', '2026-02-10', dateOffset(-15));
  insEq.run(l4, 'EQ-ME-001', 'Bambu Lab 3D Printer', 'Fabrication', 3, 2, 'maintenance', 'LABEQ:EQ-ME-001', '2025-05-12', dateOffset(-2));
  insEq.run(l4, 'EQ-ME-002', 'HP Z2 CAD Workstation', 'Computer', 40, 40, 'good', 'LABEQ:EQ-ME-002', '2025-01-20', dateOffset(-35));

  const insLTx = db.prepare('INSERT INTO lab_equipment_transactions (equipment_id, user_id, quantity, transaction_type, due_date, status, remarks, handled_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  insLTx.run(eq5, students[18].userId, 2, 'issue', dateOffset(7), 'active', 'Mini-project ESP32 occupancy sensor prototype', facMap.F1009.userId);
  insLTx.run(eq1, facMap.F1005.userId, 2, 'issue', dateOffset(10), 'active', 'Temporary seminar setup', facMap.F1005.userId);

  // 21. Library Books (12 titles) & Transactions
  const insBk = db.prepare(`
    INSERT INTO library_books (isbn, accession_no, title, author, publisher, category, edition, total_copies, available_copies, shelf_location, qr_code_value)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const bk1 = insBk.run('978-0078022159', 'ACC-1001', 'Database System Concepts', 'Silberschatz, Korth & Sudarshan', 'McGraw-Hill', 'Computer Science', '7th', 10, 9, 'Rack A-12', 'BOOK:ACC-1001').lastInsertRowid;
  const bk2 = insBk.run('978-0133594140', 'ACC-1002', 'Computer Networking: A Top-Down Approach', 'Kurose & Ross', 'Pearson', 'Networks', '8th', 8, 7, 'Rack A-18', 'BOOK:ACC-1002').lastInsertRowid;
  const bk3 = insBk.run('978-0132350884', 'ACC-1003', 'Clean Code', 'Robert C. Martin', 'Prentice Hall', 'Software Engineering', '1st', 6, 5, 'Rack B-04', 'BOOK:ACC-1003').lastInsertRowid;
  insBk.run('978-1119456339', 'ACC-1004', 'Operating System Concepts', 'Silberschatz, Galvin & Gagne', 'Wiley', 'Operating Systems', '10th', 12, 12, 'Rack A-22', 'BOOK:ACC-1004');
  insBk.run('978-0134685991', 'ACC-1005', 'Effective Java', 'Joshua Bloch', 'Addison-Wesley', 'Programming', '3rd', 5, 5, 'Rack B-09', 'BOOK:ACC-1005');
  insBk.run('978-0262046305', 'ACC-1006', 'Introduction to Algorithms', 'Cormen, Leiserson, Rivest & Stein', 'MIT Press', 'Algorithms', '4th', 8, 8, 'Rack A-05', 'BOOK:ACC-1006');
  insBk.run('978-0134093413', 'ACC-1007', 'Software Engineering: A Practitioner’s Approach', 'Roger S. Pressman', 'McGraw-Hill', 'Software Engineering', '9th', 9, 9, 'Rack B-02', 'BOOK:ACC-1007');
  insBk.run('978-0134444321', 'ACC-1008', 'Digital Design & Computer Architecture', 'Harris & Harris', 'Morgan Kaufmann', 'Electronics', '2nd', 7, 7, 'Rack C-10', 'BOOK:ACC-1008');
  insBk.run('978-1492032649', 'ACC-1009', 'Designing Data-Intensive Applications', 'Martin Kleppmann', 'O’Reilly', 'Cloud & Data', '1st', 6, 6, 'Rack B-15', 'BOOK:ACC-1009');
  insBk.run('978-1260454048', 'ACC-1010', 'Engineering Thermodynamics', 'P.K. Nag', 'McGraw-Hill', 'Mechanical', '6th', 10, 10, 'Rack D-04', 'BOOK:ACC-1010');

  const insLibTx = db.prepare('INSERT INTO library_transactions (book_id, user_id, student_id, issue_date, due_date, return_date, fine_amount, fine_paid, status, issued_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  insLibTx.run(bk1, students[2].userId, students[2].id, dateOffset(-20), dateOffset(-6), null, 30, 0, 'overdue', principalId);
  insLibTx.run(bk2, students[0].userId, students[0].id, dateOffset(-2), dateOffset(12), null, 0, 0, 'issued', principalId);
  insLibTx.run(bk3, students[1].userId, students[1].id, dateOffset(-18), dateOffset(-4), dateOffset(-5), 0, 1, 'returned', principalId);

  // 22. Visitors (4 realistic entries)
  const insVis = db.prepare(`
    INSERT INTO visitors (pass_code, visitor_name, phone, email, organization, id_proof_type, id_proof_number, purpose, host_faculty_id, host_user_id, department_id, vehicle_no, qr_token_hash, status, expected_date, entry_time, exit_time, approved_by, logged_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insVis.run('VIS-2026-101', 'Mr. Srinivasan Iyer', '+91-9840777888', 'srini@zohocorp.example', 'Zoho Corporation', 'Aadhaar (Masked)', 'XXXX-XXXX-4521', 'Campus placement coordination meeting', facMap.F1001.id, facMap.F1001.userId, cseId, 'TN-09-AZ-4567', hashToken(generateSecureToken(16)), 'checked_in', today, `${today} 09:30:00`, null, principalId, securityId);
  insVis.run('VIS-2026-102', 'Dr. Revathi Subramanian', '+91-9840666777', 'revathi@annauniv.example', 'Anna University', 'Govt ID (Masked)', 'XXXX-XXXX-8820', 'Guest lecture on Wireless VLSI', facMap.F1002.id, facMap.F1002.userId, eceId, 'TN-07-BX-1122', hashToken(generateSecureToken(16)), 'approved', today, null, null, facMap.F1002.userId, securityId);
  insVis.run('VIS-2026-103', 'Mr. Karthik Natarajan', '+91-9840555444', 'karthik.n@infosys.example', 'Infosys Limited', 'Aadhaar (Masked)', 'XXXX-XXXX-3109', 'MOU renewal discussion with Principal', facMap.F1003.id, facMap.F1003.userId, itId, null, hashToken(generateSecureToken(16)), 'pending', today, null, null, null, securityId);
  insVis.run('VIS-2026-104', 'Mr. Rajesh Sharma', '+91-9840333222', 'rajesh@parent.example', 'Parent / Guardian', 'Aadhaar (Masked)', 'XXXX-XXXX-9914', 'Meeting HOD regarding student progress', facMap.F1005.id, facMap.F1005.userId, cseId, 'TN-01-CK-4490', hashToken(generateSecureToken(16)), 'checked_out', dateOffset(-1), `${dateOffset(-1)} 10:15:00`, `${dateOffset(-1)} 11:30:00`, facMap.F1001.userId, securityId);

  // 23. Notifications & Clean Audit Log Seed
  const insNotif = db.prepare('INSERT INTO notifications (user_id, title, message, type, module, link_hash) VALUES (?, ?, ?, ?, ?, ?)');
  insNotif.run(students[0].userId, 'Bonafide Certificate Approved', 'Your Bonafide Certificate (CERT-RIT-2026-001) is approved by HOD & Principal and ready to download.', 'success', 'certificates', '#certificates');
  insNotif.run(students[0].userId, 'Shortlisted for Zoho Corporation', 'You have been shortlisted for the Software Developer Engineer drive.', 'success', 'placements', '#placements');
  insNotif.run(students[2].userId, 'Overdue Library Book', 'Database System Concepts (ACC-1001) is overdue. Accrued fine: ₹30.', 'warning', 'library', '#library');
  insNotif.run(principalId, 'Pending Approvals', 'You have 2 faculty leave requests and 1 certificate request awaiting Principal approval.', 'warning', 'certificates', '#certificates');
  insNotif.run(committeeId, 'Confidential Report Assigned', 'Ticket GRV-2026-1001 (Anti-Ragging, CRITICAL) is assigned to you for review.', 'danger', 'grievances', '#grievances');
  insNotif.run(facMap.F1005.userId, 'Daily Campus News Published', 'New bulletin: "InnovateX 2027, Placement Drives & Extended Library Hours" is available to view & download.', 'info', 'daily_news', '#daily_news');

  db.prepare("INSERT INTO audit_logs (user_id, action, module, entity_type, entity_id, details_json) VALUES (?, 'SYSTEM_INITIALIZED', 'system', 'database', '1', ?)")
    .run(principalId, JSON.stringify({ note: 'Clean professional demonstration dataset loaded', students: students.length, faculty: facDefs.length }));

  db.prepare("UPDATE academic_settings SET value = 'true', updated_at = datetime('now') WHERE key = 'demo_data_loaded'").run();
  console.log(`[SEED] Clean professional dataset loaded: 4 depts, 12 faculty/HODs (F1001-F1012), ${students.length} students (S1001-S1040), 15 rooms, 16 subjects, 4 buses, 10 books, 3 news PDFs.`);
  return true;
}

async function runSeed() {
  await ensureBaseData();
  if (process.env.SEED_DEMO_DATA !== 'false') {
    await seedDemoData();
  }
}

if (require.main === module) {
  runSeed()
    .then(() => {
      console.log('[SEED] Done.');
      process.exit(0);
    })
    .catch(err => {
      console.error('[SEED] Failed:', err);
      process.exit(1);
    });
}

module.exports = { ensureBaseData, seedDemoData, runSeed };
