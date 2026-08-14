// encryption.js
// AES-256-GCM encryption with scrypt key derivation and SHA-256 integrity
// hashing, used exclusively by backup.js before any data leaves the process.

const crypto = require('crypto');
const CONFIG = require('./config');
const { logger } = require('./utils');

const ALGORITHM = 'aes-256-gcm';
const KEY_LENGTH = 32; // 256 bits
const IV_LENGTH = 16;
const SALT_LENGTH = 16;

function isConfigured() {
  return CONFIG.backup.encryptionConfigured;
}

function deriveKey(passphrase, salt) {
  // scrypt is CPU/memory hard, good default for passphrase-based key
  // derivation. 32-byte output matches AES-256's key size.
  return crypto.scryptSync(passphrase, salt, KEY_LENGTH);
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Encrypts a plain JS object using AES-256-GCM with a scrypt-derived key.
 * Returns an envelope object safe to serialize and upload.
 */
function encryptObject(obj) {
  if (!isConfigured()) {
    throw new Error('BACKUP_ENCRYPTION_KEY is not configured.');
  }

  const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
  const plaintextHash = sha256(plaintext);

  const salt = crypto.randomBytes(SALT_LENGTH);
  const iv = crypto.randomBytes(IV_LENGTH);
  const key = deriveKey(CONFIG.backup.encryptionKey, salt);

  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    version: 1,
    algorithm: ALGORITHM,
    createdAt: Date.now(),
    salt: salt.toString('hex'),
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
    sha256: plaintextHash,
    data: ciphertext.toString('hex')
  };
}

/**
 * Decrypts an envelope produced by encryptObject() and verifies integrity
 * via the stored SHA-256 hash. Throws if anything does not match.
 */
function decryptObject(envelope) {
  if (!isConfigured()) {
    throw new Error('BACKUP_ENCRYPTION_KEY is not configured.');
  }
  if (!envelope || envelope.algorithm !== ALGORITHM) {
    throw new Error('Unsupported or malformed backup envelope.');
  }

  const salt = Buffer.from(envelope.salt, 'hex');
  const iv = Buffer.from(envelope.iv, 'hex');
  const authTag = Buffer.from(envelope.authTag, 'hex');
  const ciphertext = Buffer.from(envelope.data, 'hex');
  const key = deriveKey(CONFIG.backup.encryptionKey, salt);

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  let plaintext;
  try {
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (err) {
    logger.error(`Decryption failed: ${err.message}`);
    throw new Error('Decryption failed. Wrong key or corrupted data.');
  }

  const actualHash = sha256(plaintext);
  if (actualHash !== envelope.sha256) {
    throw new Error('Backup integrity check failed.');
  }

  try {
    return JSON.parse(plaintext.toString('utf8'));
  } catch (err) {
    throw new Error('Decrypted data is not valid JSON.');
  }
}

module.exports = {
  isConfigured,
  encryptObject,
  decryptObject,
  sha256
};
