// Read-only inventory of SymbolCustom records (reads symbol_customs.db, writes report only).
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../../..');
const reg = require(path.join(ROOT, 'src/symbolCustom/registry.js'));
const m = new Map();
for (const l of fs.readFileSync(path.join(ROOT, 'data/trading/symbol_customs.db'), 'utf8').split('\n')) {
  if (!l.trim()) continue; let o; try { o = JSON.parse(l); } catch { continue; }
  if (o.$$deleted) { m.delete(o._id); continue; } if (o._id) m.set(o._id, o);
}
const logicDir = path.join(ROOT, 'src/symbolCustom/logics');
const files = fs.readdirSync(logicDir).filter((f) => f.endsWith('.js'));
const camel = (n) => n.toLowerCase().split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join('') + '.js';
const findFile = (name) => files.find((f) => f === camel(name)) || files.find((f) => fs.readFileSync(path.join(logicDir, f), 'utf8').includes(`'${name}'`)) || null;
const rows = [...m.values()].map((o) => {
  const logicName = o.logicName || o.registryLogicName;
  return { id: o._id, name: o.symbolCustomName, symbol: o.symbol, timeframes: o.timeframes, logicName,
    logicFile: findFile(logicName), registered: !!(reg.getSymbolCustomLogic ? reg.getSymbolCustomLogic(logicName) : null),
    runMode: o.runMode, status: o.status, riskPct: o.riskConfig?.maxRiskPerTradePct ?? null };
}).sort((a, b) => a.symbol.localeCompare(b.symbol) || a.name.localeCompare(b.name));
fs.writeFileSync(path.join(ROOT, 'reports/strategy-verification-20261130/inventory.json'), JSON.stringify(rows, null, 1));
console.log(rows.length, rows.filter((r) => !r.registered).map((r) => r.name));
