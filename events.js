// events.js
// Registers Discord client event handlers: ready, interactionCreate
// (slash commands, buttons, select menus), and Discord.js error/warn.

const { ActivityType } = require('discord.js');
const CONFIG = require('./config');
const database = require('./database');
const backup = require('./backup');
const { definitions, handlers, ownerOnlyReply } = require('./commands');
const {
  logger,
  successEmbed,
  errorEmbed,
  infoEmbed,
  isOwner,
  RateLimiter
} = require('./utils');

const globalRateLimiter = new RateLimiter(CONFIG.rateLimit.maxCommands, CONFIG.rateLimit.windowMs);

function registerEvents(client) {
  client.once('ready', () => {
    logger.info(`Logged in as ${client.user.tag}`);
    console.log('========================================');
    console.log('          DISCORD BOT ONLINE');
    console.log('========================================');
    console.log(`Username: ${client.user.tag}`);
    console.log(`ID: ${client.user.id}`);
    console.log(`Servers: ${client.guilds.cache.size}`);
    console.log(`Users: ${client.users.cache.size}`);
    console.log(`Backup: ${CONFIG.backup.encryptionConfigured ? 'ENABLED' : 'DISABLED'}`);
    console.log('Encryption: AES-256-GCM');
    console.log(`Auto Backup: ${CONFIG.backup.autoBackup ? 'ENABLED' : 'DISABLED'}`);
    console.log('========================================');

    startPresenceRotation(client);
    backup.startAutoBackup();
  });

  client.on('interactionCreate', async (interaction) => {
    try {
      if (interaction.isChatInputCommand()) {
        await handleSlashCommand(interaction, client);
      } else if (interaction.isStringSelectMenu()) {
        await handleSelectMenu(interaction);
      } else if (interaction.isButton()) {
        await handleButton(interaction);
      }
    } catch (err) {
      logger.error(`Interaction handling error: ${err.stack || err.message}`);
      await safeErrorReply(interaction);
    }
  });

  client.on('error', (err) => {
    logger.error(`Discord client error: ${err.message}`);
  });

  client.on('warn', (msg) => {
    logger.warn(`Discord client warning: ${msg}`);
  });

  client.on('shardError', (err) => {
    logger.error(`Shard error: ${err.message}`);
  });
}

async function handleSlashCommand(interaction, client) {
  const commandName = interaction.commandName;
  const userId = interaction.user.id;

  // Global anti-spam rate limit (owner bypasses).
  if (!isOwner(userId)) {
    const limited = globalRateLimiter.hit(userId);
    if (limited) {
      return interaction.reply({
        embeds: [errorEmbed('Rate Limited', 'Bạn đang sử dụng bot quá nhanh.')],
        ephemeral: true
      });
    }
  }

  const handler = handlers[commandName];
  if (!handler) {
    logger.warn(`No handler found for command: ${commandName}`);
    return interaction.reply({
      embeds: [errorEmbed('Unknown Command', 'Lệnh này chưa được triển khai.')],
      ephemeral: true
    });
  }

  logger.command(`/${commandName} by ${userId}`);

  try {
    await handler(interaction, client);
  } catch (err) {
    logger.error(`Error executing /${commandName}: ${err.stack || err.message}`);
    await safeErrorReply(interaction);
  }
}

async function handleSelectMenu(interaction) {
  if (interaction.customId === 'help_menu') {
    return handleHelpMenu(interaction);
  }
  if (interaction.customId === 'admin_menu') {
    return handleAdminMenu(interaction);
  }
}

async function handleHelpMenu(interaction) {
  const category = interaction.values[0];
  const owner = isOwner(interaction.user.id);

  const sections = {
    general: '**General**\n> /ping\n> /help\n> /info\n> /server\n> /user\n> /avatar\n> /bot\n> /stats',
    economy: '**Economy**\n> /balance\n> /daily\n> /work\n> /pay\n> /give\n> /leaderboard\n> /profile',
    games: '**Games**\n> /coinflip\n> /dice\n> /slots\n> /rob',
    admin: '**Admin**\n> /admin\n> /addmoney\n> /removemoney\n> /setmoney\n> /resetuser\n> /reset-economy\n> /broadcast\n> /clear\n> /reload',
    backup: '**Backup**\n> /backup\n> /backups\n> /restore\n> /deletebackup\n> /backup-status'
  };

  if ((category === 'admin' || category === 'backup') && !owner) {
    return interaction.update({
      embeds: [errorEmbed('Access Denied', 'Danh mục này chỉ dành cho OWNER.')],
      components: []
    });
  }

  await interaction.update({
    embeds: [infoEmbed('🤖 BOT HELP', sections[category] || 'Không tìm thấy danh mục.')]
  });
}

