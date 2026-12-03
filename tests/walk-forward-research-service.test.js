const fs = require('fs');
const os = require('os');
const path = require('path');

const research = require('../src/services/walkForwardResearchService');
const ledger = require('../src/services/researchTrialLedgerService');
const snapshotService = require('../src/services/backtestSnapshotService');
const ResearchRun = require('../src/models/ResearchRun');

describe('walkForwardResearchService', () => {
  test('builds anchored folds with a sealed final 20 percent holdout', () => {
    const split = research.buildAnchoredFolds('2025-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    expect(split.folds).toHaveLength(3);
    expect(split.folds[0]).toMatchObject({
      train: { start: '2025-01-01T00:00:00.000Z' },
      validation: expect.objectContaining({ start: expect.any(String), end: expect.any(String) }),
    });
    expect(split.folds[0].train.end).toBe(split.folds[0].validation.start);
    expect(split.discovery.end).toBe(split.holdout.start);
    expect(new Date(split.holdout.end).getTime()).toBe(new Date('2026-01-01T00:00:00.000Z').getTime());
  });

  test('rejects ranges shorter than 180 days before optimization', () => {
    expect(() => research.buildAnchoredFolds('2026-01-01', '2026-03-01')).toThrow(/insufficient_validation_window/);
  });

  test('ranks by median validation score and requires two positive folds', () => {
    const rows = [];
    const add = (parameters, foldId, robustScore, profitFactor, returnPercent) => rows.push({
      parameters,
      foldId,
      summary: { robustScore, profitFactor, returnPercent, returnToDrawdown: robustScore / 2, totalTrades: 40 },
    });
    add({ period: 10 }, 'fold_1', 4, 1.2, 5);
    add({ period: 10 }, 'fold_2', 5, 1.3, 4);
    add({ period: 10 }, 'fold_3', 3, 0.9, -1);
    add({ period: 20 }, 'fold_1', 9, 1.4, 8);
    add({ period: 20 }, 'fold_2', 3, 0.8, -2);
    add({ period: 20 }, 'fold_3', 3, 0.7, -3);

    const candidates = research.buildCandidates(rows);
    expect(candidates.eligible).toHaveLength(1);
    expect(candidates.eligible[0].parameters).toEqual({ period: 10 });
    expect(candidates.eligible[0].validation.positiveFolds).toBe(2);
  });

  test('marks an isolated parameter peak as a spike', () => {
    const rows = [];
    for (const foldId of ['fold_1', 'fold_2', 'fold_3']) {
      rows.push({ parameters: { period: 10 }, foldId, summary: { robustScore: 10, profitFactor: 2, returnPercent: 10, returnToDrawdown: 4, totalTrades: 50 } });
      rows.push({ parameters: { period: 11 }, foldId, summary: { robustScore: 2, profitFactor: 1.2, returnPercent: 2, returnToDrawdown: 1, totalTrades: 50 } });
    }
    const candidates = research.buildCandidates(rows);
    const peak = candidates.all.find((candidate) => candidate.parameters.period === 10);
    expect(peak.stability.parameterSpike).toBe(true);
    expect(peak.eligible).toBe(false);
  });

  test('matched-frequency random baseline is deterministic for a fixed seed', () => {
    const candles = Array.from({ length: 20 }, (_, index) => ({
      time: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
      open: 100 + index,
      close: 100.5 + index,
    }));
    expect(research.buildRandomBaseline(candles, 8, 42)).toEqual(research.buildRandomBaseline(candles, 8, 42));
    expect(research.buildRandomBaseline(candles, 8, 42).matchedTradeCount).toBe(8);
  });

  test('trial ledger preserves success, filtered, and failed rows with hash verification', async () => {
    const rootDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'qm-ledger-'));
    const rows = [
      { status: 'completed', parameters: { a: 1 } },
      { status: 'insufficient_trades', parameters: { a: 2 } },
      { status: 'failed', parameters: { a: 3 }, error: 'boom' },
    ];
    const reference = await ledger.writeLedger('run-1', rows, { rootDir });
    await expect(ledger.readLedger(reference)).resolves.toEqual(rows);
    await expect(ledger.verifyLedger(reference)).resolves.toMatchObject({ valid: true, rows: 3 });
    await fs.promises.rm(rootDir, { recursive: true, force: true });
  });

  test('an exposed holdout is immutable and is not simulated again', async () => {
    const frozen = {
      _id: 'research-1',
      source: 'core',
      holdout: { status: 'passed', exposedAt: '2026-01-01T00:00:00.000Z', results: [{ passedCostGate: true }] },
    };
    const spy = jest.spyOn(ResearchRun, 'findById').mockResolvedValue(frozen);
    await expect(research.runHoldout('research-1')).resolves.toBe(frozen);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  test('freezes only the top-ranked validation candidate before holdout exposure', () => {
    const run = {
      researchIdentity: 'a'.repeat(64),
      candidates: [
        { parameterKey: '{"period":10}', parameters: { period: 10 } },
        { parameterKey: '{"period":20}', parameters: { period: 20 } },
      ],
      holdout: { status: 'sealed' },
    };
    const frozen = research.resolveFrozenCandidate(run, '2026-09-04T00:00:00.000Z');
    expect(frozen.candidate.parameters).toEqual({ period: 10 });
    expect(frozen.receipt).toMatchObject({
      parameterKey: '{"period":10}',
      selectionRank: 1,
      researchIdentity: 'a'.repeat(64),
      selectedAt: '2026-09-04T00:00:00.000Z',
    });
    expect(frozen.receipt.parameterHash).toMatch(/^[a-f0-9]{64}$/);
  });

  test('rejects a frozen candidate whose parameter hash changed', () => {
    const run = {
      researchIdentity: 'a'.repeat(64),
      candidates: [{ parameters: { period: 10 } }],
      promotionEvidence: {
        frozenCandidate: { parameterKey: '{"period":10}', parameterHash: 'b'.repeat(64) },
      },
    };
    expect(research.resolveFrozenCandidate(run)).toBeNull();
  });

  test('atomically allows only one caller to expose a sealed holdout', async () => {
    const run = await ResearchRun.create({
      source: 'core',
      holdout: { status: 'sealed', period: { start: '2026-01-01', end: '2026-02-01' } },
    });
    const patch = {
      status: 'holdout_exposed',
      holdout: { ...run.holdout, status: 'exposed', exposureCount: 1 },
    };
    const results = await Promise.all([
      ResearchRun.exposeHoldout(run._id, patch),
      ResearchRun.exposeHoldout(run._id, patch),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    await expect(ResearchRun.findById(run._id)).resolves.toMatchObject({
      status: 'holdout_exposed',
      holdout: { status: 'exposed', exposureCount: 1 },
    });
  });

  test('refuses legacy snapshot candles at the walk-forward execution boundary', async () => {
    const storeDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'qm-walk-forward-legacy-'));
    try {
      const snapshot = await snapshotService.createSnapshot({
        datasets: [{
          role: 'primary',
          symbol: 'US30',
          timeframe: '5m',
          candles: [{
            time: '2026-08-03T18:30:00.000Z',
            open: 53000,
            high: 53010,
            low: 52990,
            close: 53005,
            volume: 100,
          }],
        }],
      }, { storeDir });

      await expect(research.loadSnapshotCandles(snapshot.snapshotId, { storeDir })).rejects.toMatchObject({
        code: 'BACKTEST_SNAPSHOT_LEGACY_UNVERIFIED',
        statusCode: 409,
      });
      await expect(snapshotService.readDataset(snapshot.snapshotId, 'primary', { storeDir }))
        .resolves.toEqual(expect.objectContaining({ candles: expect.any(Array) }));
    } finally {
      await fs.promises.rm(storeDir, { recursive: true, force: true });
    }
  });

  test('loads a distinct SymbolCustom setup dataset instead of silently substituting entry candles', async () => {
    const storeDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'qm-walk-forward-setup-role-'));
    const diagnostics = {
      finality: {
        contract: 'mt5_closed_bars_v1',
        closedOnly: true,
        coveragePolicy: 'last_closed_bar_end',
      },
    };
    const makeCandle = (time, close) => ({
      time, open: close - 1, high: close + 2, low: close - 2, close, volume: 10,
    });
    try {
      const snapshot = await snapshotService.createSnapshot({
        datasets: [
          { role: 'entry', symbol: 'US30', timeframe: '5m', candles: [makeCandle('2026-08-03T18:30:00.000Z', 53100)], diagnostics },
          { role: 'setup', symbol: 'US30', timeframe: '15m', candles: [makeCandle('2026-08-03T18:15:00.000Z', 52900)], diagnostics },
          { role: 'higher', symbol: 'US30', timeframe: '1h', candles: [makeCandle('2026-08-03T18:00:00.000Z', 52800)], diagnostics },
        ],
      }, { storeDir });

      const loaded = await research.loadSnapshotCandles(snapshot.snapshotId, { storeDir });
      expect(loaded.primary).toBeUndefined();
      expect(loaded.entry[0].close).toBe(53100);
      expect(loaded.setup[0].close).toBe(52900);
      expect(loaded.setup).not.toEqual(loaded.entry);
    } finally {
      await fs.promises.rm(storeDir, { recursive: true, force: true });
    }
  });
});
