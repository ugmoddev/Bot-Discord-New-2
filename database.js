// database.js
// Simple, resilient JSON-file database layer.
// Designed so the storage backend can later be swapped for SQLite/MongoDB
// without changing the public API used by commands.js.

const fs = require('fs');
const path = require('path');
const CONFIG = require('./config');
const { logger, ensureDir } = require('./utils');

class JSONStore {
  constructor(filePath, backupPath, defaultData = {}) {
    this.filePath = filePath;
    this.backupPath = backupPath;
    this.defaultData = defaultData;
    this.data = {};
    this.load();
  }

  load() {
    ensureDir(path.dirname(this.filePath));

    if (!fs.existsSync(this.filePath)) {
      this.data = { ...this.defaultData };
      this._writeRaw(this.filePath, this.data);
      logger.info(`Created new data file: ${this.filePath}`);
      return;
    }

    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      this.data = raw.trim() ? JSON.parse(raw) : { ...this.defaultData };
    } catch (err) {
      logger.error(
        `Failed to parse ${this.filePath}: ${err.message}. Attempting recovery from backup.`
      );
      this._recoverFromBackup();
    }
  }

  _recoverFromBackup() {
    try {
      if (fs.existsSync(this.backupPath)) {
        const raw = fs.readFileSync(this.backupPath, 'utf8');
        this.data = raw.trim() ? JSON.parse(raw) : { ...this.defaultData };
        logger.warn(`Recovered ${this.filePath} from backup.`);
        this._writeRaw(this.filePath, this.data);
        return;
      }
    } catch (err) {
      logger.error(`Backup recovery failed for ${this.filePath}: ${err.message}`);
    }
    // Last resort: reset to default so the bot keeps running.
    this.data = { ...this.defaultData };
    logger.warn(`Reset ${this.filePath} to default data after failed recovery.`);
    this._writeRaw(this.filePath, this.data);
  }

  _writeRaw(target, data) {
    fs.writeFileSync(target, JSON.stringify(data, null, 2), 'utf8');
  }

  save() {
    try {
      // 1. Backup current file (if it exists) before overwriting.
      if (fs.existsSync(this.filePath)) {
        fs.copyFileSync(this.filePath, this.backupPath);
      }
      // 2. Write new data.
      this._writeRaw(this.filePath, this.data);
      // 3. Verify write by re-reading and parsing.
      const verify = fs.readFileSync(this.filePath, 'utf8');
      JSON.parse(verify);
      // 4. Log result.
      logger.debug(`Saved ${this.filePath} successfully.`);
      return true;
    } catch (err) {
      logger.error(`Failed to save ${this.filePath}: ${err.message}`);
      return false;
    }
  }
}

class Database {
  constructor() {
    this.users = new JSONStore(CONFIG.paths.users, CONFIG.paths.usersBackup, {});
    this.guilds = new JSONStore(CONFIG.paths.guilds, CONFIG.paths.guildsBackup, {});
    this.economy = new JSONStore(CONFIG.paths.economy, CONFIG.paths.economyBackup, {
      transactions: []
    });
    this.settings = new JSONStore(CONFIG.paths.settings, CONFIG.paths.settingsBackup, {});
    this._writeLock = false;
    this._writeQueue = [];
  }

  // ---- SIMPLE WRITE QUEUE (avoid concurrent file writes clobbering data) --

  async withLock(fn) {
    return new Promise((resolve, reject) => {
      this._writeQueue.push({ fn, resolve, reject });
      this._processQueue();
    });
  }

  async _processQueue() {
    if (this._writeLock) return;
    const next = this._writeQueue.shift();
    if (!next) return;
    this._writeLock = true;
    try {
      const result = await next.fn();
      next.resolve(result);
    } catch (err) {
      next.reject(err);
    } finally {
      this._writeLock = false;
      if (this._writeQueue.length > 0) this._processQueue();
    }
  }

  // ---- USERS -------------------------------------------------------------

  getUser(id) {
    return this.users.data[id] || null;
  }

  createUser(id) {
    if (this.users.data[id]) return this.users.data[id];
    const user = {
      id,
      balance: CONFIG.economy.startingBalance,
      bank: 0,
      dailyLastClaim: 0,
      workLastClaim: 0,
      robLastAttempt: 0,
      createdAt: Date.now()
    };
    this.users.data[id] = user;
    this.users.save();
    logger.info(`Created new user record: ${id}`);
    return user;
  }

  getOrCreateUser(id) {
    return this.getUser(id) || this.createUser(id);
  }

  updateUser(id, data) {
    const user = this.getOrCreateUser(id);
    Object.assign(user, data);
    this.users.data[id] = user;
    this.users.save();
    return user;
  }

  deleteUser(id) {
    if (!this.users.data[id]) return false;
    delete this.users.data[id];
    this.users.save();
    logger.warn(`Deleted user record: ${id}`);
    return true;
  }

  // ---- GUILDS --------------------------------------------------------------

  getGuild(id) {
    return this.guilds.data[id] || null;
  }

  createGuild(id) {
    if (this.guilds.data[id]) return this.guilds.data[id];
    const guild = {
      guildId: id,
      prefix: '/',
      economyEnabled: true,
      logChannel: null,
      adminRole: null,
      createdAt: Date.now()
    };
    this.guilds.data[id] = guild;
    this.guilds.save();
    logger.info(`Created new guild record: ${id}`);
    return guild;
  }

