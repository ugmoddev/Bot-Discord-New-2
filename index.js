// index.js
// Main entrypoint: loads config, sets up the Express health server,
// creates the Discord client, registers slash commands and events,
// and handles startup, shutdown, and global error handling.

require('dotenv').config();

const express = require('express');
const { Client, GatewayIntentBits, REST, Routes } = require('discord.js');

const CONFIG = require('./config');
const database = require('./database');
const backup = require('./backup');
const github = require('./github');
const { definitions } = require('./commands');
const { registerEvents } = require('./events');
const { logger, ensureDir } = require('./utils');

console.log('========================================');
console.log('        DISCORD BOT STARTING');
console.log('========================================');

// ---------------------------------------------------------------------------
// ENVIRONMENT VALIDATION
// ---------------------------------------------------------------------------

if (!CONFIG.token || !CONFIG.clientId) {
  console.error('FATAL: DISCORD_TOKEN and CLIENT_ID must be set in the environment.');
  process.exit(1);
}
console.log('Environment: OK');

// ---------------------------------------------------------------------------
// DATABASE
// ---------------------------------------------------------------------------

console.log('Database: Loading...');
ensureDir(CONFIG.paths.dataDir);
ensureDir(CONFIG.paths.logsDir);
database.load();
backup.cleanupTempFiles();
console.log('Database: OK');

// ---------------------------------------------------------------------------
// ENCRYPTION CHECK
// ---------------------------------------------------------------------------

console.log('Encryption: Checking...');
console.log(`Encryption: ${CONFIG.backup.encryptionConfigured ? 'OK' : 'NOT CONFIGURED (backup disabled)'}`);

// ---------------------------------------------------------------------------
// GITHUB CHECK
// ---------------------------------------------------------------------------

console.log('GitHub: Checking...');
if (github.isConfigured()) {
  github
    .checkRepository()
    .then((res) => {
      if (res.ok) {
        logger.info('GitHub repository connection verified.');
      } else {
        logger.warn(`GitHub repository check failed: ${res.reason}`);
      }
    })
    .catch((err) => logger.warn(`GitHub check error: ${err.message}`));
  console.log('GitHub: Connecting (async)...');
} else {
  console.log('GitHub: NOT CONFIGURED (backup uploads disabled, local backups only)');
}

// ---------------------------------------------------------------------------
// HTTP HEALTH SERVER (for Render)
// ---------------------------------------------------------------------------

console.log('HTTP Server: Starting...');
const app = express();

app.get('/', (req, res) => {
  res.json({ status: 'online', bot: client && client.isReady() ? 'online' : 'connecting' });
});

app.get('/health', (req, res) => {
  res.json({ status: 'online', bot: client && client.isReady() ? 'online' : 'connecting' });
});

const server = app.listen(CONFIG.port, () => {
  console.log(`HTTP Server: OK (listening on port ${CONFIG.port})`);
});

server.on('error', (err) => {
  logger.error(`HTTP server error: ${err.message}`);
});

// ---------------------------------------------------------------------------
// DISCORD CLIENT
// ---------------------------------------------------------------------------

console.log('Commands: Loading...');
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildMembers]
});
console.log('Commands: OK');

console.log('Events: Loading...');
registerEvents(client);
console.log('Events: OK');

// ---------------------------------------------------------------------------
// SLASH COMMAND DEPLOYMENT
// ---------------------------------------------------------------------------

async function deployCommands() {
  const rest = new REST({ version: '10' }).setToken(CONFIG.token);
  const body = definitions.map((d) => d.toJSON());

  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await rest.put(Routes.applicationCommands(CONFIG.clientId), { body });
      logger.info(`Successfully registered ${body.length} slash commands.`);
      return;
    } catch (err) {
      lastError = err;
      logger.error(`Command registration attempt ${attempt}/3 failed: ${err.message}`);
      if (attempt < 3) await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  logger.error(`Failed to register slash commands after retries: ${lastError.message}`);
}

// ---------------------------------------------------------------------------
// STARTUP
// ---------------------------------------------------------------------------

console.log('Discord: Connecting...');
console.log('========================================');

client
  .login(CONFIG.token)
  .then(() => deployCommands())
  .catch((err) => {
    logger.error(`Failed to log in to Discord: ${err.message}`);
    process.exit(1);
  });

// ---------------------------------------------------------------------------
// GLOBAL ERROR HANDLERS
// ---------------------------------------------------------------------------

process.on('unhandledRejection', (reason) => {
  logger.error(`Unhandled Rejection: ${reason && reason.stack ? reason.stack : reason}`);
});

process.on('uncaughtException', (err) => {
  logger.error(`Uncaught Exception: ${err.stack || err.message}`);
});

// ---------------------------------------------------------------------------
// GRACEFUL SHUTDOWN
// ---------------------------------------------------------------------------

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`Received ${signal}. Shutting down gracefully...`);

  try {
    backup.stopAutoBackup();
    database.save();
    logger.info('Database saved.');
  } catch (err) {
    logger.error(`Error saving database during shutdown: ${err.message}`);
  }

  server.close(() => {
    logger.info('HTTP server closed.');
  });

  try {
    client.destroy();
    logger.info('Discord client destroyed.');
  } catch (err) {
    logger.error(`Error destroying Discord client: ${err.message}`);
  }

  setTimeout(() => process.exit(0), 1000);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
