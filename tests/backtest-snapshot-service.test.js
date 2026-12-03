const fs = require('fs');
const os = require('os');
const path = require('path');

const snapshotService = require('../src/services/backtestSnapshotService');

describe('raw epoch provenance', () => {
  test.each([undefined, null, '', 'bad', Number.MAX_SAFE_INTEGER + 1])('does not fabricate a source epoch from %s', (sourceEpoch) => {
    const row = snapshotService.canonicalizeCandle({ time: '2026-07-30T19:50:00Z',
      sourceEpoch, open: 100, high: 101, low: 99, close: 100 });
    expect(row.canonicalEpochUtc).toBe(1785441000);
    expect(row).not.toHaveProperty('sourceEpoch');
  });
  test('preserves an explicit original epoch and its unit without shifting the strategy clock', () => {
    const row = snapshotService.canonicalizeCandle({ time: '2026-07-30T19:50:00Z',
      sourceEpoch: 1785441000, sourceEpochUnit: 'seconds', open: 100, high: 101, low: 99, close: 100 });
    expect(row).toMatchObject({ sourceEpoch: 1785441000, sourceEpochUnit: 'seconds', time: '2026-07-30T19:50:00.000Z' });
  });
});

function candle(time, close) {
  return {
    time,
    open: close - 0.5,
    high: close + 1,
    low: close - 1,
    close,
    tickVolume: 100,
    spread: 12,
  };
}

function closedOnlyDiagnostics() {
  return {
    finality: {
      contract: 'mt5_closed_bars_v1',
      closedOnly: true,
      coveragePolicy: 'last_closed_bar_end',
    },
  };
}

