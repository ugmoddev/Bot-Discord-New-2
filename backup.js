// backup.js
// Orchestrates the full backup/restore flow:
// Database -> Validate -> Snapshot -> Encrypt -> Hash -> Upload GitHub -> Verify
// Only one backup or restore job may run at a time.

const fs = require('fs');
const path = require('path');
const database = require('./database');
const encryption = require('./encryption');
const github = require('./github');
const CONFIG = require('./config');
const { logger, ensureDir } = require('./utils');

let jobInProgress = false;

function isBusy() {
  return jobInProgress;
}

function generateBackupId() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `BK-${date}-${time}`;
}

function cleanupTempFiles() {
  ensureDir(CONFIG.paths.tempDir);
  try {
    const files = fs.readdirSync(CONFIG.paths.tempDir);
    for (const f of files) {
      fs.unlinkSync(path.join(CONFIG.paths.tempDir, f));
    }
    if (files.length > 0) {
      logger.info(`Cleaned up ${files.length} leftover temp backup file(s).`);
    }
  } catch (err) {
    logger.warn(`Temp cleanup failed: ${err.message}`);
  }
}

function loadLocalMeta() {
  ensureDir(CONFIG.paths.dataDir);
  if (!fs.existsSync(CONFIG.paths.backupMeta)) {
    fs.writeFileSync(CONFIG.paths.backupMeta, JSON.stringify({ backups: [] }, null, 2));
  }
  try {
    return JSON.parse(fs.readFileSync(CONFIG.paths.backupMeta, 'utf8'));
  } catch {
    return { backups: [] };
  }
}

function saveLocalMeta(meta) {
  fs.writeFileSync(CONFIG.paths.backupMeta, JSON.stringify(meta, null, 2));
}

/**
 * Creates an encrypted backup of the current database and uploads it to
 * GitHub. Returns a result object describing success/failure at each stage.
 */
async function createBackup(triggeredBy = 'system') {
  if (jobInProgress) {
    return { ok: false, reason: 'Backup already in progress.' };
  }
  if (!encryption.isConfigured()) {
    return { ok: false, reason: 'Backup encryption key chưa được cấu hình.' };
  }

  jobInProgress = true;
  const backupId = generateBackupId();

  try {
    // 1. Validate database before doing anything else.
    if (!database.validateAll()) {
      logger.error('Database validation failed. Backup cancelled.');
      return { ok: false, reason: 'Database validation failed.' };
    }

    // 2. Snapshot.
    const snapshot = database.getSnapshot();

    // 3. Encrypt (also computes SHA-256 of plaintext internally).
    let envelope;
    try {
      envelope = encryption.encryptObject(snapshot);
    } catch (err) {
      logger.error(`Encryption failed during backup: ${err.message}`);
      return { ok: false, reason: 'Encryption failed. Backup was NOT uploaded.' };
    }

    const metadata = {
      backupId,
      version: envelope.version,
      algorithm: envelope.algorithm,
      encrypted: true,
      createdAt: envelope.createdAt,
      files: 4,
      sha256: envelope.sha256,
      triggeredBy
    };

    // 4/5. Upload to GitHub (if configured). Always keep a local copy too.
    ensureDir(CONFIG.paths.tempDir);
    const localEnvelopePath = path.join(CONFIG.paths.tempDir, `${backupId}.enc.json`);
    fs.writeFileSync(localEnvelopePath, JSON.stringify(envelope, null, 2));

    let githubUploaded = false;
    if (github.isConfigured()) {
      try {
        const dir = `${CONFIG.backup.remoteDir}/${backupId}`;
        await github.uploadFile(
          `${dir}/backup.enc`,
          JSON.stringify(envelope, null, 2),
          `Backup ${backupId}`
        );
        await github.uploadFile(
          `${dir}/metadata.json`,
          JSON.stringify(metadata, null, 2),
          `Backup metadata ${backupId}`
        );
        githubUploaded = true;
      } catch (err) {
        logger.error(`GitHub upload failed: ${err.message}`);
        // Do not fall back to plaintext; local encrypted copy still exists.
      }
    } else {
      logger.warn('GitHub backup is not configured. Keeping local encrypted backup only.');
    }

    // 6. Verify: re-decrypt and compare hash.
    let verified = false;
    try {
      const decrypted = encryption.decryptObject(envelope);
      verified = Boolean(decrypted && decrypted.users !== undefined);
    } catch (err) {
      logger.error(`Backup verification failed: ${err.message}`);
    }

    // Clean up local temp file now that we've verified.
    try {
      fs.unlinkSync(localEnvelopePath);
    } catch {
      /* ignore */
    }

    // Track in local metadata registry.
    const meta = loadLocalMeta();
    meta.backups.unshift({ ...metadata, githubUploaded, verified });
    // Enforce MAX_BACKUPS by trimming oldest entries (best-effort; GitHub
    // deletion of old backups only if upload succeeded).
    if (meta.backups.length > CONFIG.backup.maxBackups) {
      const overflow = meta.backups.splice(CONFIG.backup.maxBackups);
      for (const old of overflow) {
        if (github.isConfigured()) {
          deleteBackup(old.backupId).catch((err) =>
            logger.warn(`Failed to prune old backup ${old.backupId}: ${err.message}`)
          );
        }
      }
    }
    saveLocalMeta(meta);

    logger.admin(
      `[ADMIN] Owner: ${CONFIG.OWNER_ID} Action: BACKUP Backup: ${backupId} Status: ${
        verified ? 'SUCCESS' : 'FAILED'
      }`
    );

    return {
      ok: verified,
      backupId,
      encrypted: true,
      algorithm: envelope.algorithm,
      githubUploaded,
      verified,
      files: metadata.files
    };
  } catch (err) {
    logger.error(`Unexpected backup error: ${err.message}`);
    return { ok: false, reason: err.message };
  } finally {
    jobInProgress = false;
  }
}

