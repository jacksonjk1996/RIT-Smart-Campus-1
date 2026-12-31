SCMS.registerPage('exams', async (container, actions) => {
  const canManage = SCMS.hasRole('super_admin', 'principal', 'exam_admin', 'hod');
  const canMarks = SCMS.hasRole('super_admin', 'principal', 'exam_admin', 'hod', 'faculty');
  const [data, resData] = await Promise.all([
    SCMS.api('/api/exams'),
    SCMS.api('/api/exams/results/list')
  ]);

  actions.innerHTML = canManage ? `
    <div class="d-flex gap-2">
      <button class="btn btn-sm btn-outline-primary" id="addSchedBtn"><i class="bi bi-calendar-plus me-1"></i>Schedule Subject</button>
      <button class="btn btn-sm btn-primary" id="addExamBtn"><i class="bi bi-plus-lg me-1"></i>Create Exam</button>
    </div>` : '';

  container.innerHTML = `
    <ul class="nav nav-tabs mb-3">
      <li class="nav-item"><button class="nav-link active" data-bs-toggle="tab" data-bs-target="#exListTab">Examinations (${data.exams.length})</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#exSeatTab">Seating &amp; Schedules</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#exResTab">Results &amp; Analytics</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#exArrTab">Arrears (${data.arrears.length})</button></li>
    </ul>

    <div class="tab-content">
      <div class="tab-pane fade show active" id="exListTab">
        <div class="erp-card">
          <div class="table-responsive"><table class="table table-hover mb-0">
            <thead><tr><th>Exam</th><th>Type</th><th>Sem / Dept</th><th>Dates</th><th>Status</th><th class="text-end">Actions</th></tr></thead>
            <tbody>${data.exams.map(e => `
              <tr>
                <td class="fw-bold">${SCMS.esc(e.name)}</td>
                <td>${SCMS.esc(e.exam_type)}</td>
                <td>Sem ${e.semester} (${SCMS.esc(e.dept_code || 'ALL')})</td>
                <td class="small">${SCMS.esc(e.start_date)} to ${SCMS.esc(e.end_date)}</td>
                <td>${SCMS.statusBadge(e.published ? 'published' : e.status)}</td>
                <td class="text-end text-nowrap">
                  ${SCMS.hasRole('student') ? `<a href="/api/exams/${e.id}/hall-ticket" class="btn btn-sm btn-outline-primary"><i class="bi bi-file-pdf me-1"></i>Hall Ticket</a>` : ''}
                  ${canManage && !e.published ? `<button class="btn btn-sm btn-success" onclick="SCMS.publishExam(${e.id})">Publish Results</button>` : ''}
                </td>
              </tr>
            `).join('') || '<tr><td colspan="6" class="text-center text-muted py-3">No exams created.</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>

      <div class="tab-pane fade" id="exSeatTab">
        <div class="erp-card mb-3">
          <h6 class="fw-bold mb-2">Exam Schedules &amp; Automatic Seating Arrangement</h6>
          <div class="table-responsive"><table class="table table-sm mb-0">
            <thead><tr><th>Exam</th><th>Subject</th><th>Date &amp; Time</th><th>Seated</th><th></th></tr></thead>
            <tbody>${data.schedules.map(s => `
              <tr>
                <td class="small">${SCMS.esc(s.exam_name)}</td>
                <td><strong>${SCMS.esc(s.subject_code)}</strong> ${SCMS.esc(s.subject_name)}</td>
                <td class="small">${SCMS.esc(s.exam_date)} (${SCMS.esc(s.start_time)}-${SCMS.esc(s.end_time)})</td>
                <td>${s.seated_count}</td>
                <td class="text-end">${canManage ? `<button class="btn btn-sm btn-teal py-0" onclick="SCMS.autoSeat(${s.id})">Auto-Seat</button>` : ''}</td>
              </tr>
            `).join('') || '<tr><td colspan="5" class="text-muted text-center">No schedules yet.</td></tr>'}</tbody>
          </table></div>
        </div>
        ${data.seating.length ? `<div class="erp-card"><h6 class="fw-bold mb-2">Generated Seating Plan</h6><div class="table-responsive"><table class="table table-sm mb-0"><thead><tr><th>Hall</th><th>Seat</th><th>Subject</th><th>Student</th><th>Invigilator</th></tr></thead><tbody>${data.seating.map(x => `<tr><td><strong>${SCMS.esc(x.room_number)}</strong></td><td>${SCMS.esc(x.seat_number)}</td><td>${SCMS.esc(x.subject_code)}</td><td>${SCMS.esc(x.register_number)} - ${SCMS.esc(x.student_name)}</td><td class="small">${SCMS.esc(x.invigilator_name || 'TBA')}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
      </div>

      <div class="tab-pane fade" id="exResTab">
        ${canMarks ? `<div class="mb-2 text-end"><button class="btn btn-sm btn-primary" id="enterMarksBtn"><i class="bi bi-pencil-square me-1"></i>Enter / Update Marks</button></div>` : ''}
        <div class="erp-card mb-3">
          <h6 class="fw-bold mb-2">Subject-Wise Result Analytics</h6>
          <div class="table-responsive"><table class="table table-sm mb-0">
            <thead><tr><th>Exam</th><th>Subject</th><th>Appeared</th><th>Passed</th><th>Pass %</th><th>Avg Marks</th></tr></thead>
            <tbody>${data.analytics.map(a => `<tr><td class="small">${SCMS.esc(a.exam_name)}</td><td><strong>${SCMS.esc(a.subject_code)}</strong> ${SCMS.esc(a.subject_name)}</td><td>${a.appeared}</td><td>${a.passed}</td><td><span class="badge ${a.pass_pct < 70 ? 'bg-danger-subtle text-danger' : 'bg-success-subtle text-success'}">${a.pass_pct}%</span></td><td>${a.avg_marks}</td></tr>`).join('') || '<tr><td colspan="6" class="text-muted text-center">No analytics yet.</td></tr>'}</tbody>
          </table></div>
        </div>
        <div class="erp-card">
          <h6 class="fw-bold mb-2">Marks Register</h6>
          <div class="table-responsive"><table class="table table-sm mb-0">
            <thead><tr><th>Student</th><th>Subject</th><th>Internal</th><th>External</th><th>Total</th><th>Grade</th><th>Result</th></tr></thead>
            <tbody>${resData.results.map(r => `<tr><td><strong>${SCMS.esc(r.register_number)}</strong> ${SCMS.esc(r.student_name)}</td><td>${SCMS.esc(r.subject_code)}</td><td>${r.internal_marks}</td><td>${r.external_marks}</td><td class="fw-bold">${r.total_marks}/${r.max_marks}</td><td><strong>${SCMS.esc(r.grade)}</strong></td><td>${r.is_pass ? '<span class="badge bg-success-subtle text-success">PASS</span>' : '<span class="badge bg-danger-subtle text-danger">ARREAR</span>'}</td></tr>`).join('') || '<tr><td colspan="7" class="text-muted text-center">No published results yet.</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>

      <div class="tab-pane fade" id="exArrTab">
        <div class="erp-card">
          <div class="table-responsive"><table class="table table-sm mb-0">
            <thead><tr><th>Reg No</th><th>Student</th><th>Dept</th><th>Subject</th><th>Exam</th><th>Marks</th></tr></thead>
            <tbody>${data.arrears.map(r => `<tr><td class="fw-bold text-danger">${SCMS.esc(r.register_number)}</td><td>${SCMS.esc(r.student_name)}</td><td>${SCMS.esc(r.dept_code)}</td><td>${SCMS.esc(r.subject_code)} - ${SCMS.esc(r.subject_name)}</td><td class="small">${SCMS.esc(r.exam_name)}</td><td>${r.total_marks}/${r.max_marks}</td></tr>`).join('') || '<tr><td colspan="6" class="text-success text-center py-3">Zero pending arrears!</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>
    </div>
  `;

  SCMS.publishExam = async (id) => {
    const res = await SCMS.api(`/api/exams/${id}/publish`, { method: 'PATCH' });
    SCMS.toast(res.message, 'success');
    SCMS.navigate('exams');
  };

  SCMS.autoSeat = async (schedId) => {
    const res = await SCMS.api(`/api/exams/schedules/${schedId}/auto-seat`, { method: 'POST', body: { students_per_hall: 30 } });
    SCMS.toast(res.message, 'success');
    SCMS.navigate('exams');
  };

  if (canManage) {
    document.getElementById('addExamBtn').onclick = () => {
      SCMS.openModal({
        title: 'Create Examination',
        size: 'modal-md',
        body: `<form id="exForm" class="row g-2">
          <div class="col-12"><label class="form-label small fw-semibold">Exam Name *</label><input name="name" class="form-control form-control-sm" required /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Type</label><select name="exam_type" class="form-select form-select-sm"><option value="internal1">Internal 1</option><option value="internal2">Internal 2</option><option value="model">Model</option><option value="semester">Semester</option><option value="practical">Practical</option></select></div>
          <div class="col-3"><label class="form-label small fw-semibold">Semester</label><input type="number" name="semester" class="form-control form-control-sm" value="5" /></div>
          <div class="col-3"><label class="form-label small fw-semibold">Dept</label><select name="department_id" class="form-select form-select-sm"><option value="">All</option>${SCMS.deptOptions()}</select></div>
          <div class="col-6"><label class="form-label small fw-semibold">Start Date</label><input type="date" name="start_date" class="form-control form-control-sm" required /></div>
          <div class="col-6"><label class="form-label small fw-semibold">End Date</label><input type="date" name="end_date" class="form-control form-control-sm" required /></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="saveExBtn">Create</button>'
      });
      document.getElementById('saveExBtn').onclick = async () => {
        await SCMS.api('/api/exams', { method: 'POST', body: SCMS.formToObj(document.getElementById('exForm')) });
        SCMS.toast('Exam created!', 'success');
        SCMS.closeModal();
        SCMS.navigate('exams');
      };
    };

    document.getElementById('addSchedBtn').onclick = () => {
      SCMS.openModal({
        title: 'Add Exam Subject Schedule',
        size: 'modal-md',
        body: `<form id="esForm" class="row g-2">
          <div class="col-12"><label class="form-label small fw-semibold">Exam</label><select name="exam_id" class="form-select form-select-sm">${data.exams.map(e => `<option value="${e.id}">${SCMS.esc(e.name)}</option>`).join('')}</select></div>
          <div class="col-12"><label class="form-label small fw-semibold">Subject</label><select name="subject_id" class="form-select form-select-sm">${SCMS.subjectOptions()}</select></div>
          <div class="col-4"><label class="form-label small fw-semibold">Date</label><input type="date" name="exam_date" class="form-control form-control-sm" required /></div>
          <div class="col-4"><label class="form-label small fw-semibold">Start</label><input type="time" name="start_time" class="form-control form-control-sm" value="09:30" /></div>
          <div class="col-4"><label class="form-label small fw-semibold">End</label><input type="time" name="end_time" class="form-control form-control-sm" value="11:30" /></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="saveEsBtn">Save</button>'
      });
      document.getElementById('saveEsBtn').onclick = async () => {
        const obj = SCMS.formToObj(document.getElementById('esForm'));
        try {
          await SCMS.api(`/api/exams/${obj.exam_id}/schedules`, { method: 'POST', body: obj });
          SCMS.toast('Schedule added.', 'success');
          SCMS.closeModal();
          SCMS.navigate('exams');
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };
  }

  const emBtn = document.getElementById('enterMarksBtn');
  if (emBtn) emBtn.onclick = async () => {
    const stList = (await SCMS.api('/api/students?limit=100')).students;
    SCMS.openModal({
      title: 'Enter / Update Student Marks',
      size: 'modal-md',
      body: `<form id="emForm" class="row g-2">
        <div class="col-12"><label class="form-label small fw-semibold">Exam</label><select name="exam_id" class="form-select form-select-sm">${data.exams.map(e => `<option value="${e.id}">${SCMS.esc(e.name)}</option>`).join('')}</select></div>
        <div class="col-12"><label class="form-label small fw-semibold">Subject</label><select name="subject_id" class="form-select form-select-sm">${SCMS.subjectOptions()}</select></div>
        <div class="col-12"><label class="form-label small fw-semibold">Student</label><select name="student_id" class="form-select form-select-sm">${stList.map(s => `<option value="${s.id}">${SCMS.esc(s.register_number)} - ${SCMS.esc(s.full_name)}</option>`).join('')}</select></div>
        <div class="col-6"><label class="form-label small fw-semibold">Internal Marks</label><input type="number" name="internal_marks" class="form-control form-control-sm" value="32" /></div>
        <div class="col-6"><label class="form-label small fw-semibold">External Marks</label><input type="number" name="external_marks" class="form-control form-control-sm" value="48" /></div>
      </form>`,
      footer: '<button class="btn btn-primary" id="saveEmBtn">Save Marks</button>'
    });
    document.getElementById('saveEmBtn').onclick = async () => {
      const res = await SCMS.api('/api/exams/results', { method: 'POST', body: SCMS.formToObj(document.getElementById('emForm')) });
      SCMS.toast(`Saved! Total: ${res.total_marks}, Grade: ${res.grade}`, 'success');
      SCMS.closeModal();
      SCMS.navigate('exams');
    };
  };
});
