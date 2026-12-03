const {
  DEFAULT_DIRECTION_CONTROL_CONFIG: BACKEND_DEFAULT_DIRECTION_CONTROL_CONFIG,
} = require('../src/services/directionControlConfig');

const directionControlUi = require('../public/js/directionControlUi');

describe('directionControlUi', () => {
  test('frontend default config matches backend default config', () => {
    expect(directionControlUi.DEFAULT_DIRECTION_CONTROL_CONFIG).toEqual(
      BACKEND_DEFAULT_DIRECTION_CONTROL_CONFIG
    );
  });

  test('normalizes sparse config with audit-only mode and action fallback', () => {
    const normalized = directionControlUi.normalizeDirectionControlConfig({
      enabled: true,
      mode: 'protective',
      wouldHaveAction: 'CLOSE_NOW',
      checks: {
        adverseR: { thresholdR: '-0.9' },
      },
    });

    expect(normalized.enabled).toBe(true);
    expect(normalized.mode).toBe('audit');
    expect(normalized.wouldHaveAction).toBe('TIGHTEN_SL_OR_EXIT_ON_PULLBACK');
    expect(normalized.checks.adverseR.thresholdR).toBe(-0.9);
    expect(normalized.checks.structureBreak.critical).toBe(true);
  });

  test('disabled new normal strategy config is omitted while preserving tradeManagement fields', () => {
    const merged = directionControlUi.mergeTradeManagementDirectionControl({
      breakevenOverride: { enabled: true },
      exitPlanOverride: { maxBars: 12 },
    }, {
      shouldPersist: false,
      config: directionControlUi.normalizeDirectionControlConfig({ enabled: false }),
    }, null);

    expect(merged).toEqual({
      breakevenOverride: { enabled: true },
      exitPlanOverride: { maxBars: 12 },
    });
    expect(merged.directionControl).toBeUndefined();
  });

  test('existing normal strategy config persists as disabled without removing other tradeManagement fields', () => {
    const existingDirectionControl = directionControlUi.normalizeDirectionControlConfig({ enabled: true });
    const merged = directionControlUi.mergeTradeManagementDirectionControl({
      breakevenOverride: { enabled: false },
      exitPlanOverride: { plan: 'fixed' },
      directionControl: existingDirectionControl,
    }, {
      shouldPersist: true,
      config: directionControlUi.normalizeDirectionControlConfig({ enabled: false, triggerScore: 3 }),
    }, existingDirectionControl);

    expect(merged.breakevenOverride).toEqual({ enabled: false });
    expect(merged.exitPlanOverride).toEqual({ plan: 'fixed' });
    expect(merged.directionControl.enabled).toBe(false);
    expect(merged.directionControl.triggerScore).toBe(3);
  });

  test('SymbolCustom merge preserves unrelated exitConfig fields', () => {
    const merged = directionControlUi.mergeExitConfigDirectionControl({
      maxBarsInTrade: 20,
      fixedExit: { enabled: true },
    }, {
      shouldPersist: true,
      config: directionControlUi.normalizeDirectionControlConfig({ enabled: true, cooldownBars: 7 }),
    }, null);

    expect(merged.maxBarsInTrade).toBe(20);
    expect(merged.fixedExit).toEqual({ enabled: true });
    expect(merged.directionControl.enabled).toBe(true);
    expect(merged.directionControl.cooldownBars).toBe(7);
  });

  test('summary finder supports multiple result shapes including zero triggered trades', () => {
    const summary = { totalTrades: 5, triggeredTrades: 0, triggerRate: 0 };

    expect(directionControlUi.findDirectionControlSummary({ summary: { directionControl: summary } })).toBe(summary);
    expect(directionControlUi.findDirectionControlSummary({ directionControlSummary: summary })).toBe(summary);
    expect(directionControlUi.findDirectionControlSummary({ sharedSummary: { directionControl: summary } })).toBe(summary);
    expect(directionControlUi.findDirectionControlSummary({ portfolioSummary: { directionControl: summary } })).toBe(summary);
    expect(directionControlUi.findDirectionControlSummary({ portfolioResult: { summary: { directionControl: summary } } })).toBe(summary);

    const html = directionControlUi.renderDirectionControlSummaryHtml({ summary: { directionControl: summary } });
    expect(html).toContain('Direction Control Audit');
    expect(html).toContain('Triggered Trades');
    expect(html).toContain('<td>0</td>');
  });

  test('summary renderer returns empty string when no direction-control data exists', () => {
    expect(directionControlUi.renderDirectionControlSummaryHtml({ summary: { totalTrades: 1 } })).toBe('');
  });

  test('event renderer escapes reason and check text', () => {
    const html = directionControlUi.renderDirectionControlEventsHtml({
      directionControlEvents: [
        {
          type: 'POST_ENTRY_DIRECTION_CONTROL',
          triggered: true,
          action: 'AUDIT_ONLY',
          candleTime: '<img src=x onerror=alert(1)>',
          score: 2,
          triggerScore: 2,
          unrealizedR: -0.7,
          reasons: ['bad <script>alert(1)</script>'],
          wouldHaveAction: 'TIGHTEN_SL_OR_EXIT_ON_PULLBACK',
        },
      ],
    });

    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('bad &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
  });
});
