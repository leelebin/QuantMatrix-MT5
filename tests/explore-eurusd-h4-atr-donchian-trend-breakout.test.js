const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const research = require('../scripts/explore-eurusd-h4-atr-donchian-trend-breakout');

function candle(index, overrides = {}) {
  const base = 1.08 + (index * 0.0002);
  return {
    time: new Date(Date.parse('2024-01-01T00:00:00.000Z')
      + (index * research.BAR_MS)).toISOString(),
    epoch: Date.parse('2024-01-01T00:00:00.000Z')
      + (index * research.BAR_MS),
    open: base,
    high: base + 0.00015,
    low: base - 0.00015,
    close: base + 0.0001,
    spread: 1,
    spreadPrice: 0.00001,
    ...overrides,
  };
}

function exactRows(count, builder = candle) {
  return Array.from({ length: count }, (_, index) => builder(index));
}

describe('EURUSD H4 ATR Donchian frozen contract', () => {
  test('freezes identity, boundaries, A/B gates, replay grid and permissions', () => {
    expect(research.RESEARCH_ID)
      .toBe('EURUSD_H4_ATR_DONCHIAN_TREND_BREAKOUT_EXPLORATORY_20260727');
    expect(research.FROZEN_CONTRACT.evidenceBoundary.input)
      .toEqual(expect.objectContaining({
        symbol: 'EURUSD',
        timeframe: '4h',
        sealedFrom: '2026-01-01T00:00:00.000Z',
      }));
    expect(research.FROZEN_CONTRACT.phaseA.gates)
      .toEqual(expect.objectContaining({
        minimumRows: 5000,
        minimumCacheLabelMonths: 36,
        minimumExactTransitionRate: 0.96,
      }));
    expect(research.PERTURBATIONS).toHaveLength(8);
    expect(research.REPLAY_CANDIDATES).toHaveLength(8);
    expect(research.BASELINES).toHaveLength(5);
    expect(research.FROZEN_CONTRACT.permissions)
      .toEqual(expect.objectContaining({
        strategyLogicCreated: false,
        registryChanged: false,
        paperLivePermission: false,
        tradingPermission: false,
      }));
    expect(research.FROZEN_CONTRACT_SHA256)
      .toMatch(/^[a-f0-9]{64}$/);
  });

  test('forbids outcome aliases before Phase C and permits governance labels', () => {
    expect(() => research.assertNoOutcomeFields({
      phase: 'B',
      outcomeAccess: 'FORBIDDEN',
      candidateTime: '2025-01-01T00:00:00.000Z',
    })).not.toThrow();
    for (const field of [
      'futureClose',
      'forwardPrice',
      'nextBarClose',
      'nextCandleClose',
      'reward',
      'targetHit',
      'stopHit',
      'exitPrice',
      'hitRate',
      'profitFactor',
      'P/L',
      'ROI',
      'MFE',
      'MAE',
      'return',
    ]) {
      expect(() => research.assertNoOutcomeFields({ [field]: 1 }))
        .toThrow(/Forbidden outcome field/);
    }
  });
});

