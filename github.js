// github.js
// Thin wrapper around the GitHub REST API (Contents endpoint) used to
// store/retrieve encrypted backup files. Uses Node's built-in fetch
// (available on Node 18+).

const CONFIG = require('./config');
const { logger } = require('./utils');

const API_BASE = 'https://api.github.com';

function isConfigured() {
  return CONFIG.github.configured;
}

function authHeaders() {
  return {
    Authorization: `Bearer ${CONFIG.github.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'discord-economy-backup-bot'
  };
}

function repoPath(filePath) {
  return `${API_BASE}/repos/${CONFIG.github.owner}/${CONFIG.github.repo}/contents/${filePath}`;
}

async function withRetry(fn, attempts = 3) {
  let lastError;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      logger.warn(`GitHub request attempt ${i}/${attempts} failed: ${err.message}`);
      if (i < attempts) {
        const delay = 500 * Math.pow(2, i - 1); // exponential backoff
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
  throw lastError;
}

async function checkRepository() {
  if (!isConfigured()) {
    return { ok: false, reason: 'GitHub backup is not configured.' };
  }
  try {
    const res = await withRetry(async () => {
      const r = await fetch(
        `${API_BASE}/repos/${CONFIG.github.owner}/${CONFIG.github.repo}`,
        { headers: authHeaders() }
      );
      if (!r.ok) throw new Error(`GitHub repo check failed: HTTP ${r.status}`);
      return r.json();
    });
    return { ok: true, defaultBranch: res.default_branch };
  } catch (err) {
    logger.error(`GitHub repository check failed: ${err.message}`);
    return { ok: false, reason: err.message };
  }
}

async function getFileSha(filePath) {
  try {
    const res = await fetch(`${repoPath(filePath)}?ref=${CONFIG.github.branch}`, {
      headers: authHeaders()
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    return json.sha || null;
  } catch (err) {
    return null;
  }
}

/**
 * Uploads (creates or updates) a file in the configured GitHub repo.
 * content should be a UTF-8 string (JSON). Returns commit info.
 */
async function uploadFile(filePath, content, message) {
  if (!isConfigured()) throw new Error('GitHub backup is not configured.');

  return withRetry(async () => {
    const sha = await getFileSha(filePath);
    const body = {
      message: message || `Update ${filePath}`,
      content: Buffer.from(content, 'utf8').toString('base64'),
      branch: CONFIG.github.branch
    };
    if (sha) body.sha = sha;

    const res = await fetch(repoPath(filePath), {
      method: 'PUT',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`GitHub upload failed: HTTP ${res.status} ${text}`);
    }
    return res.json();
  });
}

async function downloadFile(filePath) {
  if (!isConfigured()) throw new Error('GitHub backup is not configured.');

  return withRetry(async () => {
    const res = await fetch(`${repoPath(filePath)}?ref=${CONFIG.github.branch}`, {
      headers: authHeaders()
    });
    if (res.status === 404) {
      throw new Error(`File not found in repository: ${filePath}`);
    }
    if (!res.ok) throw new Error(`GitHub download failed: HTTP ${res.status}`);
    const json = await res.json();
    return Buffer.from(json.content, 'base64').toString('utf8');
  });
}

async function deleteFile(filePath, message) {
  if (!isConfigured()) throw new Error('GitHub backup is not configured.');

  const sha = await getFileSha(filePath);
  if (!sha) {
    throw new Error(`File not found, cannot delete: ${filePath}`);
  }

  return withRetry(async () => {
    const res = await fetch(repoPath(filePath), {
      method: 'DELETE',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: message || `Delete ${filePath}`,
        sha,
        branch: CONFIG.github.branch
      })
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`GitHub delete failed: HTTP ${res.status} ${text}`);
    }
    return res.json();
  });
}

async function listFiles(dirPath) {
  if (!isConfigured()) throw new Error('GitHub backup is not configured.');

  try {
    const res = await fetch(`${repoPath(dirPath)}?ref=${CONFIG.github.branch}`, {
      headers: authHeaders()
    });
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    return Array.isArray(json) ? json : [json];
  } catch (err) {
    logger.error(`GitHub listFiles failed for ${dirPath}: ${err.message}`);
    return [];
  }
}

module.exports = {
  isConfigured,
  checkRepository,
  uploadFile,
  downloadFile,
  deleteFile,
  listFiles
};
