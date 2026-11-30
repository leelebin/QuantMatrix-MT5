const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SymbolCustom = require('../src/models/SymbolCustom');
const SymbolCustomBacktest = require('../src/models/SymbolCustomBacktest');
const RiskProfile = require('../src/models/RiskProfile');
const { tradesDb } = require('../src/config/db');
const { getSymbolCustomLogic } = require('../src/symbolCustom/registry');
const {
  loadCandleManifest,
  loadCandleWindow,
} = require('../src/services/symbolCustomBacktestDetailStore');
const {
  EXECUTION_MODE_LIVE_PARITY,
  EXECUTION_MODE_STRATEGY_ONLY,
  runSymbolCustomBacktestSimulation,
} = require('../src/services/symbolCustomBacktestRunnerService');
const {
  deriveExitCandleTime,
  evaluateClosedTradeCooldown,
} = require('../src/services/symbolCustomExecutionEligibilityService');
const {
  validateProtectiveGeometry,
} = require('../src/services/protectiveOrderService');

const STRATEGY_NAME = 'US30_PROBABILITY_RANGE_SCALPER_V1';
const SYMBOL = 'US30';
const REFERENCE_BACKTEST_ID = 'scbt_930f10b6-86aa-4405-bf6f-ba167a881016';
const INCIDENT_WINDOW = Object.freeze({
  loadFrom: '2026-07-20T00:00:00.000Z',
  tradeFrom: '2026-07-27T00:00:00.000Z',
  to: '2026-08-01T00:00:00.000Z',
});
const LIVE_INCIDENT_WINDOW = Object.freeze({
  from: '2026-07-28T00:00:00.000Z',
  to: '2026-08-01T00:00:00.000Z',
});

function round(value, digits = 6) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function toIso(value) {
  const epoch = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(epoch) ? new Date(epoch).toISOString() : null;
}

function addMinutes(value, minutes) {
  return new Date(Date.parse(value) + (minutes * 60 * 1000)).toISOString();
}

