const RiskProfile = require('../src/models/RiskProfile');
const eligibility = require('../src/services/symbolCustomExecutionEligibilityService');

describe('symbolCustomExecutionEligibilityService', () => {
  test('projects a broker-domain exit candle without mixing it with wall-clock closedAt', () => {
    const exitCandleTime = eligibility.deriveExitCandleTime({
      entryCandleTime: '2026-07-30T19:40:00.000Z',
      openedAt: '2026-07-30T16:45:04.000Z',
      closedAt: '2026-07-30T16:53:15.000Z',
    }, '5m');

    expect(exitCandleTime).toBe('2026-07-30T19:50:00.000Z');
  });

  test('normalizes Europe/Athens source wall clock with DST for execution-day grouping', () => {
    expect(eligibility.sourceCandleTimeToExecutionUtc(
      '2026-07-30T19:50:00.000Z',
      'Europe/Athens'
    )).toBe('2026-07-30T16:50:00.000Z');
    expect(eligibility.sourceCandleTimeToExecutionUtc(
      '2026-01-30T19:50:00.000Z',
      'Europe/Athens'
    )).toBe('2026-01-30T17:50:00.000Z');
  });

  test('blocks the Jul 30 same-exit-candle re-entry', () => {
    const result = eligibility.evaluateClosedTradeCooldown({
      closedTrades: [{
        status: 'CLOSED',
        profitLoss: -59,
        entryCandleTime: '2026-07-30T19:40:00.000Z',
        openedAt: '2026-07-30T16:45:04.000Z',
        closedAt: '2026-07-30T16:53:15.000Z',
      }],
      signalCandleTime: '2026-07-30T19:50:00.000Z',
      timeframe: '5m',
      cooldownBarsAfterAnyExit: 1,
      cooldownBarsAfterLoss: 3,
    });

    expect(result).toEqual(expect.objectContaining({
      allowed: false,
      reasonCode: eligibility.COOLDOWN_AFTER_ANY_EXIT,
      barDistance: 0,
    }));
  });

  test('daily-stop tracker resets at the configured execution-clock day boundary', () => {
    const config = RiskProfile.getDefaultStrategyDailyStop();
    const tracker = eligibility.createDailyStopTracker(config);
    const loss = { pnl: -10, plannedRiskAmount: 10 };

    eligibility.recordDailyStopOutcome(tracker, {
      ...loss,
      exitTime: '2026-07-30T18:55:00.000Z',
    }, 'Europe/Athens');
    eligibility.recordDailyStopOutcome(tracker, {
      ...loss,
      exitTime: '2026-07-30T19:00:00.000Z',
    }, 'Europe/Athens');

    expect(eligibility.isDailyStopBlocked(
      tracker,
      '2026-07-30T19:05:00.000Z',
      'Europe/Athens'
    ).blocked).toBe(false);
    expect(tracker.byTradingDay.size).toBe(2);
  });
});
