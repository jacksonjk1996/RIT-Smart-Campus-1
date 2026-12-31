SCMS.registerPage('monitoring', async (container, actions) => {
  const canManage = SCMS.hasRole('super_admin', 'principal', 'hod');
  let filter = { department_id: '', floor: '', status: '', search: '' };

  SCMS.registerCleanup(() => {
    if (SCMS.socket) SCMS.socket.off('classroom:status_updated');
  });

  actions.innerHTML = `<button class="btn btn-sm btn-outline-primary" id="refreshMonBtn"><i class="bi bi-arrow-clockwise me-1"></i>Refresh Now</button>`;

  container.innerHTML = `
    <div id="monSummaryRow" class="row g-2 mb-3"></div>
    <div class="erp-card">
      <div class="row g-2 mb-3">
        <div class="col-md-3"><input id="monSearch" class="form-control form-control-sm" placeholder="Search room number or building..." /></div>
        <div class="col-md-3"><select id="monDept" class="form-select form-select-sm"><option value="">All Departments</option>${SCMS.deptOptions()}</select></div>
        <div class="col-md-2"><select id="monFloor" class="form-select form-select-sm"><option value="">All Floors</option><option value="1">Floor 1</option><option value="2">Floor 2</option><option value="3">Floor 3</option></select></div>
        <div class="col-md-2"><select id="monStatus" class="form-select form-select-sm"><option value="">All Statuses</option><option value="OCCUPIED">OCCUPIED</option><option value="AVAILABLE">AVAILABLE</option><option value="UPCOMING">UPCOMING</option><option value="BOOKED">BOOKED</option><option value="MAINTENANCE">MAINTENANCE</option></select></div>
        <div class="col-md-2"><button id="monApplyBtn" class="btn btn-sm btn-navy w-100">Filter</button></div>
      </div>
      <div class="small text-muted mb-3"><i class="bi bi-info-circle me-1"></i>Timetable/live-session occupancy is shown separately from optional ESP32 physical sensor occupancy (endpoint: <code>POST /api/monitoring/sensor/heartbeat</code>).</div>
      <div id="monGrid" class="row g-3"></div>
    </div>
  `;

  function statusBadgeClass(st) {
    if (st === 'OCCUPIED') return 'badge-occupied';
    if (st === 'AVAILABLE') return 'badge-available';
    if (st === 'UPCOMING') return 'badge-upcoming';
    if (st === 'BOOKED') return 'badge-booked';
    return 'badge-maintenance';
  }

  function renderData(data) {
    const s = data.summary;
    document.getElementById('monSummaryRow').innerHTML = [
      ['Total Rooms', s.total, 'navy'],
      ['Occupied', s.occupied, 'danger'],
      ['Available', s.available, 'success'],
      ['Upcoming', s.upcoming, 'warning'],
      ['Booked', s.booked, 'royal'],
      ['Live Sessions', s.active_live_sessions, 'teal']
    ].map(([l, v, cls]) => `
      <div class="col-6 col-md-2"><div class="kpi-card py-2 px-3"><div><div class="kpi-label" style="font-size:10px">${l}</div><div class="kpi-value fs-4">${v}</div></div><div class="kpi-icon icon-${cls}" style="width:34px;height:34px;font-size:16px"><i class="bi bi-door-open"></i></div></div></div>
    `).join('');

    document.getElementById('monGrid').innerHTML = data.classrooms.map(r => `
      <div class="col-md-6 col-xl-4">
        <div class="room-card ${SCMS.esc(r.live_status)}">
          <div class="d-flex justify-content-between align-items-start mb-2">
            <div>
              <h6 class="fw-bold mb-0">${SCMS.esc(r.room_number)}</h6>
              <div class="small text-muted">${SCMS.esc(r.building)} &bull; Floor ${r.floor} &bull; Cap ${r.capacity} &bull; ${SCMS.esc(r.room_type)}</div>
            </div>
            <span class="status-badge ${statusBadgeClass(r.live_status)}"><span class="status-dot" style="background:currentColor"></span>${SCMS.esc(r.live_status)}</span>
          </div>
          ${r.active_info ? `
            <div class="bg-light bg-opacity-50 border rounded p-2 small mb-2">
              ${r.active_info.subject ? `<div class="fw-semibold">${SCMS.esc(r.active_info.subject)}</div>` : ''}
              ${r.active_info.purpose ? `<div class="fw-semibold">${SCMS.esc(r.active_info.purpose)}</div>` : ''}
              <div class="text-muted">${SCMS.esc(r.active_info.faculty || r.active_info.booked_by || '')} ${r.active_info.section ? '&bull; ' + SCMS.esc(r.active_info.section) : ''}</div>
              <div class="text-muted"><i class="bi bi-clock"></i> ${SCMS.esc(r.active_info.scheduled_time || '')} ${r.has_active_session ? `&bull; <span class="text-danger fw-bold">LIVE (${r.active_info.present_count} Present, ${r.active_info.pending_count} Pending)</span>` : ''}</div>
            </div>
          ` : `<div class="small text-muted mb-2">No active session or booking right now.</div>`}
          <div class="d-flex justify-content-between align-items-center small pt-1 border-top">
            <div>
              <span class="text-muted">Source:</span> <strong>${SCMS.esc(r.status_source.replace(/_/g, ' '))}</strong>
              ${r.sensor_id ? `<br/><span class="text-muted">ESP32 Sensor:</span> <span class="badge ${r.sensor_status === 'occupied' ? 'bg-danger-subtle text-danger' : 'bg-success-subtle text-success'}">${SCMS.esc(r.sensor_status)}</span>` : ''}
            </div>
            ${canManage ? `
              <div class="btn-group btn-group-sm">
                <button class="btn btn-outline-secondary py-0" onclick="SCMS.toggleRoomMaint(${r.id}, '${r.maintenance_status === 'maintenance' ? 'operational' : 'maintenance'}')" title="Toggle Maintenance"><i class="bi bi-tools"></i></button>
                <button class="btn btn-outline-info py-0" onclick="SCMS.simSensor(${r.id}, ${r.sensor_occupied === 1 ? 'false' : 'true'})" title="Simulate ESP32 Sensor (Test Mode)"><i class="bi bi-cpu"></i></button>
              </div>
            ` : ''}
          </div>
        </div>
      </div>
    `).join('') || '<div class="text-center text-muted py-4">No classrooms found.</div>';
  }

  async function loadMonitoring() {
    const qs = new URLSearchParams(Object.entries(filter).filter(([, v]) => v !== '')).toString();
    const data = await SCMS.api(`/api/monitoring/classrooms?${qs}`);
    renderData(data);
  }

  SCMS.toggleRoomMaint = async (id, next) => {
    await SCMS.api(`/api/monitoring/classrooms/${id}/maintenance`, { method: 'PATCH', body: { maintenance_status: next } });
    SCMS.toast(`Room marked ${next}.`, 'info');
    loadMonitoring();
  };
  SCMS.simSensor = async (id, occ) => {
    await SCMS.api(`/api/monitoring/sensor/simulate/${id}`, { method: 'POST', body: { occupied: occ } });
    SCMS.toast('Simulated ESP32 sensor updated (Test Mode).', 'info');
    loadMonitoring();
  };

  document.getElementById('monApplyBtn').onclick = () => {
    filter = {
      search: document.getElementById('monSearch').value.trim(),
      department_id: document.getElementById('monDept').value,
      floor: document.getElementById('monFloor').value,
      status: document.getElementById('monStatus').value
    };
    loadMonitoring();
  };
  document.getElementById('refreshMonBtn').onclick = loadMonitoring;

  if (SCMS.socket) {
    SCMS.socket.on('classroom:status_updated', () => {
      if (SCMS.currentRoute === 'monitoring') loadMonitoring();
    });
  }

  await loadMonitoring();
});
