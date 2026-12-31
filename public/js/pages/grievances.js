// Grievance & Anti-Ragging Anonymous Box
// Privacy guarantee: Submission stores NO user_id, NO student_id, NO email, NO IP address.
// Review inbox is strictly Principal, Super Admin, and Anti-Ragging Committee ONLY.

SCMS.renderAnonymousGrievanceForms = function (targetEl, { isModal = false } = {}) {
  const today = new Date().toISOString().slice(0, 10);
  targetEl.innerHTML = `
    <div class="alert alert-dark border-0 d-flex align-items-start gap-2 small mb-3" style="background:#14213D;color:#fff">
      <i class="bi bi-shield-lock-fill fs-5 text-warning mt-1"></i>
      <div>
        <strong>100% Anonymous &amp; Confidential Reporting Channel.</strong>
        No username, register number, email, or IP address is stored with your report. Faculty, HODs, and other students can <strong>never</strong> access submitted reports — only the <strong>Principal</strong> and <strong>Anti-Ragging Committee</strong> can review them.
      </div>
    </div>

    <ul class="nav nav-pills mb-3" role="tablist">
      <li class="nav-item"><button class="nav-link active" data-bs-toggle="pill" data-bs-target="#grvSubmitPane"><i class="bi bi-send me-1"></i>Submit Anonymous Report</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="pill" data-bs-target="#grvTrackPane"><i class="bi bi-search me-1"></i>Track Ticket Status</button></li>
    </ul>

    <div class="tab-content">
      <div class="tab-pane fade show active" id="grvSubmitPane">
        <form id="anonGrvForm" class="row g-2">
          <div class="col-md-6">
            <label class="form-label small fw-semibold">Category *</label>
            <select name="category" id="grvCategorySel" class="form-select form-select-sm" required>
              <option value="Anti-Ragging">Anti-Ragging (Urgent)</option>
              <option value="Harassment">Harassment</option>
              <option value="Discrimination">Discrimination</option>
              <option value="Campus Safety">Campus Safety</option>
              <option value="Academic Grievance">Academic Grievance</option>
              <option value="Hostel / Mess Grievance">Hostel / Mess Grievance</option>
              <option value="Administrative / Whistleblower">Administrative / Whistleblower</option>
            </select>
          </div>
          <div class="col-md-3">
            <label class="form-label small fw-semibold">Severity</label>
            <select name="severity" id="grvSeveritySel" class="form-select form-select-sm">
              <option value="critical" selected>Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>
          <div class="col-md-3">
            <label class="form-label small fw-semibold">Incident Date</label>
            <input type="date" name="incident_date" class="form-control form-control-sm" value="${today}" />
          </div>
          <div class="col-md-8">
            <label class="form-label small fw-semibold">Subject / Title *</label>
            <input name="title" class="form-control form-control-sm" placeholder="Brief summary of the incident" required minlength="4" />
          </div>
          <div class="col-md-4">
            <label class="form-label small fw-semibold">Location</label>
            <input name="location" class="form-control form-control-sm" placeholder="e.g. Hostel Block B" />
          </div>
          <div class="col-12">
            <label class="form-label small fw-semibold">Detailed Description *</label>
            <textarea name="description" class="form-control form-control-sm" rows="4" placeholder="Describe what happened, when, and any facts helpful for investigation. Do NOT include your own name if you wish to remain anonymous." required minlength="10"></textarea>
          </div>
          <div class="col-md-6">
            <label class="form-label small fw-semibold">People / Witnesses Involved (Optional)</label>
            <input name="involved_details" class="form-control form-control-sm" placeholder="Optional description or room/block" />
          </div>
          <div class="col-md-6">
            <label class="form-label small fw-semibold">Evidence Attachment (Image/PDF, Optional)</label>
            <input type="file" name="evidence" accept=".jpg,.jpeg,.png,.webp,.pdf" class="form-control form-control-sm" />
          </div>
          <div class="col-12 mt-2">
            <button type="submit" class="btn btn-danger fw-semibold" id="anonGrvSubmitBtn">
              <i class="bi bi-shield-check me-1"></i>Submit Confidentially
            </button>
          </div>
        </form>
        <div id="anonGrvReceipt" class="mt-3"></div>
      </div>

      <div class="tab-pane fade" id="grvTrackPane">
        <form id="grvTrackForm" class="row g-2 align-items-end mb-3">
          <div class="col-md-5">
            <label class="form-label small fw-semibold">Ticket Tracking Code</label>
            <input name="ticket_code" class="form-control form-control-sm" placeholder="e.g. GRV-2026-1001" required />
          </div>
          <div class="col-md-4">
            <label class="form-label small fw-semibold">6-Digit Tracking PIN</label>
            <input name="tracking_pin" maxlength="6" class="form-control form-control-sm" placeholder="e.g. 246810" required />
          </div>
          <div class="col-md-3">
            <button type="submit" class="btn btn-primary btn-sm w-100"><i class="bi bi-search me-1"></i>Check Status</button>
          </div>
        </form>
        <div class="small text-muted mb-2"><i class="bi bi-info-circle me-1"></i>Sample ticket to test tracking: <code>GRV-2026-1001</code> / PIN: <code>246810</code> (or <code>GRV-2026-1002</code> / <code>135790</code>)</div>
        <div id="grvTrackResult"></div>
      </div>
    </div>
  `;

  const catSel = targetEl.querySelector('#grvCategorySel');
  const sevSel = targetEl.querySelector('#grvSeveritySel');
  catSel.onchange = () => {
    if (catSel.value === 'Anti-Ragging') { sevSel.value = 'critical'; }
  };

  targetEl.querySelector('#anonGrvForm').onsubmit = async e => {
    e.preventDefault();
    const btn = targetEl.querySelector('#anonGrvSubmitBtn');
    const receipt = targetEl.querySelector('#anonGrvReceipt');
    btn.disabled = true;
    try {
      const res = await fetch('/api/grievances/submit', { method: 'POST', body: new FormData(e.target) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Submission failed');
      e.target.reset();
      receipt.innerHTML = `
        <div class="alert alert-success border-success">
          <h6 class="fw-bold mb-1"><i class="bi bi-check-circle-fill me-1"></i>Report Submitted Anonymously</h6>
          <p class="small mb-2">${SCMS.esc(data.message)}</p>
          <div class="bg-white text-dark border rounded p-3 d-flex flex-wrap gap-4 align-items-center">
            <div><div class="small text-muted">Ticket Tracking Code</div><div class="fs-5 fw-bold font-monospace text-primary">${SCMS.esc(data.ticket_code)}</div></div>
            <div><div class="small text-muted">6-Digit Tracking PIN</div><div class="fs-5 fw-bold font-monospace text-danger">${SCMS.esc(data.tracking_pin)}</div></div>
            <div><span class="badge bg-danger">${SCMS.esc(data.severity.toUpperCase())}</span><br/><span class="small text-muted">${SCMS.esc(data.category)}</span></div>
          </div>
          <div class="small text-danger fw-semibold mt-2"><i class="bi bi-exclamation-triangle me-1"></i>Save both values now! Because your report is anonymous, we cannot recover lost codes or PINs.</div>
        </div>
      `;
      SCMS.toast('Anonymous report submitted securely!', 'success');
    } catch (err) {
      receipt.innerHTML = `<div class="alert alert-danger small">${SCMS.esc(err.message)}</div>`;
      SCMS.toast(err.message, 'danger');
    } finally {
      btn.disabled = false;
    }
  };

  targetEl.querySelector('#grvTrackForm').onsubmit = async e => {
    e.preventDefault();
    const box = targetEl.querySelector('#grvTrackResult');
    const obj = SCMS.formToObj(e.target);
    try {
      const res = await fetch('/api/grievances/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(obj)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ticket not found');
      const t = data.ticket;
      box.innerHTML = `
        <div class="border rounded p-3">
          <div class="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-2">
            <div>
              <div class="fw-bold text-primary font-monospace">${SCMS.esc(t.ticket_code)}</div>
              <div class="fw-semibold">${SCMS.esc(t.title)}</div>
              <div class="small text-muted">${SCMS.esc(t.category)} &bull; ${SCMS.esc(t.location || '-')} &bull; Incident: ${SCMS.esc(t.incident_date || '-')}</div>
            </div>
            <div class="text-end">${SCMS.statusBadge(t.status)}<br/><span class="badge bg-danger-subtle text-danger mt-1">${SCMS.esc(t.severity.toUpperCase())}</span></div>
          </div>
          ${t.public_response ? `<div class="alert alert-info small py-2 mb-2"><strong>Latest Committee Response:</strong> ${SCMS.esc(t.public_response)}</div>` : ''}
          <div class="small fw-semibold mb-1">Status Timeline</div>
          <ul class="list-unstyled small mb-0">
            ${data.updates.map(u => `
              <li class="border-start border-2 border-primary ps-2 mb-2">
                <strong>${SCMS.esc(u.new_status)}</strong> <span class="text-muted">(${SCMS.formatDateTime(u.created_at)})</span>
                <div>${SCMS.esc(u.public_message || '')}</div>
              </li>
            `).join('')}
          </ul>
        </div>
      `;
    } catch (err) {
      box.innerHTML = `<div class="alert alert-danger small">${SCMS.esc(err.message)}</div>`;
    }
  };
};

// Public modal accessible right from the Login screen
SCMS.openAnonymousGrievanceModal = function () {
  SCMS.openModal({
    title: '<i class="bi bi-shield-exclamation text-danger me-2"></i>Anonymous Grievance &amp; Anti-Ragging Box',
    size: 'modal-lg',
    body: '<div id="loginGrvMount"></div>',
    footer: '<button class="btn btn-secondary" data-bs-dismiss="modal">Close</button>'
  });
  SCMS.renderAnonymousGrievanceForms(document.getElementById('loginGrvMount'), { isModal: true });
};

// In-App Page (#grievances)
SCMS.registerPage('grievances', async (container, actions) => {
  const isCommittee = SCMS.hasRole('super_admin', 'principal', 'anti_ragging_committee');

  if (!isCommittee) {
    container.innerHTML = `<div class="erp-card" id="grvNonCommitteeMount"></div>`;
    SCMS.renderAnonymousGrievanceForms(document.getElementById('grvNonCommitteeMount'));
    return;
  }

  // Strictly Principal / Super Admin / Anti-Ragging Committee view
  const data = await SCMS.api('/api/grievances');
  const a = data.analytics;

  actions.innerHTML = `
    <span class="badge bg-danger-subtle text-danger px-3 py-2"><i class="bi bi-shield-lock me-1"></i>Restricted Committee Access Only</span>
  `;

  container.innerHTML = `
    <div class="row g-2 mb-3">
      <div class="col-6 col-md-3"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Total Reports</div><div class="kpi-value fs-4">${a.total}</div></div><div class="kpi-icon icon-navy"><i class="bi bi-shield-exclamation"></i></div></div></div>
      <div class="col-6 col-md-3"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Open / Active</div><div class="kpi-value fs-4 text-warning">${a.open}</div></div><div class="kpi-icon icon-warning"><i class="bi bi-hourglass-split"></i></div></div></div>
      <div class="col-6 col-md-3"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Critical Open</div><div class="kpi-value fs-4 text-danger">${a.critical}</div></div><div class="kpi-icon icon-danger"><i class="bi bi-exclamation-octagon"></i></div></div></div>
      <div class="col-6 col-md-3"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Anti-Ragging</div><div class="kpi-value fs-4">${a.anti_ragging}</div></div><div class="kpi-icon icon-teal"><i class="bi bi-shield-check"></i></div></div></div>
    </div>

    <ul class="nav nav-tabs mb-3">
      <li class="nav-item"><button class="nav-link active" data-bs-toggle="tab" data-bs-target="#grvInboxTab"><i class="bi bi-inbox me-1"></i>Confidential Inbox (${data.grievances.length})</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#grvPublicTab"><i class="bi bi-plus-circle me-1"></i>Submit / Track Anonymously</button></li>
    </ul>

    <div class="tab-content">
      <div class="tab-pane fade show active" id="grvInboxTab">
        <div class="erp-card">
          <div class="row g-2 mb-3">
            <div class="col-md-4"><input id="grvSearch" class="form-control form-control-sm" placeholder="Search ticket code, title, description..." /></div>
            <div class="col-md-3"><select id="grvFilterCat" class="form-select form-select-sm"><option value="">All Categories</option><option>Anti-Ragging</option><option>Harassment</option><option>Discrimination</option><option>Campus Safety</option><option>Academic Grievance</option><option>Hostel / Mess Grievance</option><option>Administrative / Whistleblower</option></select></div>
            <div class="col-md-3"><select id="grvFilterStatus" class="form-select form-select-sm"><option value="">All Statuses</option><option>Submitted</option><option>Under Review</option><option>Investigating</option><option>Action Taken</option><option>Resolved</option><option>Closed</option></select></div>
            <div class="col-md-2"><button id="grvFilterBtn" class="btn btn-sm btn-navy w-100">Filter</button></div>
          </div>
          <div class="table-responsive"><table class="table table-hover align-middle mb-0">
            <thead><tr><th>Ticket Code</th><th>Category &amp; Severity</th><th>Title &amp; Location</th><th>Assigned To</th><th>Status</th><th>Submitted</th><th class="text-end">Action</th></tr></thead>
            <tbody id="grvInboxBody"></tbody>
          </table></div>
        </div>
      </div>

      <div class="tab-pane fade" id="grvPublicTab">
        <div class="erp-card" id="grvCommitteeSubmitMount"></div>
      </div>
    </div>
  `;

  SCMS.renderAnonymousGrievanceForms(document.getElementById('grvCommitteeSubmitMount'));

  function renderInbox(rows) {
    document.getElementById('grvInboxBody').innerHTML = rows.length ? rows.map(g => `
      <tr>
        <td class="font-monospace fw-bold text-primary">${SCMS.esc(g.ticket_code)}${g.has_evidence ? ' <i class="bi bi-paperclip text-secondary" title="Evidence attached"></i>' : ''}</td>
        <td><div class="small fw-semibold">${SCMS.esc(g.category)}</div><span class="badge ${g.severity === 'critical' ? 'bg-danger' : g.severity === 'high' ? 'bg-warning text-dark' : 'bg-secondary'}">${SCMS.esc(g.severity.toUpperCase())}</span></td>
        <td><div class="fw-semibold">${SCMS.esc(g.title)}</div><div class="small text-muted">${SCMS.esc(g.location || '-')}</div></td>
        <td class="small">${SCMS.esc(g.assigned_to_name || 'Unassigned')}</td>
        <td>${SCMS.statusBadge(g.status)}</td>
        <td class="small">${SCMS.formatDateTime(g.created_at)}</td>
        <td class="text-end"><button class="btn btn-sm btn-outline-primary" onclick="SCMS.openGrievanceReview(${g.id})">Review</button></td>
      </tr>
    `).join('') : '<tr><td colspan="7" class="text-center text-muted py-4">No confidential reports match the filters.</td></tr>';
  }
  renderInbox(data.grievances);

  document.getElementById('grvFilterBtn').onclick = async () => {
    const qs = new URLSearchParams({
      search: document.getElementById('grvSearch').value.trim(),
      category: document.getElementById('grvFilterCat').value,
      status: document.getElementById('grvFilterStatus').value
    }).toString();
    renderInbox((await SCMS.api(`/api/grievances?${qs}`)).grievances);
  };

  SCMS.openGrievanceReview = async (id) => {
    const d = await SCMS.api(`/api/grievances/${id}`);
    const g = d.grievance;
    const memberOpts = data.committee_members.map(m => `<option value="${m.id}" ${m.id === g.assigned_to_user_id ? 'selected' : ''}>${SCMS.esc(m.full_name)}</option>`).join('');
    SCMS.openModal({
      title: `Confidential Case — ${SCMS.esc(g.ticket_code)}`,
      body: `
        <div class="d-flex flex-wrap gap-2 mb-2">
          <span class="badge bg-dark">ANONYMOUS SUBMITTER</span>
          <span class="badge ${g.severity === 'critical' ? 'bg-danger' : 'bg-warning text-dark'}">${SCMS.esc(g.severity.toUpperCase())}</span>
          <span class="badge bg-info-subtle text-info">${SCMS.esc(g.category)}</span>
          ${SCMS.statusBadge(g.status)}
        </div>
        <h6 class="fw-bold mb-1">${SCMS.esc(g.title)}</h6>
        <p class="small mb-2">${SCMS.esc(g.description)}</p>
        <div class="small text-muted mb-2">
          <strong>Incident Date:</strong> ${SCMS.esc(g.incident_date || '-')} &bull;
          <strong>Location:</strong> ${SCMS.esc(g.location || '-')}
          ${g.involved_details ? `<br/><strong>Involved / Witnesses:</strong> ${SCMS.esc(g.involved_details)}` : ''}
        </div>
        ${g.has_evidence ? `<div class="mb-3"><a href="/api/grievances/${g.id}/evidence" target="_blank" class="btn btn-sm btn-outline-danger"><i class="bi bi-paperclip me-1"></i>Open Confidential Evidence</a></div>` : ''}

        <form id="grvReviewForm" class="row g-2 border-top pt-3 mb-3">
          <div class="col-md-6"><label class="form-label small fw-semibold">Case Status</label><select name="status" class="form-select form-select-sm">${['Submitted','Under Review','Investigating','Action Taken','Resolved','Closed'].map(s => `<option ${s === g.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
          <div class="col-md-6"><label class="form-label small fw-semibold">Assign Committee Member</label><select name="assigned_to_user_id" class="form-select form-select-sm"><option value="">-- Unassigned --</option>${memberOpts}</select></div>
          <div class="col-12"><label class="form-label small fw-semibold">Public Response (visible to anonymous reporter via Ticket Code + PIN)</label><textarea name="public_response" class="form-control form-control-sm" rows="2">${SCMS.esc(g.public_response || '')}</textarea></div>
          <div class="col-12"><label class="form-label small fw-semibold">Internal Committee Notes (STRICTLY CONFIDENTIAL — hidden from reporter)</label><textarea name="committee_notes" class="form-control form-control-sm" rows="2">${SCMS.esc(g.committee_notes || '')}</textarea></div>
          <div class="col-12"><button type="submit" class="btn btn-sm btn-primary"><i class="bi bi-save me-1"></i>Update Case</button></div>
        </form>

        <h6 class="fw-bold border-bottom pb-1">Committee Action History</h6>
        <ul class="list-unstyled small mb-0">
          ${d.updates.map(u => `
            <li class="border-start border-2 border-danger ps-2 mb-2">
              <strong>${SCMS.esc(u.new_status)}</strong> by ${SCMS.esc(u.updated_by_name || 'Anonymous Portal')} <span class="text-muted">(${SCMS.formatDateTime(u.created_at)})</span>
              ${u.internal_note ? `<div class="text-muted"><em>Internal:</em> ${SCMS.esc(u.internal_note)}</div>` : ''}
              ${u.public_message ? `<div class="text-primary"><em>Public:</em> ${SCMS.esc(u.public_message)}</div>` : ''}
            </li>
          `).join('')}
        </ul>
      `
    });
    document.getElementById('grvReviewForm').onsubmit = async e => {
      e.preventDefault();
      try {
        const res = await SCMS.api(`/api/grievances/${id}`, { method: 'PATCH', body: SCMS.formToObj(e.target) });
        SCMS.toast(res.message, 'success');
        SCMS.closeModal();
        SCMS.navigate('grievances');
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };
});
