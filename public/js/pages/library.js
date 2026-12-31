SCMS.registerPage('library', async (container, actions) => {
  const isStaff = SCMS.hasRole('super_admin', 'principal');
  let search = '';
  let category = '';

  actions.innerHTML = isStaff ? `
    <div class="d-flex gap-2">
      <button class="btn btn-sm btn-teal" id="issueBookBtn"><i class="bi bi-qr-code-scan me-1"></i>Issue Book</button>
      <button class="btn btn-sm btn-primary" id="addBookBtn"><i class="bi bi-plus-lg me-1"></i>Add Book</button>
    </div>` : '';

  const data = await SCMS.api('/api/library');

  container.innerHTML = `
    <ul class="nav nav-tabs mb-3">
      <li class="nav-item"><button class="nav-link active" data-bs-toggle="tab" data-bs-target="#libCatTab">Book Catalog (${data.books.length})</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#libTxTab">${isStaff ? 'Issue / Return Transactions' : 'My Borrowing History'} (${data.transactions.length})</button></li>
      <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#libOvdTab">Overdue (${data.overdue.length})</button></li>
    </ul>

    <div class="tab-content">
      <div class="tab-pane fade show active" id="libCatTab">
        <div class="erp-card">
          <div class="row g-2 mb-3">
            <div class="col-md-6"><input id="libSearch" class="form-control form-control-sm" placeholder="Search title, author, ISBN, accession no..." /></div>
            <div class="col-md-4"><select id="libCategory" class="form-select form-select-sm"><option value="">All Categories</option>${data.categories.map(c => `<option>${SCMS.esc(c)}</option>`).join('')}</select></div>
            <div class="col-md-2"><button id="libFilterBtn" class="btn btn-sm btn-navy w-100">Search</button></div>
          </div>
          <div class="table-responsive"><table class="table table-sm table-hover mb-0">
            <thead><tr><th>Acc No</th><th>Title &amp; Author</th><th>Category</th><th>Shelf</th><th>Available / Total</th><th class="text-end">QR</th></tr></thead>
            <tbody id="libBooksBody"></tbody>
          </table></div>
        </div>
      </div>

      <div class="tab-pane fade" id="libTxTab">
        <div class="erp-card">
          <div class="table-responsive"><table class="table table-sm table-hover mb-0">
            <thead><tr><th>Book</th><th>Borrower</th><th>Issued</th><th>Due</th><th>Fine</th><th>Status</th>${isStaff ? '<th class="text-end">Action</th>' : ''}</tr></thead>
            <tbody>${data.transactions.map(t => `
              <tr>
                <td><strong>${SCMS.esc(t.accession_no)}</strong> — ${SCMS.esc(t.title)}</td>
                <td class="small">${SCMS.esc(t.borrower_name)} (${SCMS.esc(t.borrower_code)})</td>
                <td class="small">${SCMS.esc(t.issue_date)}</td>
                <td class="small">${SCMS.esc(t.due_date)}</td>
                <td class="${t.computed_fine > 0 ? 'text-danger fw-bold' : ''}">₹${t.computed_fine || 0}</td>
                <td>${SCMS.statusBadge(t.status)}</td>
                ${isStaff ? `<td class="text-end">${t.status !== 'returned' ? `<button class="btn btn-sm btn-success py-0" onclick="SCMS.returnBook(${t.id})">Return</button>` : '-'}</td>` : ''}
              </tr>
            `).join('') || '<tr><td colspan="7" class="text-muted text-center py-3">No transactions.</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>

      <div class="tab-pane fade" id="libOvdTab">
        <div class="erp-card">
          <div class="table-responsive"><table class="table table-sm mb-0">
            <thead><tr><th>Book</th><th>Borrower</th><th>Due Date</th><th>Accrued Fine (₹${data.fine_per_day}/day)</th></tr></thead>
            <tbody>${data.overdue.map(t => `<tr><td>${SCMS.esc(t.title)} (${SCMS.esc(t.accession_no)})</td><td>${SCMS.esc(t.borrower_name)}</td><td class="text-danger fw-bold">${SCMS.esc(t.due_date)}</td><td class="text-danger fw-bold">₹${t.computed_fine}</td></tr>`).join('') || '<tr><td colspan="4" class="text-success text-center py-3">No overdue books!</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>
    </div>
  `;

  function renderBooks(books) {
    document.getElementById('libBooksBody').innerHTML = books.map(b => `
      <tr>
        <td class="fw-bold text-primary">${SCMS.esc(b.accession_no)}</td>
        <td><div class="fw-semibold">${SCMS.esc(b.title)}</div><div class="small text-muted">${SCMS.esc(b.author)} ${b.isbn ? '&bull; ISBN ' + SCMS.esc(b.isbn) : ''}</div></td>
        <td class="small">${SCMS.esc(b.category)}</td>
        <td class="small">${SCMS.esc(b.shelf_location || '-')}</td>
        <td><span class="badge ${b.available_copies > 0 ? 'bg-success-subtle text-success' : 'bg-danger-subtle text-danger'}">${b.available_copies} / ${b.total_copies}</span></td>
        <td class="text-end"><button class="btn btn-sm btn-outline-secondary py-0" onclick="SCMS.showBookQr(${b.id})"><i class="bi bi-qr-code"></i></button></td>
      </tr>
    `).join('') || '<tr><td colspan="6" class="text-center text-muted py-3">No matching books.</td></tr>';
  }
  renderBooks(data.books);

  document.getElementById('libFilterBtn').onclick = async () => {
    search = document.getElementById('libSearch').value.trim();
    category = document.getElementById('libCategory').value;
    const qs = new URLSearchParams({ search, category }).toString();
    renderBooks((await SCMS.api(`/api/library?${qs}`)).books);
  };

  SCMS.showBookQr = async (id) => {
    const d = await SCMS.api(`/api/library/books/${id}/qr`);
    SCMS.openModal({
      title: `Book QR — ${SCMS.esc(d.book.accession_no)}`,
      size: 'modal-sm',
      body: `<div class="text-center"><img src="${d.qr_data_url}" class="img-fluid border rounded p-2" /><div class="fw-bold mt-2">${SCMS.esc(d.book.title)}</div><div class="small text-muted">${SCMS.esc(d.book.qr_code_value)}</div></div>`
    });
  };
  SCMS.returnBook = async (txId) => {
    const res = await SCMS.api(`/api/library/return/${txId}`, { method: 'POST', body: { fine_paid: true } });
    SCMS.toast(res.message, 'success');
    SCMS.navigate('library');
  };

  if (isStaff) {
    document.getElementById('addBookBtn').onclick = () => {
      SCMS.openModal({
        title: 'Add Book to Library',
        size: 'modal-md',
        body: `<form id="bkForm" class="row g-2">
          <div class="col-4"><label class="form-label small fw-semibold">Accession No *</label><input name="accession_no" class="form-control form-control-sm" placeholder="ACC-1006" required /></div>
          <div class="col-8"><label class="form-label small fw-semibold">Title *</label><input name="title" class="form-control form-control-sm" required /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Author *</label><input name="author" class="form-control form-control-sm" required /></div>
          <div class="col-6"><label class="form-label small fw-semibold">Category *</label><input name="category" class="form-control form-control-sm" value="Computer Science" required /></div>
          <div class="col-4"><label class="form-label small fw-semibold">ISBN</label><input name="isbn" class="form-control form-control-sm" /></div>
          <div class="col-4"><label class="form-label small fw-semibold">Copies</label><input type="number" name="total_copies" class="form-control form-control-sm" value="5" /></div>
          <div class="col-4"><label class="form-label small fw-semibold">Shelf</label><input name="shelf_location" class="form-control form-control-sm" placeholder="Rack C-02" /></div>
        </form>`,
        footer: '<button class="btn btn-primary" id="saveBkBtn">Add Book</button>'
      });
      document.getElementById('saveBkBtn').onclick = async () => {
        try {
          await SCMS.api('/api/library/books', { method: 'POST', body: SCMS.formToObj(document.getElementById('bkForm')) });
          SCMS.toast('Book added!', 'success');
          SCMS.closeModal();
          SCMS.navigate('library');
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };

    document.getElementById('issueBookBtn').onclick = () => {
      SCMS.openModal({
        title: 'Issue Book (Select or Scan QR)',
        size: 'modal-md',
        body: `<form id="issBkForm" class="row g-2">
          <div class="col-12"><label class="form-label small fw-semibold">Select Book</label><select name="book_id" class="form-select form-select-sm">${data.books.filter(b => b.available_copies > 0).map(b => `<option value="${b.id}">${SCMS.esc(b.accession_no)} - ${SCMS.esc(b.title)} (${b.available_copies} avail)</option>`).join('')}</select></div>
          <div class="col-12"><label class="form-label small fw-semibold">Or Book QR / Accession Code</label><input name="book_qr" class="form-control form-control-sm" placeholder="BOOK:ACC-1001" /></div>
          <div class="col-8"><label class="form-label small fw-semibold">Borrower</label><select name="user_id" class="form-select form-select-sm">${data.borrowers.map(u => `<option value="${u.id}">${SCMS.esc(u.username)} - ${SCMS.esc(u.full_name)} (${SCMS.esc(u.role_code)})</option>`).join('')}</select></div>
          <div class="col-4"><label class="form-label small fw-semibold">Loan Days</label><input type="number" name="due_days" class="form-control form-control-sm" value="14" /></div>
        </form>`,
        footer: '<button class="btn btn-teal" id="confirmIssueBtn">Issue Book</button>'
      });
      document.getElementById('confirmIssueBtn').onclick = async () => {
        try {
          const res = await SCMS.api('/api/library/issue', { method: 'POST', body: SCMS.formToObj(document.getElementById('issBkForm')) });
          SCMS.toast(res.message, 'success');
          SCMS.closeModal();
          SCMS.navigate('library');
        } catch (err) { SCMS.toast(err.message, 'danger'); }
      };
    };
  }
});