async function handleAdminMenu(interaction) {
  if (!isOwner(interaction.user.id)) {
    return interaction.update({ embeds: [errorEmbed('Access Denied', 'Chỉ OWNER mới truy cập được.')], components: [] });
  }

  const category = interaction.values[0];
  const dbStats = database.getStats();

  const sections = {
    economy: `💰 **Economy**\nTotal money in circulation: ${dbStats.totalMoney.toLocaleString(
      'en-US'
    )}\nTransactions logged: ${dbStats.transactionCount}\n\nDùng /addmoney, /removemoney, /setmoney, /reset-economy để quản lý.`,
    users: `👤 **Users**\nTracked users: ${dbStats.userCount}\n\nDùng /resetuser để reset một user cụ thể.`,
    guild: `🏠 **Guild**\nGuilds served: ${dbStats.guildCount}\n\nDùng /server để xem thông tin guild hiện tại.`,
    bot: `🤖 **Bot**\nNode.js: ${process.version}\nUptime: ${Math.floor(process.uptime())}s\n\nDùng /reload để tải lại database.`,
    database: `💾 **Database**\nUsers file, Guilds file, Economy file, Settings file đều là JSON local với backup tự động.`,
    backup: `📦 **Backup**\nDùng /backup, /backups, /restore, /deletebackup, /backup-status để quản lý backup mã hóa AES-256-GCM trên GitHub.`,
    system: `⚙️ **System**\nMemory: ${(process.memoryUsage().rss / 1024 / 1024).toFixed(1)} MB\nPlatform: ${process.platform}`
  };

  await interaction.update({
    embeds: [infoEmbed('🛡️ Admin Panel', sections[category] || 'Không tìm thấy danh mục.')]
  });
}

async function handleButton(interaction) {
  const id = interaction.customId;

  if (!isOwner(interaction.user.id)) {
    return interaction.reply({
      embeds: [errorEmbed('Access Denied', 'Chỉ OWNER mới có thể thực hiện hành động này.')],
      ephemeral: true
    });
  }

  // ---- Reset user ----
  if (id.startsWith('resetuser_confirm_')) {
    const targetId = id.replace('resetuser_confirm_', '');
    const ok = database.resetUser(targetId);
    return interaction.update({
      embeds: [
        ok
          ? successEmbed('User Reset', `Dữ liệu economy của <@${targetId}> đã được reset.`)
          : errorEmbed('Reset Failed', 'Không tìm thấy dữ liệu user này.')
      ],
      components: []
    });
  }
  if (id === 'resetuser_cancel') {
    return interaction.update({ embeds: [infoEmbed('Cancelled', 'Đã hủy thao tác reset.')], components: [] });
  }

  // ---- Reset economy ----
  if (id === 'reset_economy_confirm') {
    await interaction.update({ embeds: [infoEmbed('Processing', 'Đang tạo backup an toàn trước khi reset...')], components: [] });
    const safety = await backup.createBackup('pre-reset-economy-safety');
    database.resetEconomy();
    return interaction.editReply({
      embeds: [
        successEmbed(
          'Economy Reset',
          `Toàn bộ dữ liệu kinh tế đã được reset.\nSafety backup: ${safety.ok ? safety.backupId : 'FAILED (reset proceeded anyway per admin confirmation)'}`
        )
      ]
    });
  }
  if (id === 'reset_economy_cancel') {
    return interaction.update({ embeds: [infoEmbed('Cancelled', 'Đã hủy thao tác reset economy.')], components: [] });
  }

  // ---- Restore backup ----
  if (id.startsWith('restore_confirm_')) {
    const backupId = id.replace('restore_confirm_', '');
    await interaction.update({ embeds: [infoEmbed('Processing', `Đang khôi phục từ ${backupId}...`)], components: [] });
    const result = await backup.restoreBackup(backupId);
    return interaction.editReply({
      embeds: [
        result.ok
          ? successEmbed('Restore Complete', `Database đã được khôi phục từ **${backupId}**.`)
          : errorEmbed('RESTORE FAILED', result.reason || 'Unknown error. Current database was not modified.')
      ]
    });
  }
  if (id === 'restore_cancel') {
    return interaction.update({ embeds: [infoEmbed('Cancelled', 'Đã hủy thao tác restore.')], components: [] });
  }

  // ---- Delete backup ----
  if (id.startsWith('deletebackup_confirm_')) {
    const backupId = id.replace('deletebackup_confirm_', '');
    const result = await backup.deleteBackup(backupId);
    return interaction.update({
      embeds: [
        result.ok
          ? successEmbed('Backup Deleted', `Backup **${backupId}** đã được xóa.`)
          : errorEmbed('Delete Failed', result.reason || 'Unknown error.')
      ],
      components: []
    });
  }
  if (id === 'deletebackup_cancel') {
    return interaction.update({ embeds: [infoEmbed('Cancelled', 'Đã hủy thao tác xóa backup.')], components: [] });
  }
}

async function safeErrorReply(interaction) {
  try {
    const payload = {
      embeds: [errorEmbed('Error', 'Đã xảy ra lỗi khi xử lý yêu cầu này. Vui lòng thử lại sau.')],
      ephemeral: true
    };
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(payload).catch(() => {});
    } else {
      await interaction.reply(payload).catch(() => {});
    }
  } catch {
    // Swallow — we've already logged the original error.
  }
}

function startPresenceRotation(client) {
  let index = 0;
  const update = () => {
    const status = CONFIG.statuses[index % CONFIG.statuses.length];
    client.user.setActivity(status.name, { type: status.type });
    index++;
  };
  update();
  setInterval(update, 60 * 1000);
}

module.exports = { registerEvents, definitions };
