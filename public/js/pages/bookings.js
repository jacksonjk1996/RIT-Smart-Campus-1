// Classroom Allocation Engine (Smart Room Recommender + Catalog)
SCMS.registerPage('allocation', async (container, actions) => {
  const canManage = SCMS.hasRole('super_admin', 'principal', 'hod');
  const roomData = await SCMS.api('/api/bookings/classrooms');
  const today = new Date().toISOString().slice(0, 10);

  actions.innerHTML = canManage ? `<button class="btn btn-sm btn-primary" id="addRoomBtn"><i class="bi bi-plus-lg me-1"></i>Add Classroom</button>` : '';

  container.innerHTML = `
    <div class="erp-card">
      <div class="erp-card-header"><h5 class="erp-card-title"><i class="bi bi-magic text-teal"></i>Smart Classroom Allocation Engine</h5></div>
      <form id="recommendForm" class="row g-2 align-items-end">
        <div class="col-md-2"><label class="form-label small fw-semibold">Date</label><input type="date" name="booking_date" class="form-control form-control-sm" value="${today}" required /></div>
        <div class="col-md-2"><label class="form-label small fw-semibold">Start Time</label><input type="time" name="start_time" class="form-control form-control-sm" value="14:00" required /></div>
        <div class="col-md-2"><label class="form-label small fw-semibold">End Time</label><input type="time" name="end_time" class="form-control form-control-sm" value="16:00" required /></div>
        <div class="col-md-2"><label class="form-label small fw-semibold">Attendees</label><input type="number" name="expected_attendees" class="form-control form-control-sm" value="50" min="1" required /></div>
        <div class="col-md-2">
          <div class="form-check form-check-inline small"><input class="form-check-input" type="checkbox" name="required_projector" id="reqProj" checked /><label class="form-check-label" for="reqProj">Projector</label></div>
          <div class="form-check form-check-inline small"><input class="form-check-input" type="checkbox" name="required_smart_board" id="reqSB" /><label class="form-check-label" for="reqSB">Smart Board</label></div>
          <div class="form-check form-check-inline small"><input class="form-check-input" type="checkbox" name="required_lab" id="reqLab" /><label class="form-check-label" for="reqLab">Lab</label></div>
        </div>
        <div class="col-md-2"><button type="submit" class="btn btn-teal btn-sm w-100"><i class="bi bi-search me-1"></i>Find Best Room</button></div>
      </form>
      <div id="recommendResult" class="mt-3"></div>
    </div>

    <div class="erp-card">
      <div class="erp-card-header"><h5 class="erp-card-title"><i class="bi bi-building text-primary"></i>Classroom &amp; Laboratory Inventory</h5></div>
      <div class="table-responsive"><table class="table table-sm table-hover mb-0">
        <thead><tr><th>Room</th><th>Building / Floor</th><th>Type</th><th>Capacity</th><th>Facilities</th><th>Status</th></tr></thead>
        <tbody>
          ${roomData.classrooms.map(r => `
            <tr>
              <td class="fw-bold text-primary">${SCMS.esc(r.room_number)}</td>
              <td>${SCMS.esc(r.building)} &bull; F${r.floor}</td>
              <td>${SCMS.esc(r.room_type)}</td>
              <td>${r.capacity}</td>
              <td class="small">
                ${r.has_projector ? '<span class="badge bg-info-subtle text-info me-1">Projector</span>' : ''}
                ${r.has_smart_board ? '<span class="badge bg-primary-subtle text-primary me-1">Smart Board</span>' : ''}
                ${r.has_ac ? '<span class="badge bg-teal-subtle text-success me-1">AC</span>' : ''}
                ${r.has_computers ? '<span class="badge bg-secondary-subtle text-secondary">PCs</span>' : ''}
              </td>
              <td>${SCMS.statusBadge(r.maintenance_status)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table></div>
    </div>
  `;

  document.getElementById('recommendForm').onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    const payload = {
      booking_date: f.booking_date.value,
      start_time: f.start_time.value,
      end_time: f.end_time.value,
      expected_attendees: Number(f.expected_attendees.value),
      required_projector: f.required_projector.checked,
      required_smart_board: f.required_smart_board.checked,
      required_lab: f.required_lab.checked
    };
    try {
      const res = await SCMS.api('/api/bookings/recommend', { method: 'POST', body: payload });
      const best = res.best_recommendation;
      document.getElementById('recommendResult').innerHTML = `
        ${best ? `<div class="alert alert-success d-flex justify-content-between align-items-center py-2">
          <div><i class="bi bi-stars me-1"></i><strong>Best Recommended Room: ${SCMS.esc(best.room_number)}</strong> (${SCMS.esc(best.building)}, Cap ${best.capacity}, Match Score: ${best.score})</div>
          <button class="btn btn-sm btn-success" onclick="SCMS.quickBookRoom(${best.id}, '${payload.booking_date}', '${payload.start_time}', '${payload.end_time}', ${payload.expected_attendees})">Book Now</button>
        </div>` : '<div class="alert alert-warning py-2 small">No room meets all constraints simultaneously. Review ranked options below.</div>'}
        <div class="table-responsive"><table class="table table-sm mb-0">
          <thead><tr><th>Room</th><th>Score</th><th>Availability</th><th>Issues / Conflicts</th><th></th></tr></thead>
          <tbody>${res.rooms.map(r => `
            <tr>
              <td><strong>${SCMS.esc(r.room_number)}</strong> (Cap ${r.capacity})</td>
              <td><strong>${r.score}</strong></td>
              <td>${r.suitable ? '<span class="badge bg-success-subtle text-success">Suitable</span>' : (r.available ? '<span class="badge bg-warning-subtle text-warning-emphasis">Available (Partial)</span>' : '<span class="badge bg-danger-subtle text-danger">Conflict</span>')}</td>
              <td class="small text-muted">${SCMS.esc([...r.conflicts, ...r.missing_requirements].join('; ') || 'All criteria satisfied')}</td>
              <td class="text-end">${r.available ? `<button class="btn btn-sm btn-outline-primary py-0" onclick="SCMS.quickBookRoom(${r.id}, '${payload.booking_date}', '${payload.start_time}', '${payload.end_time}', ${payload.expected_attendees})">Book</button>` : ''}</td>
            </tr>
          `).join('')}</tbody>
        </table></div>
      `;
    } catch (err) { SCMS.toast(err.message, 'danger'); }
  };

  SCMS.quickBookRoom = (roomId, date, start, end, attendees) => {
    SCMS.openModal({
      title: 'Confirm Room Booking Request',
      size: 'modal-md',
      body: `<form id="qbForm" class="row g-2">
        <input type="hidden" name="classroom_id" value="${roomId}" />
        <div class="col-4"><label class="form-label small fw-semibold">Date</label><input type="date" name="booking_date" class="form-control form-control-sm" value="${date}" required /></div>
        <div class="col-4"><label class="form-label small fw-semibold">Start</label><input type="time" name="start_time" class="form-control form-control-sm" value="${start}" required /></div>
        <div class="col-4"><label class="form-label small fw-semibold">End</label><input type="time" name="end_time" class="form-control form-control-sm" value="${end}" required /></div>
        <div class="col-12"><label class="form-label small fw-semibold">Purpose *</label><input name="purpose" class="form-control form-control-sm" placeholder="e.g. Department Seminar" required /></div>
        <input type="hidden" name="expected_attendees" value="${attendees}" />
      </form>`,
      footer: '<button class="btn btn-primary" id="submitQbBtn">Submit Booking</button>'
    });
    document.getElementById('submitQbBtn').onclick = async () => {
      try {
        const res = await SCMS.api('/api/bookings', { method: 'POST', body: SCMS.formToObj(document.getElementById('qbForm')) });
        SCMS.toast(res.message, 'success');
        SCMS.closeModal();
        location.hash = '#booking';
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };

  if (canManage) {
    document.getElementById('addRoomBtn').onclick = () => {
      SCMS.openModal({
        title: 'Add Classroom / Laboratory',
        size: 'modal-md',
        body: `<form id="addRoomForm" class="row g-2">
          <div class="col-6"><label class="form-label small fw-semibold">Room Number *</label><input name="room_number" class="form-control form-control-sm" placeholder="CS-301" required /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Building *</label><input name="building" class="form-control form-control-sm" value="Turing Block" required /></div>
          <div class="col-4"><label class="form-label small fw-semibold">Floor</label><input type="number" name="floor" class="form-control form-control-sm" value="3" /></div>
          <div class="col-4"><label class="form-label small fw-semibold">Capacity</label><input type="number" name="capacity" class="form-control form-control-sm" value="60" /></div>
          <div class="col-4"><label class="form-label small fw-semibold">Type</label><select name="room_type" class="form-select form-select-sm"><option value="classroom">Classroom</option><option value="lab">Lab</option><option value="seminar_hall">Seminar Hall</option><option value="auditorium">Auditorium</option></select></div>
          <div class="col-6"><label class="form-label small fw-semibold">Department</label><select name="department_id" class="form-select form-select-sm"><option value="">Shared</option>${SCMS.deptOptions()}</select></div>
          <div class="col-6"><label class="form-label small fw-semibold">ESP32 Sensor ID</label><input name="sensor_id" class="form-control form-control-sm" placeholder="Optional" /></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="saveRoomBtn">Add Room</button>'
      });
      document.getElementById('saveRoomBtn').onclick = async () => {
        try {
          await SCMS.api('/api/bookings/classrooms', { method: 'POST', body: SCMS.formToObj(document.getElementById('addRoomForm')) });
          SCMS.toast('Classroom added!', 'success');
          await SCMS.refreshLookups();
          SCMS.closeModal();
          SCMS.navigate('allocation');
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };
  }
});

