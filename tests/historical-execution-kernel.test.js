const kernel = require('../src/services/historicalExecutionKernel');
const { getInstrument } = require('../src/config/instruments');

describe('adverse exit slippage contract', () => {
  const candle = { open: 100, high: 102, low: 98, close: 100, spreadPrice: 0.2 };
  test.each(['bid', 'mid'])('%s market exits apply side-correct stress slippage', (basis) => {
    const instrument = { historicalPriceBasis: basis, pipSize: 1 };
    for (const side of ['BUY', 'SELL']) {
      const position = { side };
      const base = kernel.getMarketExitFill({ position, candle, instrument, costModel: { slippage: 0 } });
      const stress = kernel.getMarketExitFill({ position, candle, instrument,
        costModel: { slippage: 0.1 }, slippageMultiplier: 2 });
      expect(stress.price).toBeCloseTo(base.price + (side === 'SELL' ? 0.2 : -0.2), 10);
      expect(stress.slippagePrice).toBeCloseTo(0.2);
      expect(stress.rawPrice).toBe(100);
    }
  });
  test.each(['BUY', 'SELL'])('%s stop fills include adverse slippage while TP remains a limit', (side) => {
    const instrument = { historicalPriceBasis: 'bid', pipSize: 1 };
    const position = { side, sl: side === 'BUY' ? 99 : 101, tp: side === 'BUY' ? 104 : 96 };
    const options = { instrument, costModel: { slippage: 0.5 }, slippageMultiplier: 2 };
    const fill = kernel.evaluateBarriers(position, candle, options);
    expect(fill.exitPrice).toBe(side === 'BUY' ? 98 : 102);
    expect(fill.slippagePrice).toBe(1);
    const gap = kernel.evaluateBarriers(position, { ...candle, open: side === 'BUY' ? 97 : 103 }, options);
    expect(gap.exitPrice).toBeCloseTo(side === 'BUY' ? 96 : 104.2);
    const tp = kernel.evaluateBarriers(position, side === 'BUY'
      ? { ...candle, open: 105, high: 106, low: 104 }
      : { ...candle, open: 94, high: 95, low: 93 }, options);
    expect(tp.exitPrice).toBe(position.tp);
    expect(tp.slippagePrice).toBe(0);
  });
});

