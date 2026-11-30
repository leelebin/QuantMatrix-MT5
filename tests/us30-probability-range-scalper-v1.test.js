const Us30ProbabilityRangeScalperV1 = require('../src/symbolCustom/logics/Us30ProbabilityRangeScalperV1');

function candle(time, open, high, low, close, extra = {}) {
  return {
    time,
    open,
    high,
    low,
    close,
    volume: 250,
    tickVolume: 250,
    spread: 30,
    ...extra,
  };
}

function addMinutes(startMs, minutes) {
  return new Date(startMs + minutes * 60 * 1000).toISOString();
}

function buildHistory({ base = 39000, count = 92 } = {}) {
  const candles = [];
  const startMs = Date.parse('2026-06-15T05:50:00Z');
  let close = base;
  for (let index = 0; index < count; index += 1) {
    const open = close;
    close = open + ((index % 5) - 2) * 3;
    candles.push(candle(
      addMinutes(startMs, index * 5),
      open,
      Math.max(open, close) + 32,
      Math.min(open, close) - 32,
      close
    ));
  }
  return candles;
}

function buildHigher() {
  const candles = [];
  const startMs = Date.parse('2026-06-14T06:00:00Z');
  let close = 38980;
  for (let index = 0; index < 96; index += 1) {
    const open = close;
    close = open + ((index % 4) - 1.5) * 5;
    candles.push(candle(
      addMinutes(startMs, index * 15),
      open,
      Math.max(open, close) + 42,
      Math.min(open, close) - 42,
      close
    ));
  }
  return candles;
}

function buildSellFailureContext({ parameters = {} } = {}) {
  const openingAndFailure = [
    candle('2026-06-15T13:30:00Z', 39052, 39105, 39020, 39084),
    candle('2026-06-15T13:35:00Z', 39084, 39120, 39042, 39058),
    candle('2026-06-15T13:40:00Z', 39058, 39092, 39030, 39072),
    candle('2026-06-15T13:45:00Z', 39072, 39162, 39068, 39142),
    candle('2026-06-15T13:50:00Z', 39142, 39175, 39096, 39115),
  ];
  const candles = [...buildHistory(), ...openingAndFailure];
  return {
    scope: 'paper',
    symbol: 'US30',
    timeframes: { setupTimeframe: '5m', entryTimeframe: '5m', higherTimeframe: '15m' },
    candles: { setup: candles, entry: candles, higher: buildHigher() },
    currentBar: candles[candles.length - 1],
    parameters: {
      enabled: true,
      rangeStartUtcHour: 13,
      rangeStartUtcMinute: 30,
      entrySessionRangesUtc: [[13, 20]],
      entryMode: 'probability_models',
      minAtrPoints: 10,
      maxAtrPoints: 180,
      minVwapDistanceAtr: 0.25,
      minProbabilityEdge: 0.05,
      minReversalProbability: 0.6,
      debugSignal: true,
      ...parameters,
    },
  };
}

describe('US30 probability range scalper V1', () => {
  test('default parameters keep the draft disabled', () => {
    const logic = new Us30ProbabilityRangeScalperV1();
    const result = logic.analyze(buildSellFailureContext({ parameters: { enabled: false } }));

    expect(result.signal).toBe('NONE');
    expect(result.status).toBe('DISABLED');
    expect(result.reasonCode).toBe('STRATEGY_DISABLED');
  });

  test('ORH sweep failure with VWAP stretch emits SELL probability scalp', () => {
    const logic = new Us30ProbabilityRangeScalperV1();
    const result = logic.analyze(buildSellFailureContext());

    expect(result.signal).toBe('SELL');
    expect(result.sl).toBeGreaterThan(result.tp);
    expect(result.metadata.logicName).toBe('US30_PROBABILITY_RANGE_SCALPER_V1');
    expect(result.metadata.model).toBe('OPENING_RANGE_FAILURE');
    expect(result.metadata.sellProbability).toBeGreaterThanOrEqual(0.6);
    expect(result.metadata.probabilityEdge).toBeGreaterThanOrEqual(0.05);
    expect(result.metadata.rangeHigh).toBeCloseTo(39120, 1);
    expect(result.metadata.vwap).toBeLessThan(result.metadata.rangeHigh);
  });

  test('target bucket mode emits fixed RR signal with explicit exit plan', () => {
    const logic = new Us30ProbabilityRangeScalperV1();
    const probeContext = buildSellFailureContext({
      parameters: {
        entryMode: 'target_bucket_rules',
        targetBucketRules: ['1|13|BUY|normal|vNear|m6flat'],
        maxDailyLosses: 0,
        maxConsecutiveLosses: 0,
      },
    });
    const probe = logic.analyze(probeContext);
    const features = probe.metadata.debug.targetFeatures;
    const rule = [
      features.dow,
      features.hour,
      'BUY',
      features.atrRegime,
      features.vwapBin,
      features.momentum6Bin,
    ].join('|');
    const result = logic.analyze(buildSellFailureContext({
      parameters: {
        entryMode: 'target_bucket_rules',
        targetBucketRules: [rule],
        targetRewardRisk: 1.25,
        targetSlAtrMultiplier: 1.2,
        minSlPoints: 35,
        maxSlPoints: 100,
        maxMinutesInTrade: 60,
        maxDailyLosses: 0,
        maxConsecutiveLosses: 0,
      },
    }));

    expect(result.signal).toBe('BUY');
    expect(result.metadata.model).toBe('TARGET_BUCKET_RULE');
    expect(result.metadata.targetBucketRule).toBe(rule);
    expect(result.entryCandleTime).toBe('2026-06-15T13:50:00Z');
    expect(result.metadata.entryCandleTime).toBe(result.entryCandleTime);
    expect(result.metadata.rewardRisk).toBeCloseTo(1.25, 3);
    expect(result.exitPlan.breakeven.enabled).toBe(false);
    expect(result.exitPlan.trailing.enabled).toBe(false);
    expect(result.exitPlan.timeExit.maxHoldMinutes).toBe(60);
  });

  test('live scope is blocked until validation promotes the candidate', () => {
    const logic = new Us30ProbabilityRangeScalperV1();
    const result = logic.analyze({ scope: 'live', symbol: 'US30' });

    expect(result.signal).toBe('NONE');
    expect(result.status).toBe('BLOCKED');
    expect(result.reasonCode).toBe('SYMBOLCUSTOM_LIVE_BLOCKED_PENDING_VALIDATION');
  });

  test('live scope can analyze only when the runtime safety gate allows it', () => {
    const logic = new Us30ProbabilityRangeScalperV1();
    const probeContext = buildSellFailureContext({
      parameters: {
        entryMode: 'target_bucket_rules',
        targetBucketRules: ['1|13|BUY|normal|vNear|m6flat'],
        maxDailyLosses: 0,
        maxConsecutiveLosses: 0,
      },
    });
    const probe = logic.analyze(probeContext);
    const features = probe.metadata.debug.targetFeatures;
    const rule = [
      features.dow,
      features.hour,
      'BUY',
      features.atrRegime,
      features.vwapBin,
      features.momentum6Bin,
    ].join('|');
    const result = logic.analyze({
      ...buildSellFailureContext({
        parameters: {
          entryMode: 'target_bucket_rules',
          targetBucketRules: [rule],
          maxDailyLosses: 0,
          maxConsecutiveLosses: 0,
        },
      }),
      scope: 'live',
      liveAnalysisAllowed: true,
    });

    expect(result.signal).toBe('BUY');
    expect(result.metadata.model).toBe('TARGET_BUCKET_RULE');
  });
});
