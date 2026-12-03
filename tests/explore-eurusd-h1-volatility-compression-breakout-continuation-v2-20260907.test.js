'use strict';

const parent = require('../scripts/explore-eurusd-h1-volatility-compression-breakout-continuation');
const research = require('../scripts/explore-eurusd-h1-volatility-compression-breakout-continuation-v2-20260907');

describe('EURUSD H1 compression breakout V2 calendar-feasibility correction', () => {
  test('changes only the impossible minimum-row gate', () => {
    const audit = research.validateFrozenInheritance();
    expect(audit).toEqual({
      pass: true,
      checks: expect.objectContaining({
        onlyPhaseAMinimumRowsChanged: true,
        signalParametersUnchanged: true,
        perturbationsUnchanged: true,
        candidatesUnchanged: true,
        costsUnchanged: true,
        controlsUnchanged: true,
        sealedBoundaryUnchanged: true,
      }),
    });
    expect(research.PHASE_A_GATES.minimumRows).toBe(20000);
    expect(parent.PHASE_A_GATES.minimumRows).toBe(25000);
  });

  test('retains all frozen signal, replay, cost and sealed identities', () => {
    expect(research.FROZEN_CONTRACT.phaseB.parameters)
      .toBe(parent.BASE_SIGNAL_PARAMETERS);
    expect(research.FROZEN_CONTRACT.phaseB.perturbations)
      .toBe(parent.PERTURBATIONS);
    expect(research.FROZEN_CONTRACT.phaseC.candidates)
      .toBe(parent.TRAINING_REPLAY_CANDIDATES);
    expect(research.FROZEN_CONTRACT.phaseC.costs)
      .toBe(parent.COST_SCENARIOS);
    expect(research.FROZEN_CONTRACT.sealedHoldoutFrom)
      .toBe('2026-01-01T00:00:00.000Z');
  });

  test('final status remains fail closed before Phase C', () => {
    expect(research.resolveFinalStatus(
      { status: 'STOP_DATA_CONTRACT' },
      { status: 'NOT_RUN' },
      { status: 'NOT_RUN' },
    )).toBe('STOP_DATA_CONTRACT');
    expect(research.resolveFinalStatus(
      { status: 'PASS_DATA_CONTRACT' },
      { gate: { status: 'STOP_SIGNAL_INSTABILITY' } },
      { status: 'NOT_RUN' },
    )).toBe('STOP_SIGNAL_INSTABILITY');
    expect(research.resolveFinalStatus(
      { status: 'PASS_DATA_CONTRACT' },
      { gate: { status: 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY' } },
      { status: 'STOP_EXPLORATORY_NO_CANDIDATE' },
    )).toBe('STOP_EXPLORATORY_NO_CANDIDATE');
  });
});
