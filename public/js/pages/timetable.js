SCMS.registerPage('timetable', async (container, actions) => {
  const canManage = SCMS.hasRole('super_admin', 'principal', 'hod');
  const firstSec = SCMS.lookups?.sections?.[0]?.id || '';
  let filter = { section_id: SCMS.hasRole('student') ? (SCMS.user.student?.section_id || '') : firstSec, faculty_id: '', department_id: '' };

  actions.innerHTML = canManage ? `
    <div class="d-flex flex-wrap gap-2">
      <button class="btn btn-sm btn-outline-primary" id="addSectionBtn"><i class="bi bi-people me-1"></i>Section</button>
      <button class="btn btn-sm btn-outline-primary" id="addSubjectBtn"><i class="bi bi-journal-plus me-1"></i>Subject</button>
      <button class="btn btn-sm btn-outline-secondary" id="addSlotBtn"><i class="bi bi-plus-circle me-1"></i>Add Slot</button>
      <button class="btn btn-sm btn-teal" id="autoGenTtBtn"><i class="bi bi-magic me-1"></i>Auto-Generate</button>
      <button class="btn btn-sm btn-success" id="publishTtBtn"><i class="bi bi-send-check me-1"></i>Publish</button>
    </div>` : '';

  container.innerHTML = `
    <div class="erp-card">
      <div class="row g-2 mb-3 align-items-end">
        <div class="col-md-4"><label class="form-label small fw-semibold mb-1">Filter by Section</label><select id="ttSection" class="form-select form-select-sm"><option value="">All Sections</option>${SCMS.sectionOptions(filter.section_id)}</select></div>
        <div class="col-md-4"><label class="form-label small fw-semibold mb-1">Filter by Faculty</label><select id="ttFaculty" class="form-select form-select-sm"><option value="">All Faculty</option>${SCMS.facultyOptions()}</select></div>
        <div class="col-md-2"><button class="btn btn-sm btn-navy w-100" id="ttFilterBtn"><i class="bi bi-funnel me-1"></i>Apply</button></div>
        <div class="col-md-2"><button class="btn btn-sm btn-outline-secondary w-100" onclick="window.print()"><i class="bi bi-printer me-1"></i>Print</button></div>
      </div>
      <div id="ttAlerts"></div>
      <div class="table-responsive" id="ttGridWrap"></div>
    </div>
  `;

  async function loadTimetable() {
    const qs = new URLSearchParams(Object.entries(filter).filter(([, v]) => v !== '')).toString();
    const data = await SCMS.api(`/api/timetable?${qs}`);
    const days = data.working_days;
    const slots = data.time_slots;

    let html = `<table class="table table-bordered tt-grid align-middle mb-0">
      <thead><tr><th>Day / Hour</th>${slots.map(s => `<th>${SCMS.esc(s.label)}<div class="fw-normal text-muted" style="font-size:10px">${SCMS.esc(s.start_time)}-${SCMS.esc(s.end_time)}</div></th>`).join('')}</tr></thead>
      <tbody>`;
    for (const day of days) {
      html += `<tr><th class="text-start">${SCMS.esc(day)}</th>`;
      for (const slot of slots) {
        if (slot.is_break) {
          html += `<td class="bg-light text-muted small">Break</td>`;
          continue;
        }
        const cellEntries = data.entries.filter(e => e.day_of_week === day && e.hour_number === slot.hour_number);
        html += `<td>${cellEntries.map(e => `
          <div class="tt-slot ${e.subject_type === 'lab' ? 'lab' : ''} mb-1">
            <div class="d-flex justify-content-between"><span class="tt-code">${SCMS.esc(e.subject_code)}</span>${canManage ? `<a href="javascript:void(0)" class="text-danger small" onclick="SCMS.delTtSlot(${e.id})" title="Delete">&times;</a>` : ''}</div>
            <div class="tt-meta fw-semibold text-truncate" style="max-width:130px">${SCMS.esc(e.faculty_name)}</div>
            <div class="tt-meta"><i class="bi bi-geo-alt"></i> ${SCMS.esc(e.room_number)} &bull; ${SCMS.esc(e.dept_code)}-${SCMS.esc(e.section_name)}</div>
            ${e.status === 'draft' ? '<span class="badge bg-warning-subtle text-warning-emphasis" style="font-size:9px">DRAFT</span>' : ''}
          </div>
        `).join('')}</td>`;
      }
      html += `</tr>`;
    }
    html += `</tbody></table>`;
    document.getElementById('ttGridWrap').innerHTML = html;
  }

  SCMS.delTtSlot = async (id) => {
    await SCMS.api(`/api/timetable/${id}`, { method: 'DELETE' });
    SCMS.toast('Slot removed.', 'info');
    loadTimetable();
  };

  document.getElementById('ttFilterBtn').onclick = () => {
    filter.section_id = document.getElementById('ttSection').value;
    filter.faculty_id = document.getElementById('ttFaculty').value;
    loadTimetable();
  };

  if (canManage) {
    document.getElementById('addSlotBtn').onclick = () => {
      SCMS.openModal({
        title: 'Add Timetable Slot (Conflict Checked)',
        size: 'modal-md',
        body: `<form id="ttSlotForm" class="row g-2">
          <div class="col-12"><label class="form-label small fw-semibold">Section</label><select name="section_id" class="form-select form-select-sm">${SCMS.sectionOptions(filter.section_id)}</select></div>
          <div class="col-6"><label class="form-label small fw-semibold">Day</label><select name="day_of_week" class="form-select form-select-sm">${['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map(d => `<option>${d}</option>`).join('')}</select></div>
          <div class="col-6"><label class="form-label small fw-semibold">Hour</label><select name="hour_number" class="form-select form-select-sm">${[1,2,4,5,7,8,9].map(h => `<option value="${h}">Hour ${h}</option>`).join('')}</select></div>
          <div class="col-12"><label class="form-label small fw-semibold">Subject</label><select name="subject_id" class="form-select form-select-sm">${SCMS.subjectOptions()}</select></div>
          <div class="col-12"><label class="form-label small fw-semibold">Faculty</label><select name="faculty_id" class="form-select form-select-sm">${SCMS.facultyOptions()}</select></div>
          <div class="col-12"><label class="form-label small fw-semibold">Classroom / Lab</label><select name="classroom_id" class="form-select form-select-sm">${SCMS.roomOptions()}</select></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="saveTtSlotBtn">Save Slot</button>'
      });
      document.getElementById('saveTtSlotBtn').onclick = async () => {
        try {
          await SCMS.api('/api/timetable', { method: 'POST', body: SCMS.formToObj(document.getElementById('ttSlotForm')) });
          SCMS.toast('Slot added without conflicts!', 'success');
          SCMS.closeModal();
          loadTimetable();
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };

    document.getElementById('autoGenTtBtn').onclick = () => {
      const secId = document.getElementById('ttSection').value;
      if (!secId) return SCMS.toast('Please select a specific section first.', 'warning');
      SCMS.confirmDialog('Run constraint-based auto-scheduler for this section? Existing entries for this section will be replaced.', async () => {
        try {
          const res = await SCMS.api('/api/timetable/generate', { method: 'POST', body: { section_id: Number(secId), clear_existing: true, publish_immediately: false } });
          SCMS.toast(res.message, res.conflicts.length ? 'warning' : 'success');
          document.getElementById('ttAlerts').innerHTML = res.conflicts.length
            ? `<div class="alert alert-warning small"><strong>Scheduling Notices:</strong><ul class="mb-0">${res.conflicts.map(c => `<li><strong>${SCMS.esc(c.subject)}:</strong> ${SCMS.esc(c.reason)}</li>`).join('')}</ul></div>`
            : `<div class="alert alert-success small">${SCMS.esc(res.message)}</div>`;
          loadTimetable();
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      }, 'Auto-Generate Timetable');
    };

    document.getElementById('publishTtBtn').onclick = async () => {
      const secId = document.getElementById('ttSection').value || undefined;
      const res = await SCMS.api('/api/timetable/publish', { method: 'POST', body: { section_id: secId ? Number(secId) : undefined } });
      SCMS.toast(res.message, 'success');
      loadTimetable();
    };

    document.getElementById('addSectionBtn').onclick = () => {
      SCMS.openModal({
        title: 'Add New Section',
        size: 'modal-md',
        body: `<form id="addSecForm" class="row g-2">
          <div class="col-md-6"><label class="form-label small fw-semibold">Department</label><select name="department_id" class="form-select form-select-sm">${SCMS.deptOptions()}</select></div>
          <div class="col-md-6"><label class="form-label small fw-semibold">Academic Year</label><input name="academic_year" class="form-control form-control-sm" value="2026-2027" required /></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Year</label><input type="number" name="year" class="form-control form-control-sm" value="3" min="1" max="5" /></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Semester</label><input type="number" name="semester" class="form-control form-control-sm" value="5" min="1" max="10" /></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Section *</label><input name="section_name" class="form-control form-control-sm" placeholder="C" required /></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Strength</label><input type="number" name="strength" class="form-control form-control-sm" value="60" /></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="saveSecBtn">Create Section</button>'
      });
      document.getElementById('saveSecBtn').onclick = async () => {
        try {
          await SCMS.api('/api/timetable/sections', { method: 'POST', body: SCMS.formToObj(document.getElementById('addSecForm')) });
          SCMS.toast('Section created!', 'success');
          await SCMS.refreshLookups();
          SCMS.closeModal();
          SCMS.navigate('timetable');
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };

    document.getElementById('addSubjectBtn').onclick = () => {
      SCMS.openModal({
        title: 'Add New Subject',
        size: 'modal-md',
        body: `<form id="addSubForm" class="row g-2">
          <div class="col-md-4"><label class="form-label small fw-semibold">Code *</label><input name="code" class="form-control form-control-sm" placeholder="CS3505" required /></div>
          <div class="col-md-8"><label class="form-label small fw-semibold">Name *</label><input name="name" class="form-control form-control-sm" required /></div>
          <div class="col-md-6"><label class="form-label small fw-semibold">Department</label><select name="department_id" class="form-select form-select-sm">${SCMS.deptOptions()}</select></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Sem</label><input type="number" name="semester" class="form-control form-control-sm" value="5" /></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Hrs/Wk</label><input type="number" name="weekly_hours" class="form-control form-control-sm" value="4" /></div>
          <div class="col-md-6"><label class="form-label small fw-semibold">Type</label><select name="subject_type" class="form-select form-select-sm"><option value="theory">Theory</option><option value="lab">Lab</option><option value="elective">Elective</option></select></div>
          <div class="col-md-6 d-flex align-items-end"><div class="form-check"><input class="form-check-input" type="checkbox" name="requires_lab" value="1" id="reqLabChk" /><label class="form-check-label small" for="reqLabChk">Requires Laboratory</label></div></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="saveSubBtn">Create Subject</button>'
      });
      document.getElementById('saveSubBtn').onclick = async () => {
        try {
          await SCMS.api('/api/timetable/subjects', { method: 'POST', body: SCMS.formToObj(document.getElementById('addSubForm')) });
          SCMS.toast('Subject created!', 'success');
          await SCMS.refreshLookups();
          SCMS.closeModal();
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };
  }

  await loadTimetable();
});
