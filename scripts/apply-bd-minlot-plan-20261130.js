#!/usr/bin/env node
'use strict';

// $1,000 account plan for the research-2026-11-30 strategies (B + D).
//   --plan=1 : XAUUSD + XAGUSD (B) and SPX500 (D) on paper with minimum-lot rounding;
//              US30 / NAS100 D configs set to off.
//   --plan=2 : all five configs on paper with minimum-lot rounding.
// Every config gets riskConfig.allowAggressiveMinLot=true and maxMinLotRiskPct=15
// (a signal whose 0.01-lot stop would lose more than 15% of balance is skipped).
// The active risk profile gets maxDailyLossPct=10 and maxDrawdownPct=35.
// Run with the QuantMatrix server stopped:
//   node scripts/apply-bd-minlot-plan-20261130.js --plan=1                  (dry run)
//   node scripts/apply-bd-minlot-plan-20261130.js --plan=1 --apply --confirm=APPLY_BD_MINLOT
const fs = require('fs');
const path = require('path');
const http = require('http');

const CONFIRM_TOKEN = 'APPLY_BD_MINLOT';
const NAMES = {
  XAUUSD: 'XAUUSD_METALS_SQUEEZE_BREAKOUT_V1',
  XAGUSD: 'XAGUSD_METALS_SQUEEZE_BREAKOUT_V1',
  SPX500: 'SPX500_INDEX_RSI2_PULLBACK_V1',
  US30: 'US30_INDEX_RSI2_PULLBACK_V1',
  NAS100: 'NAS100_INDEX_RSI2_PULLBACK_V1',
};
const PLANS = {
  1: { paper: ['XAUUSD', 'XAGUSD', 'SPX500'], off: ['US30', 'NAS100'] },
  2: { paper: ['XAUUSD', 'XAGUSD', 'SPX500', 'US30', 'NAS100'], off: [] },
};
const MAX_MIN_LOT_RISK_PCT = 15;
const PROFILE_CAPS = { maxDailyLossPct: 10, maxDrawdownPct: 35 };

function parseArgs(argv) {
  const args = {};
  for (const item of argv) {
    if (!item.startsWith('--')) continue;
    const [key, ...rest] = item.slice(2).split('=');
    args[key] = rest.length > 0 ? rest.join('=') : true;
  }
  return args;
}

function serverRunning(port) {
  return new Promise((resolve) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: '/api/health', timeout: 1500 }, (res) => {
      res.resume(); res.on('end', () => resolve(res.statusCode >= 200 && res.statusCode < 500));
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

function backup(file) {
  if (!fs.existsSync(file)) return null;
  const target = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}-bd-minlot`;
  fs.copyFileSync(file, target);
  return target;
}

async function main(argv = process.argv.slice(2)) {
  try { require('dotenv').config(); } catch (_) { /* optional */ }
  const args = parseArgs(argv);
  const plan = PLANS[String(args.plan)];
  if (!plan) throw new Error('Pass --plan=1 or --plan=2');
  console.log(`Plan ${args.plan}:`);
  plan.paper.forEach((s) => console.log(`  paper + min lot (cap ${MAX_MIN_LOT_RISK_PCT}%): ${NAMES[s]}`));
  plan.off.forEach((s) => console.log(`  off: ${NAMES[s]}`));
  console.log(`  active risk profile: daily loss stop ${PROFILE_CAPS.maxDailyLossPct}%, max drawdown stop ${PROFILE_CAPS.maxDrawdownPct}%`);
  if (args.apply !== true) {
    console.log('\nDry run only. Add --apply --confirm=APPLY_BD_MINLOT with the server stopped.');
    return 0;
  }
  if (args.confirm !== CONFIRM_TOKEN) throw new Error(`Refusing to apply without --confirm=${CONFIRM_TOKEN}`);
  if (await serverRunning(args.port || process.env.PORT || 5000)) {
    throw new Error('QuantMatrix server is running. Stop it first, then run this script again.');
  }
  console.log(`Backup: ${backup(path.resolve('data', 'trading', 'symbol_customs.db'))}`);
  console.log(`Backup: ${backup(path.resolve('data', 'config', 'risk_profiles.db'))}`);

  const SymbolCustom = require('../src/models/SymbolCustom');
  for (const [mode, symbols] of [['paper', plan.paper], ['off', plan.off]]) {
    for (const symbol of symbols) {
      const record = await SymbolCustom.findByName(symbol, NAMES[symbol]);
      if (!record) throw new Error(`${NAMES[symbol]} not found. Run activate-bd-paper.bat first.`);
      const updated = await SymbolCustom.update(record._id, {
        runMode: mode,
        riskConfig: {
          ...(record.riskConfig || {}),
          allowAggressiveMinLot: mode === 'paper',
          maxMinLotRiskPct: MAX_MIN_LOT_RISK_PCT,
        },
      });
      console.log(`  ${updated.symbolCustomName}: runMode=${updated.runMode} minLot=${updated.riskConfig.allowAggressiveMinLot}`);
    }
  }

  const RiskProfile = require('../src/models/RiskProfile');
  const active = await RiskProfile.getActive();
  if (!active) throw new Error('No active risk profile found');
  const profile = await RiskProfile.update(active._id, PROFILE_CAPS);
  console.log(`  risk profile "${profile.name}": maxDailyLossPct=${profile.maxDailyLossPct} maxDrawdownPct=${profile.maxDrawdownPct}`);
  console.log('\nDone.');
  return 0;
}

if (require.main === module) {
  main().then((code) => process.exit(code)).catch((error) => { console.error(`ERROR: ${error.message}`); process.exit(1); });
}

module.exports = { main, PLANS, NAMES };
