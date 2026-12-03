// Offline only: no application imports, database driver, broker call or input writes.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const STRATEGY = 'US30_PROBABILITY_RANGE_SCALPER_V1';
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const exactId = (value) => (typeof value === 'string' || (typeof value === 'number' && Number.isSafeInteger(value)))
  && /^[1-9]\d*$/.test(String(value));
const numeric = (value) => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== ''))
  && Number.isFinite(Number(value)) ? Number(value) : null;
const iso = (value) => {
  if (value == null) return null;
  const date = new Date(value?.$$date ?? value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};

function parseLines(content, filename, nedb = false) {
  const rows = [];
  const latest = new Map();
  content.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const start = nedb ? 0 : line.indexOf('{');
    if (start < 0) throw new Error(`Malformed evidence: ${filename}:${index + 1}`);
    let value;
    try { value = JSON.parse(line.slice(start)); } catch {
      throw new Error(`Malformed evidence: ${filename}:${index + 1}`);
    }
    const row = { value, file: filename, line: index + 1 };
    if (!nedb) rows.push(row);
    else if (value.$$deleted) latest.delete(value._id);
    else if (value._id) latest.set(value._id, row);
  });
  return nedb ? [...latest.values()] : rows;
}

function reconcile(audits, storedTrades) {
  const relevant = audits.filter(({ value: x }) => x.strategy === STRATEGY && x.scope === 'live');
  const opens = relevant.filter(({ value: x }) => x.stage === 'ORDER_OPENED'
    && (x.timestamp?.startsWith('2026-07-13')
      || (x.timestamp >= '2026-07-28' && x.timestamp < '2026-08-12')));
  return opens.map(({ value: open, file, line }) => {
    const positionId = open.details?.mt5PositionId;
    const candidates = exactId(positionId) ? storedTrades.filter(({ value: x }) => (
      x.strategy === STRATEGY && x.symbol === open.symbol
      && String(x.mt5PositionId) === String(positionId)
    )) : [];
    const closes = relevant.filter(({ value: x }) => x.stage === 'ORDER_CLOSED'
      && open.positionDbId && x.positionDbId === open.positionDbId);
    const stored = candidates.length === 1 ? candidates[0] : null;
    const x = stored?.value || {};
    const close = closes.length === 1 ? closes[0] : null;
    const issues = ['ACCOUNT_IDENTITY_NOT_REATTESTED'];
    if (!exactId(positionId)) issues.push('POSITION_ID_MISSING');
    if (!stored) issues.push(candidates.length ? 'AMBIGUOUS_POSITION_MATCH' : 'STORED_TRADE_MISSING');
    if (!close) issues.push(closes.length ? 'AMBIGUOUS_CLOSE_AUDIT' : 'CLOSE_AUDIT_MISSING');
    const hasDeals = exactId(x.mt5EntryDealId) && exactId(x.mt5CloseDealId);
    if (!hasDeals) issues.push('EXACT_ENTRY_EXIT_DEALS_MISSING');
    const signalCandle = iso(x.entryCandleTime);
    if (!signalCandle) issues.push('SIGNAL_CANDLE_IDENTITY_MISSING');
    for (const key of ['entryPrice', 'exitPrice', 'lotSize', 'commission', 'swap', 'fee', 'profitLoss']) {
      if (numeric(x[key]) == null) issues.push(`MISSING_${key.toUpperCase()}`);
    }
    return {
      positionRef: exactId(positionId) ? hash(String(positionId)).slice(0, 16) : null,
      applicationOpenUtc: iso(open.timestamp), side: open.signal,
      applicationCloseUtc: iso(close?.value.timestamp),
      auditSource: { file, line, closeLine: close?.line ?? null, closeFile: close?.file ?? null },
      storedSource: stored ? { file: stored.file, line: stored.line } : null,
      audit: { entry: numeric(open.price), exit: numeric(close?.value.price),
        volume: numeric(open.calculatedLot), pnl: numeric(close?.value.pnl),
        exactEntryDealPresent: exactId(open.details?.mt5EntryDealId) },
      stored: { origin: x.source || x.accountIdentitySource || null,
        timeLabel: iso(x.openedAt), exitTimeLabel: iso(x.closedAt), signalCandle, entry: numeric(x.entryPrice),
        exit: numeric(x.exitPrice), volume: numeric(x.lotSize),
        commission: numeric(x.commission), swap: numeric(x.swap), fee: numeric(x.fee),
        grossPnl: numeric(x.grossProfitLoss), netPnl: numeric(x.profitLoss),
        exactEntryExitDealsPresent: hasDeals },
      status: 'needs-review', issues,
      brokerAuthority: hasDeals ? 'LOCAL_DEAL_LINKED_HISTORY_NOT_REATTESTED' : 'MISSING_EXACT_DEALS',
    };
  });
}

