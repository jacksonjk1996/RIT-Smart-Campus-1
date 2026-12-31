// Automated End-to-End Integration & RBAC Smoke Test for Smart Campus Management System
const BASE = process.env.TEST_URL || 'http://localhost:3000';

class TestClient {
  constructor(name) {
    this.name = name;
    this.cookie = '';
  }
  async req(path, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (this.cookie) headers.Cookie = this.cookie;
    let body = opts.body;
    if (body && typeof body === 'object') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const res = await fetch(BASE + path, { ...opts, headers, body });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : await res.arrayBuffer();
    return { status: res.status, data, headers: res.headers };
  }
}

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${msg}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${msg}`);
  }
}

async function run() {
  console.log(`\nRunning Smart Campus E2E Smoke Tests against ${BASE}\n`);

  const anon = new TestClient('anon');
  const admin = new TestClient('admin');
  const faculty = new TestClient('faculty');
  const student = new TestClient('student');

  // 1. Health & static vendor assets
  let r = await anon.req('/api/health');
  assert(r.status === 200 && r.data.status === 'ok', 'Health check OK');
  for (const asset of ['/', '/vendor/bootstrap/css/bootstrap.min.css', '/vendor/bootstrap-icons/bootstrap-icons.min.css', '/vendor/chartjs/chart.umd.js', '/vendor/leaflet/leaflet.js', '/vendor/html5-qrcode/html5-qrcode.min.js', '/js/app.js']) {
    const res = await fetch(BASE + asset);
    assert(res.status === 200, `Static asset served: ${asset}`);
  }

  // 2. Auth & Invalid Login
  r = await anon.req('/api/dashboard/stats');
  assert(r.status === 401, 'Unauthenticated dashboard access rejected (401)');

  r = await anon.req('/api/auth/login', { method: 'POST', body: { identifier: 'superadmin', password: 'WrongPassword' } });
  assert(r.status === 401, 'Invalid login rejected (401)');

  r = await admin.req('/api/auth/login', { method: 'POST', body: { identifier: 'superadmin', password: process.env.DEFAULT_ADMIN_PASSWORD || 'demo123' } });
  assert(r.status === 200 && r.data.user.role_code === 'super_admin', 'Super Admin login succeeds');

  r = await faculty.req('/api/auth/login', { method: 'POST', body: { identifier: 'F1005', password: 'demo123' } });
  assert(r.status === 200 && r.data.user.role_code === 'faculty', 'Faculty login succeeds');

  r = await student.req('/api/auth/login', { method: 'POST', body: { identifier: 'S1001', password: 'demo123' } });
  assert(r.status === 200 && r.data.user.role_code === 'student', 'Student login via register number succeeds');

  // 3. RBAC enforcement
  r = await student.req('/api/students');
  assert(r.status === 403, 'RBAC: Student blocked from student registry (403)');
  r = await student.req('/api/system/settings');
  assert(r.status === 403, 'RBAC: Student blocked from system settings (403)');
  r = await student.req('/api/attendance/sessions/start', { method: 'POST', body: {} });
  assert(r.status === 403, 'RBAC: Student blocked from starting live class (403)');
  r = await faculty.req('/api/system/settings');
  assert(r.status === 403, 'RBAC: Faculty blocked from system settings (403)');

  // 4. Dashboard stats & global search
  r = await admin.req('/api/dashboard/stats');
  assert(r.status === 200 && r.data.kpis.total_students >= 20, `Dashboard stats from DB (${r.data.kpis.total_students} students)`);
  r = await admin.req('/api/dashboard/search?q=Aarav');
  assert(r.status === 200 && r.data.results.some(x => x.type === 'Student'), 'Global DB search finds student');

  // 5. Student CRUD + PDF + Excel
  const testReg = 'TEST' + Date.now().toString().slice(-5);
  r = await admin.req('/api/students', { method: 'POST', body: { register_number: testReg, full_name: 'Smoke Test Student', email: `${testReg.toLowerCase()}@test.edu`, department_id: 1, section_id: 1, year: 3, semester: 5 } });
  assert(r.status === 201 && r.data.id, 'Student created');
  const createdStuId = r.data.id;
  r = await admin.req('/api/students', { method: 'POST', body: { register_number: testReg, full_name: 'Dup', email: `dup_${testReg}@test.edu`, department_id: 1 } });
  assert(r.status === 409, 'Duplicate student register number rejected (409)');
  r = await admin.req(`/api/students/${createdStuId}/pdf`);
  assert(r.status === 200 && r.headers.get('content-type').includes('pdf'), 'Student PDF export returns PDF');
  r = await admin.req('/api/students/export/excel');
  assert(r.status === 200 && r.headers.get('content-type').includes('spreadsheetml'), 'Student Excel export returns XLSX');
  r = await admin.req(`/api/students/${createdStuId}`, { method: 'DELETE' });
  assert(r.status === 200, 'Student deactivated cleanly');

  // 6. Dynamic QR Smart Attendance full lifecycle
  r = await faculty.req('/api/attendance/my-classes');
  assert(r.status === 200 && r.data.allocations.length > 0, 'Faculty assigned subjects loaded');
  const alloc = r.data.allocations[0];

  // Pick a free room (CS-201 or last classroom)
  const lookups = (await admin.req('/api/dashboard/lookups')).data;
  const freeRoom = lookups.classrooms.find(c => c.room_number === 'CS-201') || lookups.classrooms[0];

  r = await faculty.req('/api/attendance/sessions/start', {
    method: 'POST',
    body: { department_id: alloc.department_id, section_id: alloc.section_id, subject_id: alloc.subject_id, classroom_id: freeRoom.id, hour_number: 2, qr_expiry_seconds: 60 }
  });
  assert(r.status === 201 && r.data.qr_data_url && r.data.session.pin_display_code, 'Faculty started live class with QR & PIN');
  const sessId = r.data.session.id;
  const pin = r.data.session.pin_display_code;

  // Verify Live Classroom Monitoring updated!
  r = await admin.req('/api/monitoring/classrooms');
  const monRoom = r.data.classrooms.find(c => c.id === freeRoom.id);
  assert(monRoom && monRoom.live_status === 'OCCUPIED' && monRoom.status_source === 'live_session', 'Classroom Monitoring reflects live session OCCUPIED');

  // Verify student sees live class WITHOUT leaked PIN/hash
  r = await student.req('/api/attendance/live-classes');
  const lc = r.data.live_classes.find(x => x.id === sessId);
  assert(lc && !lc.pin_display_code && !lc.active_token_hash, 'Student sees live class without PIN or token hash leaked');

  // Wrong PIN rejected
  r = await student.req('/api/attendance/request', { method: 'POST', body: { method: 'live_list', session_id: sessId, pin: '000000' } });
  assert(r.status === 400, 'Wrong classroom PIN rejected (400)');

  // Valid PIN submits PENDING request (NOT present!)
  r = await student.req('/api/attendance/request', { method: 'POST', body: { method: 'live_list', session_id: sessId, pin } });
  assert(r.status === 201 && r.data.status === 'pending', 'Valid PIN creates PENDING request (not self-marked present)');
  const reqId = r.data.request_id;

  // Duplicate request rejected
  r = await student.req('/api/attendance/request', { method: 'POST', body: { method: 'live_list', session_id: sessId, pin } });
  assert(r.status === 409, 'Duplicate attendance request prevented (409)');

  // Faculty approves request -> creates PRESENT record
  r = await faculty.req(`/api/attendance/requests/${reqId}/review`, { method: 'POST', body: { action: 'approve' } });
  assert(r.status === 200 && r.data.stats.present >= 1, 'Faculty approval marks student PRESENT');

  // Close live session
  r = await faculty.req(`/api/attendance/sessions/${sessId}/close`, { method: 'POST', body: { finalize_absents: true } });
  assert(r.status === 200 && r.data.marked_absent >= 0, 'Faculty closed live session & finalized absents');

  // 7. Timetable & Classroom Allocation
  r = await admin.req('/api/timetable?section_id=1');
  assert(r.status === 200 && r.data.entries.length > 0, 'Timetable entries loaded');
  r = await admin.req('/api/bookings/recommend', { method: 'POST', body: { booking_date: '2027-01-15', start_time: '14:00', end_time: '16:00', expected_attendees: 50, required_projector: true } });
  assert(r.status === 200 && r.data.best_recommendation, 'Classroom allocation recommender ranks rooms');

  // 8. Digital ID verify & PDF
  r = await student.req('/api/digital-id/me');
  assert(r.status === 200 && r.data.card.public_code && r.data.qr_data_url, 'Student digital ID & QR generated');
  const pubCode = r.data.card.public_code;
  r = await admin.req('/api/digital-id/verify', { method: 'POST', body: { code: pubCode } });
  assert(r.status === 200 && r.data.valid === true, 'Server-side digital ID QR verification passes');
  r = await student.req('/api/digital-id/me/pdf');
  assert(r.status === 200 && r.headers.get('content-type').includes('pdf'), 'Digital ID PDF downloads');

  // 9. Events, Complaints, Buses, Exams, Placements, Labs, Library, Visitors, Reports, Settings
  assert((await student.req('/api/events')).status === 200, 'Events module OK');
  assert((await student.req('/api/complaints')).status === 200, 'Complaints module OK');
  r = await admin.req('/api/buses/1/simulate-step', { method: 'POST' });
  assert(r.status === 200 && r.data.bus.is_simulated === 1, 'Bus simulated GPS step works & is labeled simulated');
  r = await admin.req('/api/exams');
  assert(r.status === 200 && r.data.exams.length > 0 && r.data.arrears.length >= 1, 'Exams & arrear tracking OK');
  r = await student.req('/api/placements/skill-gap', { method: 'POST', body: { drive_id: 1, skills_list: 'Java,SQL' } });
  assert(r.status === 200 && r.data.score === 40 && r.data.missing.length === 3, 'Placement rule-based skill gap analysis accurate');
  assert((await admin.req('/api/labs')).status === 200, 'Laboratory module OK');
  r = await admin.req('/api/library');
  assert(r.status === 200 && r.data.books.length > 0 && r.data.overdue.length >= 1, 'Library catalog & overdue fine calculation OK');
  r = await admin.req('/api/visitors/verify-pass', { method: 'POST', body: { code: 'VIS-2026-101' } });
  assert(r.status === 200 && r.data.valid === true, 'Visitor QR pass verification OK');
  assert((await admin.req('/api/system/reports/summary')).status === 200, 'Reports & Analytics summary OK');
  assert((await admin.req('/api/system/settings')).status === 200, 'System Settings & Audit Logs OK');
  assert((await student.req('/api/system/notifications')).status === 200, 'Notifications module OK');

  console.log(`\n========================================`);
  console.log(`  RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log(`========================================\n`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
