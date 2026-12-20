'use strict';

/** Proof uploads for "other" tasks. Uses the app's existing storage (Supabase) by default; tests can swap it. */
const path = require('path');
const { OpsError } = require('./opsErrors');

const ALLOWED = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf' };
const MAX_BYTES = 2 * 1024 * 1024;

let backend = null;
const getBackend = () => {
  if (backend) return backend;
  const storage = require('../storage/storageService');
  return {
    upload: (buffer, key, mime) => storage.uploadFile(buffer, key, mime),
    signedUrl: (key) => storage.getSignedUrl(key, 300),
  };
};

const configure = (b = null) => {
  backend = b;
};

const saveProof = async (userId, taskId, file) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED[ext]) throw new OpsError('Proof must be an image (png, jpg, webp) or a PDF.');
  if (file.size > MAX_BYTES) throw new OpsError('Proof files can be up to 2 MB.');
  const key = `ops-proof/${userId}/${taskId}-${Date.now()}${ext}`;
  await getBackend().upload(file.buffer, key, ALLOWED[ext]);
  return { key, name: String(file.originalname).slice(0, 120), size: file.size, mime: ALLOWED[ext] };
};

const signedUrl = (key) => getBackend().signedUrl(key);

module.exports = { saveProof, signedUrl, configure, MAX_BYTES, ALLOWED };
