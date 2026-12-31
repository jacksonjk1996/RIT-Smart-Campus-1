// Smart Campus Management System - Main Application Shell, Login, Socket.IO & Router

(function () {
  const savedTheme = localStorage.getItem('scms_theme') || 'light';
  document.documentElement.setAttribute('data-theme', savedTheme);
  document.documentElement.setAttribute('data-bs-theme', savedTheme);

  SCMS.toggleTheme = function () {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.setAttribute('data-bs-theme', next);
    localStorage.setItem('scms_theme', next);
    const ico = document.getElementById('themeIcon');
    if (ico) ico.className = next === 'dark' ? 'bi bi-sun-fill' : 'bi bi-moon-stars-fill';
  };

  SCMS.connectSocket = function () {
    if (SCMS.socket) { try { SCMS.socket.disconnect(); } catch {} }
    SCMS.socket = io({ withCredentials: true });
    SCMS.socket.on('notification:new', notif => {
      SCMS.toast(notif.title + ': ' + notif.message, notif.type || 'info');
      SCMS.updateNotifBadge();
    });
  };

  SCMS.updateNotifBadge = async function () {
    try {
      const data = await SCMS.api('/api/system/notifications');
      const badge = document.getElementById('notifBadge');
      if (badge) {
        badge.textContent = data.unread_count;
        badge.classList.toggle('d-none', data.unread_count === 0);
      }
      const list = document.getElementById('notifDropdownList');
      if (list) {
        if (data.notifications.length === 0) {
          list.innerHTML = '<div class="text-center text-muted py-3 small">No notifications yet.</div>';
        } else {
          list.innerHTML = data.notifications.slice(0, 6).map(n => `
            <a class="dropdown-item py-2 border-bottom text-wrap ${n.is_read ? 'opacity-75' : 'fw-semibold'}" href="${SCMS.esc(n.link_hash || '#notifications')}" onclick="SCMS.markNotifRead(${n.id})">
              <div class="d-flex justify-content-between small"><span class="text-primary">${SCMS.esc(n.title)}</span><span class="text-muted">${n.is_read ? '' : '•'}</span></div>
              <div class="small text-muted fw-normal">${SCMS.esc(n.message)}</div>
            </a>
          `).join('');
        }
      }
    } catch {}
  };

  SCMS.markNotifRead = async function (id) {
    try { await SCMS.api(`/api/system/notifications/${id}/read`, { method: 'PATCH' }); SCMS.updateNotifBadge(); } catch {}
  };

  SCMS.renderLogin = async function () {
    SCMS.destroyChartsAndCleanups();
    if (SCMS.socket) { try { SCMS.socket.disconnect(); } catch {} SCMS.socket = null; }

    let pubCfg = { institution_name: 'Rathinam Institute of Technology, Athipalayam, Coimbatore', show_demo_access: false, show_demo_passwords: false, demo_accounts: [] };
    try {
      const r = await fetch('/api/auth/public-config');
      if (r.ok) pubCfg = await r.json();
    } catch {}

    const demoSectionHtml = pubCfg.show_demo_access ? `
      <hr class="my-3" />
      <div class="small fw-semibold text-muted mb-2">
        <i class="bi bi-info-circle me-1"></i>Demo Accounts
        ${pubCfg.show_demo_passwords ? '(click to fill ID &amp; password)' : '(click to fill User ID only &mdash; enter password manually)'}
      </div>
      <div class="d-flex flex-wrap gap-1">
        ${pubCfg.demo_accounts.map(a => `<span class="demo-pill" data-u="${SCMS.esc(a.id)}" ${a.password ? `data-p="${SCMS.esc(a.password)}"` : ''}>${SCMS.esc(a.label)}</span>`).join('')}
      </div>
      <div class="text-muted mt-2" style="font-size:11px">
        ${pubCfg.show_demo_passwords
          ? 'Demo credentials are enabled by Super Admin for evaluation.'
          : 'Password auto-fill is disabled by Super Admin. Only User IDs are shown.'}
      </div>
    ` : '';

    document.getElementById('app').innerHTML = `
      <div class="login-shell">
        <div class="login-hero">
          <div class="login-brand-badge"><i class="bi bi-mortarboard-fill"></i> ${SCMS.esc(pubCfg.institution_name)}</div>
          <h1>Smart Campus<br/>Management System</h1>
          <p>Unified academic and administrative automation platform with dynamic QR attendance, constraint-based timetables, real-time classroom monitoring, live bus tracking, exams, placements, library, and security workflows.</p>
          <div class="login-feature-grid">
            <div class="login-feature"><i class="bi bi-qr-code-scan fs-5 text-info"></i><span>Dynamic QR Attendance</span></div>
            <div class="login-feature"><i class="bi bi-broadcast-pin fs-5 text-warning"></i><span>Live Classroom Monitor</span></div>
            <div class="login-feature"><i class="bi bi-calendar3-week fs-5 text-success"></i><span>Auto Timetable Engine</span></div>
            <div class="login-feature"><i class="bi bi-bus-front fs-5 text-light"></i><span>GPS Campus Transit</span></div>
          </div>
          <div class="mt-4 small opacity-75">Integrated University ERP &bull; Powered by Node.js, Express, Socket.IO &amp; SQLite</div>
        </div>
        <div class="login-panel">
          <div class="login-card">
            <div class="d-flex align-items-center gap-2 mb-3">
              <div class="brand-icon text-white"><i class="bi bi-mortarboard-fill"></i></div>
              <div>
                <h4 class="fw-bold mb-0">Sign In</h4>
                <div class="small text-muted">Access your Smart Campus portal</div>
              </div>
            </div>
            <div id="loginError" class="alert alert-danger d-none py-2 small"></div>
            <form id="loginForm">
              <div class="mb-3">
                <label class="form-label fw-semibold small">User ID / Faculty ID / Register No / Email</label>
                <div class="input-group">
                  <span class="input-group-text"><i class="bi bi-person"></i></span>
                  <input type="text" class="form-control" id="loginIdentifier" placeholder="e.g. F1005, S1001, superadmin" required />
                </div>
              </div>
              <div class="mb-3">
                <label class="form-label fw-semibold small">Password</label>
                <div class="input-group">
                  <span class="input-group-text"><i class="bi bi-lock"></i></span>
                  <input type="password" class="form-control" id="loginPassword" placeholder="Enter password" required />
                  <button class="btn btn-outline-secondary" type="button" id="togglePwBtn"><i class="bi bi-eye"></i></button>
                </div>
              </div>
              <button type="submit" class="btn btn-primary w-100 py-2 fw-semibold" id="loginSubmitBtn">
                <i class="bi bi-box-arrow-in-right me-1"></i> Sign In to Campus Portal
              </button>
            </form>
            <div class="d-flex justify-content-between align-items-center mt-3 small">
              <a href="javascript:void(0)" id="forgotPwLink" class="text-decoration-none">Forgot password?</a>
              <span class="text-muted">Role-based access</span>
            </div>
            ${demoSectionHtml}
            <div class="mt-3 pt-2 border-top text-center">
              <button type="button" class="btn btn-sm btn-outline-danger w-100" onclick="SCMS.openAnonymousGrievanceModal()">
                <i class="bi bi-shield-exclamation me-1"></i>Anonymous Grievance &amp; Anti-Ragging Box
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    document.getElementById('togglePwBtn').onclick = () => {
      const inp = document.getElementById('loginPassword');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    };

    document.querySelectorAll('.demo-pill').forEach(el => {
      el.onclick = () => {
        document.getElementById('loginIdentifier').value = el.dataset.u;
        const pwInput = document.getElementById('loginPassword');
        if (el.dataset.p) {
          pwInput.value = el.dataset.p;
        } else {
          pwInput.value = '';
          pwInput.focus();
        }
      };
    });

    document.getElementById('forgotPwLink').onclick = () => {
      SCMS.openModal({
        title: '<i class="bi bi-shield-lock text-primary me-2"></i>Request Password Reset',
        size: 'modal-md',
        body: `
          <div class="alert alert-info small py-2 mb-3">
            <i class="bi bi-info-circle me-1"></i>
            For security, password resets require <strong>Super Admin approval</strong>. Your current password remains unchanged until the Super Admin approves your request.
          </div>
          <form id="forgotForm">
            <div class="mb-2">
              <label class="form-label small fw-semibold">User ID / Faculty ID / Register No / Email *</label>
              <input type="text" class="form-control form-control-sm" name="identifier" placeholder="e.g. F1003, S1001, or email" required />
            </div>
            <div class="mb-2">
              <label class="form-label small fw-semibold">Desired New Password (min 8 chars) *</label>
              <input type="password" class="form-control form-control-sm" name="newPassword" minlength="8" required />
            </div>
            <div class="mb-3">
              <label class="form-label small fw-semibold">Reason (Optional)</label>
              <input type="text" class="form-control form-control-sm" name="reason" placeholder="e.g. Forgot password" />
            </div>
            <button type="submit" class="btn btn-primary w-100">Send Request to Super Admin</button>
          </form>
          <div id="forgotResult" class="mt-3"></div>
        `,
        footer: '<button class="btn btn-secondary" data-bs-dismiss="modal">Close</button>'
      });
      document.getElementById('forgotForm').onsubmit = async e => {
        e.preventDefault();
        try {
          const d = await SCMS.api('/api/auth/forgot-password', { method: 'POST', body: SCMS.formToObj(e.target) });
          document.getElementById('forgotResult').innerHTML = `<div class="alert alert-success small mb-0"><i class="bi bi-check-circle-fill me-1"></i>${SCMS.esc(d.message)}</div>`;
          e.target.reset();
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };

    document.getElementById('loginForm').onsubmit = async e => {
      e.preventDefault();
      const errEl = document.getElementById('loginError');
      const btn = document.getElementById('loginSubmitBtn');
      errEl.classList.add('d-none');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Signing in...';
      try {
        const res = await SCMS.api('/api/auth/login', {
          method: 'POST',
          body: {
            identifier: document.getElementById('loginIdentifier').value.trim(),
            password: document.getElementById('loginPassword').value
          }
        });
        SCMS.user = res.user;
        await SCMS.refreshLookups();
        SCMS.renderShell();
        SCMS.connectSocket();
        const target = location.hash.replace('#', '') || res.user.home_route || 'dashboard';
        SCMS.navigate(target);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('d-none');
        btn.disabled = false;
        btn.innerHTML = '<i class="bi bi-box-arrow-in-right me-1"></i> Sign In to Campus Portal';
      }
    };
  };

  SCMS.renderShell = function () {
    const allowed = new Set(SCMS.user.allowed_modules || []);
    const grouped = {};
    for (const item of SCMS.NAV_ITEMS) {
      if (!allowed.has(item.key)) continue;
      if (!grouped[item.section]) grouped[item.section] = [];
      grouped[item.section].push(item);
    }

    const navHtml = Object.entries(grouped).map(([sec, items]) => `
      <div class="nav-section-title">${SCMS.esc(sec)}</div>
      ${items.map(it => `
        <a class="sidebar-link" data-route="${it.key}" href="#${it.key}">
          <i class="bi ${it.icon}"></i>
          <span class="nav-label">${SCMS.esc(it.label)}</span>
        </a>
      `).join('')}
    `).join('');

    const initials = (SCMS.user.full_name || 'U').split(' ').map(s => s[0]).slice(0, 2).join('').toUpperCase();
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';

    document.getElementById('app').innerHTML = `
      <div class="app-wrapper">
        <aside class="sidebar" id="sidebar">
          <div class="sidebar-brand">
            <div class="brand-icon"><i class="bi bi-mortarboard-fill"></i></div>
            <div class="brand-text">
              <div>Smart Campus</div>
              <div style="font-size:10.5px;color:#94a3b8;font-weight:500;">University ERP</div>
            </div>
          </div>
          <nav class="sidebar-nav">${navHtml}</nav>
        </aside>
        <div id="sidebarBackdrop" class="sidebar-backdrop d-none"></div>
        <div class="main-area">
          <header class="topbar">
            <div class="d-flex align-items-center gap-2">
              <button class="btn btn-sm btn-outline-secondary" id="sidebarToggleBtn" title="Toggle sidebar"><i class="bi bi-list fs-5"></i></button>
              <div class="topbar-search d-none d-md-block">
                <i class="bi bi-search search-ico"></i>
                <input type="text" id="globalSearchInput" placeholder="Search students, faculty, rooms, books..." autocomplete="off" />
                <div id="globalSearchResults" class="search-dropdown d-none"></div>
              </div>
            </div>
            <div class="d-flex align-items-center gap-2">
              <button class="btn btn-sm btn-outline-secondary" id="themeToggleBtn" title="Toggle light/dark theme">
                <i id="themeIcon" class="bi ${isDark ? 'bi-sun-fill' : 'bi-moon-stars-fill'}"></i>
              </button>
              <div class="dropdown">
                <button class="btn btn-sm btn-outline-secondary position-relative" data-bs-toggle="dropdown" id="notifBellBtn">
                  <i class="bi bi-bell-fill"></i>
                  <span id="notifBadge" class="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-danger d-none" style="font-size:10px">0</span>
                </button>
                <div class="dropdown-menu dropdown-menu-end shadow p-0" style="width:320px">
                  <div class="px-3 py-2 border-bottom d-flex justify-content-between align-items-center">
                    <strong class="small">Notifications</strong>
                    <a href="#notifications" class="small text-decoration-none">View All</a>
                  </div>
                  <div id="notifDropdownList" style="max-height:300px;overflow-y:auto"></div>
                </div>
              </div>
              <div class="dropdown">
                <button class="btn btn-sm btn-light border d-flex align-items-center gap-2 py-1 px-2" data-bs-toggle="dropdown">
                  <span class="rounded-circle bg-primary text-white d-inline-flex align-items-center justify-content-center fw-bold" style="width:28px;height:28px;font-size:11px">${SCMS.esc(initials)}</span>
                  <span class="d-none d-sm-inline text-start lh-1">
                    <span class="d-block fw-semibold small">${SCMS.esc(SCMS.user.full_name)}</span>
                    <span class="d-block text-muted" style="font-size:10.5px">${SCMS.esc(SCMS.user.role_name)}</span>
                  </span>
                  <i class="bi bi-chevron-down small"></i>
                </button>
                <ul class="dropdown-menu dropdown-menu-end shadow">
                  <li class="px-3 py-2 border-bottom small">
                    <div class="fw-bold">${SCMS.esc(SCMS.user.full_name)}</div>
                    <div class="text-muted">${SCMS.esc(SCMS.user.email)}</div>
                  </li>
                  <li><a class="dropdown-item" href="#digital_id"><i class="bi bi-card-heading me-2"></i>My Digital ID Card</a></li>
                  <li><a class="dropdown-item" href="javascript:void(0)" id="changePwMenu"><i class="bi bi-key me-2"></i>Change Password</a></li>
                  <li><a class="dropdown-item" href="javascript:void(0)" id="loginHistoryMenu"><i class="bi bi-clock-history me-2"></i>Login History</a></li>
                  <li><hr class="dropdown-divider" /></li>
                  <li><a class="dropdown-item text-danger" href="javascript:void(0)" id="logoutBtn"><i class="bi bi-box-arrow-right me-2"></i>Logout</a></li>
                </ul>
              </div>
            </div>
          </header>
          <main class="page-content">
            <div class="breadcrumb-bar">
              <div>
                <h2 id="pageTitle">Dashboard</h2>
                <div class="breadcrumb-trail" id="pageBreadcrumb">Home / Dashboard</div>
              </div>
              <div id="pageActions"></div>
            </div>
            <div id="pageContainer"></div>
          </main>
        </div>
      </div>
    `;

    const sidebar = document.getElementById('sidebar');
    const backdrop = document.getElementById('sidebarBackdrop');
    document.getElementById('sidebarToggleBtn').onclick = () => {
      if (window.innerWidth < 992) {
        sidebar.classList.toggle('mobile-open');
        backdrop.classList.toggle('d-none');
      } else {
        sidebar.classList.toggle('collapsed');
      }
    };
    backdrop.onclick = () => { sidebar.classList.remove('mobile-open'); backdrop.classList.add('d-none'); };
    document.getElementById('themeToggleBtn').onclick = SCMS.toggleTheme;
    document.getElementById('logoutBtn').onclick = async () => {
      await SCMS.api('/api/auth/logout', { method: 'POST' });
      SCMS.user = null;
      location.hash = '';
      SCMS.renderLogin();
    };
    document.getElementById('changePwMenu').onclick = SCMS.openChangePasswordModal;
    document.getElementById('loginHistoryMenu').onclick = SCMS.openLoginHistoryModal;
    document.getElementById('notifBellBtn').onclick = () => SCMS.updateNotifBadge();

    // Global search
    let sTimer = null;
    const sInput = document.getElementById('globalSearchInput');
    const sBox = document.getElementById('globalSearchResults');
    sInput.addEventListener('input', () => {
      clearTimeout(sTimer);
      const q = sInput.value.trim();
      if (q.length < 2) { sBox.classList.add('d-none'); return; }
      sTimer = setTimeout(async () => {
        try {
          const data = await SCMS.api(`/api/dashboard/search?q=${encodeURIComponent(q)}`);
          if (data.results.length === 0) {
            sBox.innerHTML = '<div class="p-3 text-muted small text-center">No matching records found.</div>';
          } else {
            sBox.innerHTML = data.results.map(r => `
              <div class="search-result-item" data-hash="${SCMS.esc(r.hash)}">
                <div><div class="fw-semibold small">${SCMS.esc(r.title)}</div><div class="text-muted" style="font-size:11px">${SCMS.esc(r.subtitle)}</div></div>
                <span class="badge bg-primary-subtle text-primary">${SCMS.esc(r.type)}</span>
              </div>
            `).join('');
            sBox.querySelectorAll('.search-result-item').forEach(el => {
              el.onclick = () => { sBox.classList.add('d-none'); sInput.value = ''; location.hash = el.dataset.hash; };
            });
          }
          sBox.classList.remove('d-none');
        } catch {}
      }, 260);
    });
    document.addEventListener('click', e => {
      if (!sInput.contains(e.target) && !sBox.contains(e.target)) sBox.classList.add('d-none');
    });

    SCMS.updateNotifBadge();
  };

  SCMS.openChangePasswordModal = function () {
    SCMS.openModal({
      title: 'Change Password',
      size: 'modal-md',
      body: `
        <form id="changePwForm">
          <div class="mb-3"><label class="form-label small fw-semibold">Current Password</label><input type="password" name="currentPassword" class="form-control" required /></div>
          <div class="mb-3"><label class="form-label small fw-semibold">New Password (min 8 chars)</label><input type="password" name="newPassword" class="form-control" minlength="8" required /></div>
        </form>
      `,
      footer: '<button class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button><button class="btn btn-primary" id="savePwBtn">Update Password</button>'
    });
    document.getElementById('savePwBtn').onclick = async () => {
      try {
        const res = await SCMS.api('/api/auth/change-password', { method: 'POST', body: SCMS.formToObj(document.getElementById('changePwForm')) });
        SCMS.toast(res.message, 'success');
        SCMS.closeModal();
      } catch (err) { SCMS.toast(err.message, 'danger'); }
    };
  };

  SCMS.openLoginHistoryModal = async function () {
    try {
      const data = await SCMS.api('/api/auth/login-history');
      SCMS.openModal({
        title: 'Account Login History',
        body: `
          <div class="table-responsive"><table class="table table-sm table-hover">
            <thead><tr><th>Time</th><th>Status</th><th>Attempted</th><th>IP</th><th>Details</th></tr></thead>
            <tbody>${data.history.map(h => `
              <tr>
                <td>${SCMS.formatDateTime(h.created_at)}</td>
                <td>${SCMS.statusBadge(h.status)}</td>
                <td>${SCMS.esc(h.username_attempted || h.username || '-')}</td>
                <td class="small">${SCMS.esc(h.ip_address || '-')}</td>
                <td class="small text-muted">${SCMS.esc(h.failure_reason || '-')}</td>
              </tr>`).join('')}
            </tbody>
          </table></div>
        `
      });
    } catch (err) { SCMS.toast(err.message, 'danger'); }
  };

  SCMS.navigate = async function (routeKey) {
    if (!SCMS.user) return SCMS.renderLogin();
    const allowed = SCMS.user.allowed_modules || [];
    let key = routeKey || 'dashboard';
    if (!SCMS.pages[key] || !allowed.includes(key)) {
      key = allowed.includes('dashboard') ? 'dashboard' : (allowed[0] || 'dashboard');
    }
    SCMS.currentRoute = key;
    SCMS.destroyChartsAndCleanups();

    document.querySelectorAll('.sidebar-link').forEach(a => a.classList.toggle('active', a.dataset.route === key));
    const sidebar = document.getElementById('sidebar');
    if (sidebar && window.innerWidth < 992) {
      sidebar.classList.remove('mobile-open');
      document.getElementById('sidebarBackdrop')?.classList.add('d-none');
    }

    const navMeta = SCMS.NAV_ITEMS.find(n => n.key === key) || { label: 'Dashboard', section: 'Home' };
    document.getElementById('pageTitle').textContent = navMeta.label;
    document.getElementById('pageBreadcrumb').textContent = `Smart Campus / ${navMeta.section} / ${navMeta.label}`;
    document.getElementById('pageActions').innerHTML = '';

    const container = document.getElementById('pageContainer');
    SCMS.setLoading(container);
    try {
      await SCMS.pages[key](container, document.getElementById('pageActions'));
    } catch (err) {
      container.innerHTML = `<div class="alert alert-danger"><i class="bi bi-exclamation-triangle me-2"></i>${SCMS.esc(err.message)}</div>`;
    }
  };

  window.addEventListener('hashchange', () => {
    if (SCMS.user) {
      SCMS.navigate(location.hash.replace('#', ''));
    }
  });

  // Boot
  (async function init() {
    try {
      const me = await SCMS.api('/api/auth/me');
      SCMS.user = me.user;
      await SCMS.refreshLookups();
      SCMS.renderShell();
      SCMS.connectSocket();
      SCMS.navigate(location.hash.replace('#', '') || me.user.home_route || 'dashboard');
    } catch {
      SCMS.renderLogin();
    }
  })();
})();
