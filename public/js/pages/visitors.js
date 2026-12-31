SCMS.registerPage('visitors', async (container, actions) => {
  const data = await SCMS.api('/api/visitors');
  const s = data.stats;

  actions.innerHTML = `<button class="btn btn-sm btn-primary" id="addVisitorBtn"><i class="bi bi-person-plus me-1"></i>Register Visitor</button>`;

  container.innerHTML = `
    <div class="row g-2 mb-3">
      <div class="col-md-4"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Expected / Today</div><div class="kpi-value fs-4">${s.total_today}</div></div><div class="kpi-icon icon-navy"><i class="bi bi-calendar-day"></i></div></div></div>
      <div class="col-md-4"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Currently Inside</div><div class="kpi-value fs-4">${s.currently_inside}</div></div><div class="kpi-icon icon-success"><i class="bi bi-person-check"></i></div></div></div>
      <div class="col-md-4"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Pending Approval</div><div class="kpi-value fs-4">${s.pending_approval}</div></div><div class="kpi-icon icon-warning"><i class="bi bi-hourglass-split"></i></div></div></div>
    </div>

    <div class="erp-card mb-3">
      <form id="verifyPassForm" class="d-flex gap-2">
        <input name="code" class="form-control form-control-sm" placeholder="Verify Visitor Pass Code (e.g. VIS-2026-001) or QR JSON..." required />
        <button class="btn btn-sm btn-teal text-nowrap" type="submit"><i class="bi bi-qr-code-scan me-1"></i>Verify Pass</button>
      </form>
      <div id="verifyPassRes" class="mt-2"></div>
    </div>

    <div class="erp-card">
      <div class="table-responsive"><table class="table table-sm table-hover align-middle mb-0">
        <thead><tr><th>Pass Code</th><th>Visitor</th><th>Purpose &amp; Host</th><th>Entry</th><th>Exit</th><th>Status</th><th class="text-end">Actions</th></tr></thead>
        <tbody>${data.visitors.map(v => `
          <tr>
            <td class="fw-bold text-primary">${SCMS.esc(v.pass_code)}</td>
            <td><strong>${SCMS.esc(v.visitor_name)}</strong><div class="small text-muted">${SCMS.esc(v.phone)} &bull; ${SCMS.esc(v.organization || 'Guest')}</div></td>
            <td class="small">${SCMS.esc(v.purpose)}<div class="text-muted">Host: ${SCMS.esc(v.host_name || '-')}</div></td>
            <td class="small">${v.entry_time ? SCMS.formatDateTime(v.entry_time) : '-'}</td>
            <td class="small">${v.exit_time ? SCMS.formatDateTime(v.exit_time) : '-'}</td>
            <td>${SCMS.statusBadge(v.status)}</td>
            <td class="text-end text-nowrap">
              ${v.status === 'pending' ? `<button class="btn btn-sm btn-success py-0" onclick="SCMS.visAct(${v.id}, 'approve')">Approve</button><button class="btn btn-sm btn-danger py-0" onclick="SCMS.visAct(${v.id}, 'reject')">Reject</button>` : ''}
              ${v.status === 'approved' ? `<button class="btn btn-sm btn-primary py-0" onclick="SCMS.visAct(${v.id}, 'check_in')">Check In</button>` : ''}
              ${v.status === 'checked_in' ? `<button class="btn btn-sm btn-warning py-0" onclick="SCMS.visAct(${v.id}, 'check_out')">Check Out</button>` : ''}
            </td>
          </tr>
        `).join('') || '<tr><td colspan="7" class="text-center text-muted py-3">No visitor records.</td></tr>'}</tbody>
      </table></div>
    </div>
  `;

  SCMS.visAct = async (id, action) => {
    await SCMS.api(`/api/visitors/${id}/action`, { method: 'PATCH', body: { action } });
    SCMS.toast(`Visitor ${action.replace('_', ' ')} done.`, 'success');
    SCMS.navigate('visitors');
  };

  document.getElementById('verifyPassForm').onsubmit = async e => {
    e.preventDefault();
    try {
      const r = await SCMS.api('/api/visitors/verify-pass', { method: 'POST', body: { code: e.target.code.value.trim() } });
      document.getElementById('verifyPassRes').innerHTML = `<div class="alert alert-success small py-2 mb-0"><strong>Valid Pass:</strong> ${SCMS.esc(r.visitor.visitor_name)} (${SCMS.esc(r.visitor.pass_code)}) — Status: ${SCMS.esc(r.visitor.status)} — Host: ${SCMS.esc(r.visitor.host_name || '-')}</div>`;
    } catch (err) {
      document.getElementById('verifyPassRes').innerHTML = `<div class="alert alert-danger small py-2 mb-0">${SCMS.esc(err.message)}</div>`;
    }
  };

  document.getElementById('addVisitorBtn').onclick = () => {
    SCMS.openModal({
      title: 'Register Visitor & Issue QR Pass',
      size: 'modal-md',
      body: `<form id="visForm" class="row g-2">
        <div class="col-6"><label class="form-label small fw-semibold">Visitor Name *</label><input name="visitor_name" class="form-control form-control-sm" required /></div>
        <div class="col-6"><label class="form-label small fw-semibold">Phone *</label><input name="phone" class="form-control form-control-sm" required /></div>
        <div class="col-6"><label class="form-label small fw-semibold">Organization</label><input name="organization" class="form-control form-control-sm" /></div>
        <div class="col-6"><label class="form-label small fw-semibold">Vehicle No</label><input name="vehicle_no" class="form-control form-control-sm" /></div>
        <div class="col-6"><label class="form-label small fw-semibold">Host Faculty</label><select name="host_faculty_id" class="form-select form-select-sm"><option value="">-- Select --</option>${SCMS.facultyOptions()}</select></div>
        <div class="col-6"><label class="form-label small fw-semibold">Department</label><select name="department_id" class="form-select form-select-sm"><option value="">General</option>${SCMS.deptOptions()}</select></div>
        <div class="col-12"><label class="form-label small fw-semibold">Purpose of Visit *</label><input name="purpose" class="form-control form-control-sm" required /></div>
      </form>`,
      footer: '<button class="btn btn-primary" id="saveVisBtn">Issue Pass</button>'
    });
    document.getElementById('saveVisBtn').onclick = async () => {
      try {
        const res = await SCMS.api('/api/visitors', { method: 'POST', body: SCMS.formToObj(document.getElementById('visForm')) });
        SCMS.openModal({
          title: `Visitor QR Pass — ${SCMS.esc(res.pass_code)}`,
          size: 'modal-sm',
          body: `<div class="text-center"><img src="${res.qr_data_url}" class="img-fluid border rounded p-2" /><div class="fw-bold mt-2">${SCMS.esc(res.pass_code)}</div><div class="small text-muted">Present this pass at the campus gate.</div></div>`
        });
        SCMS.navigate('visitors');
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };
});
