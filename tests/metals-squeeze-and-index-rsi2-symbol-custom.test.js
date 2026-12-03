const MetalsSqueezeBreakoutV1 = require('../src/symbolCustom/logics/MetalsSqueezeBreakoutV1');
const IndexRsi2PullbackV1 = require('../src/symbolCustom/logics/IndexRsi2PullbackV1');
const breakevenService = require('../src/services/breakevenService');
const { getSymbolCustomLogic } = require('../src/symbolCustom/registry');

function bar(i, o, h, l, c, stepMs = 3600000) {
  return { time: new Date(Date.UTC(2026, 0, 5) + i * stepMs).toISOString(), open: o, high: h, low: l, close: c };
}

function squeezeThenBreakout(direction = 1) {
  const candles = [];
  // rising trend so EMA200 sits below price, then a long tight range, then a breakout
  for (let i = 0; i < 260; i += 1) {
    const base = 2000 + i * 0.5;
    candles.push(bar(i, base, base + 3, base - 3, base + 0.2));
  }
  const level = candles[candles.length - 1].close;
  for (let i = 260; i < 300; i += 1) {
    const wiggle = (i % 2 === 0 ? 0.3 : -0.3);
    candles.push(bar(i, level, level + 0.6, level - 0.6, level + wiggle));
  }
  const last = level + direction * 6;
  candles.push(bar(300, level, Math.max(level, last) + 0.5, Math.min(level, last) - 0.5, last));
  return candles;
}

describe('METALS_SQUEEZE_BREAKOUT_V1', () => {
  const logic = new MetalsSqueezeBreakoutV1();

  test('is registered', () => {
    expect(getSymbolCustomLogic('METALS_SQUEEZE_BREAKOUT_V1')).toBeInstanceOf(MetalsSqueezeBreakoutV1);
  });

  test('buys a squeeze breakout in the EMA direction with chandelier exit plan', () => {
    const result = logic.analyze({ symbol: 'XAUUSD', parameters: {}, candles: { entry: squeezeThenBreakout(1) } });
    expect(result.signal).toBe('BUY');
    expect(result.sl).toBeLessThan(result.entry);
    expect(result.tp).toBeGreaterThan(result.entry);
    expect(result.indicatorsSnapshot.atr).toBeGreaterThan(0);
    expect(result.entryCandleTime).toBeTruthy();
    const plan = breakevenService.normalizeExitPlan(result.exitPlan);
    expect(plan.trailing).toMatchObject({ enabled: true, mode: 'chandelier', distanceAtrMultiple: 3.5 });
    expect(plan.breakeven.enabled).toBe(false);
    expect(plan.timeExit.maxHoldMinutes).toBe(200 * 60);
  });

  test('filters a breakdown against the EMA trend', () => {
    const result = logic.analyze({ symbol: 'XAUUSD', parameters: {}, candles: { entry: squeezeThenBreakout(-1) } });
    expect(result.signal).toBe('NONE');
    expect(result.reasonCode).toBe('TREND_FILTERED');
  });

  test('does not signal while a position is open or on unsupported symbols', () => {
    const candles = squeezeThenBreakout(1);
    expect(logic.analyze({ symbol: 'XAUUSD', candles: { entry: candles }, openPosition: { type: 'BUY' } }).signal).toBe('NONE');
    expect(logic.analyze({ symbol: 'XTIUSD', candles: { entry: candles } }).reasonCode).toBe('SYMBOL_NOT_SUPPORTED');
  });
});

describe('INDEX_RSI2_PULLBACK_V1', () => {
  const logic = new IndexRsi2PullbackV1();
  const day = 86400000;

  function uptrendWithDip() {
    const candles = [];
    for (let i = 0; i < 260; i += 1) {
      const c = 40000 + i * 20;
      candles.push(bar(i, c - 5, c + 60, c - 60, c, day));
    }
    let c = candles[candles.length - 1].close;
    for (let i = 260; i < 263; i += 1) {
      c -= 150;
      candles.push(bar(i, c + 150, c + 160, c - 20, c, day));
    }
    return candles;
  }

  test('is registered', () => {
    expect(getSymbolCustomLogic('INDEX_RSI2_PULLBACK_V1')).toBeInstanceOf(IndexRsi2PullbackV1);
  });

  test('buys an oversold dip above SMA200 with a time exit and no trailing', () => {
    const result = logic.analyze({ symbol: 'US30', parameters: {}, candles: { entry: uptrendWithDip() } });
    expect(result.signal).toBe('BUY');
    expect(result.metadata.rsi).toBeLessThan(20);
    const plan = breakevenService.normalizeExitPlan(result.exitPlan);
    expect(plan.trailing.enabled).toBe(false);
    expect(plan.timeExit.maxHoldMinutes).toBe(21 * 24 * 60);
  });

  test('closes an open position once the close is above SMA10', () => {
    const candles = uptrendWithDip().slice(0, 260);
    const result = logic.analyze({ symbol: 'NAS100', candles: { entry: candles }, openPosition: { type: 'BUY' } });
    expect(result.signal).toBe('CLOSE');
    expect(result.exitReason).toBe('EXIT_SMA_CROSS');
  });

  test('holds an open position while the close is below SMA10', () => {
    const result = logic.analyze({ symbol: 'SPX500', candles: { entry: uptrendWithDip() }, openPosition: { type: 'BUY' } });
    expect(result.signal).toBe('NONE');
    expect(result.reasonCode).toBe('OPEN_POSITION_MANAGED');
  });

  test('never signals without an uptrend', () => {
    const candles = uptrendWithDip().map((c, i) => ({ ...c, close: 60000 - i * 20, open: 60000 - i * 20, high: 60000 - i * 20 + 50, low: 60000 - i * 20 - 50 }));
    expect(logic.analyze({ symbol: 'US30', candles: { entry: candles } }).signal).toBe('NONE');
  });
});

