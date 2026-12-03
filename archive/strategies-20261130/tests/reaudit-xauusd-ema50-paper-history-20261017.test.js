const fs = require('fs');
const os = require('os');
const path = require('path');
const audit = require('../scripts/reaudit-xauusd-ema50-paper-history-20261017');

function fixture() {
  const first = Date.parse('2024-12-02T08:00:00.000Z') / 1000;
  const candles = [0, 1, 2].map((index) => ({ time: new Date((first + index * 1800) * 1000).toISOString(),
    sourceEpoch: first + index * 1800, open: 2000, high: 2001, low: 1999, close: 2000, volume: 100 }));
  const receipt = { symbol: 'XAUUSD', timeframe: '30m', requestedRange: audit.INPUT_RANGE,
    actualRange: { from: candles[0].time, to: new Date((first + 5400) * 1000).toISOString() },
    capturedAtUtc: '2026-10-17T00:00:00.000Z', candleCount: 3,
    finality: { contract: 'mt5_closed_bars_v1', closedOnly: true } };
  return { receipt, candles };
}

function executableFixtureSnapshot() {
  return { snapshotId: 'id', validity: { valid: true },
    datasets: ['entry', 'setup', 'higher'].map((role) => ({ role, quality: { calendar: { verified: true } } })) };
}

test('fails closed on a genuine strict snapshot with a duplicate, never calling simulation', async () => {
  const snapshotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ema50-reaudit-gate-'));
  try {
    const simulate = jest.fn();
    const snapshotService = require('../src/services/backtestSnapshotService');
    const result = await audit.executeReaudit({ ...fixture(), selectedReport: {}, snapshotDir, simulate,
      createSnapshot: (request, options) => snapshotService.createSnapshot({ ...request,
        datasets: request.datasets.map((dataset) => ({ ...dataset, candles: [...dataset.candles, dataset.candles[0]] })),
      }, options) });
    expect(result.verdict).toBe('STOP_STRICT_DATA_QUALITY');
    expect(result.simulationsRun).toBe(0);
    expect(result.snapshot.dataPolicy).toBe('strict');
    expect(result.snapshot.datasets.map((dataset) => dataset.role)).toEqual(['entry', 'setup', 'higher']);
    expect(simulate).not.toHaveBeenCalled();
  } finally {
    fs.rmSync(snapshotDir, { recursive: true, force: true });
  }
});

test('executable assertion failure prevents every outcome call even when validity says true', async () => {
  const simulate = jest.fn();
  await expect(audit.executeReaudit({ ...fixture(), selectedReport: {}, snapshotDir: 'fixture', simulate,
    createSnapshot: jest.fn().mockResolvedValue(executableFixtureSnapshot()),
    assertExecutable: jest.fn().mockRejectedValue(new Error('tampered')),
  })).rejects.toThrow('tampered');
  expect(simulate).not.toHaveBeenCalled();
});

test('runs precisely two continuous scenarios with selected parameters, full warmup and disabled execution flags', async () => {
  const { receipt, candles } = fixture();
  const selectedReport = { parameters: { enabled: true, riskReward: 1.8, maxDailyTrades: 1,
    cooldownBarsAfterSL: 36, maxRollingConsecutiveLosses: 4, rollingLossCooldownBars: 144 },
  riskConfig: { maxRiskPerTradePct: 0.5 } };
  const simulate = jest.fn().mockResolvedValue({ status: 'completed', trades: [], equityCurve: [], signalReceipts: [], summary: {}, finalBalance: 500 });
  const beforeSimulation = jest.fn();
  const result = await audit.executeReaudit({ receipt, candles, selectedReport, snapshotDir: 'fixture', simulate,
    createSnapshot: jest.fn().mockResolvedValue(executableFixtureSnapshot()),
    assertExecutable: jest.fn().mockResolvedValue({ valid: true }),
    readDataset: jest.fn().mockResolvedValue({ candles }), beforeSimulation });
  expect(beforeSimulation).toHaveBeenCalledTimes(3);
  expect(simulate).toHaveBeenCalledTimes(2);
  for (const [index, [request]] of simulate.mock.calls.entries()) {
    expect(request.initialBalance).toBe(500);
    expect(request.parameters).toEqual(selectedReport.parameters);
    expect(request.symbolCustom.riskConfig).toEqual(selectedReport.riskConfig);
    expect(request.symbolCustom.liveEnabled).toBe(false);
    expect(request.symbolCustom.paperEnabled).toBe(false);
    expect(request.options).toMatchObject({ executionMode: 'strategy_only',
      tradeStartTime: audit.TRADE_RANGE.from, tradeEndTime: audit.TRADE_RANGE.to });
    expect(request.candles.entry).toHaveLength(3);
    expect(request.candles.entry[0].spreadPrice).toBe(index ? 0.35 : 0.25);
  }
  expect(result.results.baseline.monthly).toHaveLength(12);
  expect(result.results.baseline.partitions).toHaveLength(3);
  expect(result.promotionEligible).toBe(false);
});

