SCMS.registerPage('events', async (container, actions) => {
  const canOrganize = SCMS.hasRole('super_admin', 'principal', 'hod', 'faculty', 'placement_officer');
  const canApprove = SCMS.hasRole('super_admin', 'principal', 'hod');
  const data = await SCMS.api('/api/events');

  actions.innerHTML = canOrganize ? `<button class="btn btn-sm btn-primary" id="addEventBtn"><i class="bi bi-plus-lg me-1"></i>Create Event</button>` : '';

  container.innerHTML = `
    <div class="row g-3">
      ${data.events.length ? data.events.map(ev => `
        <div class="col-md-6 col-xl-4">
          <div class="erp-card h-100 d-flex flex-column">
            <div class="d-flex justify-content-between align-items-start mb-2">
              <span class="badge bg-info-subtle text-info">${SCMS.esc(ev.category)}</span>
              ${SCMS.statusBadge(ev.status)}
            </div>
            <h5 class="fw-bold mb-1">${SCMS.esc(ev.title)}</h5>
            <p class="small text-muted flex-grow-1">${SCMS.esc(ev.description || '')}</p>
            <div class="small mb-2">
              <div><i class="bi bi-calendar3 me-1 text-primary"></i>${SCMS.esc(ev.event_date)} &bull; ${SCMS.esc(ev.start_time)} - ${SCMS.esc(ev.end_time)}</div>
              <div><i class="bi bi-geo-alt me-1 text-danger"></i>${SCMS.esc(ev.venue_text || ev.venue_room || 'TBA')}</div>
              <div><i class="bi bi-people me-1 text-teal"></i>${ev.registered_count} / ${ev.max_participants} registered &bull; ${ev.attended_count} checked in</div>
            </div>
            <div class="d-flex flex-wrap gap-1 pt-2 border-top">
              ${['approved','ongoing'].includes(ev.status) && !ev.my_registration_id ? `<button class="btn btn-sm btn-teal" onclick="SCMS.registerEvent(${ev.id})"><i class="bi bi-check2-circle me-1"></i>Register</button>` : ''}
              ${ev.my_registration_id ? `<span class="badge bg-success-subtle text-success align-self-center">Registered</span>` : ''}
              ${ev.my_checked_in ? `<a href="/api/events/${ev.id}/certificate" class="btn btn-sm btn-outline-success"><i class="bi bi-award me-1"></i>Certificate</a>` : ''}
              ${ev.my_registration_id ? `<button class="btn btn-sm btn-outline-secondary" onclick="SCMS.eventFeedback(${ev.id})">Feedback</button>` : ''}
              ${canOrganize ? `<button class="btn btn-sm btn-outline-primary" onclick="SCMS.viewParticipants(${ev.id}, '${SCMS.esc(ev.title)}')">Participants</button>` : ''}
              ${canApprove && ev.status === 'pending_approval' ? `<button class="btn btn-sm btn-success" onclick="SCMS.updateEventStatus(${ev.id}, 'approved')">Approve</button>` : ''}
            </div>
          </div>
        </div>
      `).join('') : '<div class="col-12"><div class="erp-card text-center text-muted py-4">No events found.</div></div>'}
    </div>
  `;

  SCMS.registerEvent = async (id) => {
    try {
      const res = await SCMS.api(`/api/events/${id}/register`, { method: 'POST' });
      SCMS.openModal({
        title: 'Event Registration Confirmed!',
        size: 'modal-sm',
        body: `<div class="text-center">
          <p class="small">Show this QR pass at the event check-in desk:</p>
          <img src="${res.qr_data_url}" class="img-fluid border rounded p-2 mb-2" style="max-width:220px" />
          <div class="small text-muted">Check-in confirmed automatically upon scan.</div>
        </div>`
      });
      SCMS.navigate('events');
    } catch (err) { SCMS.toast(err.message, 'danger'); }
  };

  SCMS.updateEventStatus = async (id, status) => {
    await SCMS.api(`/api/events/${id}`, { method: 'PATCH', body: { status } });
    SCMS.toast(`Event ${status}.`, 'success');
    SCMS.navigate('events');
  };

  SCMS.eventFeedback = (id) => {
    SCMS.openModal({
      title: 'Event Feedback',
      size: 'modal-sm',
      body: `<form id="evFbForm">
        <div class="mb-2"><label class="form-label small fw-semibold">Rating (1-5)</label><select name="rating" class="form-select form-select-sm"><option value="5">5 - Excellent</option><option value="4">4 - Good</option><option value="3">3 - Average</option><option value="2">2 - Fair</option><option value="1">1 - Poor</option></select></div>
        <div class="mb-2"><label class="form-label small fw-semibold">Comment</label><textarea name="comment" class="form-control form-control-sm" rows="2"></textarea></div>
      </form>`,
      footer: '<button class="btn btn-primary btn-sm" id="saveEvFbBtn">Submit Feedback</button>'
    });
    document.getElementById('saveEvFbBtn').onclick = async () => {
      try {
        await SCMS.api(`/api/events/${id}/feedback`, { method: 'POST', body: SCMS.formToObj(document.getElementById('evFbForm')) });
        SCMS.toast('Feedback submitted!', 'success');
        SCMS.closeModal();
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };

  SCMS.viewParticipants = async (id, title) => {
    const d = await SCMS.api(`/api/events/${id}/participants`);
    SCMS.openModal({
      title: `Participants — ${title}`,
      body: `
        <div class="d-flex justify-content-between mb-2">
          <span class="small text-muted">${d.participants.length} registered</span>
          <a href="/api/events/${id}/participants/export" class="btn btn-sm btn-outline-success"><i class="bi bi-file-earmark-excel me-1"></i>Export Excel</a>
        </div>
        <div class="table-responsive"><table class="table table-sm mb-0">
          <thead><tr><th>Name</th><th>Reg No</th><th>Dept</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>${d.participants.map(p => `
            <tr>
              <td>${SCMS.esc(p.full_name)}</td>
              <td>${SCMS.esc(p.register_number || p.role_code)}</td>
              <td>${SCMS.esc(p.dept_code || '-')}</td>
              <td>${p.checked_in ? '<span class="badge bg-success-subtle text-success">Checked In</span>' : '<span class="badge bg-secondary-subtle text-secondary">Registered</span>'}</td>
              <td>${!p.checked_in ? `<button class="btn btn-sm btn-teal py-0" onclick="SCMS.checkinParticipant(${id}, ${p.id})">Check In</button>` : `<a href="/api/events/${id}/certificate?user_id=${p.user_id}" class="btn btn-sm btn-outline-success py-0">Cert</a>`}</td>
            </tr>
          `).join('') || '<tr><td colspan="5" class="text-center text-muted py-3">No participants yet.</td></tr>'}</tbody>
        </table></div>
      `
    });
  };

  SCMS.checkinParticipant = async (eventId, regId) => {
    await SCMS.api(`/api/events/${eventId}/checkin`, { method: 'POST', body: { registration_id: regId } });
    SCMS.toast('Participant checked in!', 'success');
    SCMS.viewParticipants(eventId, 'Event');
  };

  if (canOrganize) {
    document.getElementById('addEventBtn').onclick = () => {
      SCMS.openModal({
        title: 'Create Campus Event',
        body: `<form id="evForm" class="row g-2">
          <div class="col-md-8"><label class="form-label small fw-semibold">Title *</label><input name="title" class="form-control form-control-sm" required /></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Category</label><select name="category" class="form-select form-select-sm"><option>Technical</option><option>Workshop</option><option>Cultural</option><option>Sports</option><option>Placement</option><option>Seminar</option></select></div>
          <div class="col-12"><label class="form-label small fw-semibold">Description</label><textarea name="description" class="form-control form-control-sm" rows="2"></textarea></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Event Date *</label><input type="date" name="event_date" class="form-control form-control-sm" value="${new Date().toISOString().slice(0,10)}" required /></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">Start *</label><input type="time" name="start_time" class="form-control form-control-sm" value="10:00" required /></div>
          <div class="col-md-4"><label class="form-label small fw-semibold">End *</label><input type="time" name="end_time" class="form-control form-control-sm" value="13:00" required /></div>
          <div class="col-md-6"><label class="form-label small fw-semibold">Venue Text</label><input name="venue_text" class="form-control form-control-sm" placeholder="Main Auditorium" /></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Department</label><select name="department_id" class="form-select form-select-sm"><option value="">All Campus</option>${SCMS.deptOptions()}</select></div>
          <div class="col-md-3"><label class="form-label small fw-semibold">Max Seats</label><input type="number" name="max_participants" class="form-control form-control-sm" value="200" /></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="saveEvBtn">Create Event</button>'
      });
      document.getElementById('saveEvBtn').onclick = async () => {
        try {
          const res = await SCMS.api('/api/events', { method: 'POST', body: SCMS.formToObj(document.getElementById('evForm')) });
          SCMS.toast(res.message, 'success');
          SCMS.closeModal();
          SCMS.navigate('events');
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };
  }
});
