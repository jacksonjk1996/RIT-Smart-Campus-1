SCMS.registerPage('placements', async (container, actions) => {
  const isOfficer = SCMS.hasRole('super_admin', 'principal', 'placement_officer', 'hod');
  const isStudent = SCMS.hasRole('student');
  const data = await SCMS.api('/api/placements');

  actions.innerHTML = isOfficer ? `
    <div class="d-flex gap-2">
      <button class="btn btn-sm btn-outline-primary" id="addCoBtn"><i class="bi bi-building-add me-1"></i>Add Company</button>
      <button class="btn btn-sm btn-primary" id="addDriveBtn"><i class="bi bi-plus-lg me-1"></i>Announce Drive</button>
    </div>` : '';

  container.innerHTML = `
    <ul class="nav nav-tabs mb-3">
      <li class="nav-item"><button class="nav-link active" data-bs-toggle="tab" data-bs-target="#plDrivesTab">Opportunities (${data.drives.length})</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#plAppsTab">Applications (${data.applications.length})</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#plStatsTab">Stats &amp; Companies</button></li>
    </ul>

    <div class="tab-content">
      <div class="tab-pane fade show active" id="plDrivesTab">
        <div class="row g-3">
          ${data.drives.map(d => `
            <div class="col-md-6 col-xl-4">
              <div class="erp-card h-100 d-flex flex-column">
                <div class="d-flex justify-content-between align-items-start mb-1">
                  <span class="badge ${d.drive_type === 'job' ? 'bg-primary-subtle text-primary' : 'bg-info-subtle text-info'}">${SCMS.esc(d.drive_type.toUpperCase())}</span>
                  ${SCMS.statusBadge(d.status)}
                </div>
                <h5 class="fw-bold mb-0">${SCMS.esc(d.title)}</h5>
                <div class="text-primary small fw-semibold mb-2">${SCMS.esc(d.company_name)} &bull; ${SCMS.esc(d.package_lpa || d.stipend || '')}</div>
                <p class="small text-muted flex-grow-1">${SCMS.esc(d.description || '')}</p>
                <div class="small mb-2">
                  <div><strong>Eligibility:</strong> CGPA &ge; ${d.min_cgpa}, Arrears &le; ${d.max_arrears} (${SCMS.esc(d.eligible_departments || 'ALL')})</div>
                  <div><strong>Skills:</strong> ${SCMS.esc(d.required_skills || '-')}</div>
                  <div><strong>Applicants:</strong> ${d.applicant_count} &bull; <strong>Selected:</strong> ${d.selected_count}</div>
                </div>
                ${isStudent && d.my_eligibility ? `<div class="mb-2 small ${d.my_eligibility.eligible ? 'text-success' : 'text-danger'}"><i class="bi ${d.my_eligibility.eligible ? 'bi-check-circle-fill' : 'bi-x-circle-fill'} me-1"></i>${d.my_eligibility.eligible ? 'You meet eligibility criteria' : SCMS.esc(d.my_eligibility.reasons.join('; '))}</div>` : ''}
                ${isStudent && d.status === 'open' ? `<button class="btn btn-sm btn-teal" onclick="SCMS.applyDrive(${d.id}, '${SCMS.esc(d.title)}', '${SCMS.esc(d.required_skills || '')}')">Apply &amp; Check Skill Gap</button>` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="tab-pane fade" id="plAppsTab">
        <div class="erp-card">
          <div class="table-responsive"><table class="table table-sm table-hover mb-0">
            <thead><tr><th>Student</th><th>Company / Role</th><th>Skill Match</th><th>Missing Skills</th><th>Aptitude</th><th>Status</th>${isOfficer ? '<th>Action</th>' : ''}</tr></thead>
            <tbody>${data.applications.map(a => `
              <tr>
                <td><strong>${SCMS.esc(a.register_number)}</strong> ${SCMS.esc(a.student_name)}<div class="small text-muted">${SCMS.esc(a.dept_code)} &bull; CGPA ${a.cgpa}</div></td>
                <td><strong>${SCMS.esc(a.company_name)}</strong><div class="small text-muted">${SCMS.esc(a.drive_title)}</div></td>
                <td><span class="badge ${a.skill_match_score >= 60 ? 'bg-success-subtle text-success' : 'bg-warning-subtle text-warning-emphasis'}">${a.skill_match_score}%</span></td>
                <td class="small text-muted">${SCMS.esc(a.missing_skills || 'None')}</td>
                <td>${a.aptitude_score ?? '-'}</td>
                <td>${SCMS.statusBadge(a.result_status)}</td>
                ${isOfficer ? `<td><button class="btn btn-sm btn-outline-primary py-0" onclick="SCMS.updPlacementApp(${a.id}, '${SCMS.esc(a.result_status)}', '${a.aptitude_score || ''}')">Update</button></td>` : ''}
              </tr>
            `).join('') || '<tr><td colspan="7" class="text-center text-muted py-3">No applications yet.</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>

      <div class="tab-pane fade" id="plStatsTab">
        <div class="row g-3">
          <div class="col-md-6">
            <div class="erp-card">
              <h6 class="fw-bold mb-2">Department-Wise Placement Summary</h6>
              <table class="table table-sm mb-0"><thead><tr><th>Dept</th><th>Students</th><th>Placed</th></tr></thead>
                <tbody>${data.stats.dept_stats.map(s => `<tr><td><strong>${SCMS.esc(s.code)}</strong></td><td>${s.total_students}</td><td class="text-success fw-bold">${s.placed_students}</td></tr>`).join('')}</tbody>
              </table>
            </div>
          </div>
          <div class="col-md-6">
            <div class="erp-card">
              <h6 class="fw-bold mb-2">Registered Companies</h6>
              <table class="table table-sm mb-0"><thead><tr><th>Company</th><th>Industry</th><th>Drives</th></tr></thead>
                <tbody>${data.companies.map(c => `<tr><td class="fw-bold">${SCMS.esc(c.name)}</td><td class="small">${SCMS.esc(c.industry || '-')}</td><td>${c.drive_count}</td></tr>`).join('')}</tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  SCMS.applyDrive = (driveId, title, reqSkills) => {
    SCMS.openModal({
      title: `Apply — ${title}`,
      size: 'modal-md',
      body: `<form id="applyDriveForm" class="row g-2">
        <div class="col-12 small text-muted">Required Skills: <strong>${SCMS.esc(reqSkills || 'General')}</strong></div>
        <div class="col-12"><label class="form-label small fw-semibold">Your Skills (comma-separated) *</label><input name="skills_list" id="stuSkillsInput" class="form-control form-control-sm" placeholder="Java, SQL, JavaScript, Git" required /></div>
        <div class="col-12"><button type="button" class="btn btn-sm btn-outline-info" id="previewGapBtn">Run Rule-Based Skill Gap Analysis</button><div id="gapPreviewBox" class="mt-2"></div></div>
        <div class="col-12"><label class="form-label small fw-semibold">Upload Resume (PDF/DOC)</label><input type="file" name="resume" accept=".pdf,.doc,.docx" class="form-control form-control-sm" /></div>
      </form>`,
      footer: '<button class="btn btn-teal" id="submitDriveAppBtn">Submit Application</button>'
    });
    document.getElementById('previewGapBtn').onclick = async () => {
      const gap = await SCMS.api('/api/placements/skill-gap', { method: 'POST', body: { drive_id: driveId, skills_list: document.getElementById('stuSkillsInput').value } });
      document.getElementById('gapPreviewBox').innerHTML = `<div class="alert alert-info small py-2 mb-0"><strong>Match Score: ${gap.score}%</strong><br/>Matched: ${SCMS.esc(gap.matched.join(', ') || 'None')}<br/>Missing: ${SCMS.esc(gap.missing.join(', ') || 'None!')}</div>`;
    };
    document.getElementById('submitDriveAppBtn').onclick = async () => {
      try {
        const res = await SCMS.api(`/api/placements/drives/${driveId}/apply`, { method: 'POST', body: new FormData(document.getElementById('applyDriveForm')) });
        SCMS.toast(res.message, res.eligibility.eligible ? 'success' : 'warning');
        SCMS.closeModal();
        SCMS.navigate('placements');
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };

  SCMS.updPlacementApp = (id, curStatus, curApt) => {
    SCMS.openModal({
      title: 'Update Placement Application',
      size: 'modal-sm',
      body: `<form id="updAppForm" class="row g-2">
        <div class="col-12"><label class="form-label small fw-semibold">Status</label><select name="result_status" class="form-select form-select-sm">${['applied','eligible','shortlisted','aptitude_passed','interview_scheduled','selected','rejected'].map(s => `<option ${s === curStatus ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
        <div class="col-12"><label class="form-label small fw-semibold">Aptitude Score</label><input type="number" name="aptitude_score" class="form-control form-control-sm" value="${curApt}" /></div>
        <div class="col-12"><label class="form-label small fw-semibold">Interview Date</label><input type="date" name="interview_date" class="form-control form-control-sm" /></div>
        <div class="col-12"><label class="form-label small fw-semibold">Notes</label><textarea name="notes" class="form-control form-control-sm" rows="2"></textarea></div>
      </form>`,
      footer: '<button class="btn btn-primary btn-sm" id="saveUpdAppBtn">Save</button>'
    });
    document.getElementById('saveUpdAppBtn').onclick = async () => {
      await SCMS.api(`/api/placements/applications/${id}`, { method: 'PATCH', body: SCMS.formToObj(document.getElementById('updAppForm')) });
      SCMS.toast('Application updated & student notified.', 'success');
      SCMS.closeModal();
      SCMS.navigate('placements');
    };
  };

  if (isOfficer) {
    document.getElementById('addCoBtn').onclick = () => {
      SCMS.openModal({
        title: 'Register Company',
        size: 'modal-md',
        body: `<form id="coForm" class="row g-2">
          <div class="col-6"><label class="form-label small fw-semibold">Company Name *</label><input name="name" class="form-control form-control-sm" required /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Industry</label><input name="industry" class="form-control form-control-sm" /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Location</label><input name="location" class="form-control form-control-sm" /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Contact Email</label><input name="contact_email" class="form-control form-control-sm" /></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="saveCoBtn">Save Company</button>'
      });
      document.getElementById('saveCoBtn').onclick = async () => {
        try {
          await SCMS.api('/api/placements/companies', { method: 'POST', body: SCMS.formToObj(document.getElementById('coForm')) });
          SCMS.toast('Company registered!', 'success');
          SCMS.closeModal();
          SCMS.navigate('placements');
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };

    document.getElementById('addDriveBtn').onclick = () => {
      SCMS.openModal({
        title: 'Announce Placement Drive',
        size: 'modal-md',
        body: `<form id="drForm" class="row g-2">
          <div class="col-6"><label class="form-label small fw-semibold">Company</label><select name="company_id" class="form-select form-select-sm">${data.companies.map(c => `<option value="${c.id}">${SCMS.esc(c.name)}</option>`).join('')}</select></div>
          <div class="col-6"><label class="form-label small fw-semibold">Type</label><select name="drive_type" class="form-select form-select-sm"><option value="job">Job</option><option value="internship">Internship</option></select></div>
          <div class="col-12"><label class="form-label small fw-semibold">Role Title *</label><input name="title" class="form-control form-control-sm" required /></div>
          <div class="col-4"><label class="form-label small fw-semibold">Package/Stipend</label><input name="package_lpa" class="form-control form-control-sm" placeholder="7.5 LPA" /></div>
          <div class="col-4"><label class="form-label small fw-semibold">Min CGPA</label><input type="number" step="0.1" name="min_cgpa" class="form-control form-control-sm" value="7.0" /></div>
          <div class="col-4"><label class="form-label small fw-semibold">Max Arrears</label><input type="number" name="max_arrears" class="form-control form-control-sm" value="0" /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Eligible Depts</label><input name="eligible_departments" class="form-control form-control-sm" placeholder="CSE,IT,ECE" /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Required Skills</label><input name="required_skills" class="form-control form-control-sm" placeholder="Java,SQL,Python" /></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="saveDrBtn">Announce Drive</button>'
      });
      document.getElementById('saveDrBtn').onclick = async () => {
        await SCMS.api('/api/placements/drives', { method: 'POST', body: SCMS.formToObj(document.getElementById('drForm')) });
        SCMS.toast('Drive announced & students notified!', 'success');
        SCMS.closeModal();
        SCMS.navigate('placements');
      };
    };
  }
});
