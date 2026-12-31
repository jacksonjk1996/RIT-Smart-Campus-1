// Bonafide, Conduct, Course Completion, TC & On-Duty (OD) Certificate Automation
SCMS.registerPage('certificates', async (container, actions) => {
  const isStudent = SCMS.hasRole('student');
  const isHod = SCMS.hasRole('hod', 'super_admin');
  const isPrincipal = SCMS.hasRole('principal', 'super_admin');

  const data = await SCMS.api('/api/certificates');
  const a = data.analytics || {};

  actions.innerHTML = isStudent
    ? `<button class="btn btn-sm btn-primary" id="newCertReqBtn"><i class="bi bi-plus-lg me-1"></i>Request Certificate / OD</button>`
    : '';

  function stageBadge(label, state) {
    if (state === 'approved') return `<span class="badge bg-success-subtle text-success">${label}: Approved</span>`;
    if (state === 'rejected') return `<span class="badge bg-danger-subtle text-danger">${label}: Rejected</span>`;
    if (state === 'pending') return `<span class="badge bg-warning-subtle text-warning-emphasis">${label}: Pending</span>`;
    return `<span class="badge bg-secondary-subtle text-secondary">${label}: Waiting</span>`;
  }

  container.innerHTML = `
    <div class="row g-2 mb-3">
      <div class="col-6 col-md"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Total</div><div class="kpi-value fs-4">${a.total || 0}</div></div><div class="kpi-icon icon-navy"><i class="bi bi-award"></i></div></div></div>
      <div class="col-6 col-md"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Pending HOD</div><div class="kpi-value fs-4 text-warning">${a.pending_hod || 0}</div></div><div class="kpi-icon icon-warning"><i class="bi bi-hourglass-split"></i></div></div></div>
      <div class="col-6 col-md"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Pending Principal</div><div class="kpi-value fs-4 text-primary">${a.pending_principal || 0}</div></div><div class="kpi-icon icon-royal"><i class="bi bi-person-check"></i></div></div></div>
      <div class="col-6 col-md"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Approved</div><div class="kpi-value fs-4 text-success">${a.approved || 0}</div></div><div class="kpi-icon icon-success"><i class="bi bi-patch-check"></i></div></div></div>
      <div class="col-6 col-md"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">OD Sessions Marked</div><div class="kpi-value fs-4 text-teal">${a.od_sessions_marked || 0}</div></div><div class="kpi-icon icon-teal"><i class="bi bi-calendar-check"></i></div></div></div>
    </div>

    <ul class="nav nav-tabs mb-3">
      <li class="nav-item"><button class="nav-link active" data-bs-toggle="tab" data-bs-target="#certListTab"><i class="bi bi-list-ul me-1"></i>${isStudent ? 'My Requests' : 'Certificate & OD Queue'} (${data.requests.length})</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#certVerifyTab"><i class="bi bi-qr-code-scan me-1"></i>Verify Certificate (QR / Code)</button></li>
    </ul>

    <div class="tab-content">
      <div class="tab-pane fade show active" id="certListTab">
        <div class="erp-card">
          <div class="alert alert-info py-2 small mb-3">
            <i class="bi bi-info-circle me-1"></i>
            <strong>Two-Stage Approval Required:</strong> Every request goes <strong>Student → HOD Approval → Principal Approval</strong>.
            PDF certificates unlock for download <strong>only after both approvals</strong>. Approved <strong>On-Duty (OD)</strong> requests automatically mark <code>OD</code> in Attendance Management.
          </div>

          <div class="row g-2 mb-3">
            <div class="col-md-4"><input id="certSearch" class="form-control form-control-sm" placeholder="Search request code, student, cert code..." /></div>
            <div class="col-md-3">
              <select id="certFilterType" class="form-select form-select-sm">
                <option value="">All Types</option>
                <option>Bonafide Certificate</option>
                <option>Conduct Certificate</option>
                <option>Course Completion Certificate</option>
                <option>Transfer Certificate</option>
                <option>On-Duty (OD)</option>
              </select>
            </div>
            <div class="col-md-3">
              <select id="certFilterStatus" class="form-select form-select-sm">
                <option value="">All Statuses</option>
                <option>Pending HOD</option>
                <option>Pending Principal</option>
                <option>Approved</option>
                <option>Rejected</option>
              </select>
            </div>
            <div class="col-md-2"><button id="certFilterBtn" class="btn btn-sm btn-navy w-100">Filter</button></div>
          </div>

          <div class="table-responsive"><table class="table table-hover align-middle mb-0">
            <thead>
              <tr>
                <th>Ref / Cert No</th>
                ${isStudent ? '' : '<th>Student</th>'}
                <th>Type &amp; Purpose</th>
                <th>Approval Chain</th>
                <th>Status</th>
                <th class="text-end">Actions</th>
              </tr>
            </thead>
            <tbody id="certTableBody"></tbody>
          </table></div>
        </div>
      </div>

      <div class="tab-pane fade" id="certVerifyTab">
        <div class="erp-card">
          <h6 class="fw-bold mb-2"><i class="bi bi-shield-check text-teal me-1"></i>Server-Side Certificate Authenticity Verification</h6>
          <p class="small text-muted">Enter the Certificate Verification Code (e.g. <code>CERT-RIT-2026-001</code>) or paste the scanned QR code payload from any issued PDF certificate.</p>
          <form id="verifyCertForm" class="d-flex gap-2 mb-3">
            <input name="code" class="form-control" placeholder="CERT-XXXX-XXXX or scanned QR JSON..." required />
            <button class="btn btn-teal text-nowrap" type="submit"><i class="bi bi-check2-circle me-1"></i>Verify</button>
          </form>
          <div id="verifyCertResult"></div>
        </div>
      </div>
    </div>
  `;

  function renderRows(rows) {
    const colSpan = isStudent ? 5 : 6;
    document.getElementById('certTableBody').innerHTML = rows.length ? rows.map(r => `
      <tr>
        <td>
          <div class="font-monospace fw-bold text-primary small">${SCMS.esc(r.request_code)}</div>
          ${r.certificate_code ? `<div class="font-monospace small text-success"><i class="bi bi-patch-check-fill me-1"></i>${SCMS.esc(r.certificate_code)}</div>` : ''}
        </td>
        ${isStudent ? '' : `
          <td>
            <div class="fw-semibold">${SCMS.esc(r.student_name)}</div>
            <div class="small text-muted">${SCMS.esc(r.register_number)} &bull; ${SCMS.esc(r.dept_code)} Y${r.year}</div>
          </td>
        `}
        <td>
          <div class="fw-semibold small">${SCMS.esc(r.request_type)}</div>
          <div class="small text-muted">${SCMS.esc(r.purpose)}</div>
          ${r.request_type === 'On-Duty (OD)' ? `<div class="small text-teal fw-semibold"><i class="bi bi-calendar-range me-1"></i>${SCMS.esc(r.od_from_date)} to ${SCMS.esc(r.od_to_date)}${r.status === 'Approved' ? ` &bull; <span class="badge bg-success-subtle text-success">${r.od_applied_count} session(s) marked OD</span>` : ''}</div>` : ''}
          ${r.has_proof ? `<a href="/api/certificates/${r.id}/proof" target="_blank" class="small text-decoration-none"><i class="bi bi-paperclip"></i> View Proof</a>` : ''}
        </td>
        <td>
          <div class="d-flex flex-column gap-1">
            ${stageBadge('HOD', r.hod_status)}
            ${stageBadge('Principal', r.principal_status)}
          </div>
          ${r.hod_remarks ? `<div class="text-muted" style="font-size:10.5px">HOD: ${SCMS.esc(r.hod_remarks)}</div>` : ''}
          ${r.principal_remarks ? `<div class="text-muted" style="font-size:10.5px">Prin: ${SCMS.esc(r.principal_remarks)}</div>` : ''}
        </td>
        <td>${SCMS.statusBadge(r.status)}</td>
        <td class="text-end text-nowrap">
          ${r.status === 'Approved'
            ? `<a href="/api/certificates/${r.id}/pdf" class="btn btn-sm btn-success"><i class="bi bi-file-pdf me-1"></i>Download PDF</a>`
            : (isStudent ? `<button class="btn btn-sm btn-outline-secondary" disabled title="Locked until both HOD & Principal approve"><i class="bi bi-lock me-1"></i>PDF Locked</button>` : '')}
          ${isHod && r.status === 'Pending HOD' ? `
            <button class="btn btn-sm btn-teal" onclick="SCMS.reviewCert(${r.id}, 'hod', 'approve', '${SCMS.esc(r.request_code)}')">HOD Approve</button>
            <button class="btn btn-sm btn-outline-danger" onclick="SCMS.reviewCert(${r.id}, 'hod', 'reject', '${SCMS.esc(r.request_code)}')">Reject</button>
          ` : ''}
          ${isPrincipal && r.status === 'Pending Principal' ? `
            <button class="btn btn-sm btn-primary" onclick="SCMS.reviewCert(${r.id}, 'principal', 'approve', '${SCMS.esc(r.request_code)}')">Principal Approve</button>
            <button class="btn btn-sm btn-outline-danger" onclick="SCMS.reviewCert(${r.id}, 'principal', 'reject', '${SCMS.esc(r.request_code)}')">Reject</button>
          ` : ''}
        </td>
      </tr>
    `).join('') : `<tr><td colspan="${colSpan}" class="text-center text-muted py-4">No certificate or OD requests found.</td></tr>`;
  }
  renderRows(data.requests);

  document.getElementById('certFilterBtn').onclick = async () => {
    const qs = new URLSearchParams({
      search: document.getElementById('certSearch').value.trim(),
      request_type: document.getElementById('certFilterType').value,
      status: document.getElementById('certFilterStatus').value
    }).toString();
    renderRows((await SCMS.api(`/api/certificates?${qs}`)).requests);
  };

  SCMS.reviewCert = (id, stage, action, reqCode) => {
    const label = stage === 'hod' ? 'HOD' : 'Principal';
    SCMS.openModal({
      title: `${label} ${action === 'approve' ? 'Approval' : 'Rejection'} — ${reqCode}`,
      size: 'modal-md',
      body: `
        <p class="small mb-2">${action === 'approve'
          ? (stage === 'hod'
            ? 'Approving will forward this request to the Principal for final approval.'
            : 'Final Principal approval will issue the QR-verifiable PDF certificate and auto-mark OD in Attendance Management (for OD requests).')
          : 'Rejecting will close this request and notify the student.'}</p>
        <form id="certRevForm">
          <label class="form-label small fw-semibold">Remarks ${action === 'reject' ? '(Recommended)' : '(Optional)'}</label>
          <textarea name="remarks" class="form-control form-control-sm" rows="2" placeholder="Enter approval or rejection note..."></textarea>
        </form>
      `,
      footer: `<button class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
               <button class="btn ${action === 'approve' ? 'btn-success' : 'btn-danger'}" id="confirmCertRevBtn">Confirm ${action === 'approve' ? 'Approve' : 'Reject'}</button>`
    });
    document.getElementById('confirmCertRevBtn').onclick = async () => {
      try {
        const remarks = document.getElementById('certRevForm').remarks.value.trim();
        const endpoint = stage === 'hod' ? `/api/certificates/${id}/hod-review` : `/api/certificates/${id}/principal-review`;
        const res = await SCMS.api(endpoint, { method: 'POST', body: { action, remarks } });
        SCMS.toast(res.message, action === 'approve' ? 'success' : 'warning');
        SCMS.closeModal();
        SCMS.navigate('certificates');
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };

  document.getElementById('verifyCertForm').onsubmit = async e => {
    e.preventDefault();
    const box = document.getElementById('verifyCertResult');
    try {
      const r = await SCMS.api('/api/certificates/verify', { method: 'POST', body: { code: e.target.code.value.trim() } });
      const c = r.certificate;
      box.innerHTML = `
        <div class="alert alert-success mb-0">
          <h6 class="fw-bold mb-1"><i class="bi bi-patch-check-fill me-1"></i>AUTHENTIC &amp; VERIFIED CERTIFICATE</h6>
          <div class="small">
            <strong>${SCMS.esc(c.request_type)}</strong> &bull; Code: <code>${SCMS.esc(c.certificate_code)}</code><br/>
            <strong>Student:</strong> ${SCMS.esc(c.student_name)} (${SCMS.esc(c.register_number)}) &bull; ${SCMS.esc(c.department)}<br/>
            <strong>Purpose:</strong> ${SCMS.esc(c.purpose)}
            ${c.od_from_date ? `<br/><strong>OD Period:</strong> ${SCMS.esc(c.od_from_date)} to ${SCMS.esc(c.od_to_date)}` : ''}<br/>
            <strong>HOD Approved:</strong> ${SCMS.esc(c.hod_name || '-')} (${SCMS.formatDateTime(c.hod_reviewed_at)})<br/>
            <strong>Principal Approved:</strong> ${SCMS.esc(c.principal_name || '-')} (${SCMS.formatDateTime(c.principal_reviewed_at)})
          </div>
        </div>
      `;
    } catch (err) {
      box.innerHTML = `<div class="alert alert-danger mb-0"><i class="bi bi-x-octagon-fill me-1"></i>${SCMS.esc(err.message)}</div>`;
    }
  };

  if (isStudent) {
    document.getElementById('newCertReqBtn').onclick = () => {
      const today = new Date().toISOString().slice(0, 10);
      SCMS.openModal({
        title: 'Request Certificate or On-Duty (OD)',
        size: 'modal-md',
        body: `<form id="newCertForm" class="row g-2">
          <div class="col-12">
            <label class="form-label small fw-semibold">Request Type *</label>
            <select name="request_type" id="certTypeSel" class="form-select form-select-sm" required>
              <option value="Bonafide Certificate">Bonafide Certificate</option>
              <option value="Conduct Certificate">Conduct Certificate</option>
              <option value="On-Duty (OD)">On-Duty (OD) Certificate &amp; Attendance</option>
              <option value="Course Completion Certificate">Course Completion Certificate</option>
              <option value="Transfer Certificate">Transfer Certificate</option>
            </select>
          </div>
          <div id="odFieldsWrap" class="col-12 row g-2 m-0 p-0 d-none">
            <div class="col-md-6"><label class="form-label small fw-semibold">OD From Date *</label><input type="date" name="od_from_date" id="odFrom" class="form-control form-control-sm" value="${today}" /></div>
            <div class="col-md-6"><label class="form-label small fw-semibold">OD To Date *</label><input type="date" name="od_to_date" id="odTo" class="form-control form-control-sm" value="${today}" /></div>
            <div class="col-12"><label class="form-label small fw-semibold">Event / Organization</label><input name="event_or_org" class="form-control form-control-sm" placeholder="e.g. Smart India Hackathon / Symposium" /></div>
          </div>
          <div class="col-12"><label class="form-label small fw-semibold">Purpose / Reason *</label><textarea name="purpose" class="form-control form-control-sm" rows="3" placeholder="e.g. Passport application / Education loan / Inter-college hackathon..." required minlength="5"></textarea></div>
          <div class="col-12"><label class="form-label small fw-semibold">Supporting Proof (Image/PDF, recommended for OD)</label><input type="file" name="proof" accept=".jpg,.jpeg,.png,.webp,.pdf" class="form-control form-control-sm" /></div>
        </form>`,
        footer: '<button class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button><button class="btn btn-primary" id="submitCertReqBtn">Submit Request</button>'
      });

      const typeSel = document.getElementById('certTypeSel');
      const odWrap = document.getElementById('odFieldsWrap');
      typeSel.onchange = () => {
        const isOd = typeSel.value === 'On-Duty (OD)';
        odWrap.classList.toggle('d-none', !isOd);
        document.getElementById('odFrom').required = isOd;
        document.getElementById('odTo').required = isOd;
      };

      document.getElementById('submitCertReqBtn').onclick = async () => {
        const f = document.getElementById('newCertForm');
        if (!f.reportValidity()) return;
        try {
          const res = await SCMS.api('/api/certificates', { method: 'POST', body: new FormData(f) });
          SCMS.toast(res.message, 'success');
          SCMS.closeModal();
          SCMS.navigate('certificates');
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };
  }
});
