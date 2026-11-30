'use strict';

// DIAGNOSTIC_ONLY: synthetic calendars, frozen rules, no market/outcome access.
jest.mock('../src/services/historicalCandleStore', () => ({
  getCoverage: jest.fn(() => { throw new Error('MARKET_DATA_FORBIDDEN'); }),
}));

const store = require('../src/services/historicalCandleStore');
const research = require('../scripts/explore-eurusd-h4-atr-donchian-trend-breakout');
const START = Date.parse('2024-01-01T00:00:00.000Z');
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function rowsForSegments(lengths, direction = 1) {
  const rows = [];
  for (let segment = 0; segment < lengths.length; segment += 1) {
    for (let index = 0; index < lengths[segment]; index += 1) {
      const base = 1.2 + direction * rows.length * 0.0002;
      const epoch = START + segment * WEEK_MS + index * research.BAR_MS;
      rows.push(Object.freeze({
        time: new Date(epoch).toISOString(), epoch, open: base,
        high: base + (direction === 1 ? 0.00015 : 0.00005),
        low: base - (direction === 1 ? 0.00005 : 0.00015),
        close: base + direction * 0.00013, spread: 1, spreadPrice: 0.00001,
      }));
    }
  }
  return Object.freeze(rows);
}

afterEach(() => {
  expect(store.getCoverage).not.toHaveBeenCalled();
});

describe('frozen EURUSD H4 default reachability, not profitability', () => {
  test.each([1, -1])('24 idealized five-day weeks cannot warm up, side=%s', (side) => {
    const result = research.buildSignalFunnel(rowsForSegments(Array(24).fill(30), side));
    expect(result.parameters).toEqual(research.BASE_PARAMETERS);
    expect(result.features.some((row) => row.emaReady)).toBe(false);
    expect(result.summary.eventCount).toBe(0);
    expect(result.events).toEqual([]);
    expect(() => research.assertNoOutcomeFields({
      parameters: result.parameters, summary: result.summary, events: result.events,
    })).not.toThrow();
  });

  test.each([1, -1])('49/50 exact bars isolate the default reachability boundary, side=%s', (side) => {
    // Continuous 50-bar tape is a synthetic positive control, NOT an FX trading week.
    expect(research.buildSignalFunnel(rowsForSegments([49], side)).events).toEqual([]);
    const result = research.buildSignalFunnel(rowsForSegments([50], side));
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toEqual(expect.objectContaining({
      signalIndex: 48, candidateIndex: 49, direction: side === 1 ? 'LONG' : 'SHORT',
    }));
  });

  test.each(research.PERTURBATIONS)('frozen $id perturbation cannot overcome weekly reset', (parameters) => {
    const result = research.buildSignalFunnel(rowsForSegments(Array(4).fill(30)), parameters);
    expect(result.summary.eventCount).toBe(0);
    expect(result.features.some((row) => row.emaReady)).toBe(false);
  });

  test('empty-set comparison is encoded as zero, not evidence of market instability', () => {
    expect(research.compareEventSets([], [])).toEqual(expect.objectContaining({
      eventCount: 0, intersection: 0, union: 0, jaccard: 0, directionAgreement: 0,
    }));
  });
});
