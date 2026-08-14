// commands.js
// All slash command definitions (for registration) and their execute()
// handlers. Admin/backup commands are strictly gated to CONFIG.OWNER_ID.

const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle
} = require('discord.js');

const CONFIG = require('./config');
const database = require('./database');
const backup = require('./backup');
const github = require('./github');
const {
  logger,
  successEmbed,
  errorEmbed,
  infoEmbed,
  warningEmbed,
  adminEmbed,
  isOwner,
  hasPermission,
  formatDuration,
  formatMoney,
  formatDate,
  randomInt,
  CooldownManager
} = require('./utils');

const cooldowns = new CooldownManager();

// ---------------------------------------------------------------------------
// VALIDATION HELPERS
// ---------------------------------------------------------------------------

function isValidAmount(n) {
  return Number.isFinite(n) && !Number.isNaN(n) && n > 0 && n <= CONFIG.economy.maxSafeAmount;
}

function ownerOnlyReply(interaction) {
  return interaction.reply({
    embeds: [errorEmbed('Access Denied', 'Chỉ OWNER mới có thể sử dụng lệnh này.')],
    ephemeral: true
  });
}

// ---------------------------------------------------------------------------
// COMMAND DEFINITIONS (builders) — used for registration
// ---------------------------------------------------------------------------

