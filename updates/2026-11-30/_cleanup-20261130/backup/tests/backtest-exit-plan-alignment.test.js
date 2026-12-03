const backtestEngine = require('../src/services/backtestEngine');

describe('backtest exitPlan alignment', () => {
  const instrument = { pipSize: 0.0001, spread: 0 };

  test('_simulateTrailingStop honors position exitPlan breakeven trigger', () => {
    const position = {
      type: 'BUY',
      entryPrice: 1.1,
      currentSl: 1.095,
      atrAtEntry: 0.001,
      maxFavourablePrice: 1.101,
      exitPlan: {
        breakeven: {
          enabled: true,
          triggerAtrMultiple: 2.0,
          includeSpreadCompensation: false,
          extraBufferPips: 0,
        },
        trailing: {
          enabled: false,
          startAtrMultiple: 3.0,
          distanceAtrMultiple: 1.0,
          mode: 'atr',
        },
        partials: [],
        timeExit: null,
        adaptiveEvaluator: null,
      },
    };

    const result = backtestEngine._simulateTrailingStop(
      position,
      { high: 1.101, low: 1.099, close: 1.1005 },
      instrument
    );

    expect(result.updated).toBe(false);
    expect(result.phase).toBe('initial');
  });

  test('_simulateTrailingStop uses chandelier max favourable anchor', () => {
    const position = {
      type: 'BUY',
      entryPrice: 1.1,
      currentSl: 1.095,
      atrAtEntry: 0.001,
      maxFavourablePrice: 1.108,
      exitPlan: {
        breakeven: {
          enabled: false,
          triggerAtrMultiple: 0.8,
          includeSpreadCompensation: false,
          extraBufferPips: 0,
        },
        trailing: {
          enabled: true,
          startAtrMultiple: 1.5,
          distanceAtrMultiple: 1.0,
          mode: 'chandelier',
        },
        partials: [],
        timeExit: null,
        adaptiveEvaluator: null,
      },
    };

    const result = backtestEngine._simulateTrailingStop(
      position,
      { high: 1.1065, low: 1.104, close: 1.105 },
      instrument
    );

    expect(result.updated).toBe(true);
    expect(result.phase).toBe('trailing');
    expect(result.newSl).toBeCloseTo(1.107, 5);
  });
});