describe('causal data and signal mechanics', () => {
  test('resets feature state at a non-exact H4 gap', () => {
    const rows = exactRows(8);
    rows[5] = {
      ...rows[5],
      time: new Date(rows[4].epoch + (2 * research.BAR_MS)).toISOString(),
      epoch: rows[4].epoch + (2 * research.BAR_MS),
    };
    rows[6] = {
      ...rows[6],
      time: new Date(rows[5].epoch + research.BAR_MS).toISOString(),
      epoch: rows[5].epoch + research.BAR_MS,
    };
    rows[7] = {
      ...rows[7],
      time: new Date(rows[6].epoch + research.BAR_MS).toISOString(),
      epoch: rows[6].epoch + research.BAR_MS,
    };
    const built = research.buildFeatureRows(rows, {
      atrPeriod: 2,
      emaPeriod: 3,
    });
    expect(built.structure.segmentByIndex[4]).not
      .toBe(built.structure.segmentByIndex[5]);
    expect(built.features[5].ema).toBe(rows[5].close);
    expect(built.features[5].atrReady).toBe(false);
    expect(research.exactWindow(built.structure, 4, 5)).toBe(false);
  });

  test('ATR availability denominator excludes causal warm-up rows after gaps', () => {
    const rows = exactRows(40);
    rows.slice(20).forEach((row, offset) => {
      const epoch = rows[19].epoch
        + (2 * research.BAR_MS)
        + (offset * research.BAR_MS);
      rows[20 + offset] = {
        ...row,
        time: new Date(epoch).toISOString(),
        epoch,
      };
    });
    const audited = research.auditRows(rows, {
      complete: true,
      missingRanges: [],
      failedRanges: [],
    });
    expect(audited.evidence.atrEligibleCount).toBe(14);
    expect(audited.evidence.atrUsableCount).toBe(14);
    expect(audited.evidence.atrUsableRate).toBe(1);
  });

  test('EMA and ATR at a decision bar are unchanged by appending future bars', () => {
    const rows = exactRows(40);
    const before = research.buildFeatureRows(rows, {
      atrPeriod: 4,
      emaPeriod: 6,
    }).features[39];
    const after = research.buildFeatureRows([
      ...rows,
      candle(40, {
        open: 2,
        high: 3,
        low: 1,
        close: 2.5,
      }),
    ], {
      atrPeriod: 4,
      emaPeriod: 6,
    }).features[39];
    expect(after.ema).toBe(before.ema);
    expect(after.atr).toBe(before.atr);
    expect(after.trueRange).toBe(before.trueRange);
  });

  test('Donchian signal excludes the current bar and stores no candidate price', () => {
    const rows = exactRows(20, (index) => {
      const base = 1 + (index * 0.001);
      return candle(index, {
        open: base,
        high: base + 0.0004,
        low: base - 0.0004,
        close: base + 0.0003,
      });
    });
    rows[18] = {
      ...rows[18],
      open: 1.017,
      low: 1.0168,
      high: 1.0205,
      close: 1.0202,
    };
    rows[19] = {
      ...rows[19],
      open: 9,
      high: 10,
      low: 8,
      close: 9.5,
    };
    const funnel = research.buildSignalFunnel(rows, {
      atrPeriod: 2,
      emaPeriod: 3,
      emaSlopeBars: 2,
      channelBars: 3,
      minimumBodyRangeRatio: 0.1,
      minimumTrueRangeAtr: 0.1,
      cooldownExactBars: 1,
    });
    const event = funnel.events.find((item) => item.signalIndex === 18);
    expect(event).toEqual(expect.objectContaining({
      signalIndex: 18,
      candidateIndex: 19,
      direction: 'LONG',
      candidateTime: rows[19].time,
    }));
    expect(event).not.toHaveProperty('candidateOpen');
    expect(event).not.toHaveProperty('nextBarClose');
    expect(event).not.toHaveProperty('futureReturn');
  });

  test('enforces the full exact-bar cooldown', () => {
    const first = { segment: 1, sequence: 10 };
    expect(research.cooldownAllows(first, { segment: 1, sequence: 15 }, 6))
      .toBe(false);
    expect(research.cooldownAllows(first, { segment: 1, sequence: 16 }, 6))
      .toBe(true);
    expect(research.cooldownAllows(first, { segment: 2, sequence: 0 }, 6))
      .toBe(true);
  });

  test('event comparison uses timestamp and requires direction equality', () => {
    const reference = [
      { candidateTime: 'a', direction: 'LONG' },
      { candidateTime: 'b', direction: 'SHORT' },
    ];
    const candidate = [
      { candidateTime: 'a', direction: 'SHORT' },
      { candidateTime: 'c', direction: 'LONG' },
    ];
    expect(research.compareEventSets(reference, candidate))
      .toEqual(expect.objectContaining({
        intersection: 1,
        union: 3,
        directionAgreement: 0,
      }));
  });

  test('requires every distribution and perturbation gate', () => {
    const baseline = {
      summary: {
        eventCount: 70,
        directionCounts: { LONG: 40, SHORT: 30 },
        eventMonths: 24,
        maximumSingleMonthShare: 0.1,
        topThreeMonthShare: 0.25,
      },
    };
    const passing = research.PERTURBATIONS.map((item) => ({
      id: item.id,
      comparison: {
        countRatio: 1,
        directionAgreement: 1,
        jaccard: 0.8,
      },
    }));
    expect(research.evaluatePhaseBGate(baseline, passing).status)
      .toBe('PASS_SIGNAL_FUNNEL');
    passing[0].comparison.jaccard = 0.44;
    expect(research.evaluatePhaseBGate(baseline, passing))
      .toEqual(expect.objectContaining({
        status: 'STOP_SIGNAL_INSTABILITY',
        blockers: expect.arrayContaining(['channel_16:jaccard']),
      }));
  });
});