describe('historicalExecutionKernel', () => {
  const instrument = { pipSize: 0.0001, point: 0.00001, spread: 1.2 };

  test('fills at next candle open using historical spread before request fallback', () => {
    const fill = kernel.getEntryFill({
      side: 'BUY',
      candle: { time: '2026-01-01T00:05:00.000Z', open: 1.1, spread: 10 },
      costModel: { spreadPips: 5, slippagePips: 0 },
      instrument,
    });
    expect(fill.price).toBeCloseTo(1.10005, 8);
    expect(fill.spreadSource).toBe('historical_spread_points');
  });

  test('uses worse open for an SL gap but target price for a TP gap', () => {
    expect(kernel.evaluateBarriers({
      side: 'BUY', entryPrice: 100, currentSl: 95, tp: 110,
    }, { open: 90, high: 96, low: 89 })).toMatchObject({
      exitPrice: 90,
      reason: 'INITIAL_SL_HIT',
      gap: true,
    });

    expect(kernel.evaluateBarriers({
      side: 'BUY', entryPrice: 100, currentSl: 95, tp: 110,
    }, { open: 115, high: 116, low: 114 })).toMatchObject({
      exitPrice: 110,
      reason: 'TP_HIT',
      gap: true,
    });
  });

  test('converts US30 MT5 spread points with the explicit broker point size (Elev8 point 0.1)', () => {
    const spread = kernel.resolveSpreadPrice({
      candle: { spread: 2 },
      instrument: getInstrument('US30'),
    });

    expect(spread).toEqual({
      price: 0.2,
      source: 'historical_spread_points',
    });
  });

  test('uses MT5 Bid-side OHLC for US30 entry quotes', () => {
    const us30 = getInstrument('US30');
    const candle = { time: '2026-08-03T18:35:00.000Z', open: 53000, spread: 2 };
    const costModel = { slippagePips: 0 };

    expect(kernel.getEntryFill({ side: 'BUY', candle, costModel, instrument: us30 })).toMatchObject({
      price: 53000.2,
      historicalPriceBasis: 'bid',
      quoteSide: 'ASK',
    });
    expect(kernel.getEntryFill({ side: 'SELL', candle, costModel, instrument: us30 })).toMatchObject({
      price: 53000,
      historicalPriceBasis: 'bid',
      quoteSide: 'BID',
    });
  });

  test('evaluates a US30 SELL barrier on Ask rather than Bid OHLC', () => {
    const us30 = getInstrument('US30');
    const position = { side: 'SELL', entryPrice: 100, currentSl: 105, tp: 95 };

    expect(kernel.evaluateBarriers(position, {
      open: 100,
      high: 104.9,
      low: 95.1,
      close: 100,
      spread: 2,
    }, { instrument: us30, costModel: { slippagePips: 0 } })).toMatchObject({
      exitPrice: 105,
      reason: 'INITIAL_SL_HIT',
      quoteSide: 'ASK',
      spreadPrice: 0.2,
    });

    expect(kernel.evaluateBarriers(position, {
      open: 100,
      high: 104.7,
      low: 94.9,
      close: 100,
      spread: 2,
    }, { instrument: us30, costModel: { slippagePips: 0 } })).toBeNull();
  });

  test('converts a US30 SELL market exit from Bid to Ask', () => {
    expect(kernel.getMarketExitFill({
      position: { side: 'SELL' },
      candle: { time: '2026-08-03T19:35:00.000Z', open: 53000, spread: 2 },
      priceField: 'open',
      costModel: { slippagePips: 0 },
      instrument: getInstrument('US30'),
    })).toMatchObject({
      price: 53000.2,
      rawPrice: 53000,
      quoteSide: 'ASK',
    });
  });

  test('null spreadPrice does not mask available historical spread points', () => {
    expect(kernel.resolveSpreadPrice({
      candle: { spreadPrice: null, spread: 2 },
      instrument: getInstrument('US30'),
    })).toEqual({
      price: 0.2,
      source: 'historical_spread_points',
    });
  });

  test('uses conservative SL-first when both barriers are touched', () => {
    const exit = kernel.evaluateBarriers({
      side: 'SELL', entryPrice: 100, currentSl: 105, tp: 95,
    }, { open: 100, high: 106, low: 94 });
    expect(exit).toMatchObject({
      exitPrice: 105,
      reason: 'INITIAL_SL_HIT',
      ambiguous: true,
    });
  });

  test('classifies BE, trailing, and protective stops separately', () => {
    expect(kernel.classifyStopExitReason({ side: 'BUY', sl: 90, currentSl: 90 })).toBe('INITIAL_SL_HIT');
    expect(kernel.classifyStopExitReason({ side: 'BUY', sl: 90, currentSl: 100, breakevenActivated: true })).toBe('BREAKEVEN_SL_HIT');
    expect(kernel.classifyStopExitReason({ side: 'BUY', sl: 90, currentSl: 105, trailingActivated: true })).toBe('TRAILING_SL_HIT');
    expect(kernel.classifyStopExitReason({ side: 'BUY', originalSl: 90, currentSl: 95 })).toBe('PROTECTIVE_SL_HIT');
  });

  test('defines baseline, stress, and severe contracts including severe delay', () => {
    expect(kernel.buildScenarioCostModel({ commissionPerLot: 4 }, 'baseline')).toMatchObject({
      spreadMultiplier: 1, slippageMultiplier: 1, commissionMultiplier: 1, entryDelayBars: 0,
    });
    expect(kernel.buildScenarioCostModel({ commissionPerLot: 4 }, 'stress')).toMatchObject({
      spreadMultiplier: 1.5, slippageMultiplier: 2, commissionMultiplier: 1, entryDelayBars: 0,
    });
    expect(kernel.buildScenarioCostModel({ commissionPerLot: 4 }, 'severe')).toMatchObject({
      spreadMultiplier: 2, slippageMultiplier: 3, commissionMultiplier: 1.25, entryDelayBars: 1,
      costModel: expect.objectContaining({ commissionPerLot: 5 }),
    });
  });

  describe('adverse exit slippage contract', () => {
    const quoteTime = '2026-09-11T10:00:00.000Z';
    const quoteInstrument = { pipSize: 0.01, point: 0.01, spread: 20 };
    const costModel = { slippage: 0.2 };

    test.each([
      ['bid', 'BUY', 100],
      ['bid', 'SELL', 100.2],
      ['mid', 'BUY', 100],
      ['mid', 'SELL', 100],
    ])('applies severe market-exit slippage to %s %s and preserves quote evidence', (basis, side, quotePrice) => {
      const fill = kernel.getMarketExitFill({
        position: { side },
        candle: { time: quoteTime, open: 100, spreadPrice: 0.2 },
        instrument: { ...quoteInstrument, historicalPriceBasis: basis },
        costModel,
        slippageMultiplier: 3,
      });

      expect(fill.price).toBeCloseTo(quotePrice + (side === 'BUY' ? -0.6 : 0.6), 8);
      expect(fill).toMatchObject({ rawPrice: 100, quotePrice, executionTime: quoteTime });
      expect(fill.slippagePrice).toBeCloseTo(0.6, 8);
      expect(fill.slippageContractVersion).toBe('adverse_market_stop_v1_limit_target_v1');
    });

    test.each(['bid', 'mid'])('charges entry and market exit separately on %s history', (basis) => {
      const instrumentConfig = { ...quoteInstrument, historicalPriceBasis: basis };
      const candle = { time: quoteTime, open: 100, spreadPrice: 0.2 };
      for (const side of ['BUY', 'SELL']) {
        const noSlip = { slippage: 0 };
        const entry = kernel.getEntryFill({ side, candle, instrument: instrumentConfig, costModel });
        const entryWithoutSlip = kernel.getEntryFill({ side, candle, instrument: instrumentConfig, costModel: noSlip });
        const exit = kernel.getMarketExitFill({ position: { side }, candle, instrument: instrumentConfig, costModel });
        const exitWithoutSlip = kernel.getMarketExitFill({ position: { side }, candle, instrument: instrumentConfig, costModel: noSlip });
        const direction = side === 'BUY' ? 1 : -1;

        expect((entry.price - entryWithoutSlip.price) * direction).toBeCloseTo(0.2, 8);
        expect((exitWithoutSlip.price - exit.price) * direction).toBeCloseTo(0.2, 8);
        expect(exitWithoutSlip.slippagePrice).toBe(0);
      }
    });

    test.each([
      ['BUY', { open: 100, high: 106, low: 94 }, 95, false],
      ['SELL', { open: 100, high: 106, low: 94 }, 105, false],
      ['BUY', { open: 90, high: 96, low: 89 }, 90, true],
      ['SELL', { open: 110, high: 111, low: 104 }, 110.2, true],
    ])('applies adverse slippage after %s stop or gap pricing', (side, candle, quotePrice, gap) => {
      const exit = kernel.evaluateBarriers({
        side,
        sl: side === 'BUY' ? 95 : 105,
        tp: side === 'BUY' ? 120 : 80,
      }, { ...candle, spreadPrice: 0.2 }, {
        instrument: { ...quoteInstrument, historicalPriceBasis: 'bid' },
        costModel,
        slippageMultiplier: 3,
      });

      expect(exit.exitPrice).toBeCloseTo(quotePrice + (side === 'BUY' ? -0.6 : 0.6), 8);
      expect(exit).toMatchObject({ rawPrice: quotePrice, quotePrice, gap, barrier: 'sl' });
      expect(exit.slippagePrice).toBeCloseTo(0.6, 8);
    });

    test.each([
      ['BUY', { open: 100, high: 112, low: 99 }, 110, false],
      ['SELL', { open: 100, high: 102, low: 88 }, 90, false],
      ['BUY', { open: 115, high: 116, low: 114 }, 110, true],
      ['SELL', { open: 85, high: 86, low: 84 }, 90, true],
    ])('keeps %s take-profit limit fills at the target despite severe slippage', (side, candle, target, gap) => {
      const exit = kernel.evaluateBarriers({
        side,
        sl: side === 'BUY' ? 80 : 120,
        tp: target,
      }, { ...candle, spreadPrice: 0.2 }, {
        instrument: { ...quoteInstrument, historicalPriceBasis: 'bid' },
        costModel,
        slippageMultiplier: 3,
      });

      expect(exit).toMatchObject({
        exitPrice: target,
        rawPrice: target,
        quotePrice: target,
        slippagePrice: 0,
        slippageContractVersion: 'adverse_market_stop_v1_limit_target_v1',
        reason: 'TP_HIT',
        barrier: 'tp',
        gap,
      });
    });

    test('preserves exact zero-slippage barrier prices and SL-first ambiguity', () => {
      const exit = kernel.evaluateBarriers({ side: 'SELL', sl: 105, tp: 95 }, {
        open: 100, high: 106, low: 94, spreadPrice: 0.2,
      }, {
        instrument: { ...quoteInstrument, historicalPriceBasis: 'bid' },
        costModel: { slippage: 0 },
        slippageMultiplier: 3,
      });

      expect(exit).toMatchObject({ exitPrice: 105, rawPrice: 105, quotePrice: 105, slippagePrice: 0, ambiguous: true });
    });
  });
});
