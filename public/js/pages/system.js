// ==================== NOTIFICATIONS ====================
SCMS.registerPage('notifications', async (container, actions) => {
  const canBroadcast = SCMS.hasRole('super_admin', 'principal', 'hod');
  const data = await SCMS.api('/api/system/notifications');

  actions.innerHTML = `
    <div class="d-flex gap-2">
      <button class="btn btn-sm btn-outline-primary" id="markAllReadBtn"><i class="bi bi-check-all me-1"></i>Mark All Read</button>
      ${canBroadcast ? `<button class="btn btn-sm btn-primary" id="broadcastBtn"><i class="bi bi-megaphone me-1"></i>Broadcast</button>` : ''}
    </div>
  `;

  container.innerHTML = `
    <div class="erp-card">
      ${data.notifications.length ? `
        <div class="list-group list-group-flush">
          ${data.notifications.map(n => `
            <div class="list-group-item px-2 py-3 d-flex justify-content-between align-items-start bg-transparent ${n.is_read ? 'opacity-75' : ''}">
              <div>
                <div class="d-flex align-items-center gap-2">
                  <span class="badge bg-${SCMS.esc(n.type === 'danger' ? 'danger' : n.type === 'warning' ? 'warning text-dark' : n.type === 'success' ? 'success' : 'primary')}">${SCMS.esc(n.module)}</span>
                  <strong class="${n.is_read ? '' : 'text-primary'}">${SCMS.esc(n.title)}</strong>
                </div>
                <div class="small mt-1">${SCMS.esc(n.message)}</div>
                <div class="text-muted" style="font-size:11px">${SCMS.formatDateTime(n.created_at)}</div>
              </div>
              <div class="d-flex gap-1">
                ${n.link_hash ? `<a href="${SCMS.esc(n.link_hash)}" class="btn btn-sm btn-outline-secondary py-0">Open</a>` : ''}
                ${!n.is_read ? `<button class="btn btn-sm btn-outline-primary py-0" onclick="SCMS.markNotifRead(${n.id}).then(()=>SCMS.navigate('notifications'))">Read</button>` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      ` : '<div class="text-center text-muted py-5">No notifications yet.</div>'}
    </div>
  `;

  document.getElementById('markAllReadBtn').onclick = async () => {
    await SCMS.api('/api/system/notifications/read-all', { method: 'POST' });
    SCMS.updateNotifBadge();
    SCMS.navigate('notifications');
  };

  if (canBroadcast) {
    document.getElementById('broadcastBtn').onclick = () => {
      SCMS.openModal({
        title: 'Broadcast Announcement',
        size: 'modal-md',
        body: `<form id="bcForm" class="row g-2">
          <div class="col-12"><label class="form-label small fw-semibold">Title *</label><input name="title" class="form-control form-control-sm" required /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Target Audience</label><select name="target_role" class="form-select form-select-sm"><option value="all">All Users</option><option value="student">Students</option><option value="faculty">Faculty</option><option value="hod">HODs</option></select></div>
          <div class="col-6"><label class="form-label small fw-semibold">Type</label><select name="type" class="form-select form-select-sm"><option value="info">Info</option><option value="success">Success</option><option value="warning">Warning</option><option value="danger">Urgent</option></select></div>
          <div class="col-12"><label class="form-label small fw-semibold">Message *</label><textarea name="message" class="form-control form-control-sm" rows="3" required></textarea></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="sendBcBtn">Send Notification</button>'
      });
      document.getElementById('sendBcBtn').onclick = async () => {
        const res = await SCMS.api('/api/system/notifications/broadcast', { method: 'POST', body: SCMS.formToObj(document.getElementById('bcForm')) });
        SCMS.toast(res.message, 'success');
        SCMS.closeModal();
        SCMS.navigate('notifications');
      };
    };
  }
});

