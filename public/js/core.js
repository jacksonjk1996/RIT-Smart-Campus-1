// Smart Campus Management System - Core Client Utilities, API Wrapper, Modal & Routing Registry
window.SCMS = {
  user: null,
  lookups: null,
  socket: null,
  pages: {},
  currentRoute: 'dashboard',
  charts: [],
  cleanupFns: [],

  NAV_ITEMS: [
    { key: 'dashboard', label: 'Dashboard', icon: 'bi-speedometer2', section: 'Overview' },
    { key: 'students', label: 'Student Management', icon: 'bi-mortarboard', section: 'Academics' },
    { key: 'faculty', label: 'Faculty Management', icon: 'bi-person-workspace', section: 'Academics' },
    { key: 'attendance', label: 'Attendance Management', icon: 'bi-qr-code-scan', section: 'Academics' },
    { key: 'timetable', label: 'Timetable Management', icon: 'bi-calendar3-week', section: 'Academics' },
    { key: 'exams', label: 'Examination Management', icon: 'bi-journal-check', section: 'Academics' },
    { key: 'certificates', label: 'Certificates & OD', icon: 'bi-award', section: 'Academics' },
    { key: 'monitoring', label: 'Live Classroom Monitoring', icon: 'bi-broadcast-pin', section: 'Smart Campus' },
    { key: 'allocation', label: 'Classroom Allocation', icon: 'bi-building-check', section: 'Smart Campus' },
    { key: 'booking', label: 'Classroom Booking', icon: 'bi-calendar-plus', section: 'Smart Campus' },
    { key: 'labs', label: 'Laboratory Management', icon: 'bi-cpu', section: 'Campus Services' },
    { key: 'library', label: 'Library Management', icon: 'bi-book', section: 'Campus Services' },
    { key: 'buses', label: 'College Bus Tracking', icon: 'bi-bus-front', section: 'Campus Services' },
    { key: 'placements', label: 'Placement Management', icon: 'bi-briefcase', section: 'Campus Services' },
    { key: 'events', label: 'Event Management', icon: 'bi-calendar-event', section: 'Campus Life' },
    { key: 'daily_news', label: 'Daily Campus News', icon: 'bi-newspaper', section: 'Campus Life' },
    { key: 'complaints', label: 'Complaint Management', icon: 'bi-exclamation-diamond', section: 'Campus Life' },
    { key: 'grievances', label: 'Grievance & Anti-Ragging', icon: 'bi-shield-exclamation', section: 'Campus Life' },
    { key: 'visitors', label: 'Visitor Management', icon: 'bi-person-badge', section: 'Campus Life' },
    { key: 'digital_id', label: 'Digital ID Cards', icon: 'bi-card-heading', section: 'Campus Life' },
    { key: 'notifications', label: 'Notifications', icon: 'bi-bell', section: 'Administration' },
    { key: 'reports', label: 'Reports & Analytics', icon: 'bi-bar-chart-line', section: 'Administration' },
    { key: 'settings', label: 'System Settings', icon: 'bi-gear', section: 'Administration' }
  ],

  registerPage(key, renderFn) {
    this.pages[key] = renderFn;
  },

  registerCleanup(fn) {
    this.cleanupFns.push(fn);
  },

  destroyChartsAndCleanups() {
    this.charts.forEach(c => { try { c.destroy(); } catch {} });
    this.charts = [];
    this.cleanupFns.forEach(fn => { try { fn(); } catch {} });
    this.cleanupFns = [];
  },

  esc(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  async api(url, options = {}) {
    const opts = {
      credentials: 'same-origin',
      headers: { ...(options.headers || {}) },
      ...options
    };
    if (opts.body && !(opts.body instanceof FormData) && typeof opts.body === 'object') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();
    if (!res.ok) {
      if (res.status === 401 && !url.includes('/api/auth/login') && !url.includes('/api/auth/me')) {
        SCMS.user = null;
        SCMS.renderLogin();
      }
      const errMsg = (data && data.error) ? data.error : `Request failed (${res.status})`;
      const err = new Error(errMsg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  },

  toast(message, type = 'info') {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const colors = { success: 'bg-success', danger: 'bg-danger', warning: 'bg-warning text-dark', info: 'bg-primary' };
    const icons = { success: 'bi-check-circle-fill', danger: 'bi-x-circle-fill', warning: 'bi-exclamation-triangle-fill', info: 'bi-info-circle-fill' };
    const el = document.createElement('div');
    el.className = `toast show align-items-center text-white ${colors[type] || colors.info} border-0 shadow`;
    el.innerHTML = `
      <div class="d-flex">
        <div class="toast-body d-flex align-items-center gap-2">
          <i class="bi ${icons[type] || icons.info}"></i>
          <span>${this.esc(message)}</span>
        </div>
        <button type="button" class="btn-close btn-close-white me-2 m-auto" aria-label="Close"></button>
      </div>`;
    el.querySelector('.btn-close').onclick = () => el.remove();
    root.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  },

  modalInstance: null,
  openModal({ title, body, footer = '', size = 'modal-lg' }) {
    const modalEl = document.getElementById('globalModal');
    const dialog = modalEl.querySelector('.modal-dialog');
    dialog.className = `modal-dialog ${size} modal-dialog-centered modal-dialog-scrollable`;
    document.getElementById('globalModalTitle').innerHTML = title;
    document.getElementById('globalModalBody').innerHTML = body;
    document.getElementById('globalModalFooter').innerHTML = footer || '<button class="btn btn-secondary" data-bs-dismiss="modal">Close</button>';
    this.modalInstance = bootstrap.Modal.getOrCreateInstance(modalEl);
    this.modalInstance.show();
    return modalEl;
  },

  closeModal() {
    if (this.modalInstance) this.modalInstance.hide();
  },

  confirmDialog(message, onConfirm, title = 'Confirm Action') {
    this.openModal({
      title,
      size: 'modal-sm',
      body: `<p class="mb-0">${this.esc(message)}</p>`,
      footer: `
        <button class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
        <button class="btn btn-danger" id="confirmDialogYes">Confirm</button>
      `
    });
    document.getElementById('confirmDialogYes').onclick = async () => {
      this.closeModal();
      await onConfirm();
    };
  },

  hasRole(...roles) {
    return this.user && roles.includes(this.user.role_code);
  },

  badgeClass(status) {
    const s = String(status || '').toLowerCase();
    if (['active', 'approved', 'present', 'resolved', 'selected', 'published', 'good', 'returned', 'checked_in', 'open'].includes(s)) return 'bg-success-subtle text-success';
    if (['pending', 'pending_approval', 'submitted', 'under review', 'in progress', 'shortlisted', 'issued', 'fair', 'scheduled', 'upcoming'].includes(s)) return 'bg-warning-subtle text-warning-emphasis';
    if (['rejected', 'absent', 'inactive', 'damaged', 'overdue', 'critical', 'high', 'cancelled', 'ineligible', 'locked', 'failed'].includes(s)) return 'bg-danger-subtle text-danger';
    return 'bg-primary-subtle text-primary';
  },

  statusBadge(status) {
    return `<span class="badge rounded-pill ${this.badgeClass(status)}">${this.esc(status)}</span>`;
  },

  formToObj(form) {
    const fd = new FormData(form);
    const obj = {};
    for (const [k, v] of fd.entries()) obj[k] = v;
    return obj;
  },

  setLoading(container, msg = 'Loading data...') {
    container.innerHTML = `<div class="text-center py-5 text-muted"><div class="spinner-border text-primary mb-2" role="status"></div><div>${this.esc(msg)}</div></div>`;
  },

  async refreshLookups() {
    this.lookups = await this.api('/api/dashboard/lookups');
    return this.lookups;
  },

  deptOptions(selected = '') {
    return (this.lookups?.departments || [])
      .map(d => `<option value="${d.id}" ${String(d.id) === String(selected) ? 'selected' : ''}>${this.esc(d.code)} - ${this.esc(d.name)}</option>`)
      .join('');
  },

  sectionOptions(selected = '') {
    return (this.lookups?.sections || [])
      .map(s => `<option value="${s.id}" ${String(s.id) === String(selected) ? 'selected' : ''}>${this.esc(s.dept_code)} Y${s.year}-S${s.semester} (${this.esc(s.section_name)})</option>`)
      .join('');
  },

  subjectOptions(selected = '') {
    return (this.lookups?.subjects || [])
      .map(s => `<option value="${s.id}" ${String(s.id) === String(selected) ? 'selected' : ''}>${this.esc(s.code)} - ${this.esc(s.name)}</option>`)
      .join('');
  },

  roomOptions(selected = '') {
    return (this.lookups?.classrooms || [])
      .map(r => `<option value="${r.id}" ${String(r.id) === String(selected) ? 'selected' : ''}>${this.esc(r.room_number)} (${this.esc(r.building)}, Cap ${r.capacity})</option>`)
      .join('');
  },

  facultyOptions(selected = '') {
    return (this.lookups?.faculty || [])
      .map(f => `<option value="${f.id}" ${String(f.id) === String(selected) ? 'selected' : ''}>${this.esc(f.full_name)} (${this.esc(f.dept_code)})</option>`)
      .join('');
  },

  formatDateTime(val) {
    if (!val) return '-';
    const d = new Date(val.includes('T') ? val : val.replace(' ', 'T') + 'Z');
    return isNaN(d) ? val : d.toLocaleString();
  }
};
