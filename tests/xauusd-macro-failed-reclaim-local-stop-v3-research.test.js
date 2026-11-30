const fs = require('fs');
const path = require('path');

const {
  designPass,
  localStructuralStop,
  transformV2SimulationSource,
} = require('../scripts/research-xauusd-macro-failed-reclaim-local-stop-v3');

const ROOT = path.resolve(__dirname, '..');
const PREREG_PATH = path.join(ROOT, 'reports', 'xauusd-macro-failed-reclaim-local-stop-v3-preregistration.json');
const V2_SOURCE_PATH = path.join(ROOT, 'scripts', 'research-xauusd-macro-failed-reclaim-fade-v2.js');

describe('XAUUSD macro failed reclaim local-stop V3 research contract', () => {
  test('preregistration freezes exactly one V3 candidate and an unexposed holdout', () => {
    const prereg = JSON.parse(fs.readFileSync(PREREG_PATH, 'utf8'));
    expect(prereg.researchId).toBe('xauusd-macro-failed-reclaim-local-stop-v3-20260721');
    expect(prereg.status).toBe('frozen_before_v3_outcome_access');
    expect(prereg.trialBudget.v3Candidates).toBe(1);
    expect(prereg.trialBudget.noPostOutcomeExpansion).toBe(true);
    expect(prereg.split.finalHoldout.exposed).toBe(false);
    expect(prereg.implementationBoundary.registry).toBe(false);
    expect(prereg.implementationBoundary.live).toBe(false);
  });

  test('local stop uses only the reclaim-to-failure swing plus buffer', () => {
    expect(localStructuralStop('BUY', { low: 100, high: 110 }, 2)).toBeCloseTo(99.8);
    expect(localStructuralStop('SELL', { low: 100, high: 110 }, 2)).toBeCloseTo(110.2);
  });

  test('reviewed transform replaces both V2 impulse-wide stop references exactly once', () => {
    const v2Source = fs.readFileSync(V2_SOURCE_PATH, 'utf8');
    const match = v2Source.match(/function runSimulation[\s\S]*?\n}\n\nfunction foldPass/);
    expect(match).not.toBeNull();
    const transformed = transformV2SimulationSource(match[0]);
    expect(transformed).not.toContain('Math.min(Number(activeImpulse.bar.low), attempt.low)');
    expect(transformed).not.toContain('Math.max(Number(activeImpulse.bar.high), attempt.high)');
    expect(transformed).toContain("? attempt.low - Number(bar._atr) * 0.1");
    expect(transformed).toContain(": attempt.high + Number(bar._atr) * 0.1");
  });

  test('design gate remains strict and missing robustness fields fail closed', () => {
    const gate = {
      minimumTrades: 60,
      minimumProfitFactor: 1.25,
      minimumNetR: 0,
      maximumConsecutiveLosses: 6,
      topFivePercentRemovedMinimumNetR: 0,
    };
    expect(designPass({
      trades: 80,
      profitFactor: 1.3,
      netR: 5,
      maxConsecutiveLosses: 5,
      topFivePercentRemovedNetR: 1,
    }, gate)).toBe(true);
    expect(designPass({
      trades: 80,
      profitFactor: 1.3,
      netR: 5,
      maxConsecutiveLosses: 5,
      topFivePercentRemovedNetR: null,
    }, gate)).toBe(false);
  });
});
