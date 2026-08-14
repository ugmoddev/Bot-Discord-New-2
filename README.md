# Discord Economy Bot (Node.js + discord.js v14 + Render + GitHub Backup)

A production-ready Discord bot with a full economy system, admin panel,
JSON database, and an encrypted GitHub backup system (AES-256-GCM + scrypt).

## Features

- Slash commands: General, Economy, Games, Admin, Backup
- JSON database with automatic backup/recovery on corruption
- Owner-only admin panel (fixed Discord ID check, never username-based)
- Cooldowns, global rate limiting, permission system
- Encrypted (AES-256-GCM) database backups stored on GitHub
- Auto backup on a configurable interval
- Express health server for Render (`/` and `/health`)
- Graceful shutdown, global error handling, structured logging

## 1. Installation

```bash
npm install
```

Copy `.env.example` to `.env` and fill in the values (see below).

```bash
npm start
```

## 2. Discord Setup

1. Go to https://discord.com/developers/applications and create a new application.
2. In the **Bot** tab, create a bot and copy the **Token** into `DISCORD_TOKEN`.
3. In the **OAuth2 > General** tab, copy the **Client ID** into `CLIENT_ID`.
4. Under **OAuth2 > URL Generator**, select scopes `bot` and `applications.commands`,
   and permissions: Send Messages, Embed Links, Manage Messages, Read Message History.
5. Use the generated URL to invite the bot to your server.
6. Start the bot — it automatically registers all slash commands on login.

## 3. GitHub Backup Setup (optional but recommended)

1. Create a private GitHub repository to store encrypted backups.
2. Create a GitHub Personal Access Token (fine-grained, scoped to that repo only)
   with **Contents: Read and write** permission.
3. Fill in:
   - `GITHUB_TOKEN`
   - `GITHUB_OWNER` (your GitHub username or org)
   - `GITHUB_REPO`
   - `GITHUB_BRANCH` (default `main`)

If these are not set, the bot still runs normally — backups are simply
disabled until configured.

## 4. Encryption Setup

Backups are always encrypted with AES-256-GCM before leaving the process;
plaintext database content is never uploaded.

Generate a strong random secret for `BACKUP_ENCRYPTION_KEY`, for example:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Never commit this value or share it. Losing it means existing backups
cannot be decrypted.

## 5. Environment Variables

See `.env.example` for the full list. Required: `DISCORD_TOKEN`, `CLIENT_ID`.
Everything else is optional and gracefully degrades if missing.

## 6. Render Deployment

1. Push this repository to GitHub.
2. In Render, create a **New Web Service** and connect the repository.
3. Build command: `npm install`
4. Start command: `npm start`
5. Add all environment variables from `.env.example` under **Environment**.
6. Render will use the `/health` endpoint (see `render.yaml`) to verify the
   service is alive. Deploy.

## 7. Owner / Admin

The fixed owner ID is `1316027180433801296`. All admin and backup commands
check `interaction.user.id === "1316027180433801296"` directly — never
username, nickname, or role.

## 8. Commands

**General:** `/ping /help /info /bot /stats /server /user /avatar`
**Economy:** `/balance /daily /work /pay /give /leaderboard /profile`
**Games:** `/coinflip /dice /slots /rob`
**Admin (owner only):** `/admin /addmoney /removemoney /setmoney /resetuser /reset-economy /broadcast /clear /reload`
**Backup (owner only):** `/backup /backups /restore /deletebackup /backup-status`

## 9. Security Notes

- Secrets are only ever read from environment variables, never hard-coded.
- Backups are always encrypted before upload; encryption failures block
  the upload entirely rather than falling back to plaintext.
- Restores always take a safety backup of the current database first and
  roll back automatically if the restore fails partway through.
- All admin actions are written to the audit log (`logs/bot.log`).
