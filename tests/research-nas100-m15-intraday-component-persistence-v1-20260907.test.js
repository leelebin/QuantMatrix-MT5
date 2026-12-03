'use strict';

const research = require('../scripts/research-nas100-m15-intraday-component-persistence-v1-20260907');

describe('NAS100 M15 intraday-component persistence research contract', () => {
  test('freezes the separate within-intraday persistence hypothesis', () => {
    expect(research.FROZEN_CONTRACT.sourceEvidence.doi).toBe('https://doi.org/10.1016/j.jfineco.2019.03.011');
    expect(research.FROZEN_CONTRACT.signalParameters).toMatchObject({
      priorCashOpenBarMinuteEt: 570,
      priorCashCloseBarMinuteEt: 945,
      entryMinuteEt: 570,
      exitMinuteEt: 960,
    });
    expect(research.FROZEN_CONTRACT.cumulativeFamilyTrialDebt).toBe(5);
    expect(research.FROZEN_CONTRACT.sourceEvidence.localOutcomeUsedToChooseRules).toBe(false);
  });

  test('freezes two signal and two execution neighbors', () => {
    expect(research.SIGNAL_NEIGHBORS.map((row) => row.id)).toEqual([
      'prior_open_confirmation_15m',
      'prior_close_minus_15m',
    ]);
    expect(research.EXECUTION_NEIGHBORS.map((row) => row.id)).toEqual([
      'entry_plus_15m',
      'exit_minus_15m',
    ]);
  });

  test('keeps the holdout sealed and all runtime use prohibited', () => {
    expect(research.FROZEN_CONTRACT.input.reserved.status).toBe('NOT_REQUESTED_NOT_READ');
    expect(research.FROZEN_CONTRACT.paperLiveTrading).toBe('PROHIBITED');
    expect(research.FROZEN_CONTRACT.implementationPermission).toContain('research_script_only');
  });
});
