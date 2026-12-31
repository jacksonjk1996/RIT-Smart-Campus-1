SCMS.registerPage('complaints', async (container, actions) => {
  const isHandler = SCMS.hasRole('super_admin', 'principal', 'hod', 'faculty');
  const data = await SCMS.api('/api/complaints');
  const a = data.analytics;

  actions.innerHTML = `<button class="btn btn-sm btn-primary" id="newCompBtn"><i class="bi bi-plus-lg me-1"></i>Register Complaint</button>`;

  container.innerHTML = `
    <div class="row g-2 mb-3">
      <div class="col-6 col-md-3"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Total</div><div class="kpi-value fs-4">${a.total}</div></div><div class="kpi-icon icon-navy"><i class="bi bi-inbox"></i></div></div></div>
      <div class="col-6 col-md-3"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Pending</div><div class="kpi-value fs-4">${a.pending}</div></div><div class="kpi-icon icon-warning"><i class="bi bi-hourglass-split"></i></div></div></div>
      <div class="col-6 col-md-3"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Resolved</div><div class="kpi-value fs-4">${a.resolved}</div></div><div class="kpi-icon icon-success"><i class="bi bi-check2-circle"></i></div></div></div>
      <div class="col-6 col-md-3"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Escalated</div><div class="kpi-value fs-4">${a.escalated}</div></div><div class="kpi-icon icon-danger"><i class="bi bi-arrow-up-circle"></i></div></div></div>
    </div>

    <div class="erp-card">
      <div class="table-responsive"><table class="table table-hover align-middle mb-0">
        <thead><tr><th>ID</th><th>Issue</th><th>Category</th><th>Priority</th><th>Submitted By</th><th>Assigned To</th><th>Status</th><th class="text-end">Actions</th></tr></thead>
        <tbody>
          ${data.complaints.length ? data.complaints.map(c => `
            <tr>
              <td class="fw-bold text-primary small">${SCMS.esc(c.complaint_code)}${c.escalation_level > 0 ? `<br/><span class="badge bg-danger">Esc L${c.escalation_level}</span>` : ''}</td>
              <td><div class="fw-semibold">${SCMS.esc(c.title)}</div><div class="small text-muted">${SCMS.esc(c.location || '')}</div></td>
              <td class="small">${SCMS.esc(c.category)}</td>
              <td>${SCMS.statusBadge(c.priority)}</td>
              <td class="small">${SCMS.esc(c.submitted_by_name)}</td>
              <td class="small">${SCMS.esc(c.assigned_to_name || 'Unassigned')}</td>
              <td>${SCMS.statusBadge(c.status)}</td>
              <td class="text-end text-nowrap">
                <button class="btn btn-sm btn-outline-primary" onclick="SCMS.viewComplaint(${c.id})">View</button>
              </td>
            </tr>
          `).join('') : '<tr><td colspan="8" class="text-center text-muted py-4">No complaints found.</td></tr>'}
        </tbody>
      </table></div>
    </div>
  `;

  SCMS.viewComplaint = async (id) => {
    const d = await SCMS.api(`/api/complaints/${id}`);
    const c = d.complaint;
    const staffOpts = (data.staff || []).map(s => `<option value="${s.id}" ${s.id === c.assigned_to ? 'selected' : ''}>${SCMS.esc(s.full_name)} (${SCMS.esc(s.role_code)})</option>`).join('');
    SCMS.openModal({
      title: `Complaint ${SCMS.esc(c.complaint_code)} — ${SCMS.esc(c.title)}`,
      body: `
        <div class="mb-3">
          <div class="d-flex flex-wrap gap-2 mb-2">${SCMS.statusBadge(c.status)} ${SCMS.statusBadge(c.priority)} <span class="badge bg-light text-dark border">${SCMS.esc(c.category)}</span></div>
          <p class="mb-2">${SCMS.esc(c.description)}</p>
          <div class="small text-muted">Location: ${SCMS.esc(c.location || '-')} &bull; Submitted by: ${SCMS.esc(c.submitted_by_name)} &bull; ${SCMS.formatDateTime(c.created_at)}</div>
          ${c.attachment_path ? `<div class="mt-2"><a href="${SCMS.esc(c.attachment_path)}" target="_blank" class="btn btn-sm btn-outline-info">View Attachment</a></div>` : ''}
          ${c.resolution_notes ? `<div class="alert alert-success small py-2 mt-2"><strong>Resolution Notes:</strong> ${SCMS.esc(c.resolution_notes)}</div>` : ''}
        </div>
        ${isHandler ? `
          <form id="updCompForm" class="row g-2 border-top pt-3 mb-3">
            <div class="col-md-4"><label class="form-label small fw-semibold">Update Status</label><select name="status" class="form-select form-select-sm">${['Submitted','Under Review','Assigned','In Progress','Resolved','Closed','Rejected'].map(st => `<option ${st === c.status ? 'selected' : ''}>${st}</option>`).join('')}</select></div>
            <div class="col-md-4"><label class="form-label small fw-semibold">Assign Staff</label><select name="assigned_to" class="form-select form-select-sm"><option value="">-- Unassigned --</option>${staffOpts}</select></div>
            <div class="col-md-4"><label class="form-label small fw-semibold">Priority</label><select name="priority" class="form-select form-select-sm">${['low','medium','high','critical'].map(p => `<option value="${p}" ${p === c.priority ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
            <div class="col-12"><label class="form-label small fw-semibold">Resolution / Action Note</label><textarea name="resolution_notes" class="form-control form-control-sm" rows="2">${SCMS.esc(c.resolution_notes || '')}</textarea></div>
            <div class="col-12 d-flex gap-2">
              <button type="submit" class="btn btn-sm btn-primary">Save Update</button>
              <button type="button" class="btn btn-sm btn-outline-danger" id="escalateCompBtn">Escalate</button>
            </div>
          </form>
        ` : ''}
        ${!isHandler && ['Resolved','Closed'].includes(c.status) && !c.feedback_rating ? `
          <form id="compFbForm" class="row g-2 border-top pt-2 mb-3">
            <div class="col-md-4"><select name="rating" class="form-select form-select-sm"><option value="5">5 - Very Satisfied</option><option value="4">4 - Satisfied</option><option value="3">3 - Okay</option><option value="2">2 - Unsatisfied</option><option value="1">1 - Poor</option></select></div>
            <div class="col-md-6"><input name="comment" class="form-control form-control-sm" placeholder="Feedback on resolution..." /></div>
            <div class="col-md-2"><button type="submit" class="btn btn-sm btn-teal w-100">Rate</button></div>
          </form>
        ` : ''}
        <h6 class="fw-bold border-bottom pb-1">Status History</h6>
        <ul class="list-unstyled small mb-0">
          ${d.history.map(h => `<li class="border-start border-2 border-primary ps-2 mb-2"><strong>${SCMS.esc(h.new_status)}</strong> by ${SCMS.esc(h.changed_by_name)} <span class="text-muted">(${SCMS.formatDateTime(h.created_at)})</span><div class="text-muted">${SCMS.esc(h.note || '')}</div></li>`).join('')}
        </ul>
      `
    });
    const updForm = document.getElementById('updCompForm');
    if (updForm) {
      updForm.onsubmit = async e => {
        e.preventDefault();
        await SCMS.api(`/api/complaints/${id}`, { method: 'PATCH', body: SCMS.formToObj(updForm) });
        SCMS.toast('Complaint updated & reporter notified.', 'success');
        SCMS.closeModal();
        SCMS.navigate('complaints');
      };
      document.getElementById('escalateCompBtn').onclick = async () => {
        await SCMS.api(`/api/complaints/${id}`, { method: 'PATCH', body: { escalate: true, note: 'Escalated via portal' } });
        SCMS.toast('Complaint escalated.', 'warning');
        SCMS.closeModal();
        SCMS.navigate('complaints');
      };
    }
    const fbForm = document.getElementById('compFbForm');
    if (fbForm) {
      fbForm.onsubmit = async e => {
        e.preventDefault();
        await SCMS.api(`/api/complaints/${id}/feedback`, { method: 'POST', body: SCMS.formToObj(fbForm) });
        SCMS.toast('Feedback submitted!', 'success');
        SCMS.closeModal();
      };
    }
  };

  document.getElementById('newCompBtn').onclick = () => {
    SCMS.openModal({
      title: 'Register New Complaint',
      size: 'modal-md',
      body: `<form id="newCompForm" class="row g-2">
        <div class="col-md-6"><label class="form-label small fw-semibold">Category *</label><select name="category" class="form-select form-select-sm"><option>Infrastructure</option><option>Network / Wi-Fi</option><option>Laboratory</option><option>Library</option><option>Transport / Bus</option><option>Hostel / Canteen</option><option>Academic</option><option>Safety / Security</option></select></div>
        <div class="col-md-6"><label class="form-label small fw-semibold">Priority</label><select name="priority" class="form-select form-select-sm"><option value="low">Low</option><option value="medium" selected>Medium</option><option value="high">High</option><option value="critical">Critical</option></select></div>
        <div class="col-12"><label class="form-label small fw-semibold">Title *</label><input name="title" class="form-control form-control-sm" required /></div>
        <div class="col-md-6"><label class="form-label small fw-semibold">Location</label><input name="location" class="form-control form-control-sm" placeholder="e.g. CS-101" /></div>
        <div class="col-md-6"><label class="form-label small fw-semibold">Department</label><select name="department_id" class="form-select form-select-sm"><option value="">General</option>${SCMS.deptOptions()}</select></div>
        <div class="col-12"><label class="form-label small fw-semibold">Description *</label><textarea name="description" class="form-control form-control-sm" rows="3" required></textarea></div>
        <div class="col-12"><label class="form-label small fw-semibold">Image Attachment (optional)</label><input type="file" name="attachment" accept=".jpg,.jpeg,.png,.webp,.pdf" class="form-control form-control-sm" /></div>
      </form>`,
      footer: '<button class="btn btn-primary" id="submitCompBtn">Submit Complaint</button>'
    });
    document.getElementById('submitCompBtn').onclick = async () => {
      try {
        const res = await SCMS.api('/api/complaints', { method: 'POST', body: new FormData(document.getElementById('newCompForm')) });
        SCMS.toast(res.message, 'success');
        SCMS.closeModal();
        SCMS.navigate('complaints');
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };
});