  getOrCreateGuild(id) {
    return this.getGuild(id) || this.createGuild(id);
  }

  updateGuild(id, data) {
    const guild = this.getOrCreateGuild(id);
    Object.assign(guild, data);
    this.guilds.data[id] = guild;
    this.guilds.save();
    return guild;
  }

  // ---- MONEY HELPERS -------------------------------------------------------

  getBalance(id) {
    return this.getOrCreateUser(id).balance;
  }

  setBalance(id, amount) {
    const user = this.getOrCreateUser(id);
    user.balance = Math.max(0, Math.floor(amount));
    this.users.data[id] = user;
    this.users.save();
    return user.balance;
  }

  addMoney(id, amount) {
    const user = this.getOrCreateUser(id);
    user.balance = Math.max(0, Math.floor(user.balance + amount));
    this.users.data[id] = user;
    this.users.save();
    return user.balance;
  }

  removeMoney(id, amount) {
    const user = this.getOrCreateUser(id);
    user.balance = Math.max(0, Math.floor(user.balance - amount));
    this.users.data[id] = user;
    this.users.save();
    return user.balance;
  }

  setMoney(id, amount) {
    return this.setBalance(id, amount);
  }

  // ---- TRANSACTIONS --------------------------------------------------------

  logTransaction(type, fromId, toId, amount) {
    const entry = {
      type,
      from: fromId,
      to: toId,
      amount,
      time: Date.now()
    };
    if (!Array.isArray(this.economy.data.transactions)) {
      this.economy.data.transactions = [];
    }
    this.economy.data.transactions.push(entry);
    // Keep the transaction log from growing unbounded.
    if (this.economy.data.transactions.length > 5000) {
      this.economy.data.transactions = this.economy.data.transactions.slice(-5000);
    }
    this.economy.save();
    logger.info(
      `[TRANSACTION] type=${type} from=${fromId} to=${toId || 'N/A'} amount=${amount}`
    );
    return entry;
  }

  getLeaderboard(limit = 10) {
    return Object.values(this.users.data)
      .sort((a, b) => (b.balance + b.bank) - (a.balance + a.bank))
      .slice(0, limit);
  }

  // ---- GLOBAL SAVE/LOAD ------------------------------------------------

  save() {
    const u = this.users.save();
    const g = this.guilds.save();
    const e = this.economy.save();
    const s = this.settings.save();
    return u && g && e && s;
  }

  load() {
    this.users.load();
    this.guilds.load();
    this.economy.load();
    this.settings.load();
  }

  // ---- STATS -------------------------------------------------------------

  getStats() {
    const userCount = Object.keys(this.users.data).length;
    const guildCount = Object.keys(this.guilds.data).length;
    const totalMoney = Object.values(this.users.data).reduce(
      (sum, u) => sum + (u.balance || 0) + (u.bank || 0),
      0
    );
    const transactionCount = (this.economy.data.transactions || []).length;
    return { userCount, guildCount, totalMoney, transactionCount };
  }

  resetEconomy() {
    for (const id of Object.keys(this.users.data)) {
      this.users.data[id].balance = CONFIG.economy.startingBalance;
      this.users.data[id].bank = 0;
    }
    this.users.save();
    this.economy.data.transactions = [];
    this.economy.save();
    logger.admin('Economy has been reset by owner.');
  }

  resetUser(id) {
    if (!this.users.data[id]) return false;
    this.users.data[id] = {
      id,
      balance: CONFIG.economy.startingBalance,
      bank: 0,
      dailyLastClaim: 0,
      workLastClaim: 0,
      robLastAttempt: 0,
      createdAt: Date.now()
    };
    this.users.save();
    logger.admin(`User ${id} has been reset by owner.`);
    return true;
  }

  // ---- SETTINGS ------------------------------------------------------------

  getSettings(guildId) {
    return (
      this.settings.data[guildId] || {
        guildId,
        prefix: '/',
        economyEnabled: true,
        logChannel: null,
        adminRole: null,
        createdAt: Date.now()
      }
    );
  }

  updateSettings(guildId, data) {
    const current = this.getSettings(guildId);
    const updated = { ...current, ...data };
    this.settings.data[guildId] = updated;
    this.settings.save();
    return updated;
  }

  // ---- VALIDATION (used before backups) -------------------------------

  validateAll() {
    const stores = [this.users, this.guilds, this.economy, this.settings];
    for (const store of stores) {
      try {
        JSON.parse(JSON.stringify(store.data));
      } catch (err) {
        return false;
      }
    }
    return true;
  }

  // ---- SNAPSHOT (used by backup.js) ------------------------------------

  getSnapshot() {
    return {
      users: this.users.data,
      guilds: this.guilds.data,
      economy: this.economy.data,
      settings: this.settings.data,
      exportedAt: Date.now()
    };
  }

  restoreSnapshot(snapshot) {
    if (
      !snapshot ||
      typeof snapshot !== 'object' ||
      !snapshot.users ||
      !snapshot.guilds ||
      !snapshot.economy ||
      !snapshot.settings
    ) {
      throw new Error('Invalid snapshot structure.');
    }
    this.users.data = snapshot.users;
    this.guilds.data = snapshot.guilds;
    this.economy.data = snapshot.economy;
    this.settings.data = snapshot.settings;
    const ok = this.save();
    if (!ok) throw new Error('Failed to persist restored snapshot.');
    return true;
  }
}

module.exports = new Database();