// ==================== REPORTS & ANALYTICS ====================
SCMS.registerPage('reports', async (container, actions) => {
  const data = await SCMS.api('/api/system/reports/summary');

  actions.innerHTML = `
    <div class="d-flex gap-2">
      <a href="/api/attendance/reports/export/pdf" class="btn btn-sm btn-outline-danger"><i class="bi bi-file-pdf me-1"></i>Attendance PDF</a>
      <a href="/api/system/reports/export/comprehensive" class="btn btn-sm btn-success"><i class="bi bi-file-earmark-excel me-1"></i>Export Campus Excel</a>
    </div>
  `;

  container.innerHTML = `
    <div class="row g-3 mb-3">
      <div class="col-md-3"><div class="kpi-card"><div><div class="kpi-label">Shortage (&lt;${data.threshold}%)</div><div class="kpi-value text-danger">${data.shortage_count}</div></div><div class="kpi-icon icon-danger"><i class="bi bi-exclamation-triangle"></i></div></div></div>
      <div class="col-md-3"><div class="kpi-card"><div><div class="kpi-label">Library Titles</div><div class="kpi-value">${data.library_summary.total_titles}</div></div><div class="kpi-icon icon-teal"><i class="bi bi-book"></i></div></div></div>
      <div class="col-md-3"><div class="kpi-card"><div><div class="kpi-label">Books Available</div><div class="kpi-value">${data.library_summary.available_copies}/${data.library_summary.total_copies}</div></div><div class="kpi-icon icon-success"><i class="bi bi-check2-circle"></i></div></div></div>
      <div class="col-md-3"><div class="kpi-card"><div><div class="kpi-label">Books Issued</div><div class="kpi-value">${data.library_summary.issued_now}</div></div><div class="kpi-icon icon-royal"><i class="bi bi-journal-arrow-up"></i></div></div></div>
    </div>

    <div class="row g-3 mb-3">
      <div class="col-lg-6">
        <div class="erp-card h-100">
          <h6 class="fw-bold mb-2">Attendance % by Department</h6>
          <div style="height:240px"><canvas id="repAttDeptChart"></canvas></div>
        </div>
      </div>
      <div class="col-lg-6">
        <div class="erp-card h-100">
          <h6 class="fw-bold mb-2">Exam Pass % &amp; Avg Marks by Subject</h6>
          <div style="height:240px"><canvas id="repExamChart"></canvas></div>
        </div>
      </div>
    </div>

    <div class="erp-card">
      <h6 class="fw-bold mb-2">Department Resource Overview</h6>
      <div class="table-responsive"><table class="table table-sm mb-0">
        <thead><tr><th>Code</th><th>Department</th><th>Students</th><th>Faculty</th><th>Subjects</th><th>Classrooms</th></tr></thead>
        <tbody>${data.department_overview.map(d => `<tr><td class="fw-bold text-primary">${SCMS.esc(d.code)}</td><td>${SCMS.esc(d.name)}</td><td>${d.students}</td><td>${d.faculty}</td><td>${d.subjects}</td><td>${d.classrooms}</td></tr>`).join('')}</tbody>
      </table></div>
    </div>
  `;

  SCMS.charts.push(new Chart(document.getElementById('repAttDeptChart'), {
    type: 'bar',
    data: {
      labels: data.attendance_by_dept.map(d => d.code),
      datasets: [{ label: 'Attendance %', data: data.attendance_by_dept.map(d => d.pct), backgroundColor: '#2563EB', borderRadius: 6 }]
    },
    options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 100 } } }
  }));

  SCMS.charts.push(new Chart(document.getElementById('repExamChart'), {
    type: 'bar',
    data: {
      labels: data.exam_performance.map(e => e.code),
      datasets: [
        { label: 'Pass %', data: data.exam_performance.map(e => e.pass_pct), backgroundColor: '#16A34A', borderRadius: 6 },
        { label: 'Avg Marks', data: data.exam_performance.map(e => e.avg_marks), backgroundColor: '#0D9488', borderRadius: 6 }
      ]
    },
    options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 100 } } }
  }));
});

