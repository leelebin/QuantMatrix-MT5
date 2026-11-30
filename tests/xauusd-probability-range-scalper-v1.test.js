const XauusdProbabilityRangeScalperV1 = require('../src/symbolCustom/logics/XauusdProbabilityRangeScalperV1');

function buildTrendCandles({
  start = '2026-01-05T00:00:00.000Z',
  count = 121,
  minutes = 5,
  startPrice = 2600,
  step = 0.35,
  spread = 10,
} = {}) {
  const startEpoch = Date.parse(start);
  return Array.from({ length: count }, (_, index) => {
    const open = startPrice + (index * step);
    const close = open + step;
    return {
      time: new Date(startEpoch + (index * minutes * 60 * 1000)).toISOString(),
      open,
      high: close + 0.3,
      low: open - 0.3,
      close,
      tickVolume: 1000 + index,
      spread,
    };
  });
}

function buildContext(logic, parameterPatch = {}) {
  const entry = buildTrendCandles();
  const higher = buildTrendCandles({
    start: '2026-01-04T19:00:00.000Z',
    count: 60,
    minutes: 15,
    startPrice: 2580,
    step: 0.6,
  });
  return {
    scope: 'backtest',
    symbol: 'XAUUSD',
    currentBar: entry.at(-1),
    candles: { setup: entry, entry, higher },
    todayTrades: [],
    todayClosedTrades: [],
    closedTrades: [],
    parameters: {
      ...logic.getDefaultParameters(),
      enabled: true,
      candidateEngine: 'native_interpretable',
      entryMode: 'interpretable_models',
      targetRewardRisk: 1.2,
      minAtrUsd: 0.1,
      spreadAtrMaxRatio: 1,
      ...parameterPatch,
    },
  };
}

describe('XAUUSD Probability Range Scalper V1', () => {
  test('defaults keep the independent strategy disabled and live blocked', () => {
    const logic = new XauusdProbabilityRangeScalperV1();
    const defaults = logic.getDefaultParameters();

    expect(logic.name).toBe('XAUUSD_PROBABILITY_RANGE_SCALPER_V1');
    expect(defaults).toEqual(expect.objectContaining({
      enabled: false,
      candidateEngine: 'liquidity_probability_v1',
      entryMode: 'target_bucket_rules',
      setupTimeframe: '5m',
      entryTimeframe: '5m',
      higherTimeframe: '15m',
      targetRewardRisk: 1,
      minSlUsd: 2.5,
      maxSlUsd: 2.5,
      maxMinutesInTrade: 240,
      targetBucketRules: expect.arrayContaining([
        '1|15|SELL|*|*|m6dn',
        '5|17|BUY|*|*|m6up',
      ]),
    }));
    expect(defaults.targetBucketRules).toHaveLength(39);

    const live = logic.analyze({ scope: 'live' });
    expect(live.signal).toBe('NONE');
    expect(live.reasonCode).toBe('SYMBOLCUSTOM_LIVE_BLOCKED_PENDING_VALIDATION');
  });

  test('interpretable mode emits a closed-bar BUY with fixed 1.2R management', () => {
    const logic = new XauusdProbabilityRangeScalperV1();
    const result = logic.analyze(buildContext(logic));

    expect(result.signal).toBe('BUY');
    expect(result.status).toBe('TRIGGERED');
    expect(result.repaintSafe).toBe(true);
    expect(result.metadata.closedBarSafe).toBe(true);
    expect(result.metadata.model).toBe('CONTINUATION');
    expect(result.metadata.targetBucketRule).toMatch(/^1\|10\|BUY\|/);
    expect(result.tpDistance / result.slDistance).toBeCloseTo(1.2, 8);
    expect(result.exitPlan.timeExit.maxHoldMinutes).toBe(240);
    expect(result.exitPlan.breakeven.enabled).toBe(false);
    expect(result.exitPlan.trailing.enabled).toBe(false);
  });

  test('target mode only permits an explicitly accepted state rule', () => {
    const logic = new XauusdProbabilityRangeScalperV1();
    const baseline = logic.analyze(buildContext(logic));
    const targetRule = baseline.metadata.targetBucketRule;

    const rejected = logic.analyze(buildContext(logic, {
      entryMode: 'target_bucket_rules',
      targetBucketRules: [],
    }));
    expect(rejected.signal).toBe('NONE');
    expect(rejected.reasonCode).toBe('TARGET_BUCKET_RULE_NOT_MATCHED');

    const accepted = logic.analyze(buildContext(logic, {
      entryMode: 'target_bucket_rules',
      targetBucketRules: [targetRule],
    }));
    expect(accepted.signal).toBe('BUY');
    expect(accepted.metadata.targetBucketRule).toBe(targetRule);
    expect(accepted.metadata.targetBucketRuleCount).toBe(1);
  });

  test('normalization removes invalid and duplicate target rules', () => {
    const logic = new XauusdProbabilityRangeScalperV1();
    const normalized = logic.normalizeParameters({
      targetBucketRules: [
        '1|10|BUY|normal|v.5:1.5|m6up',
        '1|10|buy|normal|v.5:1.5|m6up',
        'invalid',
      ],
    });

    expect(normalized.targetBucketRules).toEqual([
      '1|10|BUY|normal|v.5:1.5|m6up',
    ]);
  });

  test('parent target rules can wildcard state bins but retain weekday, hour, and side', () => {
    const logic = new XauusdProbabilityRangeScalperV1();
    const normalized = logic.normalizeParameters({
      targetBucketRules: ['1|7|buy|*|*|*'],
    });

    expect(normalized.targetBucketRules).toEqual([
      '1|7|BUY|*|*|*',
    ]);
    expect(XauusdProbabilityRangeScalperV1.findMatchingTargetRule(
      '1|7|BUY|normal|vNear|m6up',
      normalized.targetBucketRules
    )).toBe('1|7|BUY|*|*|*');
  });
});
