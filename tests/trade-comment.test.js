const {
  buildBrokerComment,
  buildTradeComment,
  parseStrategyFromBrokerComment,
} = require('../src/utils/tradeComment');

describe('tradeComment utilities', () => {
  test('keeps normal strategy broker comments unchanged', () => {
    expect(buildBrokerComment({
      symbol: 'USDCHF',
      strategy: 'Breakout',
      signal: 'SELL',
      confidence: 0.6,
    })).toBe('QM|Breakout|SELL|0.60');
  });

  test('uses a compact broker comment for SymbolCustom signals', () => {
    const comment = buildBrokerComment({
      source: 'symbolCustom',
      strategyType: 'SymbolCustom',
      symbol: 'XAUUSD',
      strategy: 'XAUUSD_EMA50_PULLBACK_TREND_V1',
      symbolCustomName: 'XAUUSD_EMA50_PULLBACK_TREND_V1',
      signal: 'SELL',
      confidence: 0.84,
    });

    expect(comment).toBe('QM|SC|XAUUSD|S|0.84');
    expect(comment.length).toBeLessThanOrEqual(31);
  });

  test('preserves full SymbolCustom name in local trade comment', () => {
    const comment = buildTradeComment({
      source: 'symbolCustom',
      strategy: 'XAUUSD_EMA50_PULLBACK_TREND_V1',
      signal: 'SELL',
      confidence: 0.84,
      reason: 'ema50 pullback',
    });

    expect(comment).toContain('Strategy=XAUUSD_EMA50_PULLBACK_TREND_V1');
    expect(comment).toContain('Reason=ema50 pullback');
  });

  test('parses compact SymbolCustom broker comments as SC alias', () => {
    expect(parseStrategyFromBrokerComment('QM|SC|XAUUSD|S|0.84')).toBe('SC');
  });
});