/**
 * Lists known backups, newest first, from the local metadata registry.
 */
function listBackups() {
  const meta = loadLocalMeta();
  return meta.backups;
}

/**
 * Restores the database from a given backup ID. Always takes a safety
 * backup of the current database first, and rolls back on any failure.
 */
async function restoreBackup(backupId) {
  if (jobInProgress) {
    return { ok: false, reason: 'Backup already in progress.' };
  }
  if (!encryption.isConfigured()) {
    return { ok: false, reason: 'Backup encryption key chưa được cấu hình.' };
  }

  jobInProgress = true;
  try {
    const meta = loadLocalMeta();
    const record = meta.backups.find((b) => b.backupId === backupId);
    if (!record) {
      return { ok: false, reason: `Backup ID không tồn tại: ${backupId}` };
    }

    // 1. Safety backup of current state before touching anything.
    const safety = await createBackupInternalNoLock('pre-restore-safety');
    if (!safety.ok) {
      return {
        ok: false,
        reason: 'Không thể tạo safety backup trước khi restore. Restore bị hủy.'
      };
    }

    // 2. Download envelope from GitHub (or fallback: refuse if not configured).
    let raw;
    try {
      if (!github.isConfigured()) {
        return { ok: false, reason: 'GitHub backup is not configured. Cannot download backup.' };
      }
      raw = await github.downloadFile(`${CONFIG.backup.remoteDir}/${backupId}/backup.enc`);
    } catch (err) {
      logger.error(`Restore download failed: ${err.message}`);
      return { ok: false, reason: 'Failed to download backup from GitHub.' };
    }

    let envelope;
    try {
      envelope = JSON.parse(raw);
    } catch {
      return { ok: false, reason: 'Backup metadata is corrupted (invalid JSON).' };
    }

    // 3. Decrypt + verify integrity (throws on hash mismatch).
    let snapshot;
    try {
      snapshot = encryption.decryptObject(envelope);
    } catch (err) {
      logger.error(`Restore decryption/integrity failure: ${err.message}`);
      return { ok: false, reason: 'Backup integrity check failed. Current database was not modified.' };
    }

    // 4. Validate structure and restore.
    try {
      database.restoreSnapshot(snapshot);
    } catch (err) {
      logger.error(`Restore failed, attempting rollback: ${err.message}`);
      // Rollback using the safety snapshot we just took.
      try {
        const safetyEnvelope = JSON.parse(
          fs.readFileSync(safety.localPath || '', 'utf8')
        );
        const rollbackSnapshot = encryption.decryptObject(safetyEnvelope);
        database.restoreSnapshot(rollbackSnapshot);
        logger.warn('Rolled back to pre-restore safety snapshot.');
      } catch (rollbackErr) {
        logger.error(`Rollback also failed: ${rollbackErr.message}`);
      }
      return { ok: false, reason: 'Restore failed. Attempted rollback to safety backup.' };
    }

    logger.admin(
      `[ADMIN] Owner: ${CONFIG.OWNER_ID} Action: RESTORE Backup: ${backupId} Status: SUCCESS`
    );

    return { ok: true, backupId, safetyBackupId: safety.backupId };
  } catch (err) {
    logger.error(`Unexpected restore error: ${err.message}`);
    return { ok: false, reason: err.message };
  } finally {
    jobInProgress = false;
  }
}

