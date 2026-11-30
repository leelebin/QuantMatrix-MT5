const Nas100TrendPullbackContinuationV1 = require('../src/symbolCustom/logics/Nas100TrendPullbackContinuationV1');
const Nas100IndexOpeningRangeMomentumV3 = require('../src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV3');
const Nas100IndexOpeningRangeMomentumV4 = require('../src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV4');
const { getSymbolCustomLogic, isSymbolCustomRegistered } = require('../src/symbolCustom/registry');
const { DEFAULT_SYMBOL_CUSTOM_DRAFTS } = require('../src/config/defaultSymbolCustoms');

const {
  NAS100_TREND_PULLBACK_CONTINUATION_V1,
  DEFAULTS,
  _internals,
} = Nas100TrendPullbackContinuationV1;
const {
  NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3,
  PULLBACK_REWORK_DEFAULTS,
} = Nas100IndexOpeningRangeMomentumV3;
const {
  NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
  MULTI_MODULE_PULLBACK_DEFAULTS,
} = Nas100IndexOpeningRangeMomentumV4;

const FIVE_MINUTES = 5 * 60 * 1000;
const FIFTEEN_MINUTES = 15 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;

function candle(timeMs, open, close, wick = 1, spread = 10) {
  return {
    time: new Date(timeMs).toISOString(),
    open,
    high: Math.max(open, close) + wick,
    low: Math.min(open, close) - wick,
    close,
    volume: 100,
    tickVolume: 100,
    spread,
  };
}

function trendCandles({ count, endMs, intervalMs, base, step, wick }) {
  const result = [];
  const startMs = endMs - (count - 1) * intervalMs;
  let previousClose = base;
  for (let index = 0; index < count; index += 1) {
    const open = previousClose;
    const close = open + step;
    result.push(candle(startMs + index * intervalMs, open, close, wick));
    previousClose = close;
  }
  return result;
}

function patternedBar(timeMs, level, sign, values) {
  const [openDelta, closeDelta, firstExtreme, secondExtreme] = values;
  const open = level + sign * openDelta;
  const close = level + sign * closeDelta;
  const extraA = level + sign * firstExtreme;
  const extraB = level + sign * secondExtreme;
  return {
    time: new Date(timeMs).toISOString(),
    open,
    high: Math.max(open, close, extraA, extraB),
    low: Math.min(open, close, extraA, extraB),
    close,
    volume: 100,
    tickVolume: 100,
    spread: 10,
  };
}

function buildScenario(direction = 'BUY') {
  const sign = direction === 'BUY' ? 1 : -1;
  const currentMs = Date.parse('2026-06-22T14:00:00.000Z');
  const parameters = _internals.normalizeParameters({
    useSpreadFilter: false,
    blockCashOpenChaos: false,
    requireOpeningRangeHold: false,
  });
  const setup = trendCandles({
    count: 125,
    endMs: currentMs - FIFTEEN_MINUTES,
    intervalMs: FIFTEEN_MINUTES,
    base: 18000,
    step: sign * 5,
    wick: 2,
  });
  const higher = trendCandles({
    count: 100,
    endMs: currentMs - ONE_HOUR,
    intervalMs: ONE_HOUR,
    base: 17000,
    step: sign * 20,
    wick: 8,
  });
  const trend = _internals.buildTrendRegime(setup, higher, parameters);
  const breakout = _internals.findBreakout(
    setup,
    direction,
    parameters,
    trend.setupAtr,
    currentMs + FIVE_MINUTES
  );
  if (!breakout) throw new Error('Synthetic scenario failed to create a prior breakout');

  const entryCount = 181;
  const tailStart = entryCount - 7;
  const entryStartMs = currentMs - (entryCount - 1) * FIVE_MINUTES;
  const entryStep = sign * 0.4;
  const base = breakout.level + sign * 1.1 - tailStart * entryStep;
  const entry = trendCandles({
    count: entryCount,
    endMs: currentMs,
    intervalMs: FIVE_MINUTES,
    base,
    step: entryStep,
    wick: 0.8,
  });
  const pattern = [
    [1.0, 1.5, 1.8, 0.8],
    [1.5, 1.8, 2.0, 1.2],
    [1.8, 1.2, 1.9, 0.5],
    [1.2, 0.8, 1.3, 0.2],
    [0.8, 0.6, 1.0, 0.1],
    [0.6, 0.7, 0.9, 0.2],
    [0.75, 1.8, 2.0, 0.3],
  ];
  for (let offset = 0; offset < pattern.length; offset += 1) {
    const index = tailStart + offset;
    entry[index] = patternedBar(
      entryStartMs + index * FIVE_MINUTES,
      breakout.level,
      sign,
      pattern[offset]
    );
  }

  return {
    currentMs,
    parameters,
    setup,
    higher,
    entry,
    breakout,
    context: {
      scope: 'backtest',
      symbol: 'NAS100',
      candles: { setup, entry, higher },
      currentBar: entry[entry.length - 1],
      currentIndex: entry.length - 1,
      parameters: {
        useSpreadFilter: false,
        blockCashOpenChaos: false,
        requireOpeningRangeHold: false,
      },
      closedTrades: [],
      todayTrades: [],
      todayClosedTrades: [],
      isNewsBlackout: false,
    },
  };
}

