const express = require('express');
const QRCode = require('qrcode');
const { db } = require('../db/database');
const { requireAuth, requireRoles, ROLES } = require('../middleware/auth');
const { todayStr, getSetting, createNotification, logAudit } = require('../utils/helpers');

const router = express.Router();
const LIB_ROLES = [ROLES.SUPER_ADMIN, ROLES.PRINCIPAL];

function calcFine(dueDateStr, finePerDay) {
  const due = new Date(`${dueDateStr}T00:00:00`);
  const now = new Date(`${todayStr()}T00:00:00`);
  const diffDays = Math.floor((now - due) / (1000 * 60 * 60 * 24));
  return diffDays > 0 ? diffDays * finePerDay : 0;
}

// List books, categories, transactions, overdue reports
router.get('/', requireAuth, (req, res) => {
  const { search, category } = req.query;
  const finePerDay = Number(getSetting('library_fine_per_day', 5));
  let where = ' WHERE b.is_active = 1';
  const params = [];
  if (search) {
    where += ' AND (b.title LIKE ? OR b.author LIKE ? OR b.isbn LIKE ? OR b.accession_no LIKE ?)';
    const q = `%${search}%`;
    params.push(q, q, q, q);
  }
  if (category) {
    where += ' AND b.category = ?';
    params.push(category);
  }

  const books = db.prepare(`SELECT b.* FROM library_books b ${where} ORDER BY b.title`).all(...params);
  const categories = db.prepare('SELECT DISTINCT category FROM library_books WHERE is_active = 1 ORDER BY category').all().map(r => r.category);

  const isStaff = LIB_ROLES.includes(req.user.role_code);
  let txSql = `
    SELECT lt.*, b.title, b.accession_no, b.author, u.full_name AS borrower_name, u.username AS borrower_code, s.register_number
    FROM library_transactions lt
    JOIN library_books b ON b.id = lt.book_id
    JOIN users u ON u.id = lt.user_id
    LEFT JOIN students s ON s.id = lt.student_id
  `;
  const txParams = [];
  if (!isStaff) {
    txSql += ' WHERE lt.user_id = ?';
    txParams.push(req.user.id);
  }
  const rawTx = db.prepare(txSql + ' ORDER BY lt.id DESC LIMIT 100').all(...txParams);
  const today = todayStr();
  const transactions = rawTx.map(t => {
    const isOverdue = (t.status === 'issued' || t.status === 'overdue') && t.due_date < today;
    const computedFine = isOverdue ? calcFine(t.due_date, finePerDay) : t.fine_amount;
    return { ...t, status: isOverdue ? 'overdue' : t.status, computed_fine: computedFine };
  });

  const overdue = transactions.filter(t => t.status === 'overdue');
  const borrowers = isStaff
    ? db.prepare("SELECT u.id, u.username, u.full_name, u.role_code FROM users u WHERE u.is_active = 1 ORDER BY u.full_name").all()
    : [];

  res.json({ books, categories, transactions, overdue, borrowers, fine_per_day: finePerDay });
});

