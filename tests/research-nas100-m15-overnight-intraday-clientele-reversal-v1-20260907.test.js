'use strict';

const research = require('../scripts/research-nas100-m15-overnight-intraday-clientele-reversal-v1-20260907');

describe('NAS100 M15 overnight/intraday clientele reversal research contract', () => {
  test('freezes the source-led full-session reversal rule', () => {
    expect(research.FROZEN_CONTRACT.sourceEvidence.doi).toBe('https://doi.org/10.1016/j.jfineco.2019.03.011');
    expect(research.FROZEN_CONTRACT.signalParameters).toMatchObject({
      previousCashCloseBarMinuteEt: 945,
      openingBarMinuteEt: 570,
      openingSignalField: 'open',
      entryMinuteEt: 570,
      exitMinuteEt: 960,
    });
    expect(research.FROZEN_CONTRACT.sourceEvidence.localOutcomeUsedToChooseRules).toBe(false);
    expect(research.FROZEN_CONTRACT.cumulativeFamilyTrialDebt).toBe(4);
  });

  test('freezes signal and execution neighbors before outcome', () => {
    expect(research.SIGNAL_NEIGHBORS.map((row) => row.id)).toEqual([
      'previous_close_minus_15m',
      'opening_confirmation_15m',
    ]);
    expect(research.EXECUTION_NEIGHBORS.map((row) => row.id)).toEqual([
      'entry_plus_15m',
      'exit_minus_15m',
    ]);
  });

  test('keeps the reserved interval sealed and trading prohibited', () => {
    expect(research.FROZEN_CONTRACT.input.reserved).toEqual({
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-07-21T00:00:00.000Z',
      status: 'NOT_REQUESTED_NOT_READ',
    });
    expect(research.FROZEN_CONTRACT.paperLiveTrading).toBe('PROHIBITED');
  });

  test('outcome gate fails closed when a mandatory window misses PF', () => {
    const metric = (profitFactor, netR = 5) => ({
      trades: 200,
      profitFactor,
      netR,
      topFivePercentWinnerRemovedNetR: 1,
      maximumPositiveMonthContributionShare: 0.1,
      dailyClusters: {
        topFivePercentWinningDaysRemovedNetR: 1,
        maximumPositiveDayContributionShare: 0.01,
      },
    });
    const pack = (middlePf) => ({
      aggregate: metric(1.8),
      windows: { 'wf-1': metric(1.8), 'wf-2': metric(middlePf), 'wf-3': metric(1.8) },
    });
    const gate = research.evaluateOutcomeGate(pack(1.2), pack(1.2), [{ baseline: pack(1.8) }], [{ baseline: pack(1.5) }]);
    expect(gate.pass).toBe(false);
    expect(gate.checks.everyWindow).toBe(false);
  });
});