function buildReport(root = process.cwd()) {
  const manifest = [];
  const read = (relative, nedb = false) => {
    const bytes = fs.readFileSync(path.join(root, relative));
    manifest.push({ file: relative, sha256: hash(bytes), size: bytes.length });
    return parseLines(bytes.toString('utf8'), relative, nedb);
  };
  const logNames = fs.readdirSync(path.join(root, 'logs'))
    .filter((name) => /^execution_audit\.log(?:\.\d+)?$/.test(name)).sort();
  const audits = logNames.flatMap((name) => read(`logs/${name}`));
  const rows = reconcile(audits, read('data/trading/trades.db', true));
  const detailPath = 'data/trading/symbol_custom_backtest_details/scbt_dbd78395-daae-491c-ad8a-4d9f21913243.json';
  const detailBytes = fs.readFileSync(path.join(root, detailPath));
  manifest.push({ file: detailPath, sha256: hash(detailBytes), size: detailBytes.length });
  const savedBacktest = projectSavedBacktest(JSON.parse(detailBytes.toString('utf8')), detailPath);
  return {
    schemaVersion: 'us30_offline_reconciliation_v1', generatedAt: new Date().toISOString(),
    scriptSha256: hash(fs.readFileSync(__filename)), brokerCalls: 0, inputWrites: 0,
    verdict: 'NEEDS_REVIEW_NOT_LIVE_PARITY_ACCEPTED',
    limitations: ['Local synchronized history is not a fresh independent broker statement.',
      'Missing signal/deal identity is not inferred from timestamp proximity.',
      'Application UTC and broker history time labels are not silently shifted.',
      'No strategy replay or profitability evaluation is performed.'],
    savedBacktest,
    manifest, summary: { positions: rows.length,
      localDealLinked: rows.filter((r) => r.stored.exactEntryExitDealsPresent).length,
      missingExactDeals: rows.filter((r) => !r.stored.exactEntryExitDealsPresent).length,
      missingSignalCandle: rows.filter((r) => !r.stored.signalCandle).length }, rows,
  };
}

function projectSavedBacktest(detail, source) {
  return {
    source, savedAt: iso(detail.savedAt), totalStoredTrades: detail.trades?.length || 0,
    status: 'HISTORICAL_RESULT_NOT_REPLAYED_TIME_AND_CONTRACT_UNVERIFIED',
    automaticLiveJoin: false,
    comparisonLimit: 'Do not join by matching hour or compare lot labels without both broker valuation contracts.',
    july13Trades: (detail.trades || []).filter((t) => String(t.entryTime).startsWith('2026-07-13'))
      .map((t) => ({ side: t.side, entryTimeLabel: iso(t.entryTime), exitTimeLabel: iso(t.exitTime),
        signalCandle: iso(t.entryCandleTime), entry: numeric(t.entryPrice), exit: numeric(t.exitPrice),
        volume: numeric(t.lotSize), netPnl: numeric(t.pnl), exitReason: t.exitReason })),
  };
}

if (require.main === module) process.stdout.write(`${JSON.stringify(buildReport(), null, 2)}\n`);
module.exports = { parseLines, reconcile, buildReport, projectSavedBacktest };