describe('conditional replay mechanics', () => {
  test('same-bar stop/target collision resolves pessimistically to stop first', () => {
    const rows = exactRows(4, (index) => candle(index, {
      open: 100,
      high: index === 1 ? 102 : 100.5,
      low: index === 1 ? 98 : 99.5,
      close: 100,
      spreadPrice: 0,
      spread: 0,
    }));
    const structure = research.buildFeatureRows(rows, {
      atrPeriod: 2,
      emaPeriod: 2,
    }).structure;
    const trade = research.resolveTradePath({
      rows,
      structure,
      event: {
        signalIndex: 0,
        candidateIndex: 1,
        signalTime: rows[0].time,
        direction: 'LONG',
      },
      atr: 1,
      candidate: { stopATR: 1, targetR: 1, maxHoldBars: 2 },
      cost: { spreadMultiplier: 1, slippagePerSidePrice: 0 },
      windowToExclusive: rows[3].epoch + research.BAR_MS,
    });
    expect(trade.exitReason).toBe('SL_FIRST_COLLISION');
    expect(trade.grossR).toBe(-1);
    expect(trade.netR).toBe(-1);
  });

  test('replay summary is cost-aware and reports drawdown', () => {
    const summary = research.summarizeTrades([
      { entryTime: '2025-01-01T00:00:00.000Z', netR: 1 },
      { entryTime: '2025-02-01T00:00:00.000Z', netR: -0.5 },
      { entryTime: '2025-07-01T00:00:00.000Z', netR: 0.25 },
    ]);
    expect(summary).toEqual(expect.objectContaining({
      trades: 3,
      netR: 0.75,
      profitFactor: 2.5,
      maximumDrawdownR: 0.5,
      byHalfYear: {
        '2025-H1': 0.5,
        '2025-H2': 0.25,
      },
    }));
  });

  test('Phase C outputs all eight candidates and five baselines', () => {
    const rows = exactRows(260);
    const built = research.buildFeatureRows(rows);
    const events = [60, 90, 120, 150, 180, 210].map((signalIndex, index) => ({
      signalIndex,
      candidateIndex: signalIndex + 1,
      signalTime: rows[signalIndex].time,
      candidateTime: rows[signalIndex + 1].time,
      month: rows[signalIndex].time.slice(0, 7),
      direction: index % 2 ? 'SHORT' : 'LONG',
      segment: built.features[signalIndex].segment,
      sequence: built.features[signalIndex].sequence,
    }));
    const phaseC = research.runPhaseC(rows, {
      events,
      features: built.features,
      structure: built.structure,
    });
    expect(phaseC.status).toBe('EXPLORATORY_UNTRUSTED');
    expect(phaseC.candidates).toHaveLength(8);
    expect(phaseC.baselines).toHaveLength(5);
    expect(phaseC.selection).toBe('NONE_ALL_OUTPUT');
  });
});

describe('fail-closed loading and write-once evidence', () => {
  test('loader refuses a selected chunk containing a sealed row', async () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'eur-h4-sealed-'));
    const directory = path.join(temp, 'EURUSD', '4h');
    fs.mkdirSync(directory, { recursive: true });
    const file = '2025-12.json.gz';
    const rows = [
      candle(0, {
        time: '2025-12-31T20:00:00.000Z',
        epoch: Date.parse('2025-12-31T20:00:00.000Z'),
      }),
      candle(1, {
        time: '2026-01-01T00:00:00.000Z',
        epoch: Date.parse('2026-01-01T00:00:00.000Z'),
      }),
    ];
    fs.writeFileSync(
      path.join(directory, file),
      zlib.gzipSync(Buffer.from(JSON.stringify(rows))),
    );
    fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify({
      schemaVersion: 1,
      symbol: 'EURUSD',
      timeframe: '4h',
      chunks: {
        '2025-12': {
          file,
          from: '2025-12-31T20:00:00.000Z',
          to: '2026-01-01T00:00:00.000Z',
          count: 2,
        },
      },
      coveredRanges: [],
      failedRanges: [],
    }));
    await expect(research.loadFrozenInput({ cacheRoot: temp }))
      .rejects.toThrow(/Sealed row/);
    fs.rmSync(temp, { recursive: true, force: true });
  });

  test('Phase-A failure never opens B or C outcomes', async () => {
    const report = await research.runResearch({
      loadInput: async () => ({
        manifestPath: 'test-manifest',
        manifestSha256: 'a'.repeat(64),
        openedChunks: [],
        rawRows: exactRows(20),
        coverage: {
          complete: false,
          missingRanges: [{
            from: research.DATA_FROM,
            to: research.PRE_HOLDOUT_TO,
          }],
          failedRanges: [],
        },
      }),
    });
    expect(report.finalStatus).toBe('STOP_DATA_CONTRACT');
    expect(report.phaseB.status).toBe('NOT_RUN_DATA_CONTRACT_FAILED');
    expect(report.phaseC.status).toBe('NOT_RUN');
    expect(report.outcomeAudit).toEqual(expect.objectContaining({
      phaseCOpened: false,
      sealedBoundaryRead: false,
    }));
  });

  test('write-once report refuses replacement', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'eur-h4-report-'));
    const target = path.join(temp, 'report.json');
    const first = research.writeOnceReport(target, { status: 'FIRST' });
    expect(first.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(() => research.writeOnceReport(target, { status: 'SECOND' }))
      .toThrow(/already exists/);
    fs.rmSync(temp, { recursive: true, force: true });
  });
});
