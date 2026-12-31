const session = require('express-session');
const { db } = require('../db/database');

class SQLiteSessionStore extends session.Store {
  constructor(options = {}) {
    super(options);
    this.ttl = options.ttl || 86400; // 24 hours in seconds
    this._cleanupTimer = setInterval(() => this.cleanup(), 15 * 60 * 1000);
    if (this._cleanupTimer.unref) this._cleanupTimer.unref();
  }

  get(sid, callback) {
    try {
      const row = db.prepare('SELECT sess, expired FROM sessions WHERE sid = ?').get(sid);
      if (!row) return callback(null, null);
      if (row.expired < Date.now()) {
        this.destroy(sid, () => callback(null, null));
        return;
      }
      return callback(null, JSON.parse(row.sess));
    } catch (err) {
      return callback(err);
    }
  }

  set(sid, sess, callback) {
    try {
      const maxAge = sess && sess.cookie && sess.cookie.maxAge ? sess.cookie.maxAge : this.ttl * 1000;
      const expired = Date.now() + maxAge;
      const data = JSON.stringify(sess);
      db.prepare(`
        INSERT INTO sessions (sid, sess, expired) VALUES (?, ?, ?)
        ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expired = excluded.expired
      `).run(sid, data, expired);
      callback && callback(null);
    } catch (err) {
      callback && callback(err);
    }
  }

  touch(sid, sess, callback) {
    try {
      const maxAge = sess && sess.cookie && sess.cookie.maxAge ? sess.cookie.maxAge : this.ttl * 1000;
      const expired = Date.now() + maxAge;
      db.prepare('UPDATE sessions SET expired = ? WHERE sid = ?').run(expired, sid);
      callback && callback(null);
    } catch (err) {
      callback && callback(err);
    }
  }

  destroy(sid, callback) {
    try {
      db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
      callback && callback(null);
    } catch (err) {
      callback && callback(err);
    }
  }

  cleanup() {
    try {
      db.prepare('DELETE FROM sessions WHERE expired < ?').run(Date.now());
    } catch (_) {
      // ignore during shutdown
    }
  }
}

module.exports = SQLiteSessionStore;
