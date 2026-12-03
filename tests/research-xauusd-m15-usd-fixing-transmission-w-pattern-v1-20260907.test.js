'use strict';

const research = require('../scripts/research-xauusd-m15-usd-fixing-transmission-w-pattern-v1-20260907');

function row(time, values = {}) {
  return {
    time,
    open: 2400,
    high: 2402,
    low: 2398,
    close: 2400,
    spread: 25,
    ...values,
  };
}

describe('XAUUSD M15 USD-fixing transmission W-pattern research contract', () => {
  test('freezes the external four-leg direction and keeps gold outside-source caveat', () => {
    expect(research.FROZEN_CONTRACT.candidateBudget).toBe(1);
    expect(research.FROZEN_CONTRACT.exitVariantBudget).toBe(1);
    expect(research.FROZEN_CONTRACT.sourceEvidence.localOutcomeUsedToChooseLegs).toBe(false);
    expect(research.FROZEN_CONTRACT.sourceEvidence.translationCaveat).toContain('outside the source paper sample');
  });

  test('leaves the candidate-specific reserve unread', () => {
    expect(research.FROZEN_CONTRACT.input.reserved).toEqual({
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-08-03T00:00:00.000Z',
      status: 'NOT_REQUESTED_NOT_READ_BY_THIS_IDENTITY',
    });
  });

  test('caps minimum-lot risk at 1.05 on a 500 USD account', () => {
    expect(research.SIGNAL_PARAMETERS.maximumStopDistancePrice).toBe(5.25);
    expect(research.minimumLotRiskRatio(5.25)).toBeCloseTo(1.05, 10);
  });

  test('stressed costs are adverse on the identical event', () => {
    const rows = [
      row('2025-07-01T12:00:00.000Z'),
      row('2025-07-01T12:15:00.000Z', { open: 2402, high: 2403, low: 2401, close: 2402 }),
    ];
    const event = {
      eventId: 'event',
      normalizedIdentity: 'event',
      candidateTime: rows[0].time,
      cacheLabelMonth: '2025-07',
      etDate: '2025-07-01',
      windowId: 'wf-1',
      legId: 'POST_LONDON',
      direction: 'LONG',
      entryIndex: 0,
      exitIndex: 1,
      riskDistance: 5,
    };
    const baseline = research.simulateEvent(rows, event, research.COSTS.baseline);
    const stress = research.simulateEvent(rows, event, research.COSTS.stress);
    expect(baseline.eventId).toBe(stress.eventId);
    expect(baseline.netR).toBeGreaterThan(stress.netR);
  });

  test('outcome gate requires every window and clustered-day robustness', () => {
    const metrics = (pf = 2, netR = 10) => ({
      trades: 200,
      netR,
      profitFactor: pf,
      topFivePercentWinnerRemovedNetR: 1,
      maximumPositiveMonthContributionShare: 0.2,
      dailyClusters: {
        topFivePercentWinningDaysRemovedNetR: 1,
        maximumPositiveDayContributionShare: 0.04,
      },
    });
    const replay = {
      aggregate: { ...metrics(), trades: 600 },
      windows: Object.fromEntries(['wf-1', 'wf-2', 'wf-3'].map((id) => [id, metrics()])),
    };
    const neighbors = [{ baseline: replay }, { baseline: replay }];
    const controls = [{ baseline: { aggregate: { profitFactor: 1.2 } } }];
    expect(research.evaluateOutcomeGate(replay, replay, neighbors, controls).pass).toBe(true);
    replay.windows['wf-3'].profitFactor = 1.49;
    expect(research.evaluateOutcomeGate(replay, replay, neighbors, controls).pass).toBe(false);
  });
});
