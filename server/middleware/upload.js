const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const ALLOWED_EXTENSIONS = {
  photos: ['.jpg', '.jpeg', '.png', '.webp'],
  documents: ['.pdf', '.jpg', '.jpeg', '.png', '.doc', '.docx', '.xlsx', '.xls'],
  resumes: ['.pdf', '.doc', '.docx'],
  complaints: ['.jpg', '.jpeg', '.png', '.webp', '.pdf'],
  grievances: ['.jpg', '.jpeg', '.png', '.webp', '.pdf'],
  cert_proofs: ['.jpg', '.jpeg', '.png', '.webp', '.pdf'],
  news: ['.pdf'],
  temp: ['.xlsx', '.xls', '.csv']
};

function makeUploader(folder, maxSizeMB = 5) {
  const dest = path.resolve(process.cwd(), 'uploads', folder);
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, dest),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
      cb(null, safeName);
    }
  });

  const fileFilter = (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowed = ALLOWED_EXTENSIONS[folder] || ALLOWED_EXTENSIONS.documents;
    if (!allowed.includes(ext)) {
      return cb(new Error(`Invalid file type (${ext}). Allowed: ${allowed.join(', ')}`));
    }
    cb(null, true);
  };

  return multer({
    storage,
    fileFilter,
    limits: { fileSize: maxSizeMB * 1024 * 1024 }
  });
}

module.exports = {
  uploadPhoto: makeUploader('photos', 3),
  uploadDocument: makeUploader('documents', 10),
  uploadResume: makeUploader('resumes', 5),
  uploadComplaint: makeUploader('complaints', 5),
  uploadGrievanceEvidence: makeUploader('grievances', 10),
  uploadCertificateProof: makeUploader('cert_proofs', 8),
  uploadNewsPdf: makeUploader('news', 15),
  uploadExcel: makeUploader('temp', 10)
};
