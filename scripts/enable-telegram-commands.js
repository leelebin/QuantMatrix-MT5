#!/usr/bin/env node
// Adds the Telegram bot command settings to .env (backup first). Only keys
// that are missing or empty are written; existing values are left alone.
// Usage: node scripts/enable-telegram-commands.js [--env=.env] [--dry-run]

const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const args = { env: path.join(process.cwd(), '.env'), dryRun: false };
  for (const arg of argv) {
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg.startsWith('--env=')) args.env = path.resolve(arg.slice(6));
  }
  return args;
}

function readEnv(text) {
  const values = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=(.*)$/);
    if (match) values.set(match[1], match[2].trim().replace(/^["']|["']$/g, ''));
  }
  return values;
}

function planChanges(values) {
  const chatId = values.get('TELEGRAM_CHAT_ID') || '';
  if (!values.get('TELEGRAM_TOKEN') || !chatId) {
    throw new Error('TELEGRAM_TOKEN / TELEGRAM_CHAT_ID are not set in .env; add them first');
  }
  const wanted = {
    TELEGRAM_CONTROL_ENABLED: 'true',
    TELEGRAM_CONTROL_POLLING_ENABLED: 'true',
    TELEGRAM_CONTROL_MODE: 'read_only',
    TELEGRAM_CONTROL_ALLOWED_CHAT_IDS: chatId,
    // In a private chat the user id equals the chat id.
    TELEGRAM_CONTROL_ALLOWED_USER_IDS: chatId,
  };
  const changes = [];
  for (const [key, value] of Object.entries(wanted)) {
    const current = values.get(key);
    if (current === undefined || current === '' || (key === 'TELEGRAM_CONTROL_ENABLED' || key === 'TELEGRAM_CONTROL_POLLING_ENABLED') && current !== 'true') {
      changes.push([key, value]);
    }
  }
  return changes;
}

function applyChanges(text, changes) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let out = text;
  const appended = [];
  for (const [key, value] of changes) {
    const pattern = new RegExp(`^(\\s*${key}\\s*=).*$`, 'm');
    if (pattern.test(out)) out = out.replace(pattern, `${key}=${value}`);
    else appended.push(`${key}=${value}`);
  }
  if (appended.length) {
    if (!out.endsWith('\n')) out += eol;
    out += `${eol}# Telegram bot commands (/status /positions /today /stop), added 2026-11-30${eol}`;
    out += appended.join(eol) + eol;
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const text = fs.readFileSync(args.env, 'utf8');
  const changes = planChanges(readEnv(text));
  if (!changes.length) {
    console.log('[telegram] .env already has the bot command settings; nothing to change.');
    return;
  }
  for (const [key] of changes) console.log(`[telegram] set ${key}`);
  if (args.dryRun) return;
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
  const backup = path.join(path.dirname(args.env), 'backups', `.env.bak-${stamp}-telegram`);
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.copyFileSync(args.env, backup);
  fs.writeFileSync(args.env, applyChanges(text, changes));
  console.log(`[telegram] .env updated (backup: ${path.relative(process.cwd(), backup)})`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`[telegram] ${error.message}`);
    process.exit(1);
  }
}

module.exports = { applyChanges, planChanges, readEnv };