// ==================== SYSTEM SETTINGS ====================
SCMS.registerPage('settings', async (container) => {
  const isSuperAdmin = SCMS.hasRole('super_admin');
  const [data, pwData] = await Promise.all([
    SCMS.api('/api/system/settings'),
    isSuperAdmin ? SCMS.api('/api/auth/password-reset-requests') : Promise.resolve({ requests: [], pending_count: 0 })
  ]);

  const settingVal = (k, def) => (data.settings.find(s => s.key === k)?.value ?? def);
  const showDemoAccess = settingVal('show_demo_access', 'true') === 'true';
  const showDemoPasswords = settingVal('show_demo_passwords', 'true') === 'true';

  container.innerHTML = `
    <div class="alert ${data.email_mode === 'test' ? 'alert-warning' : 'alert-success'} small py-2 mb-3">
      <i class="bi bi-envelope me-1"></i><strong>Email Integration Mode:</strong> ${data.email_mode === 'test' ? 'TEST MODE (SMTP credentials not configured in .env; outgoing emails are logged safely to the database below).' : 'LIVE SMTP ACTIVE'}
    </div>

    ${isSuperAdmin ? `
    <div class="erp-card border-primary border-1 mb-3">
      <div class="erp-card-header">
        <h5 class="erp-card-title"><i class="bi bi-shield-lock-fill text-primary"></i>Login Page Demo Access Controls (Super Admin Only)</h5>
      </div>
      <div class="row g-3 align-items-center">
        <div class="col-md-6">
          <div class="form-check form-switch">
            <input class="form-check-input" type="checkbox" role="switch" id="toggleDemoAccess" ${showDemoAccess ? 'checked' : ''} />
            <label class="form-check-label fw-semibold" for="toggleDemoAccess">Show Demo Accounts on Login Page</label>
            <div class="small text-muted">Turn OFF to completely hide the Demo Accounts pills from the first page.</div>
          </div>
        </div>
        <div class="col-md-6">
          <div class="form-check form-switch">
            <input class="form-check-input" type="checkbox" role="switch" id="toggleDemoPasswords" ${showDemoPasswords ? 'checked' : ''} />
            <label class="form-check-label fw-semibold" for="toggleDemoPasswords">Allow Viewing / Auto-Filling Passwords</label>
            <div class="small text-muted">Turn OFF so demo pills display &amp; fill <strong>User IDs only</strong> (no passwords sent or exposed).</div>
          </div>
        </div>
      </div>
    </div>` : ''}

    <ul class="nav nav-tabs mb-3">
      <li class="nav-item"><button class="nav-link active" data-bs-toggle="tab" data-bs-target="#setGenTab">Academic &amp; System Config</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#setDeptTab">Departments (${data.departments.length})</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#setUsersTab">Users (${data.users.length})</button></li>
      ${isSuperAdmin ? `<li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#setPwResetTab">Password Resets ${pwData.pending_count > 0 ? `<span class="badge bg-danger ms-1">${pwData.pending_count}</span>` : ''}</button></li>` : ''}
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#setAuditTab">Audit Logs</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#setEmailTab">Email Logs (${data.email_logs.length})</button></li>
    </ul>

    <div class="tab-content">
      <div class="tab-pane fade show active" id="setGenTab">
        <div class="erp-card">
          <form id="settingsForm" class="row g-3">
            ${data.settings.map(s => `
              <div class="col-md-6">
                <label class="form-label small fw-semibold mb-1">${SCMS.esc(s.key.replace(/_/g, ' ').toUpperCase())}</label>
                <input name="${SCMS.esc(s.key)}" class="form-control form-control-sm" value="${SCMS.esc(s.value || '')}" />
                <div class="text-muted" style="font-size:11px">${SCMS.esc(s.description || '')}</div>
              </div>
            `).join('')}
            <div class="col-12"><button type="submit" class="btn btn-primary"><i class="bi bi-save me-1"></i>Save Configuration</button></div>
          </form>
        </div>
      </div>

      <div class="tab-pane fade" id="setDeptTab">
        <div class="erp-card">
          ${SCMS.hasRole('super_admin') ? `<form id="addDeptForm" class="row g-2 mb-3">
            <div class="col-md-2"><input name="code" class="form-control form-control-sm" placeholder="Code (AI)" required /></div>
            <div class="col-md-5"><input name="name" class="form-control form-control-sm" placeholder="Department Name" required /></div>
            <div class="col-md-3"><input name="building" class="form-control form-control-sm" placeholder="Building" /></div>
            <div class="col-md-2"><button class="btn btn-sm btn-primary w-100" type="submit">Add Dept</button></div>
          </form>` : ''}
          <table class="table table-sm mb-0"><thead><tr><th>Code</th><th>Name</th><th>Building</th><th>HOD</th><th>Students</th><th>Faculty</th><th class="text-end">Action</th></tr></thead>
            <tbody>${data.departments.map(d => `<tr><td class="fw-bold">${SCMS.esc(d.code)}</td><td>${SCMS.esc(d.name)}</td><td>${SCMS.esc(d.building || '-')}</td><td>${SCMS.esc(d.hod_name || 'Unassigned')}</td><td>${d.student_count}</td><td>${d.faculty_count}</td><td class="text-end"><button class="btn btn-sm btn-outline-primary py-0" onclick="SCMS.assignDeptHod(${d.id}, '${SCMS.esc(d.code)}')">Assign HOD</button></td></tr>`).join('')}</tbody>
          </table>
        </div>
      </div>

      <div class="tab-pane fade" id="setUsersTab">
        <div class="erp-card"><div class="table-responsive"><table class="table table-sm table-hover mb-0">
          <thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Dept</th><th>Last Login</th><th>Status</th><th></th></tr></thead>
          <tbody>${data.users.map(u => `
            <tr>
              <td class="fw-bold">${SCMS.esc(u.username)}</td>
              <td>${SCMS.esc(u.full_name)}<div class="small text-muted">${SCMS.esc(u.email)}</div></td>
              <td>${SCMS.esc(u.role_name)}</td>
              <td>${SCMS.esc(u.dept_code || '-')}</td>
              <td class="small">${SCMS.formatDateTime(u.last_login_at)}</td>
              <td>${u.is_active ? '<span class="badge bg-success-subtle text-success">Active</span>' : '<span class="badge bg-danger-subtle text-danger">Inactive</span>'}</td>
              <td class="text-end">${SCMS.hasRole('super_admin') && u.id !== SCMS.user.id ? `<button class="btn btn-sm btn-outline-${u.is_active ? 'danger' : 'success'} py-0" onclick="SCMS.toggleUserActive(${u.id}, ${u.is_active ? 0 : 1})">${u.is_active ? 'Disable' : 'Enable'}</button>` : ''}</td>
            </tr>
          `).join('')}</tbody>
        </table></div></div>
      </div>

      ${isSuperAdmin ? `
      <div class="tab-pane fade" id="setPwResetTab">
        <div class="erp-card">
          <div class="alert alert-info small py-2 mb-3"><i class="bi bi-shield-lock me-1"></i>Requested passwords are stored hashed and <strong>only take effect after Super Admin approval</strong>.</div>
          <div class="table-responsive"><table class="table table-sm table-hover mb-0">
            <thead><tr><th>User</th><th>Role</th><th>Reason</th><th>Requested</th><th>Status</th><th class="text-end">Action</th></tr></thead>
            <tbody>${pwData.requests.length ? pwData.requests.map(p => `
              <tr>
                <td><strong>${SCMS.esc(p.full_name)}</strong> (${SCMS.esc(p.username)})<div class="small text-muted">${SCMS.esc(p.email)}</div></td>
                <td>${SCMS.esc(p.role_name)}</td>
                <td class="small">${SCMS.esc(p.reason || '-')}</td>
                <td class="small">${SCMS.formatDateTime(p.created_at)}</td>
                <td>${SCMS.statusBadge(p.status)}${p.review_remarks ? `<div class="text-muted" style="font-size:10.5px">${SCMS.esc(p.review_remarks)}</div>` : ''}</td>
                <td class="text-end text-nowrap">${p.status === 'pending' ? `
                  <button class="btn btn-sm btn-success py-0" onclick="SCMS.reviewPwReset(${p.id}, 'approve', '${SCMS.esc(p.username)}')">Approve</button>
                  <button class="btn btn-sm btn-danger py-0" onclick="SCMS.reviewPwReset(${p.id}, 'reject', '${SCMS.esc(p.username)}')">Reject</button>
                ` : `<span class="small text-muted">${SCMS.esc(p.reviewed_by_name || '-')}</span>`}</td>
              </tr>
            `).join('') : '<tr><td colspan="6" class="text-center text-muted py-4">No password reset requests.</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>` : ''}

      <div class="tab-pane fade" id="setAuditTab">
        <div class="erp-card"><div class="table-responsive"><table class="table table-sm mb-0">
          <thead><tr><th>Time</th><th>User</th><th>Module</th><th>Action</th><th>Entity</th></tr></thead>
          <tbody>${data.audit_logs.map(a => `<tr><td class="small">${SCMS.formatDateTime(a.created_at)}</td><td>${SCMS.esc(a.full_name || 'System')}</td><td><span class="badge bg-secondary-subtle text-secondary">${SCMS.esc(a.module)}</span></td><td class="small fw-semibold">${SCMS.esc(a.action)}</td><td class="small">${SCMS.esc(a.entity_type || '')} #${SCMS.esc(a.entity_id || '')}</td></tr>`).join('')}</tbody>
        </table></div></div>
      </div>

      <div class="tab-pane fade" id="setEmailTab">
        <div class="erp-card"><div class="table-responsive"><table class="table table-sm mb-0">
          <thead><tr><th>Time</th><th>Recipient</th><th>Subject</th><th>Mode</th><th>Status</th></tr></thead>
          <tbody>${data.email_logs.map(e => `<tr><td class="small">${SCMS.formatDateTime(e.created_at)}</td><td>${SCMS.esc(e.recipient)}</td><td>${SCMS.esc(e.subject)}</td><td><span class="badge bg-info-subtle text-info">${SCMS.esc(e.mode)}</span></td><td>${SCMS.statusBadge(e.status)}</td></tr>`).join('') || '<tr><td colspan="5" class="text-muted text-center">No emails logged yet.</td></tr>'}</tbody>
        </table></div></div>
      </div>
    </div>
  `;

  const tAccess = document.getElementById('toggleDemoAccess');
  const tPass = document.getElementById('toggleDemoPasswords');
  if (tAccess) {
    const saveDemoToggles = async () => {
      try {
        await SCMS.api('/api/system/settings', {
          method: 'PUT',
          body: { settings: { show_demo_access: String(tAccess.checked), show_demo_passwords: String(tPass.checked) } }
        });
        SCMS.toast(`Login page updated: Demo Access ${tAccess.checked ? 'ON' : 'OFF'}, Passwords ${tPass.checked ? 'ON' : 'HIDDEN (User ID only)'}.`, 'success');
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
    tAccess.onchange = saveDemoToggles;
    tPass.onchange = saveDemoToggles;
  }

  document.getElementById('settingsForm').onsubmit = async e => {
    e.preventDefault();
    const res = await SCMS.api('/api/system/settings', { method: 'PUT', body: { settings: SCMS.formToObj(e.target) } });
    SCMS.toast(res.message, 'success');
  };

  const df = document.getElementById('addDeptForm');
  if (df) df.onsubmit = async e => {
    e.preventDefault();
    try {
      await SCMS.api('/api/system/departments', { method: 'POST', body: SCMS.formToObj(df) });
      SCMS.toast('Department created!', 'success');
      await SCMS.refreshLookups();
      SCMS.navigate('settings');
    } catch (err) { SCMS.toast(err.message, 'danger'); }
  };

  SCMS.assignDeptHod = (deptId, deptCode) => {
    SCMS.openModal({
      title: `Assign HOD — ${deptCode}`,
      size: 'modal-sm',
      body: `<form id="assignHodForm">
        <label class="form-label small fw-semibold">Select Faculty Member</label>
        <select name="faculty_id" class="form-select form-select-sm" required>${SCMS.facultyOptions()}</select>
        <div class="small text-muted mt-2">The selected faculty will be promoted to HOD for ${SCMS.esc(deptCode)} and any previous HOD of this department will revert to Faculty.</div>
      </form>`,
      footer: '<button class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Cancel</button><button class="btn btn-teal btn-sm" id="saveHodAssignBtn">Assign HOD</button>'
    });
    document.getElementById('saveHodAssignBtn').onclick = async () => {
      try {
        const res = await SCMS.api(`/api/system/departments/${deptId}/hod`, { method: 'PATCH', body: SCMS.formToObj(document.getElementById('assignHodForm')) });
        SCMS.toast(res.message, 'success');
        await SCMS.refreshLookups();
        SCMS.closeModal();
        SCMS.navigate('settings');
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };

  SCMS.reviewPwReset = (id, action, username) => {
    SCMS.openModal({
      title: `${action === 'approve' ? 'Approve' : 'Reject'} Password Reset — ${username}`,
      size: 'modal-sm',
      body: `<p class="small mb-2">${action === 'approve' ? 'Approving will immediately update this user\'s password to the new password they requested.' : 'Rejecting will keep this user\'s existing password unchanged.'}</p>
        <input id="pwRevRemarks" class="form-control form-control-sm" placeholder="Optional remarks..." />`,
      footer: `<button class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Cancel</button>
               <button class="btn ${action === 'approve' ? 'btn-success' : 'btn-danger'} btn-sm" id="confirmPwRevBtn">Confirm ${action === 'approve' ? 'Approve' : 'Reject'}</button>`
    });
    document.getElementById('confirmPwRevBtn').onclick = async () => {
      try {
        const res = await SCMS.api(`/api/auth/password-reset-requests/${id}`, {
          method: 'PATCH',
          body: { action, remarks: document.getElementById('pwRevRemarks').value.trim() }
        });
        SCMS.toast(res.message, action === 'approve' ? 'success' : 'warning');
        SCMS.closeModal();
        SCMS.navigate('settings');
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };

  SCMS.toggleUserActive = async (id, active) => {
    await SCMS.api(`/api/auth/users/${id}/status`, { method: 'PATCH', body: { is_active: Boolean(active) } });
    SCMS.toast('Account status updated.', 'success');
    SCMS.navigate('settings');
  };
});
