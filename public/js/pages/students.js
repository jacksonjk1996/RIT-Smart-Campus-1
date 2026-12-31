SCMS.registerPage('students', async (container, actions) => {
  const canManage = SCMS.hasRole('super_admin', 'principal', 'hod');
  let state = { page: 1, search: '', department_id: '', semester: '', section_id: '', status: '' };

  actions.innerHTML = `
    <div class="d-flex flex-wrap gap-2">
      <a href="/api/students/export/excel" class="btn btn-sm btn-outline-success"><i class="bi bi-file-earmark-excel me-1"></i>Export Excel</a>
      ${canManage ? `
        <button class="btn btn-sm btn-outline-primary" id="importExcelBtn"><i class="bi bi-upload me-1"></i>Bulk Import</button>
        <button class="btn btn-sm btn-primary" id="addStudentBtn"><i class="bi bi-plus-lg me-1"></i>Add Student</button>
      ` : ''}
    </div>
  `;

  container.innerHTML = `
    <div class="erp-card">
      <div class="row g-2 mb-3">
        <div class="col-md-4"><input type="text" id="stuSearch" class="form-control form-control-sm" placeholder="Search register number, name, email..." /></div>
        <div class="col-md-2"><select id="stuDept" class="form-select form-select-sm"><option value="">All Departments</option>${SCMS.deptOptions()}</select></div>
        <div class="col-md-2"><select id="stuSem" class="form-select form-select-sm"><option value="">All Semesters</option>${[1,2,3,4,5,6,7,8].map(n => `<option value="${n}">Sem ${n}</option>`).join('')}</select></div>
        <div class="col-md-2"><select id="stuSec" class="form-select form-select-sm"><option value="">All Sections</option>${SCMS.sectionOptions()}</select></div>
        <div class="col-md-2"><button class="btn btn-sm btn-navy w-100" id="stuFilterBtn"><i class="bi bi-funnel me-1"></i>Filter</button></div>
      </div>
      <div class="table-responsive">
        <table class="table table-hover align-middle mb-0">
          <thead><tr><th>Register No</th><th>Student</th><th>Dept / Sec</th><th>Sem</th><th>Attendance</th><th>CGPA / Arrears</th><th>Mentor</th><th>Status</th><th class="text-end">Actions</th></tr></thead>
          <tbody id="stuTableBody"></tbody>
        </table>
      </div>
      <div class="d-flex justify-content-between align-items-center mt-3" id="stuPagination"></div>
    </div>
  `;

  async function loadStudents() {
    const qs = new URLSearchParams(Object.entries(state).filter(([, v]) => v !== '')).toString();
    const data = await SCMS.api(`/api/students?${qs}`);
    const body = document.getElementById('stuTableBody');
    if (data.students.length === 0) {
      body.innerHTML = '<tr><td colspan="9" class="text-center text-muted py-4">No students found matching your criteria.</td></tr>';
    } else {
      body.innerHTML = data.students.map(s => `
        <tr>
          <td class="fw-bold text-primary">${SCMS.esc(s.register_number)}<div class="text-muted fw-normal" style="font-size:10.5px">User ID: ${s.user_id}</div></td>
          <td>
            <div class="fw-semibold">${SCMS.esc(s.full_name)}</div>
            <div class="small text-muted">${SCMS.esc(s.email)}</div>
          </td>
          <td>${SCMS.esc(s.dept_code)} <span class="badge bg-light text-dark border">${SCMS.esc(s.section_name || '-')}</span></td>
          <td>Y${s.year} / S${s.semester}</td>
          <td>${s.attendance_pct !== null ? `<span class="badge ${s.attendance_pct < 75 ? 'bg-danger-subtle text-danger' : 'bg-success-subtle text-success'}">${s.attendance_pct}%</span>` : '<span class="text-muted small">-</span>'}</td>
          <td><strong>${s.cgpa}</strong> / <span class="${s.arrears_count > 0 ? 'text-danger fw-bold' : 'text-muted'}">${s.arrears_count}</span></td>
          <td class="small">${SCMS.esc(s.mentor_name || '-')}</td>
          <td>${SCMS.statusBadge(s.status)}</td>
          <td class="text-end text-nowrap">
            <button class="btn btn-sm btn-outline-primary" onclick="SCMS.viewStudent(${s.id})" title="View Profile"><i class="bi bi-eye"></i></button>
            <a class="btn btn-sm btn-outline-secondary" href="/api/students/${s.id}/pdf" title="PDF Profile"><i class="bi bi-file-pdf"></i></a>
            ${canManage || SCMS.hasRole('faculty') ? `
              <button class="btn btn-sm btn-outline-warning" onclick="SCMS.openStudentForm(${s.id})" title="Edit"><i class="bi bi-pencil"></i></button>
            ` : ''}
            ${canManage ? `
              <button class="btn btn-sm btn-outline-danger" onclick="SCMS.deactivateStudent(${s.id}, '${SCMS.esc(s.register_number)}')" title="Deactivate"><i class="bi bi-person-x"></i></button>
            ` : ''}
          </td>
        </tr>
      `).join('');
    }
    const pg = data.pagination;
    document.getElementById('stuPagination').innerHTML = `
      <span class="small text-muted">Showing page ${pg.page} of ${pg.pages} (${pg.total} total)</span>
      <div class="btn-group btn-group-sm">
        <button class="btn btn-outline-secondary" ${pg.page <= 1 ? 'disabled' : ''} id="stuPrev">Prev</button>
        <button class="btn btn-outline-secondary" ${pg.page >= pg.pages ? 'disabled' : ''} id="stuNext">Next</button>
      </div>`;
    document.getElementById('stuPrev').onclick = () => { state.page--; loadStudents(); };
    document.getElementById('stuNext').onclick = () => { state.page++; loadStudents(); };
  }

  SCMS.reloadStudents = loadStudents;

  SCMS.viewStudent = async (id) => {
    const d = await SCMS.api(`/api/students/${id}`);
    const s = d.student;
    SCMS.openModal({
      title: `Student Profile — ${SCMS.esc(s.full_name)} (${SCMS.esc(s.register_number)})`,
      body: `
        <div class="row g-3 mb-3 align-items-center">
          <div class="col-md-12 d-flex align-items-center gap-3 pb-2 border-bottom">
            ${s.photo_url ? `<img src="${SCMS.esc(s.photo_url)}" class="rounded-circle border" style="width:64px;height:64px;object-fit:cover" />` : `<div class="rounded-circle bg-primary text-white d-flex align-items-center justify-content-center fw-bold" style="width:64px;height:64px;font-size:22px">${SCMS.esc((s.full_name || 'S').split(' ').map(x=>x[0]).slice(0,2).join('').toUpperCase())}</div>`}
            <div class="flex-grow-1">
              <div class="fw-bold fs-6">${SCMS.esc(s.full_name)}</div>
              <div class="small text-muted">${SCMS.esc(s.register_number)} &bull; ${SCMS.esc(s.dept_name)}</div>
            </div>
            ${canManage ? `
              <form id="stuPhotoForm" class="d-flex align-items-center gap-1">
                <input type="file" name="photo" accept=".jpg,.jpeg,.png,.webp" class="form-control form-control-sm" style="max-width:190px" required />
                <button class="btn btn-sm btn-outline-primary text-nowrap" type="submit">Upload Photo</button>
              </form>
            ` : ''}
          </div>
          <div class="col-md-6"><strong>Email:</strong> ${SCMS.esc(s.email)}</div>
          <div class="col-md-6"><strong>Phone:</strong> ${SCMS.esc(s.phone || '-')}</div>
          <div class="col-md-6"><strong>Department:</strong> ${SCMS.esc(s.dept_name)} (${SCMS.esc(s.section_name || '-')})</div>
          <div class="col-md-6"><strong>Mentor:</strong> ${SCMS.esc(s.mentor_name || 'Unassigned')}</div>
          <div class="col-md-6"><strong>Parent:</strong> ${SCMS.esc(s.parent_name || '-')} (${SCMS.esc(s.parent_phone || '-')})</div>
          <div class="col-md-6"><strong>Emergency:</strong> ${SCMS.esc(s.emergency_contact || '-')}</div>
          <div class="col-md-4"><strong>CGPA:</strong> ${s.cgpa}</div>
          <div class="col-md-4"><strong>Arrears:</strong> ${s.arrears_count}</div>
          <div class="col-md-4"><strong>Blood Group:</strong> ${SCMS.esc(s.blood_group || '-')}</div>
        </div>
        <h6 class="fw-bold border-bottom pb-1">Subject Attendance</h6>
        ${d.attendance_summary.length ? `<div class="table-responsive mb-3"><table class="table table-sm"><thead><tr><th>Subject</th><th>Present/Total</th><th>%</th></tr></thead><tbody>${d.attendance_summary.map(a => `<tr><td>${SCMS.esc(a.code)} - ${SCMS.esc(a.name)}</td><td>${a.present}/${a.total}</td><td>${a.pct}%</td></tr>`).join('')}</tbody></table></div>` : '<div class="small text-muted mb-3">No attendance records yet.</div>'}
        <h6 class="fw-bold border-bottom pb-1 d-flex justify-content-between"><span>Achievements, Certifications & Documents</span></h6>
        <div id="stuRecordsList" class="mb-3">
          ${d.records.length ? d.records.map(r => `
            <div class="border rounded p-2 mb-2 d-flex justify-content-between align-items-center">
              <div><span class="badge bg-info-subtle text-info me-1">${SCMS.esc(r.record_type)}</span><strong>${SCMS.esc(r.title)}</strong><div class="small text-muted">${SCMS.esc(r.issuer_or_org || '')} ${SCMS.esc(r.record_date || '')}</div></div>
              ${r.file_path ? `<a href="${SCMS.esc(r.file_path)}" target="_blank" class="btn btn-sm btn-outline-primary">File</a>` : ''}
            </div>
          `).join('') : '<div class="small text-muted">No records added yet.</div>'}
        </div>
        ${canManage || SCMS.hasRole('faculty') ? `
          <form id="addStuRecForm" class="row g-2 border-top pt-2">
            <div class="col-md-3"><select name="record_type" class="form-select form-select-sm"><option value="achievement">Achievement</option><option value="certification">Certification</option><option value="document">Document</option><option value="academic_history">Academic History</option><option value="activity">Activity</option></select></div>
            <div class="col-md-4"><input name="title" class="form-control form-control-sm" placeholder="Title" required /></div>
            <div class="col-md-3"><input name="issuer_or_org" class="form-control form-control-sm" placeholder="Issuer / Org" /></div>
            <div class="col-md-2"><button class="btn btn-sm btn-teal w-100" type="submit">Add</button></div>
            <div class="col-md-12"><input type="file" name="file" class="form-control form-control-sm" /></div>
          </form>
        ` : ''}
      `,
      footer: `<a href="/api/students/${s.id}/pdf" class="btn btn-outline-primary"><i class="bi bi-file-pdf me-1"></i>Download PDF</a><button class="btn btn-secondary" data-bs-dismiss="modal">Close</button>`
    });
    const pf = document.getElementById('stuPhotoForm');
    if (pf) pf.onsubmit = async e => {
      e.preventDefault();
      try {
        await SCMS.api(`/api/students/${id}/photo`, { method: 'POST', body: new FormData(pf) });
        SCMS.toast('Student photo uploaded!', 'success');
        SCMS.viewStudent(id);
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
    const f = document.getElementById('addStuRecForm');
    if (f) f.onsubmit = async e => {
      e.preventDefault();
      try {
        await SCMS.api(`/api/students/${id}/records`, { method: 'POST', body: new FormData(f) });
        SCMS.toast('Record added!', 'success');
        SCMS.viewStudent(id);
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };

  SCMS.openStudentForm = async (id = null) => {
    let s = {};
    if (id) s = (await SCMS.api(`/api/students/${id}`)).student;
    SCMS.openModal({
      title: id ? 'Edit Student Profile' : 'Add New Student',
      body: `
        <form id="studentForm" class="row g-2">
          <div class="col-md-4"><label class="form-label small fw-semibold">Register Number *</label><input name="register_number" class="form-control form-control-sm" value="${SCMS.esc(s.register_number || '')}" required /></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Full Name *</label><input name="full_name" class="form-control form-control-sm" value="${SCMS.esc(s.full_name || '')}" required /></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Email *</label><input type="email" name="email" class="form-control form-control-sm" value="${SCMS.esc(s.email || '')}" required /></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Phone</label><input name="phone" class="form-control form-control-sm" value="${SCMS.esc(s.phone || '')}" /></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Department *</label><select name="department_id" class="form-select form-select-sm" required>${SCMS.deptOptions(s.department_id)}</select></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Section</label><select name="section_id" class="form-select form-select-sm"><option value="">-- Select --</option>${SCMS.sectionOptions(s.section_id)}</select></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Academic Year</label><input name="academic_year" class="form-control form-control-sm" value="${SCMS.esc(s.academic_year || '2026-2027')}" /></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Year</label><input type="number" min="1" max="5" name="year" class="form-control form-control-sm" value="${s.year || 1}" /></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Semester</label><input type="number" min="1" max="10" name="semester" class="form-control form-control-sm" value="${s.semester || 1}" /></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Mentor</label><select name="mentor_faculty_id" class="form-select form-select-sm"><option value="">-- None --</option>${SCMS.facultyOptions(s.mentor_faculty_id)}</select></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Parent Name</label><input name="parent_name" class="form-control form-control-sm" value="${SCMS.esc(s.parent_name || '')}" /></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Parent Phone</label><input name="parent_phone" class="form-control form-control-sm" value="${SCMS.esc(s.parent_phone || '')}" /></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Emergency Contact</label><input name="emergency_contact" class="form-control form-control-sm" value="${SCMS.esc(s.emergency_contact || '')}" /></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">CGPA</label><input type="number" step="0.01" min="0" max="10" name="cgpa" class="form-control form-control-sm" value="${s.cgpa || 0}" /></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Arrears</label><input type="number" min="0" name="arrears_count" class="form-control form-control-sm" value="${s.arrears_count || 0}" /></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Blood Group</label><input name="blood_group" class="form-control form-control-sm" value="${SCMS.esc(s.blood_group || '')}" /></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Status</label><select name="status" class="form-select form-select-sm"><option value="active" ${s.status === 'active' ? 'selected' : ''}>Active</option><option value="inactive" ${s.status === 'inactive' ? 'selected' : ''}>Inactive</option></select></div>
          <div class="col-12"><label class="form-label small fw-semibold">Address</label><input name="address" class="form-control form-control-sm" value="${SCMS.esc(s.address || '')}" /></div>
        </form>
      `,
      footer: `<button class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button><button class="btn btn-primary" id="saveStudentBtn">${id ? 'Update Student' : 'Create Student'}</button>`
    });
    document.getElementById('saveStudentBtn').onclick = async () => {
      try {
        const body = SCMS.formToObj(document.getElementById('studentForm'));
        const res = await SCMS.api(id ? `/api/students/${id}` : '/api/students', { method: id ? 'PUT' : 'POST', body });
        SCMS.toast(res.message, 'success');
        SCMS.closeModal();
        loadStudents();
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };

  SCMS.deactivateStudent = (id, reg) => {
    SCMS.confirmDialog(`Deactivate student account ${reg}? The account will be disabled while preserving historical records.`, async () => {
      try {
        const res = await SCMS.api(`/api/students/${id}`, { method: 'DELETE' });
        SCMS.toast(res.message, 'success');
        loadStudents();
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    }, 'Deactivate Student');
  };

  document.getElementById('stuFilterBtn').onclick = () => {
    state.search = document.getElementById('stuSearch').value.trim();
    state.department_id = document.getElementById('stuDept').value;
    state.semester = document.getElementById('stuSem').value;
    state.section_id = document.getElementById('stuSec').value;
    state.page = 1;
    loadStudents();
  };
  document.getElementById('stuSearch').addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('stuFilterBtn').click(); });

  if (canManage) {
    document.getElementById('addStudentBtn').onclick = () => SCMS.openStudentForm();
    document.getElementById('importExcelBtn').onclick = () => {
      SCMS.openModal({
        title: 'Bulk Student Import (Excel)',
        size: 'modal-md',
        body: `
          <p class="small text-muted">Upload an <code>.xlsx</code> file matching the template columns.</p>
          <a href="/api/students/import/template" class="btn btn-sm btn-outline-success mb-3"><i class="bi bi-download me-1"></i>Download Sample Template</a>
          <form id="importForm"><input type="file" name="file" accept=".xlsx,.xls" class="form-control" required /></form>
          <div id="importResult" class="mt-3"></div>
        `,
        footer: '<button class="btn btn-secondary" data-bs-dismiss="modal">Close</button><button class="btn btn-primary" id="runImportBtn">Import Now</button>'
      });
      document.getElementById('runImportBtn').onclick = async () => {
        try {
          const fd = new FormData(document.getElementById('importForm'));
          const res = await SCMS.api('/api/students/import/excel', { method: 'POST', body: fd });
          document.getElementById('importResult').innerHTML = `<div class="alert alert-info small">${SCMS.esc(res.message)} (Errors: ${res.error_count})</div>`;
          loadStudents();
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };
  }

  await loadStudents();
});