describe('NAS100 trend pullback continuation SymbolCustom', () => {
  test('defaults encode the guarded trend-continuation thesis without an optimized hour whitelist', () => {
    expect(DEFAULTS).toEqual(expect.objectContaining({
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '1h',
      confirmOutsideBars: 2,
      enableSecondaryTrendPullback: false,
      secondaryTrendHoldBars: 4,
      secondaryMinPullbackBars: 2,
      useTurnVolumeCap: true,
      turnVolumeLookbackBars: 20,
      maxTurnRelativeVolume: 1,
      rejectIfTurnVolumeUnavailable: false,
      blockNewsWindow: true,
      blockCashOpenChaos: true,
      requireOpeningRangeHold: true,
      maxConsecutiveLosses: 2,
      allowedUtcHours: [],
      minEntryExtensionAtr: 0.85,
      minHigherTrendSeparationAtr: 0.8,
      partialAtAtr: 1.3,
      partialCloseFraction: 0.4,
      breakevenTriggerAtr: 1.6,
      trailingStartAtr: 2.2,
    }));
    expect(DEFAULTS.trailingStartAtr).toBeGreaterThan(DEFAULTS.breakevenTriggerAtr);
  });

  test('New York cash-open clock remains 09:30 across US daylight-saving changes', () => {
    const summer = _internals.getNewYorkTimeParts(Date.parse('2026-06-22T13:30:00.000Z'));
    const winter = _internals.getNewYorkTimeParts(Date.parse('2026-01-22T14:30:00.000Z'));

    expect(summer).toEqual(expect.objectContaining({ dateKey: '2026-06-22', minuteOfDay: 570 }));
    expect(winter).toEqual(expect.objectContaining({ dateKey: '2026-01-22', minuteOfDay: 570 }));
  });

  test('cash-open chaos window is explicitly blocked before the 15-minute range closes', () => {
    const parameters = _internals.normalizeParameters({ useSpreadFilter: false });
    const current = candle(Date.parse('2026-06-22T13:35:00.000Z'), 100, 100.5, 0.5);
    const guard = _internals.buildOpeningSessionGuard(
      [current],
      current,
      'BUY',
      parameters,
      2,
      Date.parse('2026-06-22T13:40:00.000Z')
    );

    expect(guard).toEqual(expect.objectContaining({
      passed: false,
      applicable: true,
      reasonCode: 'CASH_OPEN_CHAOS_WINDOW',
    }));
  });

  test.each(['BUY', 'SELL'])('%s opening breakout ignores the first close and requires two closed bars outside the range', (direction) => {
    const parameters = _internals.normalizeParameters({ useSpreadFilter: false });
    const openingRange = [
      candle(Date.parse('2026-06-22T13:30:00.000Z'), 100, 100, 2),
      candle(Date.parse('2026-06-22T13:35:00.000Z'), 100, 100.5, 1),
      candle(Date.parse('2026-06-22T13:40:00.000Z'), 100.5, 100, 1),
    ];
    const firstBreakout = direction === 'BUY'
      ? candle(Date.parse('2026-06-22T13:45:00.000Z'), 102.2, 102.4, 0.1)
      : candle(Date.parse('2026-06-22T13:45:00.000Z'), 97.8, 97.6, 0.1);
    const secondBreakout = direction === 'BUY'
      ? candle(Date.parse('2026-06-22T13:50:00.000Z'), 102.3, 102.5, 0.1)
      : candle(Date.parse('2026-06-22T13:50:00.000Z'), 97.7, 97.5, 0.1);
    const current = direction === 'BUY'
      ? candle(Date.parse('2026-06-22T13:55:00.000Z'), 102.1, 102.2, 0.2)
      : candle(Date.parse('2026-06-22T13:55:00.000Z'), 97.9, 97.8, 0.2);
    const firstOnly = _internals.buildOpeningSessionGuard(
      [...openingRange, firstBreakout, current],
      current,
      direction,
      parameters,
      2,
      Date.parse('2026-06-22T14:00:00.000Z')
    );
    const confirmed = _internals.buildOpeningSessionGuard(
      [...openingRange, firstBreakout, secondBreakout, current],
      current,
      direction,
      parameters,
      2,
      Date.parse('2026-06-22T14:00:00.000Z')
    );

    expect(firstOnly).toEqual(expect.objectContaining({
      passed: false,
      reasonCode: 'WAITING_FOR_OPENING_RANGE_HOLD',
    }));
    expect(confirmed).toEqual(expect.objectContaining({
      passed: true,
      applicable: true,
      openingRangeHigh: 102,
      openingRangeLow: 98,
      openingRangeBars: 3,
      closedBarSafe: true,
    }));
  });

  test.each(['BUY', 'SELL'])('%s requires aligned clear setup and higher-timeframe direction', (direction) => {
    const scenario = buildScenario(direction);
    const trend = _internals.buildTrendRegime(scenario.setup, scenario.higher, scenario.parameters);
    const oppositeHigher = trendCandles({
      count: 100,
      endMs: scenario.currentMs - ONE_HOUR,
      intervalMs: ONE_HOUR,
      base: direction === 'BUY' ? 20000 : 16000,
      step: direction === 'BUY' ? -20 : 20,
      wick: 8,
    });
    const unclear = _internals.buildTrendRegime(scenario.setup, oppositeHigher, scenario.parameters);

    expect(trend.direction).toBe(direction);
    expect(unclear).toEqual(expect.objectContaining({
      direction: null,
      reasonCode: 'DIRECTION_NOT_CLEAR',
    }));
  });

  test('does not trade the first breakout or a breakout too recent to contain confirmation and pullback', () => {
    const parameters = _internals.normalizeParameters({
      structureLookbackBars: 6,
      breakoutSearchBars: 3,
      minBreakoutBodyAtr: 0,
      maxBreakoutBodyAtr: 3,
    });
    const currentMs = Date.parse('2026-06-22T14:00:00.000Z');
    const setup = trendCandles({
      count: 12,
      endMs: currentMs - FIFTEEN_MINUTES,
      intervalMs: FIFTEEN_MINUTES,
      base: 18000,
      step: 0,
      wick: 1,
    });
    setup[setup.length - 1] = patternedBar(
      currentMs - FIFTEEN_MINUTES,
      18000,
      1,
      [0, 12, 13, -1]
    );

    expect(_internals.findBreakout(setup, 'BUY', parameters, 7, currentMs + FIVE_MINUTES)).toBeNull();
  });

  test.each(['BUY', 'SELL'])('%s waits for two closes outside, then a held pullback and turn', (direction) => {
    const scenario = buildScenario(direction);
    const sign = direction === 'BUY' ? 1 : -1;
    const atr = 2;
    const entries = scenario.entry.slice(-7);
    const confirmationOneBar = _internals.findConfirmation(
      entries.slice(0, 1),
      scenario.breakout,
      scenario.currentMs,
      scenario.parameters,
      atr
    );
    const confirmation = _internals.findConfirmation(
      entries,
      scenario.breakout,
      scenario.currentMs,
      scenario.parameters,
      atr
    );
    const pullback = _internals.analyzePullback(
      entries,
      entries[entries.length - 1],
      scenario.breakout,
      confirmation,
      direction,
      scenario.parameters,
      atr
    );

    expect(confirmationOneBar).toBeNull();
    expect(confirmation).not.toBeNull();
    expect(pullback).toEqual(expect.objectContaining({ passed: true, touched: true, held: true, turns: true }));
    expect(Math.sign(pullback.extreme - scenario.breakout.level)).toBe(sign);
  });

  test.each(['BUY', 'SELL'])('%s secondary module requires an established trend, two-bar pullback, and renewed direction', (direction) => {
    const sign = direction === 'BUY' ? 1 : -1;
    const startMs = Date.parse('2026-06-22T12:45:00.000Z');
    const values = direction === 'BUY'
      ? [
        [101.5, 102], [102, 102.5], [102.5, 103], [103, 103.5],
        [103.5, 102.7], [102.7, 102], [102, 103.6],
      ]
      : [
        [98.5, 98], [98, 97.5], [97.5, 97], [97, 96.5],
        [96.5, 97.3], [97.3, 98], [98, 96.4],
      ];
    const entries = values.map(([open, close], index) => candle(
      startMs + index * FIVE_MINUTES,
      open,
      close,
      index === values.length - 1 ? 0.1 : 0.2
    ));
    const current = entries[entries.length - 1];
    const parameters = _internals.normalizeParameters({ useSpreadFilter: false });
    const result = _internals.analyzeSecondaryTrendPullback(
      entries,
      current,
      direction,
      parameters,
      2,
      { setupFast: direction === 'BUY' ? 100.8 : 99.2 },
      direction === 'BUY' ? 102.2 : 97.8
    );

    expect(result).toEqual(expect.objectContaining({
      passed: true,
      module: 'ESTABLISHED_TREND_PULLBACK',
      meaningfulPullback: true,
      held: true,
      reachedEntryEma: true,
      counterTrendBars: 2,
      turns: true,
    }));
    expect(result.impulseAtr).toBeCloseTo(1, 8);
    expect(result.extensionAtr).toBeCloseTo(0.9, 8);
    expect(Math.sign(result.extreme - result.holdLevel)).toBe(sign);
  });

  test('analyze falls back to the established-trend pullback when no qualifying recent breakout exists', () => {
    const logic = new Nas100TrendPullbackContinuationV1();
    const scenario = buildScenario('BUY');
    const result = logic.analyze({
      ...scenario.context,
      parameters: {
        ...scenario.context.parameters,
        minBreakoutBodyAtr: 2,
        enableSecondaryTrendPullback: true,
        secondaryTrendHoldBars: 2,
        secondaryMinImpulseAtr: 0.1,
        secondaryMaxEntryEmaDistanceAtr: 1.5,
      },
    });

    expect(result).toEqual(expect.objectContaining({
      signal: 'BUY',
      reasonCode: 'NAS100_ESTABLISHED_TREND_PULLBACK_BUY',
    }));
    expect(result.metadata).toEqual(expect.objectContaining({
      entryModule: 'ESTABLISHED_TREND_PULLBACK',
      pattern: 'BULL_ESTABLISHED_TREND_PULLBACK',
    }));
  });

  test.each(['BUY', 'SELL'])('%s emits a signal with stop beyond pullback structure and delayed management plan', (direction) => {
    const logic = new Nas100TrendPullbackContinuationV1();
    const scenario = buildScenario(direction);
    const result = logic.analyze(scenario.context);

    expect(result.signal).toBe(direction);
    expect(result.metadata).toEqual(expect.objectContaining({
      module: 'NAS100_TREND_PULLBACK_CONTINUATION',
      closedBarSafe: true,
      repaintSafe: true,
      entrySwing: result.entrySwing,
    }));
    if (direction === 'BUY') {
      expect(result.stopLoss).toBeLessThan(result.entrySwing);
      expect(result.takeProfit).toBeGreaterThan(scenario.context.currentBar.close);
    } else {
      expect(result.stopLoss).toBeGreaterThan(result.entrySwing);
      expect(result.takeProfit).toBeLessThan(scenario.context.currentBar.close);
    }
    expect(result.effectiveExitPlan.partials[0]).toEqual(expect.objectContaining({
      atProfitAtr: 1.3,
      closeFraction: 0.4,
    }));
    expect(result.effectiveExitPlan.breakeven.triggerAtrMultiple).toBe(1.6);
    expect(result.effectiveExitPlan.trailing.startAtrMultiple).toBe(2.2);
  });

  test('turn volume at the rolling average passes while a high-volume chase is filtered', () => {
    const parameters = _internals.normalizeParameters({ useSpreadFilter: false });
    const startMs = Date.parse('2026-06-22T10:00:00.000Z');
    const history = Array.from({ length: 20 }, (_, index) => candle(
      startMs + index * FIVE_MINUTES,
      100 + index * 0.1,
      100.1 + index * 0.1,
      0.1
    ));
    const normal = candle(startMs + 20 * FIVE_MINUTES, 102, 102.5, 0.1);
    const highVolume = { ...normal, volume: 200, tickVolume: 200 };
    const normalResult = _internals.resolveTurnVolume([...history, normal], normal, parameters);
    const highResult = _internals.resolveTurnVolume([...history, highVolume], highVolume, parameters);

    expect(normalResult).toEqual(expect.objectContaining({
      passed: true,
      source: 'candle_volume',
      relativeVolume: 1,
      maxTurnRelativeVolume: 1,
    }));
    expect(highResult).toEqual(expect.objectContaining({
      passed: false,
      reasonCode: 'TURN_VOLUME_TOO_HIGH',
      relativeVolume: 2,
    }));
  });

  test('strong turn candle is filtered instead of chased', () => {
    const scenario = buildScenario('BUY');
    const entries = scenario.entry.slice(-7);
    const current = { ...entries[entries.length - 1] };
    current.close = current.open + 4;
    current.high = current.close + 0.2;
    const confirmation = _internals.findConfirmation(
      entries,
      scenario.breakout,
      scenario.currentMs,
      scenario.parameters,
      2
    );
    const result = _internals.analyzePullback(
      [...entries.slice(0, -1), current],
      current,
      scenario.breakout,
      confirmation,
      'BUY',
      scenario.parameters,
      2
    );

    expect(result).toEqual(expect.objectContaining({
      passed: false,
      reasonCode: 'TURN_CANDLE_SIZE_FILTERED',
    }));
  });

  test('absence of a previous exit does not become a false zero-bar cooldown', () => {
    const parameters = _internals.normalizeParameters({ cooldownBarsAfterAnyExit: 6 });
    const result = _internals.checkRiskGuards({
      closedTrades: [],
      barsSinceLastExit: null,
      todayTrades: [],
      todayClosedTrades: [],
    }, parameters);

    expect(result.blocked).toBe(false);
  });

  test('two consecutive losses activate the configured cooldown', () => {
    const parameters = _internals.normalizeParameters({ maxConsecutiveLosses: 2, lossStreakCooldownBars: 48 });
    const blocked = _internals.checkRiskGuards({
      closedTrades: [{ pnl: -10 }, { pnl: -5 }],
      barsSinceLastExit: 10,
      todayTrades: [],
      todayClosedTrades: [],
    }, parameters);
    const released = _internals.checkRiskGuards({
      closedTrades: [{ pnl: -10 }, { pnl: -5 }],
      barsSinceLastExit: 48,
      todayTrades: [],
      todayClosedTrades: [],
    }, parameters);

    expect(blocked).toEqual(expect.objectContaining({ blocked: true, reasonCode: 'TWO_LOSS_COOLDOWN' }));
    expect(released.blocked).toBe(false);
  });

  test('major-news blackout blocks an otherwise valid signal', () => {
    const logic = new Nas100TrendPullbackContinuationV1();
    const scenario = buildScenario('BUY');
    const result = logic.analyze({ ...scenario.context, isNewsBlackout: true });

    expect(result).toEqual(expect.objectContaining({ signal: 'NONE', reasonCode: 'NEWS_BLACKOUT' }));
  });

  test('open position exits when original higher/setup direction flips', () => {
    const logic = new Nas100TrendPullbackContinuationV1();
    const scenario = buildScenario('SELL');
    const result = logic.analyze({
      ...scenario.context,
      openPosition: { side: 'BUY', entryIndex: scenario.entry.length - 5 },
    });

    expect(result).toEqual(expect.objectContaining({
      signal: 'CLOSE',
      reasonCode: 'NAS100_ORIGINAL_DIRECTION_BROKEN',
    }));
  });

  test('runtime evaluation uses the last closed entry bar and excludes the forming bar', () => {
    const scenario = buildScenario('BUY');
    const evaluation = _internals.selectEvaluation({
      candles: { entry: scenario.entry },
    }, scenario.parameters);

    expect(evaluation.currentBar).toBe(scenario.entry[scenario.entry.length - 2]);
    expect(evaluation.entryCandles).not.toContain(scenario.entry[scenario.entry.length - 1]);
  });

  test('registry and source draft expose the strategy with live disabled', () => {
    const logic = getSymbolCustomLogic(NAS100_TREND_PULLBACK_CONTINUATION_V1);
    const draft = DEFAULT_SYMBOL_CUSTOM_DRAFTS.find(
      (record) => record.symbolCustomName === NAS100_TREND_PULLBACK_CONTINUATION_V1
    );

    expect(logic).toBeInstanceOf(Nas100TrendPullbackContinuationV1);
    expect(isSymbolCustomRegistered(NAS100_TREND_PULLBACK_CONTINUATION_V1)).toBe(true);
    expect(draft).toEqual(expect.objectContaining({
      symbol: 'NAS100',
      status: 'draft',
      paperEnabled: false,
      liveEnabled: false,
      allowLive: false,
      isPrimaryLive: false,
    }));
  });

  test('V3 defaults encode the V2-derived pullback rework instead of direct breakout chasing', () => {
    const logic = new Nas100IndexOpeningRangeMomentumV3();
    const defaults = logic.getDefaultParameters();

    expect(PULLBACK_REWORK_DEFAULTS).toEqual(expect.objectContaining({
      enabled: true,
      allowedUtcHours: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 21, 22, 23],
      confirmOutsideBars: 2,
      enableSecondaryTrendPullback: false,
      cooldownBarsAfterAnyExit: 6,
      cooldownBarsAfterSL: 24,
      spreadAtrMaxRatio: 0.3,
    }));
    expect(defaults).toEqual(expect.objectContaining({
      logicId: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3,
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '1h',
      minPullbackDepthAtr: 0.25,
      maxPullbackDepthAtr: 1.6,
      minEntryExtensionAtr: 0.85,
      maxEntryExtensionAtr: 1.1,
    }));
    expect(logic.name).toBe(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3);
  });

  test('V3 waits through the breakout and enters only after a closed M5 pullback turn', () => {
    const logic = new Nas100IndexOpeningRangeMomentumV3();
    const scenario = buildScenario('BUY');
    const earlyEntry = scenario.entry.slice(0, -4);
    const sharedParameters = {
      ...scenario.context.parameters,
      allowedUtcHours: [],
      useSpreadFilter: false,
      blockNewsWindow: false,
    };
    const earlyResult = logic.analyze({
      ...scenario.context,
      candles: {
        ...scenario.context.candles,
        entry: earlyEntry,
      },
      currentBar: earlyEntry[earlyEntry.length - 1],
      currentIndex: earlyEntry.length - 1,
      parameters: sharedParameters,
    });
    const pullbackResult = logic.analyze({
      ...scenario.context,
      parameters: sharedParameters,
    });

    expect(earlyResult.signal).toBe('NONE');
    expect(earlyResult.metadata).toEqual(expect.objectContaining({
      requiresPullbackBeforeEntry: true,
      entryModel: 'CONFIRMED_BREAKOUT_PULLBACK_RECLAIM',
    }));
    expect(pullbackResult).toEqual(expect.objectContaining({
      signal: 'BUY',
      reasonCode: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_PULLBACK_BUY',
      symbolCustomName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3,
    }));
    expect(pullbackResult.metadata).toEqual(expect.objectContaining({
      symbolCustomName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3,
      logicName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3,
      setupType: 'nas100_index_opening_range_momentum_v3_pullback',
      module: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_PULLBACK',
      requiresPullbackBeforeEntry: true,
      entryModule: 'BREAKOUT_PULLBACK',
    }));
  });

  test('registry and source draft expose V3 as paper testing with live disabled', () => {
    const logic = getSymbolCustomLogic(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3);
    const draft = DEFAULT_SYMBOL_CUSTOM_DRAFTS.find(
      (record) => record.symbolCustomName === NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3
    );

    expect(logic).toBeInstanceOf(Nas100IndexOpeningRangeMomentumV3);
    expect(isSymbolCustomRegistered(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3)).toBe(true);
    expect(draft).toEqual(expect.objectContaining({
      symbol: 'NAS100',
      status: 'paper_testing',
      paperEnabled: true,
      liveEnabled: false,
      allowLive: false,
      isPrimaryLive: false,
    }));
  });

  test('V4 defaults add the secondary pullback module while excluding weak late UTC windows', () => {
    const logic = new Nas100IndexOpeningRangeMomentumV4();
    const defaults = logic.getDefaultParameters();

    expect(MULTI_MODULE_PULLBACK_DEFAULTS).toEqual(expect.objectContaining({
      enabled: true,
      allowedUtcHours: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23],
      confirmOutsideBars: 2,
      enableSecondaryTrendPullback: true,
      cooldownBarsAfterAnyExit: 6,
      cooldownBarsAfterSL: 24,
      spreadAtrMaxRatio: 0.3,
    }));
    expect(defaults).toEqual(expect.objectContaining({
      logicId: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '1h',
      minPullbackDepthAtr: 0.25,
      maxPullbackDepthAtr: 1.6,
      minEntryExtensionAtr: 0.85,
      maxEntryExtensionAtr: 1.1,
    }));
    expect(defaults.allowedUtcHours).not.toContain(19);
    expect(defaults.allowedUtcHours).not.toContain(20);
    expect(logic.name).toBe(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4);
  });

  test('V4 can enter through the established-trend secondary pullback module', () => {
    const logic = new Nas100IndexOpeningRangeMomentumV4();
    const scenario = buildScenario('BUY');
    const result = logic.analyze({
      ...scenario.context,
      parameters: {
        ...scenario.context.parameters,
        allowedUtcHours: [],
        useSpreadFilter: false,
        blockNewsWindow: false,
        minBreakoutBodyAtr: 2,
        enableSecondaryTrendPullback: true,
        secondaryTrendHoldBars: 2,
        secondaryMinImpulseAtr: 0.1,
        secondaryMaxEntryEmaDistanceAtr: 1.5,
      },
    });

    expect(result).toEqual(expect.objectContaining({
      signal: 'BUY',
      reasonCode: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_SECONDARY_PULLBACK_BUY',
      symbolCustomName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
      moduleName: 'ESTABLISHED_TREND_PULLBACK',
    }));
    expect(result.metadata).toEqual(expect.objectContaining({
      symbolCustomName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
      logicName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
      setupType: 'nas100_index_opening_range_momentum_v4_multi_module_pullback',
      module: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_MULTI_MODULE',
      entryModule: 'ESTABLISHED_TREND_PULLBACK',
      entryModel: 'BREAKOUT_OR_ESTABLISHED_TREND_PULLBACK',
      requiresPullbackBeforeEntry: true,
    }));
  });

  test('engine preserves the strategy exit plan and ATR snapshot for paper/live management', () => {
    jest.isolateModules(() => {
      jest.doMock('../src/models/SymbolCustom', () => ({ findAll: jest.fn(async () => []) }));
      const { buildSymbolCustomSignal } = require('../src/services/symbolCustomEngine');
      const plan = _internals.buildExitPlan(DEFAULTS);
      const signal = buildSymbolCustomSignal({
        _id: 'nas-trend-test',
        symbol: 'NAS100',
        symbolCustomName: NAS100_TREND_PULLBACK_CONTINUATION_V1,
        logicName: NAS100_TREND_PULLBACK_CONTINUATION_V1,
        parameters: {},
        timeframes: {
          setupTimeframe: '15m',
          entryTimeframe: '5m',
          higherTimeframe: '1h',
        },
      }, {
        signal: 'BUY',
        sl: 19900,
        tp: 20200,
        effectiveExitPlan: plan,
        metadata: { atr: 42 },
      }, { scope: 'paper', logicName: NAS100_TREND_PULLBACK_CONTINUATION_V1 });

      expect(signal.effectiveExitPlan).toEqual(plan);
      expect(signal.exitPlan).toEqual(plan);
      expect(signal.indicatorsSnapshot).toEqual({ atr: 42 });
    });
  });
});
