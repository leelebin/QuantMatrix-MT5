'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const volumeShock = require('../scripts/research-usdchf-m15-tick-volume-shock-continuation-v1');
const rollingExtreme = require('../scripts/research-usdchf-m15-rolling-extreme-confirmation-reversion-v1');

describe('USDCHF M15 pre-holdout research identities', () => {
  test('keeps the final holdout sealed and both identities research-only', () => {
    expect(volumeShock.FINAL_HOLDOUT).toMatchObject({
      from: '2026-02-01T00:00:00.000Z',
      status: 'SEALED_NOT_READ',
    });
    expect(volumeShock.PRE_HOLDOUT_TO_EXCLUSIVE).toBe(volumeShock.FINAL_HOLDOUT.from);
    expect(volumeShock.EXIT_CANDIDATES).toHaveLength(3);
    expect(volumeShock.SIGNAL_PERTURBATIONS).toHaveLength(4);
    expect(rollingExtreme.SIGNAL_PERTURBATIONS).toHaveLength(4);
    expect(rollingExtreme.SELECTION_POLICY.eligibleSet)
      .toBe('only exits passing every frozen outcome check');
  });

  test('reproduces the tick-volume rejection without reading the final holdout', async () => {
    const original = historicalCandleStore.getWindow.bind(historicalCandleStore);
    const spy = jest.spyOn(historicalCandleStore, 'getWindow')
      .mockImplementation(async (query) => {
        expect(query).toEqual(expect.objectContaining({
          symbol: 'USDCHF',
          timeframe: '15m',
          to: volumeShock.PRE_HOLDOUT_TO_EXCLUSIVE,
        }));
        return original(query);
      });
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-usdchf-volume-'));
    const outputPath = path.join(directory, 'report.json');
    try {
      const { report } = await volumeShock.runResearch({ outputPath });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(report.signalGate.status).toBe('IMPLEMENT_RESEARCH_ONLY');
      expect(report.signalGate.distribution.byWindow).toEqual({
        'wf-1': 307,
        'wf-2': 329,
        'wf-3': 285,
      });
      expect(report.summary).toMatchObject({
        passingExitIds: [],
        selectedCandidateId: null,
        verdict: 'STOP_PREHOLDOUT_NO_QUALIFIED_EXIT',
        holdoutOpened: false,
        promotionEligible: false,
      });
      expect(report.outcomes.every((outcome) => outcome.passes === false)).toBe(true);
    } finally {
      spy.mockRestore();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  test('reproduces the rolling-extreme rejection without reading the final holdout', async () => {
    const original = historicalCandleStore.getWindow.bind(historicalCandleStore);
    const spy = jest.spyOn(historicalCandleStore, 'getWindow')
      .mockImplementation(async (query) => {
        expect(query).toEqual(expect.objectContaining({
          symbol: 'USDCHF',
          timeframe: '15m',
          to: volumeShock.PRE_HOLDOUT_TO_EXCLUSIVE,
        }));
        return original(query);
      });
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-usdchf-extreme-'));
    const outputPath = path.join(directory, 'report.json');
    try {
      const { report } = await rollingExtreme.runResearch({ outputPath });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(report.signalGate.status).toBe('IMPLEMENT_RESEARCH_ONLY');
      expect(report.signalGate.distribution.byWindow).toEqual({
        'wf-1': 481,
        'wf-2': 463,
        'wf-3': 449,
      });
      expect(report.summary).toMatchObject({
        passingExitIds: [],
        selectedCandidateId: null,
        verdict: 'STOP_PREHOLDOUT_NO_QUALIFIED_EXIT',
        holdoutOpened: false,
        promotionEligible: false,
      });
      expect(report.outcomes.every((outcome) => outcome.passes === false)).toBe(true);
    } finally {
      spy.mockRestore();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  test('selects only an outcome that already passed every frozen check', () => {
    const outcomes = [
      {
        exit: { id: 'not-eligible' },
        passes: false,
        windows: [{ stress: { profitFactor: 9 } }],
        aggregate: { stress: { profitFactor: 9, maximumDrawdownR: 1 } },
      },
      {
        exit: { id: 'eligible-low-worst-window' },
        passes: true,
        windows: [{ stress: { profitFactor: 1.4 } }, { stress: { profitFactor: 1.31 } }],
        aggregate: { stress: { profitFactor: 1.8, maximumDrawdownR: 8 } },
      },
      {
        exit: { id: 'eligible-high-worst-window' },
        passes: true,
        windows: [{ stress: { profitFactor: 1.35 } }, { stress: { profitFactor: 1.34 } }],
        aggregate: { stress: { profitFactor: 1.5, maximumDrawdownR: 10 } },
      },
    ];
    expect(rollingExtreme.selectPassingOutcome(outcomes)?.exit.id)
      .toBe('eligible-high-worst-window');
  });
});
