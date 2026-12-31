SCMS.registerPage('digital_id', async (container, actions) => {
  const canVerify = SCMS.hasRole('super_admin', 'principal', 'hod', 'security', 'exam_admin', 'faculty');
  const canManage = SCMS.hasRole('super_admin', 'principal', 'hod', 'security');
  const myData = await SCMS.api('/api/digital-id/me');
  const c = myData.card;
  const initials = (c.full_name || 'U').split(' ').map(s => s[0]).slice(0, 2).join('').toUpperCase();

  actions.innerHTML = `
    <div class="d-flex gap-2 no-print">
      <button class="btn btn-sm btn-outline-secondary" onclick="window.print()"><i class="bi bi-printer me-1"></i>Print ID</button>
      <a href="/api/digital-id/me/pdf" class="btn btn-sm btn-primary"><i class="bi bi-download me-1"></i>Download PDF</a>
    </div>
  `;

  let listHtml = '';
  if (canManage) {
    const all = await SCMS.api('/api/digital-id');
    listHtml = `
      <div class="erp-card mt-3 no-print">
        <div class="erp-card-header"><h5 class="erp-card-title"><i class="bi bi-card-list text-primary"></i>Campus Digital ID Registry</h5></div>
        <div class="table-responsive"><table class="table table-sm table-hover mb-0">
          <thead><tr><th>Card No</th><th>Name</th><th>Type</th><th>Dept</th><th>Public Verify Code</th><th>Valid Until</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>${all.cards.map(card => `
            <tr>
              <td class="fw-bold">${SCMS.esc(card.card_number)}</td>
              <td>${SCMS.esc(card.full_name)}</td>
              <td>${SCMS.esc(card.id_type)}</td>
              <td>${SCMS.esc(card.dept_code || 'ADMIN')}</td>
              <td><code>${SCMS.esc(card.public_code)}</code></td>
              <td class="small">${SCMS.esc(card.valid_until)}</td>
              <td>${card.is_active ? '<span class="badge bg-success-subtle text-success">Active</span>' : '<span class="badge bg-danger-subtle text-danger">Deactivated</span>'}</td>
              <td>${SCMS.hasRole('super_admin','principal','hod') ? `<button class="btn btn-sm btn-outline-${card.is_active ? 'danger' : 'success'} py-0" onclick="SCMS.toggleIdStatus(${card.id}, ${card.is_active ? 0 : 1})">${card.is_active ? 'Deactivate' : 'Activate'}</button>` : '-'}</td>
            </tr>
          `).join('')}</tbody>
        </table></div>
      </div>
    `;
  }

  container.innerHTML = `
    <div class="row g-3 align-items-start">
      <div class="col-lg-5">
        <div class="id-card-preview">
          <div class="id-card-header">
            <div class="fw-bold" style="letter-spacing:0.06em">SMART CAMPUS ID CARD</div>
            <div class="small opacity-75">Rathinam Institute of Technology, Athipalayam, Coimbatore</div>
            <div class="badge bg-light text-dark mt-2">${SCMS.esc(c.id_type.toUpperCase())} PASS</div>
          </div>
          <div class="text-center px-3 pb-3">
            ${c.photo_url ? `<img src="${SCMS.esc(c.photo_url)}" class="id-card-avatar" alt="Photo" />` : `<div class="id-card-avatar">${SCMS.esc(initials)}</div>`}
            <h5 class="fw-bold mt-2 mb-0">${SCMS.esc(c.full_name)}</h5>
            <div class="text-primary fw-bold">${SCMS.esc(c.card_number)}</div>
            <div class="small text-muted">${SCMS.esc(c.department_name)} &bull; ${SCMS.esc(c.role_name)}</div>
            <div class="small text-muted mb-2">Academic Year: ${SCMS.esc(c.academic_year)}</div>
            <img src="${myData.qr_data_url}" alt="Verification QR" class="border rounded p-1 bg-white" style="width:150px;height:150px" />
            <div class="small text-muted mt-1">Verify Code: <code>${SCMS.esc(c.public_code)}</code></div>
            <div class="small text-muted">Valid Until: ${SCMS.esc(c.valid_until)}</div>
          </div>
          <div class="text-center py-2 fw-bold small ${c.is_active ? 'bg-success-subtle text-success' : 'bg-danger-subtle text-danger'}">
            ${c.is_active ? 'STATUS: ACTIVE & VERIFIED' : 'STATUS: DEACTIVATED'}
          </div>
        </div>
        <div class="text-center small text-muted mt-2 no-print"><i class="bi bi-shield-check me-1"></i>QR code exposes only your public verification code—no sensitive personal data.</div>
      </div>

      ${canVerify ? `
        <div class="col-lg-7 no-print">
          <div class="erp-card">
            <div class="erp-card-header"><h5 class="erp-card-title"><i class="bi bi-shield-check text-teal"></i>Server-Side Digital ID Verification</h5></div>
            <form id="verifyIdForm" class="d-flex gap-2 mb-3">
              <input name="code" class="form-control" placeholder="Enter Public Code (SCID-...), Register No, or scanned QR JSON..." required />
              <button class="btn btn-teal text-nowrap" type="submit"><i class="bi bi-check2-circle me-1"></i>Verify ID</button>
            </form>
            <div id="verifyIdResult"></div>
          </div>
        </div>
      ` : ''}
    </div>
    ${listHtml}
  `;

  SCMS.toggleIdStatus = async (id, active) => {
    await SCMS.api(`/api/digital-id/${id}/status`, { method: 'PATCH', body: { is_active: Boolean(active) } });
    SCMS.toast('ID card status updated.', 'success');
    SCMS.navigate('digital_id');
  };

  const vf = document.getElementById('verifyIdForm');
  if (vf) vf.onsubmit = async e => {
    e.preventDefault();
    const resBox = document.getElementById('verifyIdResult');
    try {
      const r = await SCMS.api('/api/digital-id/verify', { method: 'POST', body: { code: vf.code.value.trim() } });
      const h = r.holder;
      resBox.innerHTML = `<div class="alert ${r.valid ? 'alert-success' : 'alert-danger'} mb-0">
        <div class="fw-bold mb-1"><i class="bi ${r.valid ? 'bi-patch-check-fill' : 'bi-x-octagon-fill'} me-1"></i>${SCMS.esc(r.status)}</div>
        <div class="small"><strong>${SCMS.esc(h.full_name)}</strong> (${SCMS.esc(h.card_number)}) &bull; ${SCMS.esc(h.role_name)} &bull; ${SCMS.esc(h.department)} &bull; Valid until ${SCMS.esc(h.valid_until)}</div>
      </div>`;
    } catch (err) {
      resBox.innerHTML = `<div class="alert alert-danger mb-0">${SCMS.esc(err.message)}</div>`;
    }
  };
});
