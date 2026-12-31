// Daily Campus News Bulletins (PDF Upload by News Incharge; View & Download for ALL users)
SCMS.registerPage('daily_news', async (container, actions) => {
  const canManage = SCMS.hasRole('super_admin', 'principal', 'news_incharge');
  let filter = { search: '', category: '', date: '', include_archived: canManage ? 'true' : '' };

  SCMS.registerCleanup(() => {
    if (SCMS.socket) SCMS.socket.off('news:published');
  });

  actions.innerHTML = canManage
    ? `<button class="btn btn-sm btn-primary" id="uploadNewsBtn"><i class="bi bi-file-earmark-arrow-up me-1"></i>Upload Daily News PDF</button>`
    : '';

  container.innerHTML = `
    <div class="erp-card mb-3">
      <div class="row g-2 align-items-end">
        <div class="col-md-4"><label class="form-label small fw-semibold mb-1">Search</label><input id="newsSearch" class="form-control form-control-sm" placeholder="Search title, summary, category..." /></div>
        <div class="col-md-3"><label class="form-label small fw-semibold mb-1">Category</label><select id="newsCategory" class="form-select form-select-sm"><option value="">All Categories</option></select></div>
        <div class="col-md-3"><label class="form-label small fw-semibold mb-1">Edition Date</label><input type="date" id="newsDate" class="form-control form-control-sm" /></div>
        <div class="col-md-2 d-flex gap-1">
          <button class="btn btn-sm btn-navy flex-fill" id="newsFilterBtn">Filter</button>
          <button class="btn btn-sm btn-outline-secondary" id="newsResetBtn" title="Reset"><i class="bi bi-x-lg"></i></button>
        </div>
      </div>
    </div>
    <div id="newsGrid" class="row g-3"></div>
  `;

  function fmtSize(bytes) {
    if (!bytes) return 'PDF';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  async function loadNews() {
    const qs = new URLSearchParams(Object.entries(filter).filter(([, v]) => v !== '')).toString();
    const data = await SCMS.api(`/api/daily-news?${qs}`);

    const catSel = document.getElementById('newsCategory');
    const curCat = filter.category;
    catSel.innerHTML = `<option value="">All Categories</option>` +
      data.categories.map(c => `<option value="${SCMS.esc(c)}" ${c === curCat ? 'selected' : ''}>${SCMS.esc(c)}</option>`).join('');

    const grid = document.getElementById('newsGrid');
    if (data.bulletins.length === 0) {
      grid.innerHTML = `<div class="col-12"><div class="erp-card text-center text-muted py-5"><i class="bi bi-newspaper fs-1 d-block mb-2 opacity-50"></i>No daily news PDF bulletins found.</div></div>`;
      return;
    }

    grid.innerHTML = data.bulletins.map(n => `
      <div class="col-md-6 col-xl-4">
        <div class="erp-card h-100 d-flex flex-column ${n.is_pinned ? 'border-primary border-2' : ''}">
          <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
            <div class="d-flex flex-wrap gap-1">
              <span class="badge bg-info-subtle text-info">${SCMS.esc(n.category)}</span>
              ${n.is_pinned ? '<span class="badge bg-primary"><i class="bi bi-pin-angle-fill me-1"></i>Pinned</span>' : ''}
              ${n.status === 'archived' ? '<span class="badge bg-secondary">Archived</span>' : ''}
            </div>
            <span class="badge bg-danger-subtle text-danger"><i class="bi bi-file-earmark-pdf-fill me-1"></i>${fmtSize(n.file_size)}</span>
          </div>

          <h5 class="fw-bold mb-1">${SCMS.esc(n.title)}</h5>
          <div class="small text-primary fw-semibold mb-2"><i class="bi bi-calendar3 me-1"></i>${SCMS.esc(n.news_date)}</div>
          <p class="small text-muted flex-grow-1">${SCMS.esc(n.summary || 'Click View PDF to read the full daily campus bulletin.')}</p>

          <div class="d-flex justify-content-between align-items-center small text-muted mb-2 pt-2 border-top">
            <span><i class="bi bi-person me-1"></i>${SCMS.esc(n.uploaded_by_name)}</span>
            <span><i class="bi bi-eye me-1"></i>${n.view_count} &nbsp;<i class="bi bi-download me-1"></i>${n.download_count}</span>
          </div>

          <div class="d-flex flex-wrap gap-2">
            <button class="btn btn-sm btn-primary flex-fill" onclick="SCMS.viewNewsPdf(${n.id}, '${SCMS.esc(n.title)}')"><i class="bi bi-eye me-1"></i>View PDF</button>
            <a href="/api/daily-news/${n.id}/download" class="btn btn-sm btn-teal flex-fill"><i class="bi bi-download me-1"></i>Download</a>
          </div>
          ${canManage ? `
            <div class="d-flex gap-1 mt-2 pt-2 border-top justify-content-end">
              <button class="btn btn-sm btn-outline-primary py-0" onclick="SCMS.togglePinNews(${n.id}, ${n.is_pinned ? 0 : 1})">${n.is_pinned ? 'Unpin' : 'Pin'}</button>
              <button class="btn btn-sm btn-outline-secondary py-0" onclick="SCMS.toggleArchiveNews(${n.id}, '${n.status === 'published' ? 'archived' : 'published'}')">${n.status === 'published' ? 'Archive' : 'Publish'}</button>
              <button class="btn btn-sm btn-outline-danger py-0" onclick="SCMS.deleteNews(${n.id}, '${SCMS.esc(n.title)}')">Delete</button>
            </div>
          ` : ''}
        </div>
      </div>
    `).join('');
  }

  SCMS.viewNewsPdf = (id, title) => {
    const viewUrl = `/api/daily-news/${id}/view`;
    SCMS.openModal({
      title: `<i class="bi bi-file-earmark-pdf-fill text-danger me-2"></i>${SCMS.esc(title)}`,
      size: 'modal-xl',
      body: `
        <div class="ratio" style="--bs-aspect-ratio: 72%; min-height: 540px;">
          <iframe src="${viewUrl}" style="width:100%;height:100%;border:1px solid var(--border);border-radius:8px;background:#fff" title="${SCMS.esc(title)}"></iframe>
        </div>
      `,
      footer: `
        <a href="${viewUrl}?track=0" target="_blank" class="btn btn-outline-primary"><i class="bi bi-box-arrow-up-right me-1"></i>Open in New Tab</a>
        <a href="/api/daily-news/${id}/download" class="btn btn-teal"><i class="bi bi-download me-1"></i>Download PDF</a>
        <button class="btn btn-secondary" data-bs-dismiss="modal">Close</button>
      `
    });
    // Refresh counts gently after modal opens
    setTimeout(() => { if (SCMS.currentRoute === 'daily_news') loadNews(); }, 1000);
  };

  SCMS.togglePinNews = async (id, pin) => {
    await SCMS.api(`/api/daily-news/${id}`, { method: 'PATCH', body: { is_pinned: Boolean(pin) } });
    SCMS.toast(pin ? 'Bulletin pinned!' : 'Bulletin unpinned.', 'info');
    loadNews();
  };

  SCMS.toggleArchiveNews = async (id, status) => {
    await SCMS.api(`/api/daily-news/${id}`, { method: 'PATCH', body: { status } });
    SCMS.toast(`Bulletin ${status}.`, 'info');
    loadNews();
  };

  SCMS.deleteNews = (id, title) => {
    SCMS.confirmDialog(`Permanently delete daily news bulletin "${title}" and its PDF file?`, async () => {
      await SCMS.api(`/api/daily-news/${id}`, { method: 'DELETE' });
      SCMS.toast('Bulletin deleted.', 'success');
      loadNews();
    }, 'Delete Daily News');
  };

  document.getElementById('newsFilterBtn').onclick = () => {
    filter.search = document.getElementById('newsSearch').value.trim();
    filter.category = document.getElementById('newsCategory').value;
    filter.date = document.getElementById('newsDate').value;
    loadNews();
  };
  document.getElementById('newsResetBtn').onclick = () => {
    filter.search = ''; filter.category = ''; filter.date = '';
    document.getElementById('newsSearch').value = '';
    document.getElementById('newsCategory').value = '';
    document.getElementById('newsDate').value = '';
    loadNews();
  };

  if (canManage) {
    document.getElementById('uploadNewsBtn').onclick = () => {
      SCMS.openModal({
        title: '<i class="bi bi-file-earmark-arrow-up text-primary me-2"></i>Upload Daily News Bulletin (PDF)',
        size: 'modal-md',
        body: `<form id="uploadNewsForm" class="row g-2">
          <div class="col-12"><label class="form-label small fw-semibold">Bulletin Title *</label><input name="title" class="form-control form-control-sm" placeholder="e.g. Daily Campus News — Dec 27 Edition" required /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Edition Date *</label><input type="date" name="news_date" class="form-control form-control-sm" value="${new Date().toISOString().slice(0,10)}" required /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Category</label><select name="category" class="form-select form-select-sm"><option>Campus Bulletin</option><option>Circular / Notice</option><option>Exam Update</option><option>Placement News</option><option>Events &amp; Sports</option><option>Academic Notice</option></select></div>
          <div class="col-12"><label class="form-label small fw-semibold">Short Summary / Highlights</label><textarea name="summary" class="form-control form-control-sm" rows="2" placeholder="Key headlines in today's PDF..."></textarea></div>
          <div class="col-12"><label class="form-label small fw-semibold">PDF File * (max 15 MB)</label><input type="file" name="pdf" accept=".pdf,application/pdf" class="form-control form-control-sm" required /></div>
          <div class="col-12"><div class="form-check"><input class="form-check-input" type="checkbox" name="is_pinned" value="1" id="pinNewsChk" /><label class="form-check-label small" for="pinNewsChk">Pin to top of Daily News</label></div></div>
        </form>`,
        footer: '<button class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button><button class="btn btn-primary" id="submitNewsPdfBtn">Publish PDF</button>'
      });
      document.getElementById('submitNewsPdfBtn').onclick = async () => {
        const f = document.getElementById('uploadNewsForm');
        if (!f.reportValidity()) return;
        const btn = document.getElementById('submitNewsPdfBtn');
        btn.disabled = true;
        try {
          const res = await SCMS.api('/api/daily-news', { method: 'POST', body: new FormData(f) });
          SCMS.toast(res.message, 'success');
          SCMS.closeModal();
          loadNews();
        } catch (err) {
          SCMS.toast(err.message, 'danger');
          btn.disabled = false;
        }
      };
    };
  }

  if (SCMS.socket) {
    SCMS.socket.on('news:published', () => {
      if (SCMS.currentRoute === 'daily_news') loadNews();
    });
  }

  await loadNews();
});
