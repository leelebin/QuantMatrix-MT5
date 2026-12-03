const Nas100VwapMeanReversionV1 = require('../src/symbolCustom/logics/Nas100VwapMeanReversionV1');
const { getSymbolCustomLogic, isSymbolCustomRegistered } = require('../src/symbolCustom/registry');
const { DEFAULT_SYMBOL_CUSTOM_DRAFTS } = require('../src/config/defaultSymbolCustoms');

const {
  NAS100_VWAP_MEAN_REVERSION_V1,
  DEFAULTS,
} = Nas100VwapMeanReversionV1;

const FIVE_MINUTES = 5 * 60 * 1000;
const FIFTEEN_MINUTES = 15 * 60 * 1000;

function candle(timeMs, open, close, wick = 0.45, spread = 1) {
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

function rangeCandles({ count, startMs, intervalMs, base = 100, amplitude = 0.08, wick = 0.45 }) {
  return Array.from({ length: count }, (_, index) => {
    const open = base + Math.sin(index) * amplitude;
    const close = base + Math.sin(index + 1) * amplitude;
    return candle(startMs + index * intervalMs, open, close, wick);
  });
}

function trendCandles({ count, startMs, intervalMs, base = 100, step = 0.4, wick = 0.25 }) {
  let previous = base;
  return Array.from({ length: count }, (_, index) => {
    const open = previous;
    const close = open + step;
    previous = close;
    return candle(startMs + index * intervalMs, open, close, wick);
  });
}

function buildSellRejectionScenario({ setupTrend = false, currentHourUtc = 7 } = {}) {
  const startMs = Date.parse(`2026-07-02T00:00:00.000Z`);
  const currentIndex = currentHourUtc === 7 ? 89 : 149;
  const entry = rangeCandles({
    count: currentIndex + 1,
    startMs,
    intervalMs: FIVE_MINUTES,
    base: 100,
    amplitude: 0.06,
    wick: 0.45,
  });
  const currentMs = startMs + currentIndex * FIVE_MINUTES;
  entry[currentIndex - 1] = {
    time: new Date(currentMs - FIVE_MINUTES).toISOString(),
    open: 100.7,
    high: 101.95,
    low: 100.55,
    close: 101.8,
    volume: 100,
    tickVolume: 100,
    spread: 1,
  };
  entry[currentIndex] = {
    time: new Date(currentMs).toISOString(),
    open: 102,
    high: 102.7,
    low: 100.9,
    close: 101.5,
    volume: 100,
    tickVolume: 100,
    spread: 1,
  };

  const setupStartMs = currentMs - 79 * FIFTEEN_MINUTES;
  const setup = setupTrend
    ? trendCandles({
      count: 80,
      startMs: setupStartMs,
      intervalMs: FIFTEEN_MINUTES,
      base: 90,
      step: 0.35,
      wick: 0.2,
    })
    : rangeCandles({
      count: 80,
      startMs: setupStartMs,
      intervalMs: FIFTEEN_MINUTES,
      base: 100,
      amplitude: 0.08,
      wick: 0.4,
    });

  return {
    context: {
      scope: 'backtest',
      symbol: 'NAS100',
      candles: { entry, setup, higher: setup },
      currentBar: entry[entry.length - 1],
      currentIndex: entry.length - 1,
      parameters: {
        allowedUtcHours: [],
        useSpreadFilter: false,
      },
      closedTrades: [],
      todayTrades: [],
      todayClosedTrades: [],
      isNewsBlackout: false,
    },
  };
}

describe('NAS100 VWAP mean reversion SymbolCustom', () => {
  test('defaults encode an Asia-session VWAP mean-reversion thesis with live disabled at source draft', () => {
    const draft = DEFAULT_SYMBOL_CUSTOM_DRAFTS.find(
      (record) => record.symbolCustomName === NAS100_VWAP_MEAN_REVERSION_V1
    );

    expect(DEFAULTS).toEqual(expect.objectContaining({
      enabled: true,
      entryTimeframe: '5m',
      setupTimeframe: '15m',
      allowedUtcHours: [2, 3, 4],
      vwapAnchorUtcHour: 0,
      minDeviationAtr: 1.6,
      minRewardRisk: 0.85,
      requireFalseBreakoutOrWick: true,
      requireReversalCandle: true,
      rejectIfTrendUnavailable: true,
      maxDailyLosses: 1,
      minSignalScore: 88,
    }));
    expect(draft).toEqual(expect.objectContaining({
      symbol: 'NAS100',
      status: 'draft',
      paperEnabled: false,
      liveEnabled: false,
      allowLive: false,
      isPrimaryLive: false,
    }));
  });

  test('SELL triggers after an upper VWAP deviation, long upper wick, and closed M5 turn', () => {
    const logic = new Nas100VwapMeanReversionV1();
    const scenario = buildSellRejectionScenario();
    const result = logic.analyze(scenario.context);

    expect(result).toEqual(expect.objectContaining({
      signal: 'SELL',
      reasonCode: 'NAS100_VWAP_MEAN_REVERSION_SELL',
      symbolCustomName: NAS100_VWAP_MEAN_REVERSION_V1,
      moduleName: 'VWAP_EXTREME_REJECTION',
    }));
    expect(result.tp).toBeLessThan(scenario.context.currentBar.close);
    expect(result.sl).toBeGreaterThan(scenario.context.currentBar.close);
    expect(result.metadata).toEqual(expect.objectContaining({
      symbolCustomName: NAS100_VWAP_MEAN_REVERSION_V1,
      logicName: NAS100_VWAP_MEAN_REVERSION_V1,
      setupType: 'nas100_vwap_mean_reversion',
      module: 'NAS100_VWAP_MEAN_REVERSION',
      entryModule: 'VWAP_EXTREME_REJECTION',
      targetModel: 'VWAP_RETURN',
      repaintSafe: true,
      closedBarSafe: true,
    }));
    expect(result.metadata.deviationAtr).toBeGreaterThanOrEqual(1.6);
    expect(result.metadata.pattern.longWick).toBe(true);
    expect(result.metadata.trend.passed).toBe(true);
  });

  test('strong M15 one-way trend blocks the mean-reversion entry', () => {
    const logic = new Nas100VwapMeanReversionV1();
    const scenario = buildSellRejectionScenario({ setupTrend: true });
    const result = logic.analyze(scenario.context);

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'M15_TREND_TOO_STRONG_FOR_MEAN_REVERSION',
    }));
  });

  test('session filter keeps the strategy out of weak default hours', () => {
    const logic = new Nas100VwapMeanReversionV1();
    const scenario = buildSellRejectionScenario({ currentHourUtc: 7 });
    delete scenario.context.parameters.allowedUtcHours;
    const result = logic.analyze(scenario.context);

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'SESSION_FILTERED',
    }));
  });

  test('registry exposes the VWAP strategy independently from trend-continuation logic', () => {
    const logic = getSymbolCustomLogic(NAS100_VWAP_MEAN_REVERSION_V1);

    expect(logic).toBeInstanceOf(Nas100VwapMeanReversionV1);
    expect(isSymbolCustomRegistered(NAS100_VWAP_MEAN_REVERSION_V1)).toBe(true);
  });
});
