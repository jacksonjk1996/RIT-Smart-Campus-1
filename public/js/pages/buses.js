SCMS.registerPage('buses', async (container, actions) => {
  const isAdmin = SCMS.hasRole('super_admin', 'principal', 'transport_admin');
  const data = await SCMS.api('/api/buses');
  let map = null;
  const markers = {};

  SCMS.registerCleanup(() => {
    if (SCMS.socket) SCMS.socket.off('bus:location_updated');
    if (map) { try { map.remove(); } catch {} map = null; }
  });

  actions.innerHTML = isAdmin ? `<button class="btn btn-sm btn-primary" id="addBusBtn"><i class="bi bi-plus-lg me-1"></i>Register Bus</button>` : '';

  container.innerHTML = `
    <div class="alert alert-warning py-2 small d-flex justify-content-between align-items-center mb-3">
      <div><i class="bi bi-broadcast me-1"></i><strong>GPS Mode Notice:</strong> Buses marked <span class="badge bg-warning text-dark">SIMULATED GPS</span> use development simulation coordinates rather than live vehicle GPS hardware.</div>
    </div>

    <div class="erp-card">
      <div class="erp-card-header"><h5 class="erp-card-title"><i class="bi bi-geo-alt-fill text-danger"></i>Live Campus Bus Tracking Map (Leaflet)</h5></div>
      <div id="bus-map"></div>
    </div>

    <div class="row g-3 mb-3">
      ${data.buses.map(b => `
        <div class="col-md-6 col-xl-4">
          <div class="erp-card h-100" id="busCard_${b.id}">
            <div class="d-flex justify-content-between align-items-start mb-2">
              <div>
                <h6 class="fw-bold mb-0"><i class="bi bi-bus-front text-primary me-1"></i>${SCMS.esc(b.bus_number)} <small class="text-muted">(${SCMS.esc(b.registration_no)})</small></h6>
                <div class="small text-muted">${SCMS.esc(b.route_name)}</div>
              </div>
              ${b.is_simulated ? '<span class="badge bg-warning-subtle text-warning-emphasis">SIMULATED GPS</span>' : '<span class="badge bg-success-subtle text-success">LIVE GPS</span>'}
            </div>
            <div class="small mb-2">
              <div><strong>Driver:</strong> ${SCMS.esc(b.driver_name)} (${SCMS.esc(b.driver_phone)})</div>
              <div><strong>Capacity:</strong> ${b.allocated_students} / ${b.capacity} students allocated</div>
              <div><strong>Speed:</strong> <span id="busSpd_${b.id}">${b.last_speed || 0}</span> km/h &bull; <strong>ETA:</strong> <span id="busEta_${b.id}">${b.eta_minutes ? b.eta_minutes + ' min' : '-'}</span></div>
              ${b.deviation_alert ? '<div class="text-danger fw-bold"><i class="bi bi-exclamation-triangle-fill me-1"></i>Route Deviation Alert!</div>' : ''}
            </div>
            ${isAdmin ? `
              <div class="d-flex flex-wrap gap-1 pt-2 border-top">
                <button class="btn btn-sm btn-teal" onclick="SCMS.simBusStep(${b.id})"><i class="bi bi-play-fill me-1"></i>Simulate GPS Move</button>
                <button class="btn btn-sm btn-outline-primary" onclick="SCMS.addBusStop(${b.id}, '${SCMS.esc(b.bus_number)}', ${b.stops.length + 1})">+ Stop</button>
                <button class="btn btn-sm btn-outline-secondary" onclick="SCMS.openBusMaint(${b.id}, '${SCMS.esc(b.bus_number)}')">Maintenance</button>
              </div>
            ` : ''}
          </div>
        </div>
      `).join('')}
    </div>

    <div class="row g-3">
      <div class="col-lg-6">
        <div class="erp-card">
          <div class="erp-card-header">
            <h5 class="erp-card-title"><i class="bi bi-people text-teal"></i>Student Bus Allocations</h5>
            ${isAdmin ? `<button class="btn btn-sm btn-outline-primary" id="allocBusBtn">Assign Student</button>` : ''}
          </div>
          <div class="table-responsive"><table class="table table-sm mb-0">
            <thead><tr><th>Student</th><th>Bus</th><th>Stop</th><th>Time</th></tr></thead>
            <tbody>${data.allocations.map(a => `<tr><td>${SCMS.esc(a.student_name)} <small class="text-muted">(${SCMS.esc(a.register_number)})</small></td><td>${SCMS.esc(a.bus_number)}</td><td>${SCMS.esc(a.stop_name || '-')}</td><td>${SCMS.esc(a.scheduled_time || '-')}</td></tr>`).join('') || '<tr><td colspan="4" class="text-muted text-center">No allocations.</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>
      <div class="col-lg-6">
        <div class="erp-card">
          <div class="erp-card-header"><h5 class="erp-card-title"><i class="bi bi-tools text-warning"></i>Maintenance Logs</h5></div>
          <div class="table-responsive"><table class="table table-sm mb-0">
            <thead><tr><th>Bus</th><th>Date</th><th>Description</th><th>Cost</th></tr></thead>
            <tbody>${data.maintenance.map(m => `<tr><td><strong>${SCMS.esc(m.bus_number)}</strong></td><td class="small">${SCMS.esc(m.maintenance_date)}</td><td class="small">${SCMS.esc(m.description)}</td><td>₹${m.cost}</td></tr>`).join('') || '<tr><td colspan="4" class="text-muted text-center">No logs.</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>
    </div>
  `;

  // Initialize Leaflet Map
  try {
    map = L.map('bus-map').setView([13.0125, 80.1850], 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    const routeColors = ['#2563EB', '#0D9488', '#DC2626', '#F59E0B'];
    data.buses.forEach((b, idx) => {
      const color = routeColors[idx % routeColors.length];
      if (b.stops.length > 1) {
        const latlngs = b.stops.map(s => [s.latitude, s.longitude]);
        L.polyline(latlngs, { color, weight: 3, dashArray: '6,6' }).addTo(map);
        b.stops.forEach(s => {
          L.circleMarker([s.latitude, s.longitude], { radius: 5, color, fillColor: '#fff', fillOpacity: 1 })
            .addTo(map)
            .bindPopup(`<strong>${SCMS.esc(b.bus_number)} Stop:</strong> ${SCMS.esc(s.stop_name)}<br/>Scheduled: ${SCMS.esc(s.scheduled_time || '-')}`);
        });
      }
      if (b.last_lat && b.last_lng) {
        const m = L.marker([b.last_lat, b.last_lng])
          .addTo(map)
          .bindPopup(`<strong>${SCMS.esc(b.bus_number)}</strong><br/>${SCMS.esc(b.route_name)}<br/>ETA: ${b.eta_minutes || '-'} min<br/>${b.is_simulated ? '<em>Simulated GPS</em>' : 'Live GPS'}`);
        markers[b.id] = m;
      }
    });
  } catch (err) {
    document.getElementById('bus-map').innerHTML = `<div class="p-4 text-muted text-center">Map tiles unavailable offline. Live GPS coordinates remain updated below.</div>`;
  }

  SCMS.simBusStep = async (busId) => {
    try {
      const res = await SCMS.api(`/api/buses/${busId}/simulate-step`, { method: 'POST' });
      SCMS.toast(res.message, 'info');
    } catch (err) { SCMS.toast(err.message, 'danger'); }
  };

  if (SCMS.socket) {
    SCMS.socket.on('bus:location_updated', bus => {
      if (markers[bus.id]) {
        markers[bus.id].setLatLng([bus.last_lat, bus.last_lng]);
        markers[bus.id].setPopupContent(`<strong>${SCMS.esc(bus.bus_number)}</strong><br/>${SCMS.esc(bus.route_name)}<br/>ETA: ${bus.eta_minutes || '-'} min<br/>Speed: ${bus.last_speed} km/h`);
      }
      const sp = document.getElementById(`busSpd_${bus.id}`);
      const et = document.getElementById(`busEta_${bus.id}`);
      if (sp) sp.textContent = bus.last_speed;
      if (et) et.textContent = bus.eta_minutes ? `${bus.eta_minutes} min` : '-';
    });
  }

  SCMS.addBusStop = (busId, num, nextOrder) => {
    SCMS.openModal({
      title: `Add Route Stop — ${num}`,
      size: 'modal-sm',
      body: `<form id="bsForm" class="row g-2">
        <div class="col-12"><label class="form-label small fw-semibold">Stop Name *</label><input name="stop_name" class="form-control form-control-sm" required /></div>
        <div class="col-4"><label class="form-label small fw-semibold">Order</label><input type="number" name="stop_order" class="form-control form-control-sm" value="${nextOrder}" /></div>
        <div class="col-8"><label class="form-label small fw-semibold">Scheduled Time</label><input type="time" name="scheduled_time" class="form-control form-control-sm" value="08:15" /></div>
        <div class="col-6"><label class="form-label small fw-semibold">Latitude *</label><input type="number" step="0.0001" name="latitude" class="form-control form-control-sm" value="13.0200" required /></div>
        <div class="col-6"><label class="form-label small fw-semibold">Longitude *</label><input type="number" step="0.0001" name="longitude" class="form-control form-control-sm" value="80.2000" required /></div>
      </form>`,
      footer: '<button class="btn btn-primary btn-sm" id="saveBsBtn">Add Stop</button>'
    });
    document.getElementById('saveBsBtn').onclick = async () => {
      try {
        await SCMS.api(`/api/buses/${busId}/stops`, { method: 'POST', body: SCMS.formToObj(document.getElementById('bsForm')) });
        SCMS.toast('Stop added!', 'success');
        SCMS.closeModal();
        SCMS.navigate('buses');
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };

  SCMS.openBusMaint = (busId, num) => {
    SCMS.openModal({
      title: `Log Maintenance — ${num}`,
      size: 'modal-sm',
      body: `<form id="bmForm" class="row g-2">
        <div class="col-12"><label class="form-label small fw-semibold">Date</label><input type="date" name="maintenance_date" class="form-control form-control-sm" value="${new Date().toISOString().slice(0,10)}" required /></div>
        <div class="col-12"><label class="form-label small fw-semibold">Description</label><textarea name="description" class="form-control form-control-sm" required></textarea></div>
        <div class="col-12"><label class="form-label small fw-semibold">Cost (₹)</label><input type="number" name="cost" class="form-control form-control-sm" value="0" /></div>
      </form>`,
      footer: '<button class="btn btn-primary btn-sm" id="saveBmBtn">Save</button>'
    });
    document.getElementById('saveBmBtn').onclick = async () => {
      await SCMS.api(`/api/buses/${busId}/maintenance`, { method: 'POST', body: SCMS.formToObj(document.getElementById('bmForm')) });
      SCMS.toast('Maintenance logged.', 'success');
      SCMS.closeModal();
      SCMS.navigate('buses');
    };
  };

  if (isAdmin) {
    document.getElementById('addBusBtn').onclick = () => {
      SCMS.openModal({
        title: 'Register College Bus',
        size: 'modal-md',
        body: `<form id="addBusForm" class="row g-2">
          <div class="col-6"><label class="form-label small fw-semibold">Bus No *</label><input name="bus_number" class="form-control form-control-sm" placeholder="BUS-04" required /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Reg No *</label><input name="registration_no" class="form-control form-control-sm" placeholder="TN-01-SC-1004" required /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Driver Name *</label><input name="driver_name" class="form-control form-control-sm" required /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Driver Phone *</label><input name="driver_phone" class="form-control form-control-sm" required /></div>
          <div class="col-8"><label class="form-label small fw-semibold">Route Name *</label><input name="route_name" class="form-control form-control-sm" required /></div>
          <div class="col-4"><label class="form-label small fw-semibold">Capacity</label><input type="number" name="capacity" class="form-control form-control-sm" value="50" /></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="saveBusBtn">Register</button>'
      });
      document.getElementById('saveBusBtn').onclick = async () => {
        try {
          await SCMS.api('/api/buses', { method: 'POST', body: SCMS.formToObj(document.getElementById('addBusForm')) });
          SCMS.toast('Bus registered!', 'success');
          SCMS.closeModal();
          SCMS.navigate('buses');
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };

    document.getElementById('allocBusBtn').onclick = () => {
      SCMS.openModal({
        title: 'Assign Student to Bus',
        size: 'modal-sm',
        body: `<form id="baForm" class="row g-2">
          <div class="col-12"><label class="form-label small fw-semibold">Bus</label><select name="bus_id" class="form-select form-select-sm">${data.buses.map(b => `<option value="${b.id}">${SCMS.esc(b.bus_number)} - ${SCMS.esc(b.route_name)}</option>`).join('')}</select></div>
          <div class="col-12"><label class="form-label small fw-semibold">Student</label><select name="student_id" class="form-select form-select-sm">${data.students.map(s => `<option value="${s.id}">${SCMS.esc(s.register_number)} - ${SCMS.esc(s.full_name)}</option>`).join('')}</select></div>
        </form>`,
        footer: '<button class="btn btn-primary btn-sm" id="saveBaBtn">Assign</button>'
      });
      document.getElementById('saveBaBtn').onclick = async () => {
        await SCMS.api('/api/buses/allocations', { method: 'POST', body: SCMS.formToObj(document.getElementById('baForm')) });
        SCMS.toast('Student assigned to bus!', 'success');
        SCMS.closeModal();
        SCMS.navigate('buses');
      };
    };
  }
});
