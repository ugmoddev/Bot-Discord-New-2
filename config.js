// config.js
// Central configuration for the bot. Reads and validates environment
// variables. No secrets are ever hard-coded or logged.

require('dotenv').config();

function warnMissing(name) {
  console.warn(`[CONFIG] Warning: Missing ${name}`);
}

const REQUIRED = ['DISCORD_TOKEN', 'CLIENT_ID'];
for (const key of REQUIRED) {
  if (!process.env[key]) {
    console.error(`Configuration error: Missing ${key}`);
  }
}

const githubConfigured = Boolean(
  process.env.GITHUB_TOKEN && process.env.GITHUB_OWNER && process.env.GITHUB_REPO
);
if (!githubConfigured) {
  warnMissing('GITHUB_TOKEN / GITHUB_OWNER / GITHUB_REPO (GitHub backup disabled)');
}

const encryptionConfigured = Boolean(process.env.BACKUP_ENCRYPTION_KEY);
if (!encryptionConfigured) {
  warnMissing('BACKUP_ENCRYPTION_KEY (backup system disabled)');
}

const CONFIG = {
  token: process.env.DISCORD_TOKEN,
  clientId: process.env.CLIENT_ID,
  port: process.env.PORT || 3000,
  nodeEnv: process.env.NODE_ENV || 'production',

  // Fixed absolute owner/admin. Always compared against interaction.user.id,
  // never against username/tag/role.
  OWNER_ID: '1316027180433801296',

  github: {
    configured: githubConfigured,
    token: process.env.GITHUB_TOKEN || null,
    owner: process.env.GITHUB_OWNER || null,
    repo: process.env.GITHUB_REPO || null,
    branch: process.env.GITHUB_BRANCH || 'main'
  },

  backup: {
    encryptionConfigured,
    encryptionKey: process.env.BACKUP_ENCRYPTION_KEY || null,
    autoBackup: process.env.AUTO_BACKUP === 'true',
    interval: parseInt(process.env.BACKUP_INTERVAL, 10) || 86400000,
    maxBackups: parseInt(process.env.MAX_BACKUPS, 10) || 20,
    remoteDir: 'backups'
  },

  colors: {
    primary: 0x5865f2,
    success: 0x57f287,
    error: 0xed4245,
    warning: 0xfee75c,
    info: 0x5865f2,
    admin: 0xeb459e
  },

  economy: {
    startingBalance: 500,
    dailyRewards: [1000, 2500, 5000, 10000, 25000],
    workMin: 100,
    workMax: 4500,
    robMin: 100,
    robSuccessRate: 0.4,
    robMaxStealPercent: 0.35,
    maxSafeAmount: 1000000000
  },

  cooldowns: {
    daily: 24 * 60 * 60 * 1000,
    work: 30 * 1000,
    rob: 60 * 1000,
    coinflip: 5 * 1000,
    dice: 5 * 1000,
    slots: 5 * 1000
  },

  rateLimit: {
    maxCommands: 5,
    windowMs: 5 * 1000
  },

  jobs: [
    { name: 'Developer', min: 300, max: 800 },
    { name: 'Farmer', min: 100, max: 350 },
    { name: 'Miner', min: 150, max: 500 },
    { name: 'Fisher', min: 100, max: 300 },
    { name: 'Builder', min: 200, max: 450 },
    { name: 'Driver', min: 150, max: 400 },
    { name: 'Designer', min: 200, max: 550 },
    { name: 'Mechanic', min: 200, max: 500 },
    { name: 'Chef', min: 150, max: 400 },
    { name: 'Streamer', min: 100, max: 900 }
  ],

  statuses: [
    { name: '/help', type: 3 },
    { name: 'over servers', type: 3 },
    { name: 'Economy', type: 0 }
  ],

  paths: {
    dataDir: './data',
    logsDir: './logs',
    tempDir: './data/temp',
    users: './data/users.json',
    usersBackup: './data/users.backup.json',
    guilds: './data/guilds.json',
    guildsBackup: './data/guilds.backup.json',
    economy: './data/economy.json',
    economyBackup: './data/economy.backup.json',
    settings: './data/settings.json',
    settingsBackup: './data/settings.backup.json',
    logFile: './logs/bot.log',
    backupMeta: './data/backup-meta.json'
  }
};

module.exports = CONFIG;
