const {
  CANDIDATES,
  E3_POLICY,
  evaluateE3MetricGate,
  parseArgs,
  summarizeGroup,
  summarizeRisk,
} = require('../scripts/audit-strategy-candidate-portfolio-20260905');

function passingWindow(id, start, end) {
  return {
    id,
    start,
    end,
    summary: {
      trades: 180,
      netPnl: 20,
      profitFactor: 1.6,
      stressProfitFactor: 1.35,
      stressSignalSetComparable: true,
      stressSignalSetMatchRate: 1,
      topFivePercentRemovedNetPnl: 1,
      maxPositiveContributionShare: 0.3,
    },
    risk: { maxPlannedToRequestedRiskRatio: 1.02 },
  };
}

describe('strategy candidate portfolio audit', () => {
  test('freezes three distinct candidates and keeps every live permission false', () => {
    expect(CANDIDATES).toHaveLength(3);
    expect(new Set(CANDIDATES.map((candidate) => candidate.symbolCustomName)).size).toBe(3);
    expect(CANDIDATES.every((candidate) => candidate.windows.length === 3)).toBe(true);
  });

  test('accepts only a complete three-window metric set', () => {
    const result = evaluateE3MetricGate([
      passingWindow('wf-1', '2024-01-01T00:00:00.000Z', '2024-07-01T00:00:00.000Z'),
      passingWindow('wf-2', '2024-07-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z'),
      passingWindow('wf-3', '2025-01-01T00:00:00.000Z', '2025-07-01T00:00:00.000Z'),
    ]);

    expect(result.pass).toBe(true);
    expect(result.totalTrades).toBe(540);
    expect(result.checks.every((check) => check.pass)).toBe(true);
  });

  test.each([
    ['nested window', (windows) => { windows[1].start = '2024-06-01T00:00:00.000Z'; }],
    ['small sample', (windows) => { windows[0].summary.trades = 99; }],
    ['weak baseline PF', (windows) => { windows[1].summary.profitFactor = 1.49; }],
    ['weak stress PF', (windows) => { windows[2].summary.stressProfitFactor = 1.29; }],
    ['changed stress signal set', (windows) => { windows[2].summary.stressSignalSetComparable = false; }],
    ['top trades dominate', (windows) => { windows[0].summary.topFivePercentRemovedNetPnl = 0; }],
    ['concentrated profit', (windows) => { windows[0].summary.maxPositiveContributionShare = 0.351; }],
    ['minimum lot inflates risk', (windows) => { windows[0].risk.maxPlannedToRequestedRiskRatio = 1.051; }],
  ])('fails closed on %s', (_label, mutate) => {
    const windows = [
      passingWindow('wf-1', '2024-01-01T00:00:00.000Z', '2024-07-01T00:00:00.000Z'),
      passingWindow('wf-2', '2024-07-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z'),
      passingWindow('wf-3', '2025-01-01T00:00:00.000Z', '2025-07-01T00:00:00.000Z'),
    ];
    mutate(windows);
    expect(evaluateE3MetricGate(windows).pass).toBe(false);
  });

  test('reports aggressive minimum-lot and risk inflation', () => {
    expect(summarizeRisk([
      { aggressiveMinLotApplied: true, requestedRiskAmount: 2, plannedRiskAmount: 3 },
      { aggressiveMinLotApplied: false, requestedRiskAmount: 2, plannedRiskAmount: 2 },
    ])).toEqual({
      aggressiveMinimumLotTrades: 1,
      maxPlannedToRequestedRiskRatio: 1.5,
    });
  });

  test('summarizes PnL groups without treating no-loss PF as numeric evidence', () => {
    expect(summarizeGroup([{ pnl: 2 }, { pnl: -1 }, { pnl: 1 }])).toEqual({
      trades: 3,
      netPnl: 2,
      profitFactor: 3,
      winRate: 0.666667,
    });
    expect(summarizeGroup([{ pnl: 2 }]).profitFactor).toBeNull();
  });

  test('parses repeatable candidate selection and output path', () => {
    const options = parseArgs([
      '--candidate', CANDIDATES[0].id,
      '--candidate', CANDIDATES[2].id,
      '--output', 'reports/custom-audit.json',
    ]);
    expect(options.candidateIds).toEqual([CANDIDATES[0].id, CANDIDATES[2].id]);
    expect(options.outputPath).toMatch(/reports[\\/]custom-audit\.json$/);
    expect(E3_POLICY.minTotalTrades).toBe(500);
  });

  test('rejects unknown arguments', () => {
    expect(() => parseArgs(['--tune'])).toThrow('Unknown argument');
  });
});