const definitions = [
  new SlashCommandBuilder().setName('ping').setDescription('Kiểm tra độ trễ của bot'),
  new SlashCommandBuilder().setName('help').setDescription('Xem danh sách lệnh của bot'),
  new SlashCommandBuilder().setName('info').setDescription('Thông tin về bot'),
  new SlashCommandBuilder().setName('bot').setDescription('Thông tin chi tiết về bot'),
  new SlashCommandBuilder().setName('stats').setDescription('Xem thống kê bot'),
  new SlashCommandBuilder().setName('server').setDescription('Thông tin server hiện tại'),
  new SlashCommandBuilder()
    .setName('user')
    .setDescription('Xem thông tin một user')
    .addUserOption((o) => o.setName('target').setDescription('User cần xem').setRequired(false)),
  new SlashCommandBuilder()
    .setName('avatar')
    .setDescription('Xem avatar của user')
    .addUserOption((o) => o.setName('target').setDescription('User cần xem').setRequired(false)),

  new SlashCommandBuilder()
    .setName('balance')
    .setDescription('Xem số dư của bạn hoặc người khác')
    .addUserOption((o) => o.setName('target').setDescription('User cần xem').setRequired(false)),
  new SlashCommandBuilder().setName('daily').setDescription('Nhận thưởng hàng ngày'),
  new SlashCommandBuilder().setName('work').setDescription('Làm việc để kiếm tiền'),
  new SlashCommandBuilder()
    .setName('pay')
    .setDescription('Chuyển tiền cho user khác')
    .addUserOption((o) => o.setName('target').setDescription('Người nhận').setRequired(true))
    .addIntegerOption((o) => o.setName('amount').setDescription('Số tiền').setRequired(true).setMinValue(1)),
  new SlashCommandBuilder()
    .setName('give')
    .setDescription('Tặng tiền cho user khác (alias của /pay)')
    .addUserOption((o) => o.setName('target').setDescription('Người nhận').setRequired(true))
    .addIntegerOption((o) => o.setName('amount').setDescription('Số tiền').setRequired(true).setMinValue(1)),
  new SlashCommandBuilder().setName('leaderboard').setDescription('Bảng xếp hạng kinh tế'),
  new SlashCommandBuilder()
    .setName('profile')
    .setDescription('Xem hồ sơ kinh tế của bạn')
    .addUserOption((o) => o.setName('target').setDescription('User cần xem').setRequired(false)),

  new SlashCommandBuilder()
    .setName('coinflip')
    .setDescription('Tung đồng xu cược tiền')
    .addIntegerOption((o) => o.setName('amount').setDescription('Số tiền cược').setRequired(true).setMinValue(1))
    .addStringOption((o) =>
      o
        .setName('choice')
        .setDescription('Mặt đồng xu')
        .setRequired(true)
        .addChoices({ name: 'Heads', value: 'heads' }, { name: 'Tails', value: 'tails' })
    ),
  new SlashCommandBuilder()
    .setName('dice')
    .setDescription('Đổ xúc xắc cược tiền')
    .addIntegerOption((o) => o.setName('amount').setDescription('Số tiền cược').setRequired(true).setMinValue(1)),
  new SlashCommandBuilder()
    .setName('slots')
    .setDescription('Chơi máy slots')
    .addIntegerOption((o) => o.setName('amount').setDescription('Số tiền cược').setRequired(true).setMinValue(1)),
  new SlashCommandBuilder()
    .setName('rob')
    .setDescription('Cướp tiền của user khác')
    .addUserOption((o) => o.setName('target').setDescription('Mục tiêu').setRequired(true)),

  new SlashCommandBuilder().setName('admin').setDescription('[OWNER] Bảng điều khiển quản trị'),
  new SlashCommandBuilder()
    .setName('addmoney')
    .setDescription('[OWNER] Thêm tiền cho user')
    .addUserOption((o) => o.setName('target').setDescription('User').setRequired(true))
    .addIntegerOption((o) => o.setName('amount').setDescription('Số tiền').setRequired(true).setMinValue(1)),
  new SlashCommandBuilder()
    .setName('removemoney')
    .setDescription('[OWNER] Trừ tiền của user')
    .addUserOption((o) => o.setName('target').setDescription('User').setRequired(true))
    .addIntegerOption((o) => o.setName('amount').setDescription('Số tiền').setRequired(true).setMinValue(1)),
  new SlashCommandBuilder()
    .setName('setmoney')
    .setDescription('[OWNER] Đặt số dư cho user')
    .addUserOption((o) => o.setName('target').setDescription('User').setRequired(true))
    .addIntegerOption((o) => o.setName('amount').setDescription('Số tiền').setRequired(true).setMinValue(0)),
  new SlashCommandBuilder()
    .setName('resetuser')
    .setDescription('[OWNER] Reset dữ liệu kinh tế của user')
    .addUserOption((o) => o.setName('target').setDescription('User').setRequired(true)),
  new SlashCommandBuilder().setName('reset-economy').setDescription('[OWNER] Reset toàn bộ economy'),
  new SlashCommandBuilder()
    .setName('broadcast')
    .setDescription('[OWNER] Gửi thông báo tới một kênh')
    .addChannelOption((o) => o.setName('channel').setDescription('Kênh đích').setRequired(true))
    .addStringOption((o) => o.setName('message').setDescription('Nội dung').setRequired(true)),
  new SlashCommandBuilder()
    .setName('clear')
    .setDescription('Xóa tin nhắn trong kênh')
    .addIntegerOption((o) =>
      o.setName('amount').setDescription('Số lượng tin nhắn (1-100)').setRequired(true).setMinValue(1).setMaxValue(100)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  new SlashCommandBuilder().setName('reload').setDescription('[OWNER] Reload dữ liệu bot'),

  new SlashCommandBuilder().setName('backup').setDescription('[OWNER] Tạo backup database'),
  new SlashCommandBuilder().setName('backups').setDescription('[OWNER] Xem lịch sử backup'),
  new SlashCommandBuilder()
    .setName('restore')
    .setDescription('[OWNER] Khôi phục database từ backup')
    .addStringOption((o) => o.setName('backup_id').setDescription('ID backup cần khôi phục').setRequired(true)),
  new SlashCommandBuilder()
    .setName('deletebackup')
    .setDescription('[OWNER] Xóa một backup')
    .addStringOption((o) => o.setName('backup_id').setDescription('ID backup cần xóa').setRequired(true)),
  new SlashCommandBuilder().setName('backup-status').setDescription('[OWNER] Trạng thái hệ thống backup')
];

// ---------------------------------------------------------------------------
// HANDLERS
// ---------------------------------------------------------------------------

const handlers = {
  async ping(interaction, client) {
    const sent = await interaction.reply({ content: 'Đang đo...', fetchReply: true });
    const latency = sent.createdTimestamp - interaction.createdTimestamp;
    await interaction.editReply({
      content: '',
      embeds: [infoEmbed('Pong! 🏓', `**Độ trễ tin nhắn:** ${latency}ms\n**Độ trễ API:** ${Math.round(client.ws.ping)}ms`)]
    });
  },

  async help(interaction) {
    const owner = isOwner(interaction.user.id);
    const options = [
      { label: 'General', value: 'general', emoji: '📖' },
      { label: 'Economy', value: 'economy', emoji: '💰' },
      { label: 'Games', value: 'games', emoji: '🎮' }
    ];
    if (owner) {
      options.push({ label: 'Admin', value: 'admin', emoji: '🛡️' });
      options.push({ label: 'Backup', value: 'backup', emoji: '💾' });
    }
    const menu = new StringSelectMenuBuilder()
      .setCustomId('help_menu')
      .setPlaceholder('Chọn danh mục lệnh')
      .addOptions(options);
    const row = new ActionRowBuilder().addComponents(menu);

    const embed = infoEmbed(
      'BOT HELP',
      'Chọn một danh mục bên dưới để xem danh sách lệnh chi tiết.\n\n' +
        '**General:** /ping /help /info /server /user /avatar /bot /stats\n' +
        '**Economy:** /balance /daily /work /pay /give /leaderboard /profile\n' +
        '**Games:** /coinflip /dice /slots /rob' +
        (owner
          ? '\n**Admin:** /admin /addmoney /removemoney /setmoney /resetuser /reset-economy /broadcast /clear /reload' +
            '\n**Backup:** /backup /backups /restore /deletebackup /backup-status'
          : '')
    );
    await interaction.reply({ embeds: [embed], components: [row] });
  },

  async info(interaction, client) {
    await interaction.reply({
      embeds: [
        infoEmbed(
          'Bot Info',
          `Một bot Discord kinh tế đầy đủ tính năng, xây dựng bằng discord.js v14.\n\n**Servers:** ${client.guilds.cache.size}\n**Users:** ${client.users.cache.size}`
        )
      ]
    });
  },

  async bot(interaction, client) {
    const embed = infoEmbed(
      'Bot Information',
      `**Tên:** ${client.user.tag}\n**ID:** ${client.user.id}\n**Servers:** ${client.guilds.cache.size}\n**Node.js:** ${process.version}\n**Discord.js:** v14`
    );
    await interaction.reply({ embeds: [embed] });
  },

  async stats(interaction, client) {
    const uptimeMs = client.uptime || 0;
    const seconds = Math.floor(uptimeMs / 1000) % 60;
    const minutes = Math.floor(uptimeMs / (1000 * 60)) % 60;
    const hours = Math.floor(uptimeMs / (1000 * 60 * 60)) % 24;
    const days = Math.floor(uptimeMs / (1000 * 60 * 60 * 24));
    const mem = process.memoryUsage().rss / 1024 / 1024;
    const dbStats = database.getStats();

    const embed = infoEmbed(
      'BOT STATISTICS',
      `**Servers:** ${client.guilds.cache.size}\n**Tracked Users:** ${dbStats.userCount}\n**Transactions:** ${dbStats.transactionCount}\n**Total Economy Money:** ${formatMoney(
        dbStats.totalMoney
      )}\n**Uptime:** ${days}d ${hours}h ${minutes}m ${seconds}s\n**Memory:** ${mem.toFixed(
        1
      )} MB\n**Node.js:** ${process.version}\n**Discord.js:** v14`
    );
    await interaction.reply({ embeds: [embed] });
  },

  async server(interaction) {
    const guild = interaction.guild;
    if (!guild) {
      return interaction.reply({ embeds: [errorEmbed('Error', 'Lệnh này chỉ dùng được trong server.')], ephemeral: true });
    }
    const embed = infoEmbed(
      guild.name,
      `**ID:** ${guild.id}\n**Thành viên:** ${guild.memberCount}\n**Chủ server:** <@${guild.ownerId}>\n**Ngày tạo:** ${formatDate(
        guild.createdTimestamp
      )}`
    );
    if (guild.iconURL()) embed.setThumbnail(guild.iconURL());
    await interaction.reply({ embeds: [embed] });
  },

  async user(interaction) {
    const target = interaction.options.getUser('target') || interaction.user;
    const embed = infoEmbed(target.tag, `**ID:** ${target.id}\n**Tài khoản tạo lúc:** ${formatDate(target.createdTimestamp)}`);
    if (target.displayAvatarURL()) embed.setThumbnail(target.displayAvatarURL());
    await interaction.reply({ embeds: [embed] });
  },

  async avatar(interaction) {
    const target = interaction.options.getUser('target') || interaction.user;
    const embed = infoEmbed(`Avatar của ${target.tag}`, '').setImage(target.displayAvatarURL({ size: 512 }));
    await interaction.reply({ embeds: [embed] });
  },

  async balance(interaction) {
    const target = interaction.options.getUser('target') || interaction.user;
    const user = database.getOrCreateUser(target.id);
    const embed = infoEmbed(
      `Số dư của ${target.username}`,
      `💰 **Ví:** ${formatMoney(user.balance)}\n🏦 **Ngân hàng:** ${formatMoney(user.bank)}`
    );
    await interaction.reply({ embeds: [embed] });
  },

  async daily(interaction) {
    const userId = interaction.user.id;
    const owner = isOwner(userId);

    if (!owner && cooldowns.isOnCooldown('daily', userId)) {
      const remaining = cooldowns.getRemaining('daily', userId);
      return interaction.reply({
        embeds: [warningEmbed('🎁 Daily Cooldown', `Bạn cần chờ:\n**${formatDuration(remaining)}**`)],
        ephemeral: true
      });
    }

    const reward = CONFIG.economy.dailyRewards[randomInt(0, CONFIG.economy.dailyRewards.length - 1)];
    database.addMoney(userId, reward);
    database.logTransaction('DAILY', userId, null, reward);
    if (!owner) cooldowns.trigger('daily', userId, CONFIG.cooldowns.daily);

    await interaction.reply({ embeds: [successEmbed('🎁 Daily Reward', `Bạn nhận được **${formatMoney(reward)}**!`)] });
  },

  async work(interaction) {
    const userId = interaction.user.id;
    const owner = isOwner(userId);

    if (!owner && cooldowns.isOnCooldown('work', userId)) {
      const remaining = cooldowns.getRemaining('work', userId);
      return interaction.reply({
        embeds: [warningEmbed('💼 Work Cooldown', `Bạn có thể làm việc lại sau **${formatDuration(remaining)}**.`)],
        ephemeral: true
      });
    }

    const job = CONFIG.jobs[randomInt(0, CONFIG.jobs.length - 1)];
    const reward = randomInt(job.min, job.max);
    database.addMoney(userId, reward);
    database.logTransaction('WORK', userId, null, reward);
    if (!owner) cooldowns.trigger('work', userId, CONFIG.cooldowns.work);

    await interaction.reply({
      embeds: [
        successEmbed(
          '💼 WORK',
          `**Công việc:** ${job.name}\n**Kiếm được:** ${formatMoney(reward)}\n\nBạn có thể làm việc lại sau 30 giây.`
        )
      ]
    });
  },

  async pay(interaction) {
    return handlePayment(interaction);
  },

  async give(interaction) {
    return handlePayment(interaction);
  },

  async leaderboard(interaction) {
    const top = database.getLeaderboard(10);
    if (top.length === 0) {
      return interaction.reply({ embeds: [infoEmbed('🏆 Leaderboard', 'Chưa có dữ liệu.')] });
    }
    const medals = ['🥇', '🥈', '🥉'];
    const lines = top.map((u, i) => {
      const rank = medals[i] || `${i + 1}.`;
      return `${rank} <@${u.id}> — ${formatMoney(u.balance + u.bank)}`;
    });
    await interaction.reply({ embeds: [infoEmbed('🏆 ECONOMY LEADERBOARD', lines.join('\n'))] });
  },

  async profile(interaction) {
    const target = interaction.options.getUser('target') || interaction.user;
    const user = database.getOrCreateUser(target.id);
    const owner = isOwner(target.id);

    const dailyReady = owner || !cooldowns.isOnCooldown('daily', target.id);
    const workReady = owner || !cooldowns.isOnCooldown('work', target.id);

    const embed = infoEmbed(
      '👤 USER PROFILE',
      `**Username:** ${target.username}\n**ID:** ${target.id}\n\n💰 **Ví**\n${formatMoney(
        user.balance
      )}\n\n🏦 **Ngân hàng**\n${formatMoney(user.bank)}\n\n🎁 **Daily:** ${
        dailyReady ? 'Available' : 'On cooldown'
      }\n💼 **Work:** ${workReady ? 'Available' : 'On cooldown'}\n\n📅 **Tạo lúc:** ${formatDate(user.createdAt)}`
    );
    if (target.displayAvatarURL()) embed.setThumbnail(target.displayAvatarURL());
    await interaction.reply({ embeds: [embed] });
  },

  async coinflip(interaction) {
    const userId = interaction.user.id;
    if (cooldowns.isOnCooldown('coinflip', userId) && !isOwner(userId)) {
      const remaining = cooldowns.getRemaining('coinflip', userId);
      return interaction.reply({
        embeds: [warningEmbed('Cooldown', `Chờ ${formatDuration(remaining)} trước khi chơi lại.`)],
        ephemeral: true
      });
    }
    const amount = interaction.options.getInteger('amount');
    const choice = interaction.options.getString('choice');
    if (!isValidAmount(amount)) {
      return interaction.reply({ embeds: [errorEmbed('Invalid Amount', 'Số tiền cược không hợp lệ.')], ephemeral: true });
    }
    const balance = database.getBalance(userId);
    if (amount > balance) {
      return interaction.reply({ embeds: [errorEmbed('Insufficient Balance', 'Bạn không đủ tiền để cược.')], ephemeral: true });
    }

    const result = Math.random() < 0.5 ? 'heads' : 'tails';
    const won = result === choice;

    if (won) {
      database.addMoney(userId, amount);
      database.logTransaction('COINFLIP', userId, null, amount);
    } else {
      database.removeMoney(userId, amount);
      database.logTransaction('COINFLIP', userId, null, -amount);
    }
    cooldowns.trigger('coinflip', userId, CONFIG.cooldowns.coinflip);

    const embed = won
      ? successEmbed('🪙 Coinflip — Bạn thắng!', `Kết quả: **${result}**\nBạn nhận được **${formatMoney(amount)}**.`)
      : errorEmbed('🪙 Coinflip — Bạn thua!', `Kết quả: **${result}**\nBạn mất **${formatMoney(amount)}**.`);
    await interaction.reply({ embeds: [embed] });
  },

  async dice(interaction) {
    const userId = interaction.user.id;
    if (cooldowns.isOnCooldown('dice', userId) && !isOwner(userId)) {
      const remaining = cooldowns.getRemaining('dice', userId);
      return interaction.reply({
        embeds: [warningEmbed('Cooldown', `Chờ ${formatDuration(remaining)} trước khi chơi lại.`)],
        ephemeral: true
      });
    }
    const amount = interaction.options.getInteger('amount');
    if (!isValidAmount(amount)) {
      return interaction.reply({ embeds: [errorEmbed('Invalid Amount', 'Số tiền cược không hợp lệ.')], ephemeral: true });
    }
    const balance = database.getBalance(userId);
    if (amount > balance) {
      return interaction.reply({ embeds: [errorEmbed('Insufficient Balance', 'Bạn không đủ tiền để cược.')], ephemeral: true });
    }

    const roll = randomInt(1, 6);
    const won = roll >= 4;

    if (won) {
      database.addMoney(userId, amount);
      database.logTransaction('DICE', userId, null, amount);
    } else {
      database.removeMoney(userId, amount);
      database.logTransaction('DICE', userId, null, -amount);
    }
    cooldowns.trigger('dice', userId, CONFIG.cooldowns.dice);

    const embed = won
      ? successEmbed('🎲 Dice — Bạn thắng!', `Bạn tung ra **${roll}**.\nBạn nhận được **${formatMoney(amount)}**.`)
      : errorEmbed('🎲 Dice — Bạn thua!', `Bạn tung ra **${roll}**.\nBạn mất **${formatMoney(amount)}**.`);
    await interaction.reply({ embeds: [embed] });
  },

  async slots(interaction) {
    const userId = interaction.user.id;
    if (cooldowns.isOnCooldown('slots', userId) && !isOwner(userId)) {
      const remaining = cooldowns.getRemaining('slots', userId);
      return interaction.reply({
        embeds: [warningEmbed('Cooldown', `Chờ ${formatDuration(remaining)} trước khi chơi lại.`)],
        ephemeral: true
      });
    }
    const amount = interaction.options.getInteger('amount');
    if (!isValidAmount(amount)) {
      return interaction.reply({ embeds: [errorEmbed('Invalid Amount', 'Số tiền cược không hợp lệ.')], ephemeral: true });
    }
    const balance = database.getBalance(userId);
    if (amount > balance) {
      return interaction.reply({ embeds: [errorEmbed('Insufficient Balance', 'Bạn không đủ tiền để cược.')], ephemeral: true });
    }

    const symbols = ['🍒', '🍋', '🍇', '💎', '7️⃣'];
    const reels = [symbols[randomInt(0, symbols.length - 1)], symbols[randomInt(0, symbols.length - 1)], symbols[randomInt(0, symbols.length - 1)]];
    const allMatch = reels[0] === reels[1] && reels[1] === reels[2];
    const twoMatch = reels[0] === reels[1] || reels[1] === reels[2] || reels[0] === reels[2];

    let multiplier = 0;
    if (allMatch) multiplier = 5;
    else if (twoMatch) multiplier = 1.5;

    cooldowns.trigger('slots', userId, CONFIG.cooldowns.slots);

    if (multiplier > 0) {
      const winnings = Math.floor(amount * multiplier);
      database.addMoney(userId, winnings);
      database.logTransaction('SLOTS', userId, null, winnings);
      return interaction.reply({
        embeds: [successEmbed('🎰 SLOTS', `[ ${reels.join(' | ')} ]\n\nBạn thắng **${formatMoney(winnings)}**!`)]
      });
    }

    database.removeMoney(userId, amount);
    database.logTransaction('SLOTS', userId, null, -amount);
    await interaction.reply({
      embeds: [errorEmbed('🎰 SLOTS', `[ ${reels.join(' | ')} ]\n\nBạn mất **${formatMoney(amount)}**.`)]
    });
  },

  async rob(interaction) {
    const userId = interaction.user.id;
    const target = interaction.options.getUser('target');

    if (target.id === userId) {
      return interaction.reply({ embeds: [errorEmbed('Invalid Target', 'Bạn không thể cướp chính mình.')], ephemeral: true });
    }
    if (target.bot) {
      return interaction.reply({ embeds: [errorEmbed('Invalid Target', 'Bạn không thể cướp bot.')], ephemeral: true });
    }
    if (cooldowns.isOnCooldown('rob', userId) && !isOwner(userId)) {
      const remaining = cooldowns.getRemaining('rob', userId);
      return interaction.reply({
        embeds: [warningEmbed('Cooldown', `Chờ ${formatDuration(remaining)} trước khi cướp lại.`)],
        ephemeral: true
      });
    }

    const targetBalance = database.getBalance(target.id);
    if (targetBalance < CONFIG.economy.robMin) {
      return interaction.reply({ embeds: [errorEmbed('Target Too Poor', 'Mục tiêu không có đủ tiền để cướp.')], ephemeral: true });
    }

    cooldowns.trigger('rob', userId, CONFIG.cooldowns.rob);
    const success = Math.random() < CONFIG.economy.robSuccessRate;

    if (success) {
      const stealAmount = Math.floor(targetBalance * (Math.random() * CONFIG.economy.robMaxStealPercent));
      database.removeMoney(target.id, stealAmount);
      database.addMoney(userId, stealAmount);
      database.logTransaction('ROB', userId, target.id, stealAmount);
      return interaction.reply({
        embeds: [successEmbed('🦹 ROB — Thành công', `Bạn đã cướp được **${formatMoney(stealAmount)}** từ <@${target.id}>!`)]
      });
    }

    const fine = Math.floor(database.getBalance(userId) * 0.1);
    database.removeMoney(userId, fine);
    database.logTransaction('ROB', userId, target.id, -fine);
    await interaction.reply({
      embeds: [errorEmbed('🚓 ROB — Thất bại', `Bạn bị bắt và phải nộp phạt **${formatMoney(fine)}**.`)]
    });
  },

  async admin(interaction) {
    if (!isOwner(interaction.user.id)) return ownerOnlyReply(interaction);

    const embed = adminEmbed('Admin Panel', '💰 Economy\n👤 Users\n🏠 Guild\n🤖 Bot\n💾 Database\n📦 Backup\n⚙️ System');
    const menu = new StringSelectMenuBuilder()
      .setCustomId('admin_menu')
      .setPlaceholder('Chọn danh mục quản trị')
      .addOptions([
        { label: 'Economy', value: 'economy', emoji: '💰' },
        { label: 'Users', value: 'users', emoji: '👤' },
        { label: 'Guild', value: 'guild', emoji: '🏠' },
        { label: 'Bot', value: 'bot', emoji: '🤖' },
        { label: 'Database', value: 'database', emoji: '💾' },
        { label: 'Backup', value: 'backup', emoji: '📦' },
        { label: 'System', value: 'system', emoji: '⚙️' }
      ]);
    const row = new ActionRowBuilder().addComponents(menu);
    await interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
  },

  async addmoney(interaction) {
    if (!isOwner(interaction.user.id)) return ownerOnlyReply(interaction);
    const target = interaction.options.getUser('target');
    const amount = interaction.options.getInteger('amount');
    if (!isValidAmount(amount)) {
      return interaction.reply({ embeds: [errorEmbed('Invalid Amount', 'Số tiền không hợp lệ.')], ephemeral: true });
    }
    const newBalance = database.addMoney(target.id, amount);
    database.logTransaction('ADMIN_ADD', interaction.user.id, target.id, amount);
    logger.admin(`[ADMIN TRANSACTION] Admin: ${interaction.user.id} Target: ${target.id} Type: ADD_MONEY Amount: ${amount}`);
    await interaction.reply({
      embeds: [successEmbed('Money Added', `Đã thêm ${formatMoney(amount)} cho <@${target.id}>.\nSố dư mới: ${formatMoney(newBalance)}`)]
    });
  },

  async removemoney(interaction) {
    if (!isOwner(interaction.user.id)) return ownerOnlyReply(interaction);
    const target = interaction.options.getUser('target');
    const amount = interaction.options.getInteger('amount');
    if (!isValidAmount(amount)) {
      return interaction.reply({ embeds: [errorEmbed('Invalid Amount', 'Số tiền không hợp lệ.')], ephemeral: true });
    }
    const newBalance = database.removeMoney(target.id, amount);
    database.logTransaction('ADMIN_REMOVE', interaction.user.id, target.id, -amount);
    logger.admin(`[ADMIN TRANSACTION] Admin: ${interaction.user.id} Target: ${target.id} Type: REMOVE_MONEY Amount: ${amount}`);
    await interaction.reply({
      embeds: [successEmbed('Money Removed', `Đã trừ ${formatMoney(amount)} từ <@${target.id}>.\nSố dư mới: ${formatMoney(newBalance)}`)]
    });
  },

  async setmoney(interaction) {
    if (!isOwner(interaction.user.id)) return ownerOnlyReply(interaction);
    const target = interaction.options.getUser('target');
    const amount = interaction.options.getInteger('amount');
    if (!Number.isFinite(amount) || amount < 0 || amount > CONFIG.economy.maxSafeAmount) {
      return interaction.reply({ embeds: [errorEmbed('Invalid Amount', 'Số tiền không hợp lệ.')], ephemeral: true });
    }
    database.setMoney(target.id, amount);
    database.logTransaction('ADMIN_SET', interaction.user.id, target.id, amount);
    logger.admin(`[ADMIN TRANSACTION] Admin: ${interaction.user.id} Target: ${target.id} Type: SET_MONEY Amount: ${amount}`);
    await interaction.reply({
      embeds: [successEmbed('Money Set', `Đã đặt số dư của <@${target.id}> thành ${formatMoney(amount)}.`)]
    });
  },

  async resetuser(interaction) {
    if (!isOwner(interaction.user.id)) return ownerOnlyReply(interaction);
    const target = interaction.options.getUser('target');

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`resetuser_confirm_${target.id}`).setLabel('Confirm').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('resetuser_cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    );

    await interaction.reply({
      embeds: [warningEmbed('⚠️ RESET USER', `**User:** <@${target.id}>\n\nTất cả economy data sẽ bị xóa.`)],
      components: [row],
      ephemeral: true
    });
  },

  'reset-economy': async function (interaction) {
    if (!isOwner(interaction.user.id)) return ownerOnlyReply(interaction);

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('reset_economy_confirm').setLabel('Confirm').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('reset_economy_cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    );

    await interaction.reply({
      embeds: [
        warningEmbed(
          '⚠️ RESET ECONOMY',
          'Toàn bộ dữ liệu kinh tế của MỌI user sẽ bị reset.\nMột backup sẽ được tạo trước khi thực hiện.'
        )
      ],
      components: [row],
      ephemeral: true
    });
  },

  async broadcast(interaction) {
    if (!isOwner(interaction.user.id)) return ownerOnlyReply(interaction);
    const channel = interaction.options.getChannel('channel');
    const message = interaction.options.getString('message');

    if (!message || message.trim().length === 0 || message.length > 2000) {
      return interaction.reply({ embeds: [errorEmbed('Invalid Message', 'Nội dung không hợp lệ.')], ephemeral: true });
    }
    if (!channel || !channel.isTextBased()) {
      return interaction.reply({ embeds: [errorEmbed('Invalid Channel', 'Kênh không hợp lệ.')], ephemeral: true });
    }

    try {
      await channel.send({ embeds: [infoEmbed('📢 Broadcast', message)] });
      logger.admin(`[ADMIN] Owner: ${interaction.user.id} Action: BROADCAST Channel: ${channel.id}`);
      await interaction.reply({ embeds: [successEmbed('Broadcast Sent', `Đã gửi thông báo tới <#${channel.id}>.`)], ephemeral: true });
    } catch (err) {
      logger.error(`Broadcast failed: ${err.message}`);
      await interaction.reply({ embeds: [errorEmbed('Broadcast Failed', 'Không thể gửi tin nhắn tới kênh đó.')], ephemeral: true });
    }
  },

  async clear(interaction) {
    const member = interaction.member;
    if (!hasPermission(member, PermissionFlagsBits.ManageMessages)) {
      return interaction.reply({ embeds: [errorEmbed('Access Denied', 'Bạn không có quyền xóa tin nhắn.')], ephemeral: true });
    }
    const amount = interaction.options.getInteger('amount');
    if (!Number.isInteger(amount) || amount < 1 || amount > 100) {
      return interaction.reply({ embeds: [errorEmbed('Invalid Amount', 'Số lượng phải từ 1 đến 100.')], ephemeral: true });
    }
    try {
      const deleted = await interaction.channel.bulkDelete(amount, true);
      await interaction.reply({ embeds: [successEmbed('Messages Cleared', `Đã xóa ${deleted.size} tin nhắn.`)], ephemeral: true });
    } catch (err) {
      logger.error(`Clear command failed: ${err.message}`);
      await interaction.reply({
        embeds: [errorEmbed('Clear Failed', 'Không thể xóa tin nhắn (có thể do tin nhắn quá 14 ngày tuổi hoặc lỗi Discord API).')],
        ephemeral: true
      });
    }
  },

  async reload(interaction) {
    if (!isOwner(interaction.user.id)) return ownerOnlyReply(interaction);
    database.load();
    logger.admin(`[ADMIN] Owner: ${interaction.user.id} Action: RELOAD Status: SUCCESS`);
    await interaction.reply({ embeds: [successEmbed('Reloaded', 'Dữ liệu database đã được tải lại từ đĩa.')], ephemeral: true });
  },

  async backup(interaction) {
    if (!isOwner(interaction.user.id)) return ownerOnlyReply(interaction);
    if (backup.isBusy()) {
      return interaction.reply({ embeds: [warningEmbed('Backup Busy', 'Backup already in progress.')], ephemeral: true });
    }

    await interaction.reply({
      embeds: [infoEmbed('💾 BACKUP', 'Preparing database...\nCreating snapshot...\nEncrypting...\nUploading to GitHub...\nVerifying...')],
      ephemeral: true
    });

    const result = await backup.createBackup(`manual:${interaction.user.id}`);

    if (!result.ok) {
      return interaction.editReply({ embeds: [errorEmbed('❌ BACKUP FAILED', result.reason || 'Unknown error.')] });
    }

    await interaction.editReply({
      embeds: [
        successEmbed(
          '✅ BACKUP COMPLETE',
          `**Backup ID:** ${result.backupId}\n**Files:** ${result.files}\n**Encrypted:** YES\n**Algorithm:** ${
            result.algorithm
          }\n**GitHub Uploaded:** ${result.githubUploaded ? 'YES' : 'NO (local only)'}\n**Integrity:** ${
            result.verified ? 'VALID' : 'UNVERIFIED'
          }`
        )
      ]
    });
  },

  async backups(interaction) {
    if (!isOwner(interaction.user.id)) return ownerOnlyReply(interaction);
    const list = backup.listBackups().slice(0, 10);
    if (list.length === 0) {
      return interaction.reply({ embeds: [infoEmbed('💾 BACKUP HISTORY', 'Chưa có backup nào.')], ephemeral: true });
    }
    const lines = list.map(
      (b, i) => `${i + 1}. ${b.backupId}\n   Encrypted: ${b.encrypted ? 'YES' : 'NO'}\n   Integrity: ${b.verified ? 'VALID' : 'UNVERIFIED'}`
    );
    await interaction.reply({ embeds: [infoEmbed('💾 BACKUP HISTORY', lines.join('\n\n'))], ephemeral: true });
  },

  async restore(interaction) {
    if (!isOwner(interaction.user.id)) return ownerOnlyReply(interaction);
    const backupId = interaction.options.getString('backup_id');

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`restore_confirm_${backupId}`).setLabel('Confirm Restore').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('restore_cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    );

    await interaction.reply({
      embeds: [warningEmbed('⚠️ RESTORE DATABASE', `**Backup:** ${backupId}\n\nThis will replace current database data.`)],
      components: [row],
      ephemeral: true
    });
  },

  async deletebackup(interaction) {
    if (!isOwner(interaction.user.id)) return ownerOnlyReply(interaction);
    const backupId = interaction.options.getString('backup_id');

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`deletebackup_confirm_${backupId}`).setLabel('Confirm Delete').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('deletebackup_cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    );

    await interaction.reply({
      embeds: [warningEmbed('⚠️ DELETE BACKUP', `**Backup:** ${backupId}\n\nHành động này không thể hoàn tác.`)],
      components: [row],
      ephemeral: true
    });
  },

  'backup-status': async function (interaction) {
    if (!isOwner(interaction.user.id)) return ownerOnlyReply(interaction);

    const ghStatus = github.isConfigured() ? await github.checkRepository() : { ok: false };
    const list = backup.listBackups();
    const last = list[0];

    const embed = infoEmbed(
      '💾 BACKUP STATUS',
      `**GitHub:** ${github.isConfigured() ? (ghStatus.ok ? 'CONNECTED' : 'ERROR') : 'NOT CONFIGURED'}\n**Encryption:** ${
        CONFIG.backup.encryptionConfigured ? 'ENABLED' : 'DISABLED'
      }\n**Algorithm:** AES-256-GCM\n**Auto Backup:** ${
        CONFIG.backup.autoBackup ? 'ENABLED' : 'DISABLED'
      }\n**Last Backup:** ${last ? last.backupId : 'N/A'}\n**Last Status:** ${
        last ? (last.verified ? 'SUCCESS' : 'FAILED') : 'N/A'
      }\n**Backup Interval:** ${formatDuration(CONFIG.backup.interval)}`
    );
    await interaction.reply({ embeds: [embed], ephemeral: true });
  }
};

// ---------------------------------------------------------------------------
// SHARED LOGIC
// ---------------------------------------------------------------------------

async function handlePayment(interaction) {
  const senderId = interaction.user.id;
  const target = interaction.options.getUser('target');
  const amount = interaction.options.getInteger('amount');

  if (target.id === senderId) {
    return interaction.reply({ embeds: [errorEmbed('Invalid Target', 'Bạn không thể chuyển tiền cho chính mình.')], ephemeral: true });
  }
  if (target.bot) {
    return interaction.reply({ embeds: [errorEmbed('Invalid Target', 'Bạn không thể chuyển tiền cho bot.')], ephemeral: true });
  }
  if (!isValidAmount(amount)) {
    return interaction.reply({ embeds: [errorEmbed('Invalid Amount', 'Số tiền không hợp lệ.')], ephemeral: true });
  }

  const senderBalance = database.getBalance(senderId);
  if (amount > senderBalance) {
    return interaction.reply({ embeds: [errorEmbed('Insufficient Balance', 'Bạn không đủ tiền để thực hiện giao dịch này.')], ephemeral: true });
  }

  database.removeMoney(senderId, amount);
  database.addMoney(target.id, amount);
  database.logTransaction('PAY', senderId, target.id, amount);

  await interaction.reply({
    embeds: [successEmbed('Payment Sent', `Bạn đã chuyển **${formatMoney(amount)}** cho <@${target.id}>.`)]
  });
}

module.exports = {
  definitions,
  handlers,
  cooldowns,
  isValidAmount,
  ownerOnlyReply
};