describe('backtestSnapshotService', () => {
  let storeDir;

  beforeEach(() => {
    storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-snapshot-'));
  });

  afterEach(() => {
    fs.rmSync(storeDir, { recursive: true, force: true });
  });

  test('defaults to a temporary snapshot store for test fixtures', () => {
    const configuredStore = process.env.BACKTEST_SNAPSHOT_STORE_DIR;
    delete process.env.BACKTEST_SNAPSHOT_STORE_DIR;
    try {
      expect(path.dirname(snapshotService.getStoreDir())).toBe(path.resolve(os.tmpdir()));
      expect(snapshotService.getStoreDir({ storeDir })).toBe(storeDir);
    } finally {
      if (configuredStore !== undefined) process.env.BACKTEST_SNAPSHOT_STORE_DIR = configuredStore;
    }
  });

  test('creates stable content-addressed snapshots and deduplicates concurrent writes', async () => {
    const request = {
      datasets: [{
        role: 'entry',
        symbol: 'EURUSD',
        timeframe: 'M5',
        candles: [
          candle('2026-01-31T23:55:00.000Z', 100),
          candle('2026-02-01T00:00:00.000Z', 101),
        ],
      }],
      metadata: { runType: 'single' },
    };

    const [first, second] = await Promise.all([
      snapshotService.createSnapshot(request, { storeDir }),
      snapshotService.createSnapshot(request, { storeDir }),
    ]);

    expect(first.snapshotId).toBe(second.snapshotId);
    expect(first.datasets[0].chunks).toHaveLength(2);
    const health = await snapshotService.getStoreHealth({ storeDir });
    expect(health.snapshotCount).toBe(1);
    expect(health.objectCount).toBe(2);
  });

  test('locates the first execution difference and compares partials on the verified market snapshot', async () => {
    const { compareTradeLifecycle } = require('../src/services/tradeLifecycleReplayService');
    const { buildRiskAccountingBatch } = require('../src/services/riskAccountingJournal');
    const { input } = require('./helpers/riskAccountingFixtures');
    const evidence = input(1);
    const [entry, exit] = evidence.dealSummary.deals;
    const partialTime = '2026-09-21T00:05:00.000Z';
    const exitTime = '2026-09-21T00:10:00.000Z';
    evidence.dealSummary.deals = [entry,
      { ...exit, time: partialTime, volume: 0.2, price: 110, profit: 2, commission: -0.2 },
      { ...exit, id: '9900', orderId: '8800', time: exitTime, volume: 0.3, price: 90, profit: -3, fee: -0.3 }];
    const snapshot = await snapshotService.createSnapshot({
      datasets: [{ role: 'primary', symbol: 'US30', timeframe: '5m', diagnostics: closedOnlyDiagnostics(),
        candles: [candle(entry.time, 100), candle(partialTime, 110), candle(exitTime, 90)] }],
    }, { storeDir });
    const { snapshotId } = snapshot;
    const provenance = { snapshotId, parametersSha256: 'a'.repeat(64) };
    const trade = { type: 'BUY', entryCandleTime: entry.time, entryTime: entry.time, exitTime,
      lotSize: 0.5, remainingLotSize: 0.3, entryPrice: 100, exitPrice: 90, profitLoss: -1.5,
      partialFills: [{ time: partialTime, exitPrice: 110, lotSize: 0.2 }] };
    const request = { snapshotId, observed: { ...provenance, signalCandleTime: entry.time, batch: buildRiskAccountingBatch(evidence) },
      replay: { ...provenance, model: 'core', symbol: 'US30', currency: 'USD', trade } };
    const options = { readSnapshot: id => snapshotService.readExecutableSnapshot(id, { storeDir }) };
    const report = await compareTradeLifecycle(request, options);
    expect(report).toMatchObject({ status: 'MATCHED', firstDifference: null });
    expect(report.broker.exit).toHaveLength(2);
    trade.partialFills[0].exitPrice = 109;
    trade.profitLoss = -1.7;
    expect(await compareTradeLifecycle(request, options)).toMatchObject({
      status: 'MISMATCH', firstDifference: { stage: 'exit', field: 'fills.0.price', broker: 110, backtest: 109 },
      differences: expect.arrayContaining([expect.objectContaining({ stage: 'settlement', field: 'netProfitLoss' })]),
    });
    await expect(compareTradeLifecycle({ ...request, replay: { ...request.replay, parametersSha256: 'b'.repeat(64) } }, options))
      .rejects.toMatchObject({ code: 'TRADE_REPLAY_INPUT_IDENTITY_MISMATCH' });
  });

  test('shares the same immutable snapshot across single, batch, and optimizer producers', async () => {
    const dataset = [{
      role: 'primary',
      symbol: 'EURUSD',
      timeframe: '5m',
      candles: [candle('2026-02-01T00:00:00.000Z', 101)],
    }];
    const single = await snapshotService.createSnapshot({ datasets: dataset, metadata: { runType: 'single' } }, { storeDir });
    const optimizer = await snapshotService.createSnapshot({ datasets: dataset, metadata: { runType: 'optimizer' } }, { storeDir });

    expect(optimizer.snapshotId).toBe(single.snapshotId);
    expect(optimizer.performance.manifestDeduplicated).toBe(true);
    expect((await snapshotService.getStoreHealth({ storeDir })).snapshotCount).toBe(1);
  });

  test('reads exact cross-month candles and preserves source plus canonical epochs', async () => {
    const created = await snapshotService.createSnapshot({
      datasets: [{
        role: 'primary',
        symbol: 'NAS100',
        timeframe: '5m',
        candles: [
          { ...candle('2026-01-31T23:55:00.000Z', 100), sourceEpoch: 1769903700 },
          candle('2026-02-01T00:00:00.000Z', 101),
        ],
      }],
    }, { storeDir });

    const loaded = await snapshotService.readDataset(created.snapshotId, 'primary', { storeDir });
    expect(loaded.candles.map((item) => item.time)).toEqual([
      '2026-01-31T23:55:00.000Z',
      '2026-02-01T00:00:00.000Z',
    ]);
    expect(loaded.candles[0]).toMatchObject({
      sourceEpoch: 1769903700,
      canonicalEpochUtc: 1769903700,
    });
  });

  test.each([
    ['missing', undefined],
    ['null', null],
    ['empty string', ''],
    ['whitespace', '   '],
    ['boolean', false],
    ['empty array', []],
    ['numeric array', [1769903700]],
    ['object', {}],
    ['invalid text', 'not-an-epoch'],
    ['infinity', Infinity],
    ['unsafe integer', Number.MAX_SAFE_INTEGER + 1],
    ['fractional epoch', 1769903700.5],
  ])('does not invent source epoch provenance from %s metadata', (_label, sourceEpoch) => {
    const normalized = snapshotService.canonicalizeCandle({
      ...candle('2026-01-31T23:55:00.000Z', 100),
      sourceEpoch,
    });

    expect(normalized.time).toBe('2026-01-31T23:55:00.000Z');
    expect(normalized.canonicalEpochUtc).toBe(1769903700);
    expect(normalized).not.toHaveProperty('sourceEpoch');
    expect(normalized).not.toHaveProperty('sourceEpochUnit');
  });

  test('keeps ISO-only snapshot candles without fabricated raw source epochs', async () => {
    const created = await snapshotService.createSnapshot({
      datasets: [{
        role: 'entry',
        symbol: 'US30',
        timeframe: '5m',
        candles: [candle('2026-01-31T23:55:00.000Z', 100)],
      }],
    }, { storeDir });

    const loaded = await snapshotService.readDataset(created.snapshotId, 'entry', { storeDir });
    expect(loaded.candles[0]).not.toHaveProperty('sourceEpoch');
    expect(loaded.candles[0].time).toBe('2026-01-31T23:55:00.000Z');
    expect(created.validity.finality.status).toBe('legacy_unverified');
    expect(created.validity.promotionEligible).toBe(false);
  });

  test('persists the closed-only and tail-refresh provenance in the dataset manifest', async () => {
    const created = await snapshotService.createSnapshot({
      datasets: [{
        role: 'entry',
        symbol: 'US30',
        timeframe: '5m',
        candles: [candle('2026-02-01T00:00:00.000Z', 101)],
        diagnostics: {
          finality: {
            contract: 'mt5_closed_bars_v1',
            closedOnly: true,
            coveragePolicy: 'last_closed_bar_end',
          },
          tailRefresh: {
            enabled: true,
            requestedBars: 3,
            attempted: true,
            status: 'refreshed',
            from: '2026-02-01T00:00:00.000Z',
            to: '2026-02-01T00:05:00.000Z',
            candleCount: 1,
          },
        },
      }],
    }, { storeDir });

    expect(created.schemaVersion).toBe(2);
    expect(created.datasets[0].finality).toEqual({
      contract: 'mt5_closed_bars_v1',
      closedOnly: true,
      coveragePolicy: 'last_closed_bar_end',
      tailRefresh: {
        enabled: true,
        requestedBars: 3,
        attempted: true,
        status: 'refreshed',
        from: '2026-02-01T00:00:00.000Z',
        to: '2026-02-01T00:05:00.000Z',
        candleCount: 1,
      },
    });
    await expect(snapshotService.verifySnapshot(created.snapshotId, { storeDir })).resolves.toEqual(
      expect.objectContaining({ valid: true, status: 'verified' })
    );
    await expect(snapshotService.assertSnapshotExecutable(created.snapshotId, { storeDir })).resolves.toEqual(
      expect.objectContaining({ valid: true, status: 'verified' })
    );
  });

  test('refuses an integrity-invalid snapshot even when its closed-bar objects are intact', async () => {
    const duplicated = candle('2026-02-01T00:00:00.000Z', 101);
    const created = await snapshotService.createSnapshot({
      metadata: { runType: 'single' },
      datasets: [{
        role: 'primary',
        symbol: 'US30',
        timeframe: '5m',
        candles: [duplicated, { ...duplicated, close: 102 }],
        diagnostics: closedOnlyDiagnostics(),
      }],
    }, { storeDir });

    expect(created.validity.valid).toBe(false);
    await expect(snapshotService.verifySnapshot(created.snapshotId, { storeDir })).resolves.toEqual(
      expect.objectContaining({ valid: false, status: 'invalid_data' })
    );
    await expect(snapshotService.assertSnapshotExecutable(created.snapshotId, { storeDir })).rejects.toMatchObject({
      code: 'BACKTEST_SNAPSHOT_NOT_EXECUTABLE',
      statusCode: 409,
      snapshotId: created.snapshotId,
    });
  });

  test('keeps schema-v1 snapshots readable but refuses to verify or promote them', async () => {
    const created = await snapshotService.createSnapshot({
      datasets: [{
        role: 'entry',
        symbol: 'US30',
        timeframe: '5m',
        candles: [candle('2026-02-01T00:00:00.000Z', 101)],
        diagnostics: closedOnlyDiagnostics(),
      }],
    }, { storeDir });
    const manifestPath = snapshotService.getManifestPath(created.snapshotId, { storeDir });
    const legacy = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    legacy.schemaVersion = 1;
    fs.writeFileSync(manifestPath, `${JSON.stringify(legacy, null, 2)}\n`);

    await expect(snapshotService.verifySnapshot(created.snapshotId, { storeDir })).resolves.toEqual(
      expect.objectContaining({
        valid: false,
        status: 'legacy_unverified',
        schemaVersion: 1,
      })
    );
    await expect(snapshotService.assertSnapshotExecutable(created.snapshotId, { storeDir })).rejects.toMatchObject({
      code: 'BACKTEST_SNAPSHOT_LEGACY_UNVERIFIED',
      statusCode: 409,
      snapshotId: created.snapshotId,
    });
    const loaded = await snapshotService.readDataset(created.snapshotId, 'entry', { storeDir });
    expect(loaded.candles).toHaveLength(1);
    const references = await snapshotService.findSnapshotReferences(
      { symbol: 'US30', timeframe: '5m' },
      { storeDir, archiveRoot: path.join(storeDir, 'archive') }
    );
    expect(references[0]).toEqual(expect.objectContaining({
      validity: 'legacy_unverified',
      promotionEligible: false,
      verificationEligible: false,
      verificationStatus: 'legacy_unverified',
    }));
  });

  test('keeps schema-v2 snapshots without finality provenance readable but unverified', async () => {
    const created = await snapshotService.createSnapshot({
      datasets: [{
        role: 'entry',
        symbol: 'US30',
        timeframe: '5m',
        candles: [candle('2026-02-01T00:00:00.000Z', 101)],
        diagnostics: closedOnlyDiagnostics(),
      }],
    }, { storeDir });
    const manifestPath = snapshotService.getManifestPath(created.snapshotId, { storeDir });
    const missingFinality = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    delete missingFinality.datasets[0].finality;
    fs.writeFileSync(manifestPath, `${JSON.stringify(missingFinality, null, 2)}\n`);

    const verification = await snapshotService.verifySnapshot(created.snapshotId, { storeDir });
    expect(verification).toEqual(expect.objectContaining({
      valid: false,
      status: 'legacy_unverified',
      schemaVersion: 2,
    }));
    expect(verification.finality.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'snapshot_finality_unverified', role: 'entry' }),
    ]));
    await expect(snapshotService.readDataset(created.snapshotId, 'entry', { storeDir }))
      .resolves.toEqual(expect.objectContaining({ candles: expect.any(Array) }));
  });

  test('rejects finality provenance tampering that does not match the content-addressed snapshot id', async () => {
    const created = await snapshotService.createSnapshot({
      datasets: [{
        role: 'entry',
        symbol: 'US30',
        timeframe: '5m',
        candles: [candle('2026-02-01T00:00:00.000Z', 101)],
      }],
    }, { storeDir });
    const manifestPath = snapshotService.getManifestPath(created.snapshotId, { storeDir });
    const tampered = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    tampered.datasets[0].finality = {
      contract: 'mt5_closed_bars_v1',
      closedOnly: true,
      coveragePolicy: 'last_closed_bar_end',
      tailRefresh: tampered.datasets[0].finality?.tailRefresh || {},
    };
    fs.writeFileSync(manifestPath, `${JSON.stringify(tampered, null, 2)}\n`);

    const verification = await snapshotService.verifySnapshot(created.snapshotId, { storeDir });
    expect(verification).toEqual(expect.objectContaining({
      valid: false,
      status: 'identity_mismatch',
      identity: expect.objectContaining({
        requestedSnapshotId: created.snapshotId,
        manifestSnapshotId: created.snapshotId,
        valid: false,
      }),
    }));
    expect(verification.identity.actualSnapshotId).not.toBe(created.snapshotId);
    await expect(snapshotService.assertSnapshotExecutable(created.snapshotId, { storeDir })).rejects.toMatchObject({
      code: 'BACKTEST_SNAPSHOT_NOT_EXECUTABLE',
      statusCode: 409,
    });
  });

  test('fails closed when a production SymbolCustom historical snapshot lacks closed-bar provenance', async () => {
    const created = await snapshotService.createSnapshot({
      metadata: { runType: 'symbolCustom' },
      datasets: [{
        role: 'entry',
        symbol: 'US30',
        timeframe: '5m',
        source: 'historicalProvider',
        candles: [candle('2026-02-01T00:00:00.000Z', 101)],
      }],
    }, { storeDir });

    expect(created.validity).toEqual(expect.objectContaining({
      valid: false,
      status: 'invalid_data',
      promotionEligible: false,
      finality: expect.objectContaining({
        verified: false,
        status: 'legacy_unverified',
      }),
    }));
    expect(created.validity.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'snapshot_finality_unverified' }),
    ]));
  });

  test('blocks injected candles from executable SymbolCustom simulation', async () => {
    const created = await snapshotService.createSnapshot({
      metadata: { runType: 'symbolCustom' },
      datasets: [{
        role: 'entry',
        symbol: 'US30',
        timeframe: '5m',
        source: 'body',
        candles: [candle('2026-02-01T00:00:00.000Z', 101)],
      }],
    }, { storeDir });

    expect(created.validity).toEqual(expect.objectContaining({
      valid: false,
      status: 'invalid_data',
      promotionEligible: false,
      finality: expect.objectContaining({ verified: false, status: 'legacy_unverified' }),
    }));
    expect(created.validity.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'snapshot_finality_unverified' }),
    ]));
  });

  test.each([
    'single',
    'optimizer',
    'symbolCustomOptimizer',
    'batch_dataset',
    'batch_combination_dataset',
    'batch_symbol_custom',
  ])('fails closed when executable run type %s lacks closed-bar provenance', async (runType) => {
    const created = await snapshotService.createSnapshot({
      metadata: { runType },
      datasets: [{
        role: 'entry',
        symbol: 'US30',
        timeframe: '5m',
        candles: [candle('2026-02-01T00:00:00.000Z', 101)],
      }],
    }, { storeDir });

    expect(created.validity).toEqual(expect.objectContaining({
      valid: false,
      status: 'invalid_data',
      promotionEligible: false,
      finality: expect.objectContaining({ verified: false }),
    }));
  });

  test('verification detects a corrupted compressed object', async () => {
    const created = await snapshotService.createSnapshot({
      datasets: [{
        role: 'primary',
        symbol: 'XAUUSD',
        timeframe: '1h',
        candles: [candle('2026-01-01T00:00:00.000Z', 100)],
        diagnostics: closedOnlyDiagnostics(),
      }],
    }, { storeDir });
    const hash = created.datasets[0].chunks[0].hash;
    fs.writeFileSync(snapshotService.getObjectPath(hash, { storeDir }), 'corrupt');

    const verification = await snapshotService.verifySnapshot(created.snapshotId, { storeDir });
    expect(verification.valid).toBe(false);
    expect(verification.status).toBe('corrupt');
    await expect(snapshotService.assertSnapshotExecutable(created.snapshotId, { storeDir })).rejects.toMatchObject({
      code: 'BACKTEST_SNAPSHOT_NOT_EXECUTABLE',
      statusCode: 409,
    });
  });

  test('finds symbol and timeframe references without reading candle objects', async () => {
    const created = await snapshotService.createSnapshot({
      datasets: [{
        role: 'entry',
        symbol: 'EURUSD',
        timeframe: '5m',
        candles: [candle('2026-01-01T00:00:00.000Z', 100)],
      }],
    }, { storeDir });

    const references = await snapshotService.findSnapshotReferences(
      { symbol: 'eurusd', timeframe: 'M5' },
      { storeDir, archiveRoot: path.join(storeDir, 'archive') }
    );
    expect(references).toEqual([expect.objectContaining({
      snapshotId: created.snapshotId,
      roles: ['entry'],
      archived: false,
    })]);
  });

  test('simulates only the exact verified data block and rejects a later replacement', async () => {
    const manifest = await snapshotService.createSnapshot({
      dataPolicy: 'research',
      datasets: [{ role: 'primary', symbol: 'EURUSD', timeframe: '1h',
        candles: [candle('2026-01-01T00:00:00Z', 100), candle('2026-01-01T01:00:00Z', 101)],
        diagnostics: closedOnlyDiagnostics() }],
    }, { storeDir });
    const { hash } = manifest.datasets[0].chunks[0];
    const objectPath = snapshotService.getObjectPath(hash, { storeDir });
    const zlib = require('zlib');
    const read = fs.promises.readFile.bind(fs.promises);
    let chunkReads = 0;
    const spy = jest.spyOn(fs.promises, 'readFile').mockImplementation(async (file, ...args) => {
      const bytes = await read(file, ...args);
      if (file === objectPath && ++chunkReads === 1) {
        const candles = JSON.parse(zlib.gunzipSync(bytes));
        candles[0].close = 100.5;
        await fs.promises.writeFile(file, zlib.gzipSync(JSON.stringify(candles)));
      }
      return bytes;
    });
    try {
      const verified = await snapshotService.readExecutableSnapshot(manifest.snapshotId, { storeDir });
      expect(verified.datasets.primary[0].close).toBe(100);
      expect(chunkReads).toBe(1);
      await expect(snapshotService.readExecutableSnapshot(manifest.snapshotId, { storeDir }))
        .rejects.toMatchObject({ code: 'BACKTEST_SNAPSHOT_NOT_EXECUTABLE' });
    } finally {
      spy.mockRestore();
    }
  });
});
