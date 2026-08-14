// utils.js
// Logging, embed builders, permission helpers, cooldown manager,
// rate limiter, and misc formatting utilities.

const fs = require('fs');
const path = require('path');
const { EmbedBuilder } = require('discord.js');
const CONFIG = require('./config');

// ---------------------------------------------------------------------------
// LOGGER
// ---------------------------------------------------------------------------

function ensureLogDir() {
  if (!fs.existsSync(CONFIG.paths.logsDir)) {
    fs.mkdirSync(CONFIG.paths.logsDir, { recursive: true });
  }
}
ensureLogDir();

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function writeToFile(line) {
  try {
    fs.appendFileSync(CONFIG.paths.logFile, line + '\n', 'utf8');
  } catch (err) {
    // If we can't write logs, at least surface it on console.
    console.error('[LOGGER] Failed to write to log file:', err.message);
  }
}

const LEVEL_COLORS = {
  INFO: '\x1b[36m',
  WARN: '\x1b[33m',
  ERROR: '\x1b[31m',
  DEBUG: '\x1b[90m',
  COMMAND: '\x1b[35m',
  ADMIN: '\x1b[95m'
};
const RESET = '\x1b[0m';

function log(level, message) {
  const line = `[${timestamp()}] [${level}] ${message}`;
  const color = LEVEL_COLORS[level] || '';
  console.log(`${color}${line}${RESET}`);
  writeToFile(line);
}

const logger = {
  info: (msg) => log('INFO', msg),
  warn: (msg) => log('WARN', msg),
  error: (msg) => log('ERROR', msg),
  debug: (msg) => log('DEBUG', msg),
  command: (msg) => log('COMMAND', msg),
  admin: (msg) => log('ADMIN', msg)
};

// ---------------------------------------------------------------------------
// EMBED BUILDERS
// ---------------------------------------------------------------------------

function baseEmbed(color) {
  return new EmbedBuilder().setColor(color).setTimestamp();
}

function successEmbed(title, description, footer = 'Success') {
  return baseEmbed(CONFIG.colors.success)
    .setTitle(`✅ ${title}`)
    .setDescription(description)
    .setFooter({ text: footer });
}

function errorEmbed(title, description, footer = 'Error') {
  return baseEmbed(CONFIG.colors.error)
    .setTitle(`❌ ${title}`)
    .setDescription(description)
    .setFooter({ text: footer });
}

function infoEmbed(title, description, footer = 'Info') {
  return baseEmbed(CONFIG.colors.info)
    .setTitle(`ℹ️ ${title}`)
    .setDescription(description)
    .setFooter({ text: footer });
}

function warningEmbed(title, description, footer = 'Warning') {
  return baseEmbed(CONFIG.colors.warning)
    .setTitle(`⚠️ ${title}`)
    .setDescription(description)
    .setFooter({ text: footer });
}

function adminEmbed(title, description, footer = 'Admin Panel') {
  return baseEmbed(CONFIG.colors.admin)
    .setTitle(`🛡️ ${title}`)
    .setDescription(description)
    .setFooter({ text: footer });
}

// ---------------------------------------------------------------------------
// PERMISSIONS
// ---------------------------------------------------------------------------

function isOwner(userId) {
  return userId === CONFIG.OWNER_ID;
}

// Alias kept for readability in admin-only command checks.
function isAdmin(userId) {
  return isOwner(userId);
}

function hasPermission(member, permission) {
  if (!member) return false;
  if (isOwner(member.id || member.user?.id)) return true;
  try {
    return member.permissions.has(permission);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// COOLDOWN MANAGER
// ---------------------------------------------------------------------------

class CooldownManager {
  constructor() {
    // Map<commandName, Map<userId, expiresAtMs>>
    this.store = new Map();
  }

  _bucket(command) {
    if (!this.store.has(command)) this.store.set(command, new Map());
    return this.store.get(command);
  }

  isOnCooldown(command, userId) {
    const bucket = this._bucket(command);
    const expires = bucket.get(userId);
    if (!expires) return false;
    return Date.now() < expires;
  }

  getRemaining(command, userId) {
    const bucket = this._bucket(command);
    const expires = bucket.get(userId) || 0;
    return Math.max(0, expires - Date.now());
  }

  trigger(command, userId, durationMs) {
    const bucket = this._bucket(command);
    bucket.set(userId, Date.now() + durationMs);
  }

  clear(command, userId) {
    const bucket = this._bucket(command);
    bucket.delete(userId);
  }

  clearAll(userId) {
    for (const bucket of this.store.values()) {
      bucket.delete(userId);
    }
  }
}

function formatDuration(ms) {
  if (ms <= 0) return '0 giây';
  const totalSeconds = Math.ceil(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (hours > 0) parts.push(`${hours} giờ`);
  if (minutes > 0) parts.push(`${minutes} phút`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds} giây`);
  return parts.join(' ');
}

// ---------------------------------------------------------------------------
// GLOBAL RATE LIMITER (anti-spam)
// ---------------------------------------------------------------------------

class RateLimiter {
  constructor(maxCommands, windowMs) {
    this.maxCommands = maxCommands;
    this.windowMs = windowMs;
    this.hits = new Map(); // userId -> array of timestamps
  }

  hit(userId) {
    const now = Date.now();
    const arr = (this.hits.get(userId) || []).filter(
      (t) => now - t < this.windowMs
    );
    arr.push(now);
    this.hits.set(userId, arr);
    return arr.length > this.maxCommands;
  }
}

// ---------------------------------------------------------------------------
// FORMATTING HELPERS
// ---------------------------------------------------------------------------

function formatMoney(amount) {
  const n = Number(amount) || 0;
  return `$${n.toLocaleString('en-US')}`;
}

function formatDate(ms) {
  if (!ms) return 'N/A';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

module.exports = {
  logger,
  successEmbed,
  errorEmbed,
  infoEmbed,
  warningEmbed,
  adminEmbed,
  isOwner,
  isAdmin,
  hasPermission,
  CooldownManager,
  RateLimiter,
  formatDuration,
  formatMoney,
  formatDate,
  randomInt,
  ensureDir
};