// Add book
router.post('/books', requireAuth, requireRoles(...LIB_ROLES), (req, res) => {
  const b = req.body;
  if (!b.accession_no || !b.title || !b.author || !b.category) {
    return res.status(400).json({ error: 'Accession number, title, author, and category are required.' });
  }
  const acc = b.accession_no.trim().toUpperCase();
  const copies = Math.max(1, Number(b.total_copies) || 1);
  try {
    const info = db.prepare(`
      INSERT INTO library_books (isbn, accession_no, title, author, publisher, category, edition, total_copies, available_copies, shelf_location, qr_code_value)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(b.isbn || null, acc, b.title.trim(), b.author.trim(), b.publisher || null, b.category.trim(), b.edition || null, copies, copies, b.shelf_location || null, `BOOK:${acc}`);
    res.status(201).json({ message: 'Book added to catalog.', id: info.lastInsertRowid });
  } catch {
    res.status(409).json({ error: 'Accession number already exists.' });
  }
});

// Generate book QR code
router.get('/books/:id/qr', requireAuth, async (req, res) => {
  const book = db.prepare('SELECT accession_no, title, qr_code_value FROM library_books WHERE id = ?').get(Number(req.params.id));
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  const qrDataUrl = await QRCode.toDataURL(book.qr_code_value, { width: 220, margin: 1 });
  res.json({ book, qr_data_url: qrDataUrl });
});

// Issue book (by book_id OR QR accession code)
router.post('/issue', requireAuth, requireRoles(...LIB_ROLES), (req, res) => {
  let { book_id, book_qr, borrower_identifier, user_id, due_days } = req.body;
  let book = null;
  if (book_qr) {
    const code = String(book_qr).replace(/^BOOK:/i, '').trim();
    book = db.prepare('SELECT * FROM library_books WHERE UPPER(accession_no) = UPPER(?) OR qr_code_value = ?').get(code, book_qr);
  } else if (book_id) {
    book = db.prepare('SELECT * FROM library_books WHERE id = ?').get(Number(book_id));
  }
  if (!book || book.available_copies < 1) {
    return res.status(400).json({ error: 'Book not found or no copies available.' });
  }

  let borrower = null;
  if (user_id) {
    borrower = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(user_id));
  } else if (borrower_identifier) {
    borrower = db.prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)').get(borrower_identifier, borrower_identifier);
  }
  if (!borrower) return res.status(404).json({ error: 'Borrower user not found.' });

  const student = db.prepare('SELECT id FROM students WHERE user_id = ?').get(borrower.id);
  const loanDays = Number(due_days) || Number(getSetting('library_loan_days', 14));
  const issueDate = todayStr();
  const due = new Date(); due.setDate(due.getDate() + loanDays);
  const dueDate = due.toISOString().slice(0, 10);

  db.transaction(() => {
    db.prepare('UPDATE library_books SET available_copies = available_copies - 1 WHERE id = ?').run(book.id);
    db.prepare(`
      INSERT INTO library_transactions (book_id, user_id, student_id, issue_date, due_date, fine_amount, status, issued_by)
      VALUES (?, ?, ?, ?, ?, 0, 'issued', ?)
    `).run(book.id, borrower.id, student ? student.id : null, issueDate, dueDate, req.user.id);
  })();

  createNotification({
    userId: borrower.id,
    title: 'Library Book Issued',
    message: `"${book.title}" (${book.accession_no}) issued. Due date: ${dueDate}.`,
    type: 'info', module: 'library', linkHash: '#library'
  });

  logAudit({ userId: req.user.id, action: 'LIBRARY_BOOK_ISSUED', module: 'library', entityType: 'library_book', entityId: book.id, details: { borrower: borrower.username }, ip: req.ip });
  res.status(201).json({ message: `Issued "${book.title}" to ${borrower.full_name}. Due: ${dueDate}.` });
});

// Return book + auto fine calculation
router.post('/return/:txId', requireAuth, requireRoles(...LIB_ROLES), (req, res) => {
  const txId = Number(req.params.txId);
  const tx = db.prepare('SELECT lt.*, b.title FROM library_transactions lt JOIN library_books b ON b.id = lt.book_id WHERE lt.id = ?').get(txId);
  if (!tx || tx.status === 'returned') return res.status(404).json({ error: 'Active borrowing transaction not found.' });

  const finePerDay = Number(getSetting('library_fine_per_day', 5));
  const fine = calcFine(tx.due_date, finePerDay);

  db.transaction(() => {
    db.prepare(`
      UPDATE library_transactions SET status = 'returned', return_date = ?, fine_amount = ?, fine_paid = ?, returned_to = ?
      WHERE id = ?
    `).run(todayStr(), fine, req.body.fine_paid ? 1 : (fine === 0 ? 1 : 0), req.user.id, txId);
    db.prepare('UPDATE library_books SET available_copies = MIN(total_copies, available_copies + 1) WHERE id = ?').run(tx.book_id);
  })();

  createNotification({
    userId: tx.user_id,
    title: 'Library Book Returned',
    message: `"${tx.title}" returned.${fine > 0 ? ` Overdue fine: ₹${fine}.` : ' No fine.'}`,
    type: fine > 0 ? 'warning' : 'success', module: 'library', linkHash: '#library'
  });

  res.json({ message: `Book returned.${fine > 0 ? ` Fine calculated: ₹${fine}.` : ''}`, fine_amount: fine });
});

module.exports = router;