function hashJson(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function countBy(items, selector) {
  const counts = {};
  for (const item of items || []) {
    const key = selector(item) || 'UNKNOWN';
    counts[key] = (counts[key] || 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort((left, right) => right[1] - left[1]));
}

function compactSummary(summary = {}) {
  return {
    trades: Number(summary.trades) || 0,
    wins: Number(summary.wins) || 0,
    losses: Number(summary.losses) || 0,
    winRate: round(summary.winRate),
    profitFactor: round(summary.profitFactor),
    netPnl: round(summary.netPnl),
    avgR: round(summary.avgR),
    maxDrawdown: round(summary.maxDrawdown),
    maxSingleLoss: round(summary.maxSingleLoss),
    maxConsecutiveLosses: Number(summary.maxConsecutiveLosses) || 0,
    rawSignals: Number(summary.rawSignals) || 0,
    openedSignals: Number(summary.openedSignals) || 0,
    rejectedSignals: Number(summary.rejectedSignals) || 0,
    rejectionReasonCounts: countBy(
      summary.rejectedSignalDetails,
      (detail) => detail.reasonCode
    ),
    noSignalReasonCounts: summary.noSignalReasonCounts || {},
  };
}

function compactReplayTrade(trade = {}) {
  return {
    side: trade.side || trade.type || null,
    signalTime: toIso(trade.signalTime || trade.executionSignal?.signalTime),
    entryTime: toIso(trade.entryTime || trade.openedAt),
    exitTime: toIso(trade.exitTime || trade.closedAt),
    entryPrice: round(trade.entryPrice),
    exitPrice: round(trade.exitPrice),
    stopLoss: round(trade.initialSl ?? trade.sl ?? trade.stopLoss),
    takeProfit: round(trade.initialTp ?? trade.tp ?? trade.takeProfit),
    pnl: round(trade.pnl ?? trade.profitLoss),
    rMultiple: round(trade.rMultiple ?? trade.realizedRMultiple),
    exitReason: trade.exitReason || null,
    targetBucketRule: trade.executionSignal?.metadata?.targetBucketRule || null,
  };
}

function buildDelta(oldSummary, newSummary) {
  return {
    trades: newSummary.trades - oldSummary.trades,
    winRate: round((newSummary.winRate || 0) - (oldSummary.winRate || 0)),
    profitFactor: round((newSummary.profitFactor || 0) - (oldSummary.profitFactor || 0)),
    netPnl: round((newSummary.netPnl || 0) - (oldSummary.netPnl || 0)),
    maxDrawdown: round((newSummary.maxDrawdown || 0) - (oldSummary.maxDrawdown || 0)),
    rejectedSignals: newSummary.rejectedSignals - oldSummary.rejectedSignals,
  };
}

async function loadCandles(backtestId, manifest, from, to) {
  const roles = Object.keys(manifest.roles || {});
  const loaded = await Promise.all(roles.map(async (role) => {
    const window = await loadCandleWindow(backtestId, { role, from, to });
    return [role, window?.candles || []];
  }));
  return Object.fromEntries(loaded);
}

async function runReplay({
  symbolCustom,
  logic,
  candles,
  parameters,
  costModel,
  initialBalance,
  executionMode,
  tradeFrom,
  tradeTo,
  strategyDailyStop,
}) {
  return runSymbolCustomBacktestSimulation({
    symbolCustom: {
      ...symbolCustom,
      parameters,
    },
    logic,
    logicName: symbolCustom.logicName || STRATEGY_NAME,
    candles,
    parameters,
    costModel,
    initialBalance,
    options: {
      executionMode,
      tradeStartTime: tradeFrom,
      tradeEndTime: tradeTo,
      sourceCandleTimeZone: symbolCustom.riskConfig?.sourceCandleTimeZone || null,
      strategyDailyStop,
    },
  });
}

function compactRun(result, tradeFrom, tradeTo) {
  return {
    executionMode: result.executionMode,
    tradeWindow: { from: tradeFrom, to: tradeTo },
    executionContract: result.executionContract,
    summary: compactSummary(result.summary),
    trades: result.trades.map(compactReplayTrade),
  };
}

function readInitialProtection(trade = {}) {
  return {
    sl: trade.initialSl ?? trade.stopLoss ?? trade.sl,
    tp: trade.initialTp ?? trade.takeProfit ?? trade.tp,
  };
}

function compactLiveTrade(trade, previousTrade = null) {
  const protection = readInitialProtection(trade);
  const geometry = validateProtectiveGeometry({
    side: trade.type,
    entryPrice: trade.entryPrice,
    sl: protection.sl,
    tp: protection.tp,
  });
  const derivedExit = deriveExitCandleTime(trade, trade.entryTimeframe || '5m');
  const previousDerivedExit = previousTrade
    ? deriveExitCandleTime(previousTrade, previousTrade.entryTimeframe || '5m')
    : null;
  const newSharedCooldownDecision = previousTrade
    ? evaluateClosedTradeCooldown({
      closedTrades: [previousTrade],
      signalCandleTime: trade.entryCandleTime,
      timeframe: trade.entryTimeframe || '5m',
      cooldownBarsAfterAnyExit: 1,
      cooldownBarsAfterLoss: 0,
    })
    : { allowed: true, reasonCode: null };
  const plannedRisk = Number(trade.plannedRiskAmount);
  const realizedLoss = Math.abs(Math.min(0, Number(trade.grossProfitLoss ?? trade.profitLoss) || 0));

  return {
    id: trade._id,
    side: trade.type,
    lotSize: round(trade.lotSize),
    entryCandleTime: toIso(trade.entryCandleTime),
    openedAt: toIso(trade.openedAt),
    closedAt: toIso(trade.closedAt),
    derivedExitCandleTime: derivedExit,
    previousDerivedExitCandleTime: previousDerivedExit,
    sameExitCandleReentry: Boolean(
      previousDerivedExit
      && toIso(trade.entryCandleTime) === previousDerivedExit
    ),
    newSharedCooldownDecision: {
      allowed: newSharedCooldownDecision.allowed,
      reasonCode: newSharedCooldownDecision.reasonCode,
      requiredBars: newSharedCooldownDecision.requiredBars || 0,
      barDistance: newSharedCooldownDecision.barDistance ?? null,
    },
    entryPrice: round(trade.entryPrice),
    exitPrice: round(trade.exitPrice),
    initialSl: round(protection.sl),
    initialTp: round(protection.tp),
    protectiveGeometry: {
      valid: geometry.valid,
      reasonCode: geometry.reasonCode,
      expected: geometry.expected || null,
    },
    plannedRiskAmount: round(plannedRisk),
    grossProfitLoss: round(trade.grossProfitLoss ?? trade.profitLoss),
    realizedLossToPlannedRisk: plannedRisk > 0 && realizedLoss > 0
      ? round(realizedLoss / plannedRisk)
      : null,
    exitReason: trade.exitReason || null,
  };
}

async function loadLiveIncidentTrades() {
  const rows = await tradesDb.find({
    symbol: SYMBOL,
    openedAt: {
      $gte: new Date(LIVE_INCIDENT_WINDOW.from),
      $lt: new Date(LIVE_INCIDENT_WINDOW.to),
    },
  }).sort({ openedAt: 1 });
  const strategyTrades = rows.filter((trade) => trade.strategy === STRATEGY_NAME);
  return strategyTrades.map((trade, index) => compactLiveTrade(trade, strategyTrades[index - 1]));
}

function percent(value) {
  return value == null ? 'n/a' : `${round(value * 100, 2)}%`;
}

function markdownSummaryRow(label, run) {
  const summary = run.summary;
  return `| ${label} | ${summary.trades} | ${percent(summary.winRate)} | ${summary.profitFactor ?? 'n/a'} | ${summary.netPnl} | ${summary.maxDrawdown} | ${summary.rejectedSignals} |`;
}

function buildMarkdown(report) {
  const incident = report.replays.incident;
  const annual = report.replays.annual;
  const anomaly = report.liveIncident.anomalySummary;
  return [
    '# US30 Live-Parity P0/P1/P2 Repair Report',
    '',
    `Generated: ${report.generatedAt}`,
    '',
    'This is a read-only historical replay. It is not a live-trading approval and no broker order was sent.',
    '',
    '## Replay Results',
    '',
    '| Window / contract | Trades | Win rate | PF | Net P/L | Max DD | Rejected |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    markdownSummaryRow('Incident / old strategy-only', incident.old),
    markdownSummaryRow('Incident / new live-parity', incident.new),
    markdownSummaryRow('Annual / old strategy-only', annual.old),
    markdownSummaryRow('Annual / new live-parity', annual.new),
    '',
    '## Incident Evidence',
    '',
    `- Live trades inspected: ${anomaly.tradesInspected}`,
    `- Same-exit-candle reentries: ${anomaly.sameExitCandleReentries}`,
    `- Same-exit-candle reentries blocked by new shared gate: ${anomaly.sameExitCandleReentriesBlockedByNewGate}`,
    `- Invalid initial protective geometry: ${anomaly.invalidProtectiveGeometry}`,
    `- Same-exit-candle reentry realized P/L: ${anomaly.sameExitCandleReentryPnl}`,
    `- New replay strategy-level cooldown no-signals: ${incident.new.summary.noSignalReasonCounts.COOLDOWN_ACTIVE || 0}`,
    `- New replay shared cooldown rejects: ${incident.new.summary.rejectionReasonCounts.COOLDOWN_AFTER_ANY_EXIT || 0}`,
    `- New replay daily-stop rejects: ${incident.new.summary.rejectionReasonCounts.STRATEGY_DAILY_STOP_ACTIVE || 0}`,
    '',
    '## Contracts',
    '',
    `- Source candle time zone: ${report.source.activeRiskConfig.sourceCandleTimeZone}`,
    `- Any-exit cooldown bars: ${report.source.activeParameters.cooldownBarsAfterAnyExit}`,
    `- Daily stop: ${JSON.stringify(report.source.strategyDailyStop)}`,
    `- Target rule count: ${report.source.targetRules.count}`,
    `- Target rule SHA256: ${report.source.targetRules.sha256}`,
    '',
    'Full trade lists, rejection counts, configuration hashes, and live incident receipts are in the JSON report.',
    '',
  ].join('\n');
}

async function main() {
  const startedAt = Date.now();
  const generatedAt = new Date().toISOString();
  const outputArg = process.argv.find((arg) => arg.startsWith('--output='));
  const defaultStem = `us30-live-parity-repair-${generatedAt.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}`;
  const outputJson = path.resolve(
    process.cwd(),
    outputArg ? outputArg.slice('--output='.length) : path.join('reports', `${defaultStem}.json`)
  );
  const outputMarkdown = outputJson.replace(/\.json$/i, '.md');

  const [allSymbolCustoms, referenceBacktest, manifest, activeRiskProfile, liveIncidentTrades] = await Promise.all([
    SymbolCustom.findAll(),
    SymbolCustomBacktest.findById(REFERENCE_BACKTEST_ID),
    loadCandleManifest(REFERENCE_BACKTEST_ID),
    RiskProfile.getActive(),
    loadLiveIncidentTrades(),
  ]);
  const symbolCustom = allSymbolCustoms.find((candidate) => candidate.symbolCustomName === STRATEGY_NAME);
  if (!symbolCustom) throw new Error(`Active SymbolCustom not found: ${STRATEGY_NAME}`);
  if (!referenceBacktest) throw new Error(`Reference backtest not found: ${REFERENCE_BACKTEST_ID}`);
  if (!manifest) throw new Error(`Reference candle manifest not found: ${REFERENCE_BACKTEST_ID}`);

  const logic = getSymbolCustomLogic(symbolCustom.logicName || STRATEGY_NAME);
  if (!logic) throw new Error(`Registered strategy logic not found: ${symbolCustom.logicName}`);

  const annualFrom = manifest.roles.entry.firstTime;
  const annualLast = manifest.roles.entry.lastTime;
  const annualTo = addMinutes(annualLast, 5);
  const [incidentCandles, annualCandles] = await Promise.all([
    loadCandles(REFERENCE_BACKTEST_ID, manifest, INCIDENT_WINDOW.loadFrom, INCIDENT_WINDOW.to),
    loadCandles(REFERENCE_BACKTEST_ID, manifest, annualFrom, annualLast),
  ]);
  const dailyStop = activeRiskProfile?.strategyDailyStop || RiskProfile.getDefaultStrategyDailyStop();
  const shared = {
    symbolCustom,
    logic,
    costModel: referenceBacktest.costModelUsed || referenceBacktest.costModel || {},
    initialBalance: referenceBacktest.initialBalance,
    strategyDailyStop: dailyStop,
  };

  console.log('Replaying incident window with the old execution contract...');
  const incidentOld = await runReplay({
    ...shared,
    candles: incidentCandles,
    parameters: referenceBacktest.parameters,
    executionMode: EXECUTION_MODE_STRATEGY_ONLY,
    tradeFrom: INCIDENT_WINDOW.tradeFrom,
    tradeTo: INCIDENT_WINDOW.to,
  });
  console.log('Replaying incident window with the new live-parity contract...');
  const incidentNew = await runReplay({
    ...shared,
    candles: incidentCandles,
    parameters: symbolCustom.parameters,
    executionMode: EXECUTION_MODE_LIVE_PARITY,
    tradeFrom: INCIDENT_WINDOW.tradeFrom,
    tradeTo: INCIDENT_WINDOW.to,
  });
  console.log('Replaying the annual window with the old execution contract...');
  const annualOld = await runReplay({
    ...shared,
    candles: annualCandles,
    parameters: referenceBacktest.parameters,
    executionMode: EXECUTION_MODE_STRATEGY_ONLY,
    tradeFrom: annualFrom,
    tradeTo: annualTo,
  });
  console.log('Replaying the annual window with the new live-parity contract...');
  const annualNew = await runReplay({
    ...shared,
    candles: annualCandles,
    parameters: symbolCustom.parameters,
    executionMode: EXECUTION_MODE_LIVE_PARITY,
    tradeFrom: annualFrom,
    tradeTo: annualTo,
  });

  const compactIncidentOld = compactRun(incidentOld, INCIDENT_WINDOW.tradeFrom, INCIDENT_WINDOW.to);
  const compactIncidentNew = compactRun(incidentNew, INCIDENT_WINDOW.tradeFrom, INCIDENT_WINDOW.to);
  const compactAnnualOld = compactRun(annualOld, annualFrom, annualTo);
  const compactAnnualNew = compactRun(annualNew, annualFrom, annualTo);
  const sameExitCandleTrades = liveIncidentTrades.filter((trade) => trade.sameExitCandleReentry);
  const sameExitCandleTradesBlockedByNewGate = sameExitCandleTrades.filter(
    (trade) => trade.newSharedCooldownDecision.allowed === false
  );
  const invalidProtectionTrades = liveIncidentTrades.filter((trade) => !trade.protectiveGeometry.valid);

  const report = {
    schemaVersion: 1,
    generatedAt,
    readOnly: true,
    brokerCallsMade: 0,
    source: {
      strategyName: STRATEGY_NAME,
      symbol: SYMBOL,
      activeSymbolCustomId: symbolCustom._id,
      referenceBacktestId: referenceBacktest._id,
      manifestSavedAt: manifest.savedAt,
      manifestCoverage: {
        entry: {
          count: manifest.roles.entry.totalCount,
          firstTime: manifest.roles.entry.firstTime,
          lastTime: manifest.roles.entry.lastTime,
        },
        higher: {
          count: manifest.roles.higher.totalCount,
          firstTime: manifest.roles.higher.firstTime,
          lastTime: manifest.roles.higher.lastTime,
        },
      },
      costModel: referenceBacktest.costModelUsed || referenceBacktest.costModel || {},
      referenceBacktestSummary: compactSummary(referenceBacktest.summary),
      oldParameterSha256: hashJson(referenceBacktest.parameters),
      activeParameterSha256: hashJson(symbolCustom.parameters),
      activeParameters: {
        cooldownBarsAfterAnyExit: Number(symbolCustom.parameters?.cooldownBarsAfterAnyExit) || 0,
        cooldownBarsAfterSL: Number(symbolCustom.parameters?.cooldownBarsAfterSL) || 0,
      },
      activeRiskConfig: symbolCustom.riskConfig,
      strategyDailyStop: dailyStop,
      targetRules: {
        count: Array.isArray(symbolCustom.parameters?.targetBucketRules)
          ? symbolCustom.parameters.targetBucketRules.length
          : 0,
        sha256: hashJson(symbolCustom.parameters?.targetBucketRules || []),
      },
    },
    invariants: {
      oldReplayMatchesReferenceTradeCount: compactAnnualOld.summary.trades === Number(referenceBacktest.summary?.trades),
      oldReplayMatchesReferenceNetPnl: Math.abs(
        compactAnnualOld.summary.netPnl - Number(referenceBacktest.summary?.netPnl)
      ) < 1e-6,
      activeTargetRulesUnchangedFromReference: hashJson(symbolCustom.parameters?.targetBucketRules || [])
        === hashJson(referenceBacktest.parameters?.targetBucketRules || []),
    },
    replays: {
      incident: {
        coverage: {
          entryCandles: incidentCandles.entry?.length || 0,
          higherCandles: incidentCandles.higher?.length || 0,
        },
        old: compactIncidentOld,
        new: compactIncidentNew,
        deltaNewMinusOld: buildDelta(compactIncidentOld.summary, compactIncidentNew.summary),
      },
      annual: {
        coverage: {
          entryCandles: annualCandles.entry?.length || 0,
          higherCandles: annualCandles.higher?.length || 0,
        },
        old: compactAnnualOld,
        new: compactAnnualNew,
        deltaNewMinusOld: buildDelta(compactAnnualOld.summary, compactAnnualNew.summary),
      },
    },
    liveIncident: {
      window: LIVE_INCIDENT_WINDOW,
      trades: liveIncidentTrades,
      anomalySummary: {
        tradesInspected: liveIncidentTrades.length,
        sameExitCandleReentries: sameExitCandleTrades.length,
        sameExitCandleReentryIds: sameExitCandleTrades.map((trade) => trade.id),
        sameExitCandleReentriesBlockedByNewGate: sameExitCandleTradesBlockedByNewGate.length,
        sameExitCandleReentryBlockReasonCounts: countBy(
          sameExitCandleTradesBlockedByNewGate,
          (trade) => trade.newSharedCooldownDecision.reasonCode
        ),
        sameExitCandleReentryPnl: round(
          sameExitCandleTrades.reduce((sum, trade) => sum + Number(trade.grossProfitLoss || 0), 0)
        ),
        invalidProtectiveGeometry: invalidProtectionTrades.length,
        invalidProtectiveGeometryIds: invalidProtectionTrades.map((trade) => trade.id),
      },
    },
    repairCoverage: {
      p0: [
        'pre-order and post-fill protective geometry validation',
        'exact final-volume broker-native risk receipt',
        'broker P/L parity block until strategy-day reset',
        'emergency close on post-fill protection failure',
      ],
      p1: [
        'shared source-candle any-exit cooldown',
        'source-candle to execution-UTC conversion with DST',
        'strategy daily-stop parity in historical runner',
        'same barrier-exit candle evaluation in live-parity mode',
      ],
      p2: [
        'incident-window old/new replay',
        'annual old/new replay',
        'recent live incident receipt audit',
      ],
    },
    elapsedMs: Date.now() - startedAt,
  };

  await fs.promises.mkdir(path.dirname(outputJson), { recursive: true });
  await fs.promises.writeFile(outputJson, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await fs.promises.writeFile(outputMarkdown, buildMarkdown(report), 'utf8');
  console.log(JSON.stringify({
    outputJson,
    outputMarkdown,
    invariants: report.invariants,
    incident: {
      old: report.replays.incident.old.summary,
      new: report.replays.incident.new.summary,
    },
    annual: {
      old: report.replays.annual.old.summary,
      new: report.replays.annual.new.summary,
    },
    liveIncident: report.liveIncident.anomalySummary,
    elapsedMs: report.elapsedMs,
  }, null, 2));
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