describe('paper runtime position-aware logics', () => {
  const runtime = require('../src/services/symbolCustomPaperRuntimeService');

  function fakeDb(rows) {
    return { find: jest.fn(async () => rows) };
  }

  test('CLOSE closes the matching open paper position', async () => {
    const paperTradingService = { closePosition: jest.fn(async () => ({ success: true })), submitSymbolCustomSignal: jest.fn() };
    const result = await runtime.handleSymbolCustomPaperSignal({
      signal: 'CLOSE', symbol: 'US30', symbolCustomName: 'US30_INDEX_RSI2_PULLBACK', logicName: 'INDEX_RSI2_PULLBACK_V1', exitReason: 'EXIT_SMA_CROSS',
    }, { paperTradingService, paperPositionsDb: fakeDb([{ _id: 'p1', symbol: 'US30', status: 'OPEN', strategy: 'US30_INDEX_RSI2_PULLBACK' }]) });
    expect(paperTradingService.closePosition).toHaveBeenCalledWith('p1', 'EXIT_SMA_CROSS');
    expect(result.action).toBe('paper_closed');
  });

  test('CLOSE without an open position is ignored', async () => {
    const paperTradingService = { closePosition: jest.fn(), submitSymbolCustomSignal: jest.fn() };
    const result = await runtime.handleSymbolCustomPaperSignal({
      signal: 'CLOSE', symbol: 'US30', symbolCustomName: 'X', logicName: 'INDEX_RSI2_PULLBACK_V1',
    }, { paperTradingService, paperPositionsDb: fakeDb([]) });
    expect(paperTradingService.closePosition).not.toHaveBeenCalled();
    expect(result.action).toBe('ignored');
  });

  test('a new entry is skipped while the config already holds a position', async () => {
    const paperTradingService = { submitSymbolCustomSignal: jest.fn() };
    const result = await runtime.handleSymbolCustomPaperSignal({
      signal: 'BUY', symbol: 'XAUUSD', symbolCustomName: 'XAU_SQ', logicName: 'METALS_SQUEEZE_BREAKOUT_V1',
    }, { paperTradingService, paperPositionsDb: fakeDb([{ _id: 'p2', symbol: 'XAUUSD', status: 'OPEN', strategy: 'XAU_SQ' }]) });
    expect(paperTradingService.submitSymbolCustomSignal).not.toHaveBeenCalled();
    expect(result.action).toBe('open_position_skipped');
  });

  test('resolvePaperContext exposes the open position only to position-aware logics', async () => {
    const db = fakeDb([{ _id: 'p3', symbol: 'XAGUSD', status: 'OPEN', strategy: 'XAG_SQ', type: 'SELL', entryPrice: 40, openedAt: '2026-11-30T00:00:00Z' }]);
    const ctx = await runtime.resolvePaperContext({ symbol: 'XAGUSD', symbolCustomName: 'XAG_SQ', logicName: 'METALS_SQUEEZE_BREAKOUT_V1' }, { paperPositionsDb: db });
    expect(ctx.openPosition).toMatchObject({ _id: 'p3', type: 'SELL', entryPrice: 40 });
    expect(await runtime.resolvePaperContext({ symbol: 'US30', symbolCustomName: 'S', logicName: 'US30_PROBABILITY_RANGE_SCALPER_V1' }, { paperPositionsDb: db })).toBeNull();
  });
});

describe('min-lot opt-in for research 2026-11-30 logics', () => {
  const riskManager = require('../src/services/riskManager');

  test('opt-in needs both a research logic and riskConfig.allowAggressiveMinLot', () => {
    const base = { source: 'symbolCustom', symbol: 'XAUUSD', logicName: 'METALS_SQUEEZE_BREAKOUT_V1' };
    expect(riskManager._allowsScopedAggressiveMinLot({ ...base, riskConfig: { allowAggressiveMinLot: true } })).toBe(true);
    expect(riskManager._allowsScopedAggressiveMinLot({ ...base, riskConfig: {} })).toBe(false);
    expect(riskManager._allowsScopedAggressiveMinLot({
      source: 'symbolCustom', symbol: 'NAS100', logicName: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4', riskConfig: { allowAggressiveMinLot: true },
    })).toBe(false);
    expect(riskManager._allowsScopedAggressiveMinLot({ ...base, source: 'manual', riskConfig: { allowAggressiveMinLot: true } })).toBe(false);
  });
});
