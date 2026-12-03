const Us30ProbabilityRangeScalperV1 = require('../src/symbolCustom/logics/Us30ProbabilityRangeScalperV1');

describe('US30 probability range scalper parameter cache', () => {
  test('reuses normalized parameters for the same parameter object', () => {
    const logic = new Us30ProbabilityRangeScalperV1();
    const raw = { minTpPoints: 40 };
    const first = logic.normalizeParameters(raw);
    expect(logic.normalizeParameters(raw)).toBe(first);
    expect(first).toEqual(Us30ProbabilityRangeScalperV1.normalizeParameters(raw));
  });

  test('re-normalizes when the same object is mutated', () => {
    const logic = new Us30ProbabilityRangeScalperV1();
    const raw = { minTpPoints: 40 };
    const first = logic.normalizeParameters(raw);
    raw.minTpPoints = 55;
    const second = logic.normalizeParameters(raw);
    expect(second).not.toBe(first);
    expect(second).toEqual(Us30ProbabilityRangeScalperV1.normalizeParameters({ minTpPoints: 55 }));
  });
});
