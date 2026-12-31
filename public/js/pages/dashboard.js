SCMS.registerPage('dashboard', async (container, actions) => {
  const data = await SCMS.api('/api/dashboard/stats');
  const k = data.kpis;
  const c = data.charts;
  const p = data.personal || {};

  actions.innerHTML = `
    <div class="d-flex gap-2">
      ${data.demo_mode ? '<span class="badge bg-warning-subtle text-warning-emphasis align-self-center px-3 py-2"><i class="bi bi-database me-1"></i>Demo Dataset Loaded</span>' : ''}
      <button class="btn btn-sm btn-outline-primary" id="refreshDashBtn"><i class="bi bi-arrow-clockwise me-1"></i>Refresh</button>
    </div>
  `;
  document.getElementById('refreshDashBtn').onclick = () => SCMS.navigate('dashboard');

  const isStudent = SCMS.hasRole('student');
  const kpiCards = isStudent ? [
    { label: 'My Attendance', value: `${p.attendance_pct || 0}%`, sub: `${p.classes_attended || 0} / ${p.classes_total || 0} classes`, icon: 'bi-check2-circle', cls: (p.attendance_pct || 0) >= 75 ? 'icon-success' : 'icon-danger' },
    { label: 'Active Live Classes', value: k.active_sessions, sub: 'Ready for QR check-in', icon: 'bi-qr-code-scan', cls: 'icon-royal' },
    { label: 'Borrowed Books', value: p.borrowed_books || 0, sub: 'Active library loans', icon: 'bi-book', cls: 'icon-teal' },
    { label: 'Open Placement Drives', value: k.open_drives, sub: `${p.placement_applications || 0} applied`, icon: 'bi-briefcase', cls: 'icon-navy' },
    { label: 'My Open Complaints', value: p.open_complaints || 0, sub: 'Tracked in real time', icon: 'bi-exclamation-diamond', cls: 'icon-warning' },
    { label: 'Upcoming Events', value: k.upcoming_events, sub: 'Online registration open', icon: 'bi-calendar-event', cls: 'icon-teal' }
  ] : [
    { label: 'Total Students', value: k.total_students, sub: `${k.total_departments} departments`, icon: 'bi-mortarboard', cls: 'icon-navy' },
    { label: 'Total Faculty', value: k.total_faculty, sub: `${k.total_classrooms} classrooms & labs`, icon: 'bi-person-workspace', cls: 'icon-royal' },
    { label: 'Overall Attendance', value: `${k.attendance_pct}%`, sub: `${k.shortage_students} below threshold`, icon: 'bi-qr-code-scan', cls: 'icon-teal' },
    { label: 'Live Classes Now', value: k.active_sessions, sub: `${c.classroom_summary.occupied} rooms occupied`, icon: 'bi-broadcast-pin', cls: 'icon-success' },
    { label: 'Pending Complaints', value: k.pending_complaints, sub: `${k.pending_bookings} bookings pending`, icon: 'bi-exclamation-diamond', cls: 'icon-warning' },
    { label: 'Campus Operations', value: `${k.active_buses} / ${k.active_visitors}`, sub: `Active buses / Visitors inside`, icon: 'bi-bus-front', cls: 'icon-danger' }
  ];

  container.innerHTML = `
    <div class="row g-3 mb-3">
      ${kpiCards.map(item => `
        <div class="col-12 col-sm-6 col-xl-4 col-xxl-2">
          <div class="kpi-card">
            <div>
              <div class="kpi-label">${SCMS.esc(item.label)}</div>
              <div class="kpi-value">${SCMS.esc(item.value)}</div>
              <div class="kpi-sub">${SCMS.esc(item.sub)}</div>
            </div>
            <div class="kpi-icon ${item.cls}"><i class="bi ${item.icon}"></i></div>
          </div>
        </div>
      `).join('')}
    </div>

    ${isStudent && p.bus_allocation ? `
      <div class="alert alert-info d-flex align-items-center justify-content-between py-2 mb-3">
        <div><i class="bi bi-bus-front me-2"></i><strong>Your Assigned Bus:</strong> ${SCMS.esc(p.bus_allocation.bus_number)} &bull; ${SCMS.esc(p.bus_allocation.route_name)} &bull; Stop: ${SCMS.esc(p.bus_allocation.stop_name || '-')} (${SCMS.esc(p.bus_allocation.scheduled_time || '')})</div>
        <a href="#buses" class="btn btn-sm btn-primary">Track Live</a>
      </div>
    ` : ''}

    <div class="row g-3 mb-3">
      <div class="col-lg-7">
        <div class="erp-card h-100">
          <div class="erp-card-header">
            <h5 class="erp-card-title"><i class="bi bi-graph-up text-primary"></i>${isStudent ? 'My Subject-Wise Attendance (%)' : 'Daily Attendance Trend (%)'}</h5>
            <a href="#attendance" class="btn btn-sm btn-outline-primary">Open Attendance</a>
          </div>
          <div style="height:260px"><canvas id="attTrendChart"></canvas></div>
        </div>
      </div>
      <div class="col-lg-5">
        <div class="erp-card h-100">
          <div class="erp-card-header">
            <h5 class="erp-card-title"><i class="bi bi-pie-chart text-teal"></i>Live Classroom Status</h5>
            <a href="#monitoring" class="btn btn-sm btn-outline-secondary">Monitor Live</a>
          </div>
          <div style="height:260px"><canvas id="roomStatusChart"></canvas></div>
        </div>
      </div>
    </div>

    <div class="row g-3">
      <div class="col-lg-6">
        <div class="erp-card h-100">
          <div class="erp-card-header">
            <h5 class="erp-card-title"><i class="bi bi-building text-primary"></i>Students by Department</h5>
          </div>
          <div style="height:230px"><canvas id="deptChart"></canvas></div>
        </div>
      </div>
      <div class="col-lg-6">
        <div class="erp-card h-100">
          <div class="erp-card-header">
            <h5 class="erp-card-title"><i class="bi bi-calendar-event text-success"></i>Upcoming Campus Events</h5>
            <a href="#events" class="btn btn-sm btn-outline-secondary">All Events</a>
          </div>
          ${data.recent_events.length === 0 ? '<div class="text-muted small">No upcoming events scheduled.</div>' : `
            <div class="list-group list-group-flush">
              ${data.recent_events.map(ev => `
                <div class="list-group-item px-0 d-flex justify-content-between align-items-center bg-transparent">
                  <div>
                    <div class="fw-semibold">${SCMS.esc(ev.title)}</div>
                    <div class="small text-muted">${SCMS.esc(ev.event_date)} &bull; ${SCMS.esc(ev.start_time)} &bull; ${SCMS.esc(ev.venue_text || '-')}</div>
                  </div>
                  ${SCMS.statusBadge(ev.status)}
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>
    </div>

    ${data.recent_audit && data.recent_audit.length > 0 ? `
      <div class="erp-card mt-3">
        <div class="erp-card-header">
          <h5 class="erp-card-title"><i class="bi bi-shield-check text-primary"></i>Recent System Activity (Audit Log)</h5>
        </div>
        <div class="table-responsive"><table class="table table-sm mb-0">
          <thead><tr><th>Time</th><th>User</th><th>Module</th><th>Action</th></tr></thead>
          <tbody>
            ${data.recent_audit.map(a => `
              <tr>
                <td class="small">${SCMS.formatDateTime(a.created_at)}</td>
                <td>${SCMS.esc(a.full_name || 'System')}</td>
                <td><span class="badge bg-secondary-subtle text-secondary">${SCMS.esc(a.module)}</span></td>
                <td class="small fw-semibold">${SCMS.esc(a.action)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      </div>
    ` : ''}
  `;

  // Render Chart.js charts using real DB datasets
  const attLabels = isStudent
    ? (p.subject_attendance || []).map(x => x.code)
    : c.attendance_trend.map(x => x.session_date.slice(5));
  const attValues = isStudent
    ? (p.subject_attendance || []).map(x => x.pct)
    : c.attendance_trend.map(x => x.pct);

  SCMS.charts.push(new Chart(document.getElementById('attTrendChart'), {
    type: isStudent ? 'bar' : 'line',
    data: {
      labels: attLabels.length ? attLabels : ['No Data'],
      datasets: [{
        label: 'Attendance %',
        data: attValues.length ? attValues : [0],
        borderColor: '#2563EB',
        backgroundColor: isStudent ? '#2563EB' : 'rgba(37,99,235,0.12)',
        fill: !isStudent,
        tension: 0.35,
        borderRadius: 6
      }]
    },
    options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 100 } } }
  }));

  const rs = c.classroom_summary;
  SCMS.charts.push(new Chart(document.getElementById('roomStatusChart'), {
    type: 'doughnut',
    data: {
      labels: ['Occupied', 'Available', 'Upcoming', 'Booked', 'Maintenance'],
      datasets: [{
        data: [rs.occupied, rs.available, rs.upcoming, rs.booked, rs.maintenance],
        backgroundColor: ['#DC2626', '#16A34A', '#F59E0B', '#2563EB', '#64748B']
      }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }
  }));

  SCMS.charts.push(new Chart(document.getElementById('deptChart'), {
    type: 'bar',
    data: {
      labels: c.dept_distribution.map(d => d.code),
      datasets: [{
        label: 'Active Students',
        data: c.dept_distribution.map(d => d.student_count),
        backgroundColor: ['#14213D', '#2563EB', '#0D9488', '#F59E0B'],
        borderRadius: 6
      }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }
  }));
});