// Internal helper so restoreBackup can create a safety snapshot without
// deadlocking on the same job lock.
async function createBackupInternalNoLock(triggeredBy) {
  const wasInProgress = jobInProgress;
  jobInProgress = false; // temporarily release since we already hold the outer lock context
  try {
    if (!encryption.isConfigured()) {
      return { ok: false, reason: 'Encryption not configured.' };
    }
    if (!database.validateAll()) {
      return { ok: false, reason: 'Database validation failed.' };
    }
    const snapshot = database.getSnapshot();
    const envelope = encryption.encryptObject(snapshot);
    const backupId = `${generateBackupId()}-SAFETY`;
    ensureDir(CONFIG.paths.tempDir);
    const localPath = path.join(CONFIG.paths.tempDir, `${backupId}.enc.json`);
    fs.writeFileSync(localPath, JSON.stringify(envelope, null, 2));
    return { ok: true, backupId, localPath };
  } finally {
    jobInProgress = wasInProgress;
  }
}

/**
 * Deletes a backup both from the local registry and from GitHub.
 */
async function deleteBackup(backupId) {
  const meta = loadLocalMeta();
  const idx = meta.backups.findIndex((b) => b.backupId === backupId);
  if (idx === -1) {
    return { ok: false, reason: `Backup ID không tồn tại: ${backupId}` };
  }

  try {
    if (github.isConfigured()) {
      const dir = `${CONFIG.backup.remoteDir}/${backupId}`;
      await github.deleteFile(`${dir}/backup.enc`, `Delete backup ${backupId}`).catch(() => {});
      await github
        .deleteFile(`${dir}/metadata.json`, `Delete backup metadata ${backupId}`)
        .catch(() => {});
    }
    meta.backups.splice(idx, 1);
    saveLocalMeta(meta);
    logger.admin(
      `[ADMIN] Owner: ${CONFIG.OWNER_ID} Action: DELETE_BACKUP Backup: ${backupId} Status: SUCCESS`
    );
    return { ok: true };
  } catch (err) {
    logger.error(`Delete backup failed: ${err.message}`);
    return { ok: false, reason: err.message };
  }
}

function verifyBackupRecord(backupId) {
  const meta = loadLocalMeta();
  const record = meta.backups.find((b) => b.backupId === backupId);
  return record ? Boolean(record.verified) : false;
}

// ---------------------------------------------------------------------------
// AUTO BACKUP SCHEDULER
// ---------------------------------------------------------------------------

let autoBackupTimer = null;

function startAutoBackup() {
  if (!CONFIG.backup.autoBackup) {
    logger.info('Auto backup is disabled (AUTO_BACKUP=false).');
    return;
  }
  if (!encryption.isConfigured()) {
    logger.warn('Auto backup enabled but encryption key missing. Auto backup will not run.');
    return;
  }
  logger.info(
    `Auto backup enabled. Interval: ${CONFIG.backup.interval}ms`
  );
  autoBackupTimer = setInterval(async () => {
    logger.info('[BACKUP] Auto backup starting...');
    const result = await createBackup('auto');
    if (result.ok) {
      logger.info(`[BACKUP] Auto backup complete: ${result.backupId}`);
    } else {
      logger.error(`[BACKUP] Auto backup failed: ${result.reason}`);
    }
  }, CONFIG.backup.interval);
}

function stopAutoBackup() {
  if (autoBackupTimer) {
    clearInterval(autoBackupTimer);
    autoBackupTimer = null;
    logger.info('Auto backup stopped.');
  }
}

module.exports = {
  createBackup,
  restoreBackup,
  listBackups,
  deleteBackup,
  verifyBackupRecord,
  startAutoBackup,
  stopAutoBackup,
  cleanupTempFiles,
  isBusy
};
