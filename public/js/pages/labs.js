SCMS.registerPage('labs', async (container, actions) => {
  const canManage = SCMS.hasRole('super_admin', 'principal', 'hod', 'faculty');
  const data = await SCMS.api('/api/labs');
  const a = data.analytics;

  actions.innerHTML = canManage ? `
    <div class="d-flex gap-2">
      <button class="btn btn-sm btn-outline-primary" id="addEqBtn"><i class="bi bi-plus-circle me-1"></i>Add Equipment</button>
      <button class="btn btn-sm btn-primary" id="addLabBtn"><i class="bi bi-plus-lg me-1"></i>Register Lab</button>
    </div>` : '';

  container.innerHTML = `
    <div class="row g-2 mb-3">
      <div class="col-6 col-md-3"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Laboratories</div><div class="kpi-value fs-4">${a.total_labs}</div></div><div class="kpi-icon icon-navy"><i class="bi bi-cpu"></i></div></div></div>
      <div class="col-6 col-md-3"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Total Assets</div><div class="kpi-value fs-4">${a.total_assets}</div></div><div class="kpi-icon icon-royal"><i class="bi bi-box-seam"></i></div></div></div>
      <div class="col-6 col-md-3"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Available Units</div><div class="kpi-value fs-4">${a.available_assets}</div></div><div class="kpi-icon icon-success"><i class="bi bi-check2-square"></i></div></div></div>
      <div class="col-6 col-md-3"><div class="kpi-card py-2 px-3"><div><div class="kpi-label">Maint / Damaged</div><div class="kpi-value fs-4">${a.maintenance_or_damaged}</div></div><div class="kpi-icon icon-danger"><i class="bi bi-tools"></i></div></div></div>
    </div>

    <div class="erp-card">
      <div class="erp-card-header"><h5 class="erp-card-title"><i class="bi bi-cpu text-primary"></i>Registered Laboratories</h5></div>
      <div class="row g-2">
        ${data.labs.map(l => `
          <div class="col-md-6">
            <div class="border rounded p-3">
              <div class="d-flex justify-content-between"><strong>${SCMS.esc(l.lab_code)} — ${SCMS.esc(l.name)}</strong>${SCMS.statusBadge(l.status)}</div>
              <div class="small text-muted">${SCMS.esc(l.dept_code)} &bull; Room ${SCMS.esc(l.room_number || '-')} &bull; In-charge: ${SCMS.esc(l.incharge_name || '-')}</div>
              <div class="small mt-1">${l.equipment_types} equipment types (${l.total_units} total units) &bull; Capacity: ${l.capacity}</div>
            </div>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="erp-card">
      <div class="erp-card-header"><h5 class="erp-card-title"><i class="bi bi-list-check text-teal"></i>Equipment Inventory &amp; QR Codes</h5></div>
      <div class="table-responsive"><table class="table table-sm table-hover mb-0">
        <thead><tr><th>Asset Code</th><th>Equipment</th><th>Lab</th><th>Available / Total</th><th>Condition</th><th class="text-end">Actions</th></tr></thead>
        <tbody>${data.equipment.map(e => `
          <tr>
            <td class="fw-bold text-primary">${SCMS.esc(e.asset_code)}</td>
            <td><strong>${SCMS.esc(e.name)}</strong><div class="small text-muted">${SCMS.esc(e.category || '')}</div></td>
            <td class="small">${SCMS.esc(e.lab_code)}</td>
            <td><strong>${e.available_qty}</strong> / ${e.quantity}</td>
            <td>${SCMS.statusBadge(e.condition_status)}</td>
            <td class="text-end text-nowrap">
              <button class="btn btn-sm btn-outline-secondary py-0" onclick="SCMS.showEquipQr(${e.id})"><i class="bi bi-qr-code"></i></button>
              ${canManage ? `
                <button class="btn btn-sm btn-outline-primary py-0" onclick="SCMS.labTx(${e.id}, 'issue', '${SCMS.esc(e.name)}')">Issue</button>
                <button class="btn btn-sm btn-outline-warning py-0" onclick="SCMS.labTx(${e.id}, 'maintenance', '${SCMS.esc(e.name)}')">Maint</button>
              ` : ''}
            </td>
          </tr>
        `).join('')}</tbody>
      </table></div>
    </div>

    <div class="erp-card">
      <div class="erp-card-header"><h5 class="erp-card-title"><i class="bi bi-clock-history text-secondary"></i>Equipment Transaction &amp; Service History</h5></div>
      <div class="table-responsive"><table class="table table-sm mb-0">
        <thead><tr><th>Asset</th><th>Type</th><th>Qty</th><th>User</th><th>Date</th><th>Status</th><th></th></tr></thead>
        <tbody>${data.transactions.map(t => `
          <tr>
            <td><strong>${SCMS.esc(t.asset_code)}</strong> ${SCMS.esc(t.equipment_name)}</td>
            <td>${SCMS.statusBadge(t.transaction_type)}</td>
            <td>${t.quantity}</td>
            <td class="small">${SCMS.esc(t.user_name)}</td>
            <td class="small">${SCMS.formatDateTime(t.issued_at)}</td>
            <td>${SCMS.statusBadge(t.status)}</td>
            <td class="text-end">${canManage && t.transaction_type === 'issue' && t.status === 'active' ? `<button class="btn btn-sm btn-success py-0" onclick="SCMS.returnEquip(${t.id})">Return</button>` : ''}</td>
          </tr>
        `).join('') || '<tr><td colspan="7" class="text-muted text-center">No transactions recorded.</td></tr>'}</tbody>
      </table></div>
    </div>
  `;

  SCMS.showEquipQr = async (id) => {
    const d = await SCMS.api(`/api/labs/equipment/${id}/qr`);
    SCMS.openModal({
      title: `Equipment QR — ${SCMS.esc(d.equipment.asset_code)}`,
      size: 'modal-sm',
      body: `<div class="text-center"><img src="${d.qr_data_url}" class="img-fluid border rounded p-2" /><div class="fw-bold mt-2">${SCMS.esc(d.equipment.name)}</div><div class="small text-muted">${SCMS.esc(d.equipment.qr_code_value)}</div></div>`
    });
  };
  SCMS.labTx = async (eqId, type, name) => {
    await SCMS.api('/api/labs/transactions', { method: 'POST', body: { equipment_id: eqId, transaction_type: type, quantity: 1, remarks: `${type} via portal for ${name}` } });
    SCMS.toast(`Recorded ${type} for ${name}.`, 'success');
    SCMS.navigate('labs');
  };
  SCMS.returnEquip = async (txId) => {
    await SCMS.api(`/api/labs/transactions/${txId}/return`, { method: 'PATCH' });
    SCMS.toast('Equipment returned!', 'success');
    SCMS.navigate('labs');
  };

  if (canManage) {
    document.getElementById('addLabBtn').onclick = () => {
      SCMS.openModal({
        title: 'Register Laboratory',
        size: 'modal-md',
        body: `<form id="labForm" class="row g-2">
          <div class="col-4"><label class="form-label small fw-semibold">Lab Code *</label><input name="lab_code" class="form-control form-control-sm" required /></div>
          <div class="col-8"><label class="form-label small fw-semibold">Lab Name *</label><input name="name" class="form-control form-control-sm" required /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Department</label><select name="department_id" class="form-select form-select-sm">${SCMS.deptOptions()}</select></div>
          <div class="col-6"><label class="form-label small fw-semibold">Capacity</label><input type="number" name="capacity" class="form-control form-control-sm" value="40" /></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="saveLabBtn">Save Lab</button>'
      });
      document.getElementById('saveLabBtn').onclick = async () => {
        await SCMS.api('/api/labs', { method: 'POST', body: SCMS.formToObj(document.getElementById('labForm')) });
        SCMS.toast('Lab registered!', 'success');
        SCMS.closeModal();
        SCMS.navigate('labs');
      };
    };
    document.getElementById('addEqBtn').onclick = () => {
      SCMS.openModal({
        title: 'Add Lab Equipment',
        size: 'modal-md',
        body: `<form id="eqForm" class="row g-2">
          <div class="col-6"><label class="form-label small fw-semibold">Lab</label><select name="lab_id" class="form-select form-select-sm">${data.labs.map(l => `<option value="${l.id}">${SCMS.esc(l.lab_code)}</option>`).join('')}</select></div>
          <div class="col-6"><label class="form-label small fw-semibold">Asset Code *</label><input name="asset_code" class="form-control form-control-sm" placeholder="EQ-005" required /></div>
          <div class="col-8"><label class="form-label small fw-semibold">Name *</label><input name="name" class="form-control form-control-sm" required /></div>
          <div class="col-4"><label class="form-label small fw-semibold">Quantity</label><input type="number" name="quantity" class="form-control form-control-sm" value="1" /></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="saveEqBtn">Add</button>'
      });
      document.getElementById('saveEqBtn').onclick = async () => {
        await SCMS.api('/api/labs/equipment', { method: 'POST', body: SCMS.formToObj(document.getElementById('eqForm')) });
        SCMS.toast('Equipment added!', 'success');
        SCMS.closeModal();
        SCMS.navigate('labs');
      };
    };
  }
});