test.each([
  ['unsorted', (data) => { data.candles.reverse(); }],
  ['duplicate', (data) => { data.candles[1] = { ...data.candles[0] }; }],
  ['2026 data', (data) => { data.candles[2].sourceEpoch = Date.parse('2026-01-01T00:00:00Z') / 1000; data.candles[2].time = '2026-01-01T00:00:00.000Z'; }],
  ['unattested closed bars', (data) => { data.receipt.finality.closedOnly = false; }],
])('rejects %s instead of repairing input', (_name, mutate) => {
  const data = fixture(); mutate(data);
  expect(() => audit.validateCapture(data.receipt, data.candles)).toThrow();
});

test('preserves no-loss PF null and removes top five percent of winning trades, including min-lot and overnight diagnostics', () => {
  const trades = [10, 5, -3].map((pnl, index) => ({ pnl, entryTime: '2025-01-01T12:00:00Z', exitTime: `2025-01-0${index + 2}T12:00:00Z`,
    requestedRiskAmount: 2.5, plannedRiskAmount: 10, aggressiveMinLotApplied: true, lotSize: 0.01 }));
  const summary = audit.summarizeTrades(trades);
  expect(summary.profitFactor).toBe(5);
  expect(summary.topFivePercentOfWinnersRemoved).toBe(1);
  expect(summary.topFivePercentOfWinnersRemovedNetPnl).toBe(2);
  expect(summary.maxPlannedToRequestedRiskRatio).toBe(4);
  expect(summary.aggressiveMinimumLotTrades).toBe(3);
  expect(summary.utcMidnightLotExposure).toBeCloseTo(0.06);
  expect(audit.summarizeTrades([trades[0]]).profitFactor).toBeNull();
  expect(audit.summarizeTrades([]).winRate).toBeNull();
});

test('compares multiplicities, not just equal distinct signal keys', () => {
  const a = { signalTime: '2025-01-01', direction: 'BUY' }; const b = { signalTime: '2025-01-02', direction: 'SELL' };
  expect(audit.multisetComparison([a, a, b], [a, b, b])).toMatchObject({ equal: false, intersection: 2, jaccard: 0.5 });
  expect(audit.multisetComparison([a, b], [b, a]).equal).toBe(true);
  expect(audit.multisetComparison([], []).jaccard).toBeNull();
});

test('equity drawdown includes floating marks even when closed cash is flat', () => {
  expect(audit.summarizeEquity([{ equity: 520 }, { equity: 400 }, { equity: 500 }])).toMatchObject({ finalEquity: 500, maxDrawdown: 120 });
});

test('compares real runner receipt timestamps and directions and refuses missing identity', () => {
  const first = { timestamp: '2025-01-02T00:00:00Z', entryCandleTime: '2025-01-02T00:00:00Z', signal: 'BUY' };
  const later = { ...first, timestamp: '2025-01-03T00:00:00Z', entryCandleTime: '2025-01-03T00:00:00Z' };
  expect(audit.multisetComparison([first], [later]).equal).toBe(false);
  expect(audit.multisetComparison([first], [{ ...first, signal: 'SELL' }]).equal).toBe(false);
  expect(() => audit.multisetComparison([{}], [{}])).toThrow('ENTRY_IDENTITY_MISSING');
  expect(audit.multisetComparison([{ signalTime: first.timestamp, entryTime: later.timestamp, side: 'BUY' }],
    [{ signalTime: first.timestamp, entryTime: first.timestamp, side: 'BUY' }]).equal).toBe(false);
});

test('period accounting keeps a zero opening balance instead of replacing it with 500', () => {
  const result = { trades: [{ pnl: -10, entryTime: '2025-02-02T00:00:00Z', exitTime: '2025-02-02T01:00:00Z' }],
    equityCurve: [{ time: '2025-01-31T23:30:00Z', balance: 0, equity: 0 }, { time: '2025-02-02T01:00:00Z', balance: -10, equity: -10 }] };
  expect(audit.periodView(result, { from: '2025-02-01T00:00:00Z', to: '2025-03-01T00:00:00Z' }).byExitTime.realizedBalanceDrawdownPct).toBe(0);
});

test('calendar-unverified short history cannot reach simulation even with structurally valid closed bars', async () => {
  const simulate = jest.fn();
  const snapshot = executableFixtureSnapshot();
  snapshot.datasets[0].quality.calendar.verified = false;
  const result = await audit.executeReaudit({ ...fixture(), selectedReport: {}, snapshotDir: 'fixture', simulate,
    createSnapshot: jest.fn().mockResolvedValue(snapshot) });
  expect(result.verdict).toBe('STOP_UNVERIFIED_FEED_CALENDAR');
  expect(result.simulationsRun).toBe(0);
  expect(simulate).not.toHaveBeenCalled();
});
