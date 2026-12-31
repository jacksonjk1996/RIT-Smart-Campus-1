SCMS.registerPage('attendance', async (container, actions) => {
  const isStudent = SCMS.hasRole('student');

  // ==================== STUDENT ATTENDANCE VIEW ====================
  if (isStudent) {
    let qrScanner = null;
    SCMS.registerCleanup(() => {
      if (qrScanner) { qrScanner.stop().catch(() => {}); qrScanner = null; }
      if (SCMS.socket) {
        SCMS.socket.off('attendance:live_classes_changed');
        SCMS.socket.off('attendance:request_reviewed');
      }
    });

    async function renderStudentView() {
      const [liveData, histData] = await Promise.all([
        SCMS.api('/api/attendance/live-classes'),
        SCMS.api('/api/attendance/my-history')
      ]);

      actions.innerHTML = `<button class="btn btn-sm btn-outline-primary" id="refreshStuAtt"><i class="bi bi-arrow-clockwise me-1"></i>Refresh</button>`;
      document.getElementById('refreshStuAtt').onclick = renderStudentView;

      container.innerHTML = `
        <div class="row g-3 mb-3">
          <div class="col-lg-5">
            <div class="erp-card h-100">
              <div class="erp-card-header">
                <h5 class="erp-card-title"><i class="bi bi-qr-code-scan text-primary"></i>Scan Faculty QR Code</h5>
              </div>
              <div id="studentQrReader" class="rounded overflow-hidden border bg-light mb-3" style="min-height:200px"></div>
              <div class="d-flex gap-2 mb-3">
                <button class="btn btn-sm btn-primary flex-fill" id="startCamScanBtn"><i class="bi bi-camera-video me-1"></i>Start Camera Scan</button>
                <button class="btn btn-sm btn-outline-secondary" id="stopCamScanBtn" disabled>Stop</button>
              </div>
              <div class="mb-2">
                <label class="form-label small text-muted mb-1"><i class="bi bi-image me-1"></i>Or scan from QR image file:</label>
                <input type="file" id="qrFileScanInput" accept="image/*" class="form-control form-control-sm" />
              </div>
              <details class="small">
                <summary class="text-muted mb-2 cursor-pointer">No camera? Paste scanned QR token payload</summary>
                <div class="input-group input-group-sm">
                  <input id="manualQrInput" class="form-control" placeholder='{"v":1,"t":"scms_att",...}' />
                  <button class="btn btn-teal" id="submitManualQrBtn">Submit</button>
                </div>
              </details>
              <div id="studentAttFeedback" class="mt-2"></div>
            </div>
          </div>
          <div class="col-lg-7">
            <div class="erp-card h-100">
              <div class="erp-card-header">
                <h5 class="erp-card-title"><span class="live-pulse me-1"></span>Available Live Classes</h5>
                <span class="badge bg-primary-subtle text-primary">${liveData.live_classes.length} Active</span>
              </div>
              ${liveData.live_classes.length === 0 ? `
                <div class="text-center text-muted py-5">
                  <i class="bi bi-broadcast fs-2 d-block mb-2 opacity-50"></i>
                  No active live classes for your registered subjects right now.
                </div>
              ` : liveData.live_classes.map(lc => `
                <div class="border rounded-3 p-3 mb-2">
                  <div class="d-flex justify-content-between align-items-start flex-wrap gap-2">
                    <div>
                      <div class="fw-bold">${SCMS.esc(lc.subject_code)} — ${SCMS.esc(lc.subject_name)}</div>
                      <div class="small text-muted">${SCMS.esc(lc.faculty_name)} &bull; Room ${SCMS.esc(lc.room_number)} &bull; Hour ${lc.hour_number} &bull; ${SCMS.esc(lc.dept_code)} Y${lc.year}-${SCMS.esc(lc.section_name)}</div>
                    </div>
                    ${lc.my_attendance_status
                      ? SCMS.statusBadge(lc.my_attendance_status)
                      : lc.my_request_status
                        ? `<span class="badge bg-warning-subtle text-warning-emphasis">Request: ${SCMS.esc(lc.my_request_status)}</span>`
                        : `<div class="d-flex gap-1 align-items-center">
                            <input type="text" maxlength="6" class="form-control form-control-sm" style="width:110px" id="pin_${lc.id}" placeholder="6-digit PIN" />
                            <button class="btn btn-sm btn-teal" onclick="SCMS.submitLiveClassPin(${lc.id})">Request</button>
                          </div>`
                    }
                  </div>
                  ${lc.my_review_note ? `<div class="small text-muted mt-1">Faculty note: ${SCMS.esc(lc.my_review_note)}</div>` : ''}
                </div>
              `).join('')}
              <div class="small text-muted mt-2"><i class="bi bi-shield-lock me-1"></i>Alternative class selection requires the faculty-displayed 6-digit classroom PIN. Only faculty approval marks you PRESENT.</div>
            </div>
          </div>
        </div>

        <div class="row g-3">
          <div class="col-lg-5">
            <div class="erp-card">
              <div class="erp-card-header"><h5 class="erp-card-title"><i class="bi bi-pie-chart text-teal"></i>My Subject Attendance Summary</h5></div>
              <div class="table-responsive"><table class="table table-sm mb-0">
                <thead><tr><th>Subject</th><th>Present/Total</th><th>%</th></tr></thead>
                <tbody>${histData.subject_summary.map(s => `
                  <tr>
                    <td><strong>${SCMS.esc(s.code)}</strong><div class="small text-muted">${SCMS.esc(s.name)}</div></td>
                    <td>${s.present} / ${s.total}</td>
                    <td><span class="badge ${s.pct < 75 ? 'bg-danger-subtle text-danger' : 'bg-success-subtle text-success'}">${s.pct}%</span></td>
                  </tr>
                `).join('') || '<tr><td colspan="3" class="text-muted text-center py-3">No attendance records yet.</td></tr>'}</tbody>
              </table></div>
            </div>
          </div>
          <div class="col-lg-7">
            <div class="erp-card">
              <div class="erp-card-header"><h5 class="erp-card-title"><i class="bi bi-clock-history text-primary"></i>My Recent Attendance Requests</h5></div>
              <div class="table-responsive"><table class="table table-sm mb-0">
                <thead><tr><th>Date</th><th>Subject</th><th>Method</th><th>Verification</th><th>Status</th></tr></thead>
                <tbody>${histData.pending_requests.map(r => `
                  <tr>
                    <td class="small">${SCMS.esc(r.session_date)} H${r.hour_number}</td>
                    <td><strong>${SCMS.esc(r.subject_code)}</strong></td>
                    <td>${SCMS.esc(r.method)}</td>
                    <td class="small">${SCMS.esc(r.verification_result)}</td>
                    <td>${SCMS.statusBadge(r.status)}</td>
                  </tr>
                `).join('') || '<tr><td colspan="5" class="text-muted text-center py-3">No submitted requests yet.</td></tr>'}</tbody>
              </table></div>
            </div>
          </div>
        </div>
      `;

      async function sendQrRequest(payload) {
        const fb = document.getElementById('studentAttFeedback');
        try {
          const res = await SCMS.api('/api/attendance/request', { method: 'POST', body: { method: 'qr', qr_payload: payload } });
          fb.innerHTML = `<div class="alert alert-success small py-2">${SCMS.esc(res.message)}</div>`;
          SCMS.toast(res.message, 'success');
          renderStudentView();
        } catch (err) {
          fb.innerHTML = `<div class="alert alert-danger small py-2">${SCMS.esc(err.message)}</div>`;
          SCMS.toast(err.message, 'danger');
        }
      }

      document.getElementById('submitManualQrBtn').onclick = () => {
        const v = document.getElementById('manualQrInput').value.trim();
        if (v) sendQrRequest(v);
      };

      document.getElementById('startCamScanBtn').onclick = async () => {
        try {
          qrScanner = new Html5Qrcode('studentQrReader');
          await qrScanner.start(
            { facingMode: 'environment' },
            { fps: 10, qrbox: { width: 200, height: 200 } },
            async (decodedText) => {
              await qrScanner.stop().catch(() => {});
              document.getElementById('stopCamScanBtn').disabled = true;
              sendQrRequest(decodedText);
            },
            () => {}
          );
          document.getElementById('stopCamScanBtn').disabled = false;
        } catch (err) {
          SCMS.toast('Camera unavailable: ' + err.message, 'warning');
        }
      };
      document.getElementById('stopCamScanBtn').onclick = async () => {
        if (qrScanner) { await qrScanner.stop().catch(() => {}); qrScanner = null; }
        document.getElementById('stopCamScanBtn').disabled = true;
      };
      document.getElementById('qrFileScanInput').onchange = async e => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const tempScanner = new Html5Qrcode('studentQrReader');
          const decoded = await tempScanner.scanFile(file, true);
          await sendQrRequest(decoded);
        } catch (err) {
          SCMS.toast('Could not decode QR from image: ' + (err.message || err), 'danger');
        }
      };
    }

    SCMS.submitLiveClassPin = async (sessionId) => {
      const pin = document.getElementById(`pin_${sessionId}`).value.trim();
      if (!pin) return SCMS.toast('Enter the 6-digit classroom PIN displayed by faculty.', 'warning');
      try {
        const res = await SCMS.api('/api/attendance/request', { method: 'POST', body: { method: 'live_list', session_id: sessionId, pin } });
        SCMS.toast(res.message, 'success');
        renderStudentView();
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };

    if (SCMS.socket) {
      SCMS.socket.on('attendance:live_classes_changed', () => {
        if (SCMS.currentRoute === 'attendance') renderStudentView();
      });
      SCMS.socket.on('attendance:request_reviewed', (data) => {
        SCMS.toast(`Attendance request ${data.status}!`, data.status === 'approved' ? 'success' : 'danger');
        if (SCMS.currentRoute === 'attendance') renderStudentView();
      });
    }

    await renderStudentView();
    return;
  }

  // ==================== FACULTY / ADMIN ATTENDANCE VIEW ====================
  let currentSessionId = null;
  let qrCountdownTimer = null;
  let qrExpiresAt = null;
  let autoRefreshQr = true;

  SCMS.registerCleanup(() => {
    if (qrCountdownTimer) { clearInterval(qrCountdownTimer); qrCountdownTimer = null; }
    if (SCMS.socket && currentSessionId) SCMS.socket.emit('session:leave', currentSessionId);
    if (SCMS.socket) SCMS.socket.off('attendance:session_updated');
  });

  const [myClasses, reportsData, corrData] = await Promise.all([
    SCMS.api('/api/attendance/my-classes'),
    SCMS.api('/api/attendance/reports?type=student'),
    SCMS.api('/api/attendance/corrections')
  ]);

  // Pre-fill active session if faculty already has one open
  if (myClasses.active_sessions.length > 0) {
    currentSessionId = myClasses.active_sessions[0].id;
  }

  actions.innerHTML = `
    <div class="d-flex gap-2">
      <a href="/api/attendance/reports/export/excel" class="btn btn-sm btn-outline-success"><i class="bi bi-file-earmark-excel me-1"></i>Excel</a>
      <a href="/api/attendance/reports/export/pdf" class="btn btn-sm btn-outline-danger"><i class="bi bi-file-pdf me-1"></i>PDF</a>
    </div>
  `;

  container.innerHTML = `
    <ul class="nav nav-tabs mb-3">
      <li class="nav-item"><button class="nav-link active" data-bs-toggle="tab" data-bs-target="#attLiveTab"><span class="live-pulse me-1"></span>Live QR Class</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#attReportTab">Reports &amp; Shortage</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#attCorrTab">Corrections (${corrData.corrections.length})</button></li>
    </ul>

    <div class="tab-content">
      <div class="tab-pane fade show active" id="attLiveTab">
        <div id="liveSessionPanel"></div>

        <div class="row g-3">
          <div class="col-lg-6">
            <div class="erp-card h-100">
              <div class="erp-card-header"><h5 class="erp-card-title"><i class="bi bi-play-circle text-success"></i>Start Live Class Session</h5></div>
              <form id="startClassForm" class="row g-2">
                <div class="col-md-6"><label class="form-label small fw-semibold">Department</label><select name="department_id" class="form-select form-select-sm" required>${SCMS.deptOptions()}</select></div>
                <div class="col-md-6"><label class="form-label small fw-semibold">Year &amp; Section</label><select name="section_id" class="form-select form-select-sm" required>${SCMS.sectionOptions()}</select></div>
                <div class="col-md-6"><label class="form-label small fw-semibold">Subject</label><select name="subject_id" class="form-select form-select-sm" required>${SCMS.subjectOptions()}</select></div>
                <div class="col-md-3"><label class="form-label small fw-semibold">Hour</label><select name="hour_number" class="form-select form-select-sm">${[1,2,4,5,7,8,9].map(h => `<option value="${h}">Hour ${h}</option>`).join('')}</select></div>
                <div class="col-md-3"><label class="form-label small fw-semibold">QR Expiry (s)</label><input type="number" name="qr_expiry_seconds" class="form-control form-control-sm" value="30" min="15" max="300" /></div>
                <div class="col-md-8"><label class="form-label small fw-semibold">Classroom</label><select name="classroom_id" class="form-select form-select-sm" required>${SCMS.roomOptions()}</select></div>
                <div class="col-md-4 d-flex align-items-end"><button type="submit" class="btn btn-success btn-sm w-100 fw-semibold"><i class="bi bi-broadcast me-1"></i>START LIVE CLASS</button></div>
              </form>
            </div>
          </div>

          <div class="col-lg-6">
            <div class="erp-card h-100">
              <div class="erp-card-header"><h5 class="erp-card-title"><i class="bi bi-calendar-check text-primary"></i>Start From Assigned Timetable</h5></div>
              <div style="max-height:240px;overflow-y:auto">
                ${myClasses.timetable.length === 0 ? '<div class="text-muted small">No timetable classes assigned.</div>' : myClasses.timetable.map(t => `
                  <div class="d-flex justify-content-between align-items-center border-bottom py-2">
                    <div class="small">
                      <strong>${SCMS.esc(t.subject_code)}</strong> — ${SCMS.esc(t.dept_code)} Y${t.year}-${SCMS.esc(t.section_name)}
                      <div class="text-muted">${SCMS.esc(t.day_of_week)} Hour ${t.hour_number} &bull; Room ${SCMS.esc(t.room_number)}</div>
                    </div>
                    <button class="btn btn-sm btn-outline-success" onclick="SCMS.startFromTimetable(${t.id})"><i class="bi bi-play-fill"></i> Start</button>
                  </div>
                `).join('')}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="tab-pane fade" id="attReportTab">
        <div class="erp-card">
          <div class="row g-2 mb-3">
            <div class="col-md-3">
              <select id="repType" class="form-select form-select-sm">
                <option value="student">Student-Wise</option>
                <option value="shortage">Attendance Shortage (&lt;75%)</option>
                <option value="subject">Subject-Wise</option>
                <option value="daily">Daily Summary</option>
                <option value="monthly">Monthly Summary</option>
                <option value="department">Department-Wise</option>
              </select>
            </div>
            <div class="col-md-3"><select id="repDept" class="form-select form-select-sm"><option value="">All Departments</option>${SCMS.deptOptions()}</select></div>
            <div class="col-md-3"><select id="repSub" class="form-select form-select-sm"><option value="">All Subjects</option>${SCMS.subjectOptions()}</select></div>
            <div class="col-md-3"><button class="btn btn-sm btn-navy w-100" id="loadRepBtn">Generate Report</button></div>
          </div>
          <div id="attReportTable" class="table-responsive"></div>
        </div>
      </div>

      <div class="tab-pane fade" id="attCorrTab">
        <div class="erp-card">
          <div class="table-responsive"><table class="table table-sm table-hover mb-0">
            <thead><tr><th>Student</th><th>Subject / Date</th><th>Change</th><th>Reason</th><th>Status</th><th class="text-end">Action</th></tr></thead>
            <tbody>${corrData.corrections.length ? corrData.corrections.map(c => `
              <tr>
                <td><strong>${SCMS.esc(c.register_number)}</strong> ${SCMS.esc(c.student_name)}</td>
                <td>${SCMS.esc(c.subject_code)} (${SCMS.esc(c.session_date)} H${c.hour_number})</td>
                <td>${SCMS.statusBadge(c.old_status)} &rarr; ${SCMS.statusBadge(c.new_status)}</td>
                <td class="small">${SCMS.esc(c.reason)}</td>
                <td>${SCMS.statusBadge(c.status)}</td>
                <td class="text-end">${c.status === 'pending' && SCMS.hasRole('super_admin', 'principal', 'hod') ? `
                  <button class="btn btn-sm btn-success" onclick="SCMS.reviewCorrection(${c.id}, 'approved')">Approve</button>
                  <button class="btn btn-sm btn-danger" onclick="SCMS.reviewCorrection(${c.id}, 'rejected')">Reject</button>
                ` : '-'}</td>
              </tr>
            `).join('') : '<tr><td colspan="6" class="text-center text-muted py-3">No attendance correction requests.</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>
    </div>
  `;

  function renderReportTable(data) {
    const el = document.getElementById('attReportTable');
    if (!data.rows || data.rows.length === 0) {
      el.innerHTML = '<div class="text-center text-muted py-3">No data for the selected filters.</div>';
      return;
    }
    const cols = Object.keys(data.rows[0]);
    el.innerHTML = `<table class="table table-sm table-hover mb-0">
      <thead><tr>${cols.map(c => `<th>${SCMS.esc(c.replace(/_/g, ' '))}</th>`).join('')}</tr></thead>
      <tbody>${data.rows.map(r => `<tr>${cols.map(c => {
        if (c === 'pct') return `<td><span class="badge ${r[c] < data.threshold ? 'bg-danger-subtle text-danger' : 'bg-success-subtle text-success'}">${r[c]}%</span></td>`;
        return `<td>${SCMS.esc(r[c] ?? '-')}</td>`;
      }).join('')}</tr>`).join('')}</tbody>
    </table>`;
  }
  renderReportTable(reportsData);

  document.getElementById('loadRepBtn').onclick = async () => {
    const qs = new URLSearchParams({
      type: document.getElementById('repType').value,
      department_id: document.getElementById('repDept').value,
      subject_id: document.getElementById('repSub').value
    }).toString();
    renderReportTable(await SCMS.api(`/api/attendance/reports?${qs}`));
  };

  SCMS.reviewCorrection = async (id, status) => {
    await SCMS.api(`/api/attendance/corrections/${id}`, { method: 'PATCH', body: { status } });
    SCMS.toast(`Correction ${status}.`, 'success');
    SCMS.navigate('attendance');
  };

  async function refreshQrDisplay(sid) {
    try {
      const qr = await SCMS.api(`/api/attendance/sessions/${sid}/refresh-qr`, { method: 'POST', body: {} });
      const img = document.getElementById('liveQrImg');
      if (img) img.src = qr.qr_data_url;
      qrExpiresAt = new Date(qr.qr_token_expires_at).getTime();
    } catch {}
  }

  function renderRequestsTable(requests) {
    const body = document.getElementById('liveRequestsBody');
    if (!body) return;
    if (!requests || requests.length === 0) {
      body.innerHTML = '<tr><td colspan="7" class="text-center text-muted py-4">Waiting for students to scan QR or enter PIN...</td></tr>';
      return;
    }
    body.innerHTML = requests.map(r => `
      <tr>
        <td>${r.status === 'pending' ? `<input type="checkbox" class="form-check-input req-chk" value="${r.id}" />` : ''}</td>
        <td class="fw-bold">${SCMS.esc(r.register_number)}</td>
        <td>${SCMS.esc(r.student_name)}</td>
        <td class="small">${SCMS.esc(r.dept_code)}-${SCMS.esc(r.section_name || '')}</td>
        <td class="small">${SCMS.formatDateTime(r.requested_at)}</td>
        <td><span class="badge bg-info-subtle text-info">${SCMS.esc(r.verification_result)}</span></td>
        <td class="text-nowrap">
          ${r.status === 'pending' ? `
            <button class="btn btn-sm btn-success py-0 px-2" onclick="SCMS.reviewAttReq(${r.id}, 'approve')"><i class="bi bi-check-lg"></i></button>
            <button class="btn btn-sm btn-danger py-0 px-2" onclick="SCMS.reviewAttReq(${r.id}, 'reject')"><i class="bi bi-x-lg"></i></button>
          ` : SCMS.statusBadge(r.status)}
        </td>
      </tr>
    `).join('');
  }

  function updateStatsUI(stats) {
    if (!stats) return;
    const map = { statReg: stats.total_registered, statPre: stats.present, statPen: stats.pending, statRej: stats.rejected, statAbs: stats.absent, statPct: stats.percentage + '%' };
    Object.entries(map).forEach(([id, v]) => { const el = document.getElementById(id); if (el) el.textContent = v; });
  }

  async function mountLiveSession(sid, initialQr = null, initialExp = null) {
    if (SCMS.socket && currentSessionId) SCMS.socket.emit('session:leave', currentSessionId);
    currentSessionId = sid;
    if (SCMS.socket) SCMS.socket.emit('session:join', sid);

    const detail = await SCMS.api(`/api/attendance/sessions/${sid}`);
    const s = detail.session;
    const st = detail.stats;
    const panel = document.getElementById('liveSessionPanel');

    let qrSrc = initialQr;
    qrExpiresAt = initialExp ? new Date(initialExp).getTime() : null;
    if (!qrSrc) {
      const qr = await SCMS.api(`/api/attendance/sessions/${sid}/refresh-qr`, { method: 'POST', body: {} });
      qrSrc = qr.qr_data_url;
      qrExpiresAt = new Date(qr.qr_token_expires_at).getTime();
    }

    panel.innerHTML = `
      <div class="erp-card border-primary border-2 mb-3">
        <div class="erp-card-header">
          <div>
            <h5 class="erp-card-title"><span class="live-pulse"></span>LIVE: ${SCMS.esc(s.subject_code)} — ${SCMS.esc(s.subject_name)}</h5>
            <div class="small text-muted">${SCMS.esc(s.dept_code)} Y${s.year}-${SCMS.esc(s.section_name)} &bull; Room ${SCMS.esc(s.room_number)} &bull; Hour ${s.hour_number} &bull; Session ${SCMS.esc(s.session_code)}</div>
          </div>
          <div class="d-flex gap-2">
            <button class="btn btn-sm btn-outline-primary" id="manualRefreshQrBtn"><i class="bi bi-arrow-repeat me-1"></i>Refresh QR</button>
            <button class="btn btn-sm btn-danger" id="closeLiveSessionBtn"><i class="bi bi-stop-circle me-1"></i>Close Live Class</button>
          </div>
        </div>

        <div class="row g-2 text-center mb-3">
          <div class="col-4 col-md-2"><div class="border rounded p-2"><div class="small text-muted">Registered</div><div class="fs-5 fw-bold" id="statReg">${st.total_registered}</div></div></div>
          <div class="col-4 col-md-2"><div class="border rounded p-2"><div class="small text-success">Present</div><div class="fs-5 fw-bold text-success" id="statPre">${st.present}</div></div></div>
          <div class="col-4 col-md-2"><div class="border rounded p-2"><div class="small text-warning">Pending</div><div class="fs-5 fw-bold text-warning" id="statPen">${st.pending}</div></div></div>
          <div class="col-4 col-md-2"><div class="border rounded p-2"><div class="small text-danger">Rejected</div><div class="fs-5 fw-bold text-danger" id="statRej">${st.rejected}</div></div></div>
          <div class="col-4 col-md-2"><div class="border rounded p-2"><div class="small text-secondary">Absent</div><div class="fs-5 fw-bold text-secondary" id="statAbs">${st.absent}</div></div></div>
          <div class="col-4 col-md-2"><div class="border rounded p-2"><div class="small text-primary">Percentage</div><div class="fs-5 fw-bold text-primary" id="statPct">${st.percentage}%</div></div></div>
        </div>

        <div class="row g-3">
          <div class="col-lg-4">
            <div class="qr-stage">
              <div class="fw-bold small mb-2 text-uppercase text-muted">Scan to Submit Request</div>
              <img id="liveQrImg" src="${qrSrc}" alt="Dynamic Attendance QR Code" />
              <div class="mt-2 small">QR rotates in: <strong id="qrCountdown" class="text-danger">--s</strong></div>
              <div class="form-check form-switch d-inline-block mt-1 small">
                <input class="form-check-input" type="checkbox" id="autoRotateQrChk" checked />
                <label class="form-check-label" for="autoRotateQrChk">Auto-rotate QR</label>
              </div>
              <hr class="my-2" />
              <div class="small text-muted mb-1">Classroom Verification PIN</div>
              <div class="pin-display">${SCMS.esc(s.pin_display_code)}</div>
            </div>
          </div>
          <div class="col-lg-8">
            <div class="d-flex justify-content-between align-items-center mb-2">
              <h6 class="fw-bold mb-0"><i class="bi bi-people me-1"></i>Incoming Attendance Requests (Real-Time)</h6>
              <div class="d-flex gap-2">
                <button class="btn btn-sm btn-success" id="bulkApproveBtn"><i class="bi bi-check-all me-1"></i>Bulk Approve Selected</button>
                <button class="btn btn-sm btn-outline-success" id="approveAllBtn">Approve All Pending</button>
              </div>
            </div>
            <div class="table-responsive" style="max-height:360px;overflow-y:auto">
              <table class="table table-sm table-hover mb-0">
                <thead><tr><th><input type="checkbox" class="form-check-input" id="selectAllReqChk" /></th><th>Reg No</th><th>Student</th><th>Sec</th><th>Requested</th><th>Verification</th><th>Action</th></tr></thead>
                <tbody id="liveRequestsBody"></tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;

    renderRequestsTable(detail.requests);

    document.getElementById('selectAllReqChk').onchange = e => {
      document.querySelectorAll('.req-chk').forEach(c => c.checked = e.target.checked);
    };
    document.getElementById('manualRefreshQrBtn').onclick = () => refreshQrDisplay(sid);
    document.getElementById('autoRotateQrChk').onchange = e => { autoRefreshQr = e.target.checked; };

    document.getElementById('bulkApproveBtn').onclick = async () => {
      const ids = [...document.querySelectorAll('.req-chk:checked')].map(c => Number(c.value));
      if (!ids.length) return SCMS.toast('Select at least one pending request.', 'warning');
      const res = await SCMS.api(`/api/attendance/sessions/${sid}/bulk-review`, { method: 'POST', body: { request_ids: ids, action: 'approve' } });
      SCMS.toast(res.message, 'success');
    };
    document.getElementById('approveAllBtn').onclick = async () => {
      const res = await SCMS.api(`/api/attendance/sessions/${sid}/bulk-review`, { method: 'POST', body: { request_ids: [], action: 'approve' } });
      SCMS.toast(res.message, 'success');
    };
    document.getElementById('closeLiveSessionBtn').onclick = () => {
      SCMS.confirmDialog('Close this live class and finalize absent records for students who were not approved?', async () => {
        const res = await SCMS.api(`/api/attendance/sessions/${sid}/close`, { method: 'POST', body: { finalize_absents: true } });
        SCMS.toast(`${res.message} Marked ${res.marked_absent} absent.`, 'info');
        if (qrCountdownTimer) clearInterval(qrCountdownTimer);
        currentSessionId = null;
        SCMS.navigate('attendance');
      }, 'Close Live Class');
    };

    if (qrCountdownTimer) clearInterval(qrCountdownTimer);
    qrCountdownTimer = setInterval(() => {
      const cd = document.getElementById('qrCountdown');
      if (!cd || !qrExpiresAt) return;
      const left = Math.max(0, Math.ceil((qrExpiresAt - Date.now()) / 1000));
      cd.textContent = `${left}s`;
      if (left <= 0 && autoRefreshQr && currentSessionId) {
        qrExpiresAt = Date.now() + 30000;
        refreshQrDisplay(currentSessionId);
      }
    }, 1000);
  }

  SCMS.reviewAttReq = async (reqId, action) => {
    try {
      const res = await SCMS.api(`/api/attendance/requests/${reqId}/review`, { method: 'POST', body: { action } });
      SCMS.toast(res.message, action === 'approve' ? 'success' : 'warning');
      updateStatsUI(res.stats);
    } catch (err) { SCMS.toast(err.message, 'danger'); }
  };

  SCMS.startFromTimetable = async (ttId) => {
    try {
      const res = await SCMS.api('/api/attendance/sessions/start', { method: 'POST', body: { timetable_id: ttId } });
      SCMS.toast('Live class started from timetable!', 'success');
      await mountLiveSession(res.session.id, res.qr_data_url, res.qr_token_expires_at);
    } catch (err) { SCMS.toast(err.message, 'danger'); }
  };

  document.getElementById('startClassForm').onsubmit = async e => {
    e.preventDefault();
    try {
      const res = await SCMS.api('/api/attendance/sessions/start', { method: 'POST', body: SCMS.formToObj(e.target) });
      SCMS.toast('Live class started!', 'success');
      await mountLiveSession(res.session.id, res.qr_data_url, res.qr_token_expires_at);
    } catch (err) { SCMS.toast(err.message, 'danger'); }
  };

  if (SCMS.socket) {
    SCMS.socket.on('attendance:session_updated', payload => {
      if (Number(payload.sessionId) === Number(currentSessionId)) {
        updateStatsUI(payload.stats);
        renderRequestsTable(payload.requests);
      }
    });
  }

  if (currentSessionId) {
    await mountLiveSession(currentSessionId);
  }
});
