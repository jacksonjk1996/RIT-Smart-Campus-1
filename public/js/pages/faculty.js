SCMS.registerPage('faculty', async (container, actions) => {
  const canManage = SCMS.hasRole('super_admin', 'principal', 'hod');
  const isPrincipalOrAdmin = SCMS.hasRole('super_admin', 'principal');
  const [facData, allocData, leaveData] = await Promise.all([
    SCMS.api('/api/faculty'),
    SCMS.api('/api/faculty/allocations/list'),
    SCMS.api('/api/faculty/leaves/list')
  ]);

  actions.innerHTML = canManage ? `
    <div class="d-flex flex-wrap gap-2">
      <button class="btn btn-sm btn-outline-primary" id="allocSubBtn"><i class="bi bi-diagram-3 me-1"></i>Allocate Subject</button>
      ${isPrincipalOrAdmin ? `<button class="btn btn-sm btn-teal" id="createHodBtn"><i class="bi bi-person-badge me-1"></i>Create HOD</button>` : `<button class="btn btn-sm btn-outline-warning" id="applyLeaveBtn"><i class="bi bi-calendar-minus me-1"></i>Apply Leave</button>`}
      <button class="btn btn-sm btn-primary" id="addFacBtn"><i class="bi bi-plus-lg me-1"></i>Register Faculty</button>
    </div>` : `<button class="btn btn-sm btn-primary" id="applyLeaveBtn"><i class="bi bi-calendar-minus me-1"></i>Apply Leave</button>`;

  container.innerHTML = `
    <ul class="nav nav-tabs mb-3">
      <li class="nav-item"><button class="nav-link active" data-bs-toggle="tab" data-bs-target="#facListTab">Faculty Directory (${facData.faculty.length})</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#facAllocTab">Subject Allocations (${allocData.allocations.length})</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#facLeaveTab">Leave Management (${leaveData.leaves.length})</button></li>
    </ul>
    <div class="tab-content">
      <div class="tab-pane fade show active" id="facListTab">
        <div class="erp-card">
          <div class="table-responsive"><table class="table table-hover align-middle mb-0">
            <thead><tr><th>Employee ID</th><th>Faculty Name</th><th>Dept</th><th>Designation</th><th>Workload</th><th>Mentees</th><th>Status</th><th class="text-end">Actions</th></tr></thead>
            <tbody>
              ${facData.faculty.map(f => {
                const pct = Math.min(100, Math.round((f.weekly_scheduled_hours / Math.max(1, f.max_weekly_hours)) * 100));
                return `
                  <tr>
                    <td class="fw-bold text-primary">${SCMS.esc(f.employee_id)}<div class="text-muted fw-normal" style="font-size:10.5px">User ID: ${f.user_id}</div></td>
                    <td><div class="fw-semibold">${SCMS.esc(f.full_name)}</div><div class="small text-muted">${SCMS.esc(f.email)}</div></td>
                    <td>${SCMS.esc(f.dept_code)}</td>
                    <td class="small">${SCMS.esc(f.designation)}</td>
                    <td style="min-width:140px">
                      <div class="small d-flex justify-content-between"><span>${f.weekly_scheduled_hours} / ${f.max_weekly_hours} hrs</span><span>${pct}%</span></div>
                      <div class="progress" style="height:6px"><div class="progress-bar ${pct > 90 ? 'bg-danger' : 'bg-primary'}" style="width:${pct}%"></div></div>
                    </td>
                    <td>${f.mentee_count}</td>
                    <td>${SCMS.statusBadge(f.status)}</td>
                    <td class="text-end">
                      <button class="btn btn-sm btn-outline-primary" onclick="SCMS.viewFaculty(${f.id})"><i class="bi bi-eye"></i></button>
                      ${canManage ? `<button class="btn btn-sm btn-outline-success" onclick="SCMS.markFacAtt(${f.id}, '${SCMS.esc(f.full_name)}')" title="Mark Attendance"><i class="bi bi-check2-square"></i></button>` : ''}
                    </td>
                  </tr>`;
              }).join('')}
            </tbody>
          </table></div>
        </div>
      </div>

      <div class="tab-pane fade" id="facAllocTab">
        <div class="erp-card">
          <div class="table-responsive"><table class="table table-hover mb-0">
            <thead><tr><th>Subject</th><th>Faculty</th><th>Class / Section</th><th>Weekly Hrs</th><th>Type</th>${canManage ? '<th></th>' : ''}</tr></thead>
            <tbody>
              ${allocData.allocations.map(a => `
                <tr>
                  <td><strong>${SCMS.esc(a.subject_code)}</strong> — ${SCMS.esc(a.subject_name)}</td>
                  <td>${SCMS.esc(a.faculty_name)} <span class="small text-muted">(${SCMS.esc(a.employee_id)})</span></td>
                  <td>${SCMS.esc(a.dept_code)} Y${a.year}-${SCMS.esc(a.section_name)}</td>
                  <td>${a.weekly_hours}</td>
                  <td>${SCMS.statusBadge(a.subject_type)}</td>
                  ${canManage ? `<td class="text-end"><button class="btn btn-sm btn-outline-danger" onclick="SCMS.delAlloc(${a.id})"><i class="bi bi-trash"></i></button></td>` : ''}
                </tr>
              `).join('')}
            </tbody>
          </table></div>
        </div>
      </div>

      <div class="tab-pane fade" id="facLeaveTab">
        <div class="erp-card">
          <div class="table-responsive"><table class="table table-hover mb-0">
            <thead><tr><th>Faculty</th><th>Type</th><th>Dates</th><th>Reason</th><th>Status</th>${isPrincipalOrAdmin ? '<th class="text-end">Principal Action</th>' : ''}</tr></thead>
            <tbody>
              ${leaveData.leaves.length ? leaveData.leaves.map(l => `
                <tr>
                  <td><strong>${SCMS.esc(l.faculty_name)}</strong><div class="small text-muted">${SCMS.esc(l.dept_code)}</div></td>
                  <td>${SCMS.esc(l.leave_type)}</td>
                  <td class="small">${SCMS.esc(l.start_date)} to ${SCMS.esc(l.end_date)}</td>
                  <td class="small">${SCMS.esc(l.reason)}</td>
                  <td>${SCMS.statusBadge(l.status)}${l.status === 'pending' && !isPrincipalOrAdmin ? '<div class="text-muted" style="font-size:10.5px">Awaiting Principal</div>' : ''}</td>
                  ${isPrincipalOrAdmin ? `<td class="text-end text-nowrap">${l.status === 'pending' ? `
                    <button class="btn btn-sm btn-success" onclick="SCMS.reviewLeave(${l.id}, 'approved')">Approve</button>
                    <button class="btn btn-sm btn-danger" onclick="SCMS.reviewLeave(${l.id}, 'rejected')">Reject</button>
                  ` : '-'}</td>` : ''}
                </tr>
              `).join('') : `<tr><td colspan="${isPrincipalOrAdmin ? 6 : 5}" class="text-center text-muted py-3">No leave requests.</td></tr>`}
            </tbody>
          </table></div>
        </div>
      </div>
    </div>
  `;

  SCMS.viewFaculty = async (id) => {
    const d = await SCMS.api(`/api/faculty/${id}`);
    const f = d.faculty;
    SCMS.openModal({
      title: `${SCMS.esc(f.full_name)} (${SCMS.esc(f.employee_id)})`,
      body: `
        <div class="row g-2 mb-3">
          <div class="col-md-4"><strong>Department:</strong> ${SCMS.esc(f.dept_name)}</div>
          <div class="col-md-4"><strong>Designation:</strong> ${SCMS.esc(f.designation)}</div>
          <div class="col-md-4"><strong>Workload:</strong> ${d.workload.weekly_scheduled_hours}/${d.workload.max_weekly_hours} hrs (${d.workload.utilization_pct}%)</div>
          <div class="col-md-4"><strong>Qualification:</strong> ${SCMS.esc(f.qualification || '-')}</div>
          <div class="col-md-4"><strong>Specialization:</strong> ${SCMS.esc(f.specialization || '-')}</div>
          <div class="col-md-4"><strong>Sessions Conducted:</strong> ${d.workload.sessions_held}</div>
        </div>
        <h6 class="fw-bold border-bottom pb-1">Assigned Subjects</h6>
        <ul class="small mb-3">${d.allocations.map(a => `<li><strong>${SCMS.esc(a.subject_code)}</strong> ${SCMS.esc(a.subject_name)} — ${SCMS.esc(a.dept_code)} Y${a.year}-${SCMS.esc(a.section_name)}</li>`).join('') || '<li class="text-muted">None</li>'}</ul>
        <h6 class="fw-bold border-bottom pb-1">Achievements & Publications</h6>
        <ul class="small mb-2">${d.records.map(r => `<li>[${SCMS.esc(r.record_type)}] <strong>${SCMS.esc(r.title)}</strong> (${SCMS.esc(r.record_date || '')})</li>`).join('') || '<li class="text-muted">None recorded.</li>'}</ul>
        ${canManage || (SCMS.user.faculty && SCMS.user.faculty.id === id) ? `
          <form id="addFacRecForm" class="row g-2 border-top pt-2">
            <div class="col-md-3"><select name="record_type" class="form-select form-select-sm"><option value="achievement">Achievement</option><option value="publication">Publication</option><option value="activity">Activity</option></select></div>
            <div class="col-md-5"><input name="title" class="form-control form-control-sm" placeholder="Title" required /></div>
            <div class="col-md-2"><input type="date" name="record_date" class="form-control form-control-sm" value="${new Date().toISOString().slice(0,10)}" /></div>
            <div class="col-md-2"><button class="btn btn-sm btn-teal w-100" type="submit">Add</button></div>
          </form>
        ` : ''}
      `
    });
    const frf = document.getElementById('addFacRecForm');
    if (frf) frf.onsubmit = async e => {
      e.preventDefault();
      try {
        await SCMS.api(`/api/faculty/${id}/records`, { method: 'POST', body: SCMS.formToObj(frf) });
        SCMS.toast('Record added!', 'success');
        SCMS.viewFaculty(id);
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };

  SCMS.markFacAtt = (fid, name) => {
    SCMS.openModal({
      title: `Mark Faculty Attendance — ${SCMS.esc(name)}`,
      size: 'modal-sm',
      body: `<form id="facAttForm">
        <input type="hidden" name="faculty_id" value="${fid}" />
        <div class="mb-2"><label class="form-label small fw-semibold">Date</label><input type="date" name="date" class="form-control form-control-sm" value="${new Date().toISOString().slice(0,10)}" /></div>
        <div class="mb-2"><label class="form-label small fw-semibold">Status</label><select name="status" class="form-select form-select-sm"><option value="present">Present</option><option value="absent">Absent</option><option value="leave">Leave</option><option value="od">On Duty</option></select></div>
        <div class="mb-2"><label class="form-label small fw-semibold">Remarks</label><input name="remarks" class="form-control form-control-sm" /></div>
      </form>`,
      footer: '<button class="btn btn-primary btn-sm" id="saveFacAttBtn">Save</button>'
    });
    document.getElementById('saveFacAttBtn').onclick = async () => {
      try {
        await SCMS.api('/api/faculty/attendance', { method: 'POST', body: SCMS.formToObj(document.getElementById('facAttForm')) });
        SCMS.toast('Faculty attendance saved.', 'success');
        SCMS.closeModal();
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };

  SCMS.delAlloc = async (id) => {
    await SCMS.api(`/api/faculty/allocations/${id}`, { method: 'DELETE' });
    SCMS.toast('Allocation removed.', 'info');
    SCMS.navigate('faculty');
  };

  SCMS.reviewLeave = async (id, status) => {
    try {
      await SCMS.api(`/api/faculty/leaves/${id}`, { method: 'PATCH', body: { status } });
      SCMS.toast(`Leave ${status}.`, 'success');
      SCMS.navigate('faculty');
    } catch (err) { SCMS.toast(err.message, 'danger'); }
  };

  if (canManage) {
    const openFacModal = (defaultRole = 'faculty') => {
      const isHodCreate = defaultRole === 'hod';
      SCMS.openModal({
        title: isHodCreate ? '<i class="bi bi-person-badge text-teal me-2"></i>Create New HOD &amp; Assign Department' : 'Register New Faculty',
        body: `<form id="addFacForm" class="row g-2">
          <div class="col-md-4"><label class="form-label small fw-semibold">${isHodCreate ? 'HOD ID *' : 'Faculty ID *'}</label><input name="employee_id" class="form-control form-control-sm" placeholder="e.g. F1008" required /></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Full Name *</label><input name="full_name" class="form-control form-control-sm" required /></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Email *</label><input type="email" name="email" class="form-control form-control-sm" required /></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Department *</label><select name="department_id" class="form-select form-select-sm">${SCMS.deptOptions()}</select></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Role</label><select name="role_code" class="form-select form-select-sm"><option value="faculty" ${!isHodCreate ? 'selected' : ''}>Faculty</option>${isPrincipalOrAdmin ? `<option value="hod" ${isHodCreate ? 'selected' : ''}>HOD</option>` : ''}</select></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Designation</label><input name="designation" class="form-control form-control-sm" value="${isHodCreate ? 'Professor & HOD' : 'Assistant Professor'}" /></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Initial Password</label><input name="password" class="form-control form-control-sm" placeholder="Default: demo123" /></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Qualification</label><input name="qualification" class="form-control form-control-sm" placeholder="M.E., Ph.D." /></div>
          <div class="col-md-2"><label class="form-label small fw-semibold">Specialization</label><input name="specialization" class="form-control form-control-sm" /></div>
          <div class="col-md-2"><label class="form-label small fw-semibold">Max Hrs</label><input type="number" name="max_weekly_hours" class="form-control form-control-sm" value="${isHodCreate ? 12 : 18}" /></div>
        </form>`,
        footer: `<button class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button><button class="btn ${isHodCreate ? 'btn-teal' : 'btn-primary'}" id="saveNewFacBtn">${isHodCreate ? 'Create HOD' : 'Register'}</button>`
      });
      document.getElementById('saveNewFacBtn').onclick = async () => {
        try {
          const res = await SCMS.api('/api/faculty', { method: 'POST', body: SCMS.formToObj(document.getElementById('addFacForm')) });
          SCMS.toast(res.message, 'success');
          await SCMS.refreshLookups();
          SCMS.closeModal();
          SCMS.navigate('faculty');
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };
    document.getElementById('addFacBtn').onclick = () => openFacModal('faculty');
    const createHodBtn = document.getElementById('createHodBtn');
    if (createHodBtn) createHodBtn.onclick = () => openFacModal('hod');

    document.getElementById('allocSubBtn').onclick = () => {
      SCMS.openModal({
        title: 'Allocate Subject to Faculty',
        size: 'modal-md',
        body: `<form id="allocForm" class="row g-2">
          <div class="col-12"><label class="form-label small fw-semibold">Faculty</label><select name="faculty_id" class="form-select form-select-sm">${SCMS.facultyOptions()}</select></div>
          <div class="col-12"><label class="form-label small fw-semibold">Subject</label><select name="subject_id" class="form-select form-select-sm">${SCMS.subjectOptions()}</select></div>
          <div class="col-12"><label class="form-label small fw-semibold">Section</label><select name="section_id" class="form-select form-select-sm">${SCMS.sectionOptions()}</select></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="saveAllocBtn">Allocate</button>'
      });
      document.getElementById('saveAllocBtn').onclick = async () => {
        try {
          await SCMS.api('/api/faculty/allocations', { method: 'POST', body: SCMS.formToObj(document.getElementById('allocForm')) });
          SCMS.toast('Subject allocated!', 'success');
          SCMS.closeModal();
          SCMS.navigate('faculty');
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };
  }

  const applyLeaveBtn = document.getElementById('applyLeaveBtn');
  if (applyLeaveBtn) applyLeaveBtn.onclick = () => {
    SCMS.openModal({
      title: 'Apply for Leave (Principal Approval)',
      size: 'modal-md',
      body: `<form id="leaveForm" class="row g-2">
        <div class="col-12"><label class="form-label small fw-semibold">Leave Type</label><select name="leave_type" class="form-select form-select-sm"><option>Casual Leave</option><option>Medical Leave</option><option>On Duty</option></select></div>
        <div class="col-6"><label class="form-label small fw-semibold">Start Date</label><input type="date" name="start_date" class="form-control form-control-sm" required /></div>
        <div class="col-6"><label class="form-label small fw-semibold">End Date</label><input type="date" name="end_date" class="form-control form-control-sm" required /></div>
        <div class="col-12"><label class="form-label small fw-semibold">Reason</label><textarea name="reason" class="form-control form-control-sm" rows="2" required></textarea></div>
      </form>`,
      footer: '<button class="btn btn-primary" id="submitLeaveBtn">Submit to Principal</button>'
    });
    document.getElementById('submitLeaveBtn').onclick = async () => {
      try {
        await SCMS.api('/api/faculty/leaves', { method: 'POST', body: SCMS.formToObj(document.getElementById('leaveForm')) });
        SCMS.toast('Leave request submitted for Principal approval.', 'success');
        SCMS.closeModal();
        SCMS.navigate('faculty');
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };
});
