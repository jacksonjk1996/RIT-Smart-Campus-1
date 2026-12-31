const crypto = require('crypto');

const QR_SECRET = process.env.QR_SECRET || 'scms_fallback_qr_secret_change_in_prod';

function generateSecureToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function hashToken(token) {
  return crypto.createHmac('sha256', QR_SECRET).update(String(token)).digest('hex');
}

function generateNumericPin(length = 6) {
  const min = Math.pow(10, length - 1);
  const max = Math.pow(10, length);
  return String(crypto.randomInt(min, max));
}

function safeCompare(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateCode(prefix) {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  const ts = Date.now().toString(36).toUpperCase().slice(-4);
  return `${prefix}-${ts}${rand}`;
}

module.exports = {
  generateSecureToken,
  hashToken,
  generateNumericPin,
  safeCompare,
  generateCode
};