// Classroom Booking Management Page
SCMS.registerPage('booking', async (container, actions) => {
  const canApprove = SCMS.hasRole('super_admin', 'principal', 'hod');
  const data = await SCMS.api('/api/bookings');

  actions.innerHTML = `<button class="btn btn-sm btn-primary" id="newBookingBtn"><i class="bi bi-plus-lg me-1"></i>New Booking Request</button>`;

  container.innerHTML = `
    <div class="erp-card">
      <div class="erp-card-header"><h5 class="erp-card-title"><i class="bi bi-calendar-check text-primary"></i>Classroom Bookings &amp; Approvals</h5></div>
      <div class="table-responsive"><table class="table table-hover align-middle mb-0">
        <thead><tr><th>Room</th><th>Date &amp; Time</th><th>Purpose</th><th>Booked By</th><th>Attendees</th><th>Status</th><th class="text-end">Action</th></tr></thead>
        <tbody>
          ${data.bookings.length ? data.bookings.map(b => `
            <tr>
              <td><strong>${SCMS.esc(b.room_number)}</strong><div class="small text-muted">${SCMS.esc(b.building)}</div></td>
              <td class="small"><strong>${SCMS.esc(b.booking_date)}</strong><br/>${SCMS.esc(b.start_time)} - ${SCMS.esc(b.end_time)}</td>
              <td>${SCMS.esc(b.purpose)}</td>
              <td class="small">${SCMS.esc(b.booked_by_name)}</td>
              <td>${b.expected_attendees}</td>
              <td>${SCMS.statusBadge(b.status)}</td>
              <td class="text-end text-nowrap">
                ${b.status === 'pending' && canApprove ? `
                  <button class="btn btn-sm btn-success" onclick="SCMS.actBooking(${b.id}, 'approved')">Approve</button>
                  <button class="btn btn-sm btn-danger" onclick="SCMS.actBooking(${b.id}, 'rejected')">Reject</button>
                ` : (['pending','approved'].includes(b.status) && (b.booked_by_user_id === SCMS.user.id || canApprove)
                  ? `<button class="btn btn-sm btn-outline-danger" onclick="SCMS.actBooking(${b.id}, 'cancelled')">Cancel</button>` : '-')}
              </td>
            </tr>
          `).join('') : '<tr><td colspan="7" class="text-center text-muted py-4">No bookings found.</td></tr>'}
        </tbody>
      </table></div>
    </div>
  `;

  SCMS.actBooking = async (id, status) => {
    try {
      await SCMS.api(`/api/bookings/${id}`, { method: 'PATCH', body: { status } });
      SCMS.toast(`Booking ${status}.`, 'success');
      SCMS.navigate('booking');
    } catch (err) { SCMS.toast(err.message, 'danger'); }
  };

  document.getElementById('newBookingBtn').onclick = () => {
    SCMS.openModal({
      title: 'New Classroom Booking Request',
      size: 'modal-md',
      body: `<form id="newBookForm" class="row g-2">
        <div class="col-12"><label class="form-label small fw-semibold">Classroom</label><select name="classroom_id" class="form-select form-select-sm">${SCMS.roomOptions()}</select></div>
        <div class="col-4"><label class="form-label small fw-semibold">Date</label><input type="date" name="booking_date" class="form-control form-control-sm" value="${new Date().toISOString().slice(0,10)}" required /></div>
        <div class="col-4"><label class="form-label small fw-semibold">Start</label><input type="time" name="start_time" class="form-control form-control-sm" value="14:00" required /></div>
        <div class="col-4"><label class="form-label small fw-semibold">End</label><input type="time" name="end_time" class="form-control form-control-sm" value="15:30" required /></div>
        <div class="col-8"><label class="form-label small fw-semibold">Purpose *</label><input name="purpose" class="form-control form-control-sm" required /></div>
        <div class="col-4"><label class="form-label small fw-semibold">Attendees</label><input type="number" name="expected_attendees" class="form-control form-control-sm" value="40" /></div>
      </form>`,
      footer: '<button class="btn btn-primary" id="saveNewBookBtn">Submit Request</button>'
    });
    document.getElementById('saveNewBookBtn').onclick = async () => {
      try {
        const res = await SCMS.api('/api/bookings', { method: 'POST', body: SCMS.formToObj(document.getElementById('newBookForm')) });
        SCMS.toast(res.message, 'success');
        SCMS.closeModal();
        SCMS.navigate('booking');
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };
});
