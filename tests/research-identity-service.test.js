const service = require('../src/services/researchIdentityService');

describe('researchIdentityService SymbolCustom execution contract', () => {
  const baseInput = {
    source: 'symbolCustom',
    strategyType: 'US30_PROBABILITY_RANGE_SCALPER_V1',
    logic: { analyze() { return null; } },
    parameters: { enabled: true },
    dataSnapshot: { snapshotId: 'snapshot-1' },
    timeframes: { entryTimeframe: '5m' },
    simulationContract: { version: 'live_parity_v1' },
  };
  const contractHashes = {
    sharedPortfolio: 'shared-a',
    batchBacktestService: 'batch-a',
    candleTimeLineage: 'lineage-a',
    runner: 'runner-a',
    symbolCustomEngine: 'engine-a',
    executionEligibility: 'eligibility-a',
    executionPolicy: 'execution-policy-a',
    directionControlConfig: 'direction-config-a',
    directionControlEvaluator: 'direction-evaluator-a',
    directionControlSummary: 'direction-summary-a',
    backtestManagement: 'management-a',
    walkForwardEvidence: 'walk-forward-evidence-a',
    promotionEvidenceAssembler: 'evidence-assembler-a',
    promotionEvidenceVerifier: 'evidence-verifier-a',
    optimizer: 'optimizer-a',
    backtestService: 'service-a',
    historicalCandleProvider: 'historical-provider-a',
    liveCandleProvider: 'provider-a',
    liveRuntime: 'runtime-a',
    parityAuditService: 'parity-a',
    historicalCandleService: 'historical-candle-a',
    historicalCandleStore: 'historical-store-a',
    backtestSnapshotService: 'snapshot-a',
    backtestDataQualityService: 'data-quality-a',
    mt5Service: 'mt5-a',
    mt5Bridge: 'bridge-a',
    tradeExecutor: 'executor-a',
    positionMonitor: 'monitor-a',
    mt5Reconciliation: 'reconciliation-a',
    protectiveOrderService: 'protective-a',
    riskManager: 'risk-a',
    strategyDailyStopService: 'daily-stop-a',
    trailingStopService: 'trailing-a',
    instrumentRegistry: 'instruments-a',
    instrumentValuation: 'instrument-valuation-a',
    timeframeUtils: 'timeframe-a',
  };

  test('includes non-null hashes for every SymbolCustom execution-contract component', () => {
    expect(service.SYMBOL_CUSTOM_CONTRACT_FILES.backtestManagement)
      .toMatch(/symbolCustomBacktestManagementService\.js$/);
    expect(service.SYMBOL_CUSTOM_CONTRACT_FILES.backtestService)
      .toMatch(/symbolCustomBacktestService\.js$/);
    expect(service.getSymbolCustomContractHashes()).toEqual({
      brokerValuationContract: expect.stringMatching(/^[a-f0-9]{64}$/),
      brokerSettlementContract: expect.stringMatching(/^[a-f0-9]{64}$/),
      sharedPortfolio: expect.stringMatching(/^[a-f0-9]{64}$/),
      batchBacktestService: expect.stringMatching(/^[a-f0-9]{64}$/),
      candleTimeLineage: expect.stringMatching(/^[a-f0-9]{64}$/),
      runner: expect.stringMatching(/^[a-f0-9]{64}$/),
      symbolCustomEngine: expect.stringMatching(/^[a-f0-9]{64}$/),
      executionEligibility: expect.stringMatching(/^[a-f0-9]{64}$/),
      executionPolicy: expect.stringMatching(/^[a-f0-9]{64}$/),
      directionControlConfig: expect.stringMatching(/^[a-f0-9]{64}$/),
      directionControlEvaluator: expect.stringMatching(/^[a-f0-9]{64}$/),
      directionControlSummary: expect.stringMatching(/^[a-f0-9]{64}$/),
      backtestManagement: expect.stringMatching(/^[a-f0-9]{64}$/),
      walkForwardEvidence: expect.stringMatching(/^[a-f0-9]{64}$/),
      promotionEvidenceAssembler: expect.stringMatching(/^[a-f0-9]{64}$/),
      promotionEvidenceVerifier: expect.stringMatching(/^[a-f0-9]{64}$/),
      optimizer: expect.stringMatching(/^[a-f0-9]{64}$/),
      backtestService: expect.stringMatching(/^[a-f0-9]{64}$/),
      historicalCandleProvider: expect.stringMatching(/^[a-f0-9]{64}$/),
      liveCandleProvider: expect.stringMatching(/^[a-f0-9]{64}$/),
      liveRuntime: expect.stringMatching(/^[a-f0-9]{64}$/),
      parityAuditService: expect.stringMatching(/^[a-f0-9]{64}$/),
      historicalCandleService: expect.stringMatching(/^[a-f0-9]{64}$/),
      historicalCandleStore: expect.stringMatching(/^[a-f0-9]{64}$/),
      backtestSnapshotService: expect.stringMatching(/^[a-f0-9]{64}$/),
      backtestDataQualityService: expect.stringMatching(/^[a-f0-9]{64}$/),
      mt5Service: expect.stringMatching(/^[a-f0-9]{64}$/),
      mt5Bridge: expect.stringMatching(/^[a-f0-9]{64}$/),
      tradeExecutor: expect.stringMatching(/^[a-f0-9]{64}$/),
      positionMonitor: expect.stringMatching(/^[a-f0-9]{64}$/),
      mt5Reconciliation: expect.stringMatching(/^[a-f0-9]{64}$/),
      protectiveOrderService: expect.stringMatching(/^[a-f0-9]{64}$/),
      riskManager: expect.stringMatching(/^[a-f0-9]{64}$/),
      strategyDailyStopService: expect.stringMatching(/^[a-f0-9]{64}$/),
      trailingStopService: expect.stringMatching(/^[a-f0-9]{64}$/),
      instrumentRegistry: expect.stringMatching(/^[a-f0-9]{64}$/),
      instrumentValuation: expect.stringMatching(/^[a-f0-9]{64}$/),
      timeframeUtils: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
  });

  test.each(Object.keys(contractHashes))(
    'changes identity when %s contract changes',
    (component) => {
      const baseline = service.buildResearchIdentity(baseInput, {
        symbolCustomContractHashes: contractHashes,
      });
      const changed = service.buildResearchIdentity(baseInput, {
        symbolCustomContractHashes: {
          ...contractHashes,
          [component]: `${contractHashes[component]}-changed`,
        },
      });
      const baselineExecution = service.buildSymbolCustomExecutionCodeIdentity({
        strategyType: baseInput.strategyType,
        logic: baseInput.logic,
      }, {
        symbolCustomContractHashes: contractHashes,
        kernelHash: 'kernel-a',
      });
      const changedExecution = service.buildSymbolCustomExecutionCodeIdentity({
        strategyType: baseInput.strategyType,
        logic: baseInput.logic,
      }, {
        symbolCustomContractHashes: {
          ...contractHashes,
          [component]: `${contractHashes[component]}-changed`,
        },
        kernelHash: 'kernel-a',
      });

      expect(baseline.identityInputs.version).toBe('research_identity_v3');
      expect(baseline.identityInputs.symbolCustomContractHashes).toEqual(contractHashes);
      expect(changed.researchIdentity).not.toBe(baseline.researchIdentity);
      expect(changedExecution.executionCodeIdentity)
        .not.toBe(baselineExecution.executionCodeIdentity);
    }
  );

  test('builds a stable execution-code identity over the same contract components', () => {
    const identity = service.buildSymbolCustomExecutionCodeIdentity({
      strategyType: baseInput.strategyType,
      logic: baseInput.logic,
    }, { symbolCustomContractHashes: contractHashes, kernelHash: 'kernel-a' });
    expect(identity.executionCodeIdentity).toMatch(/^[a-f0-9]{64}$/);
    expect(identity.executionCodeIdentityInputs).toEqual(expect.objectContaining({
      version: 'symbol_custom_execution_code_v1',
      strategyType: baseInput.strategyType,
      kernelHash: 'kernel-a',
      symbolCustomContractHashes: contractHashes,
    }));
  });

  test.each([
    ['riskConfig', { maxRiskPerTradePct: 0.1 }],
    ['sessionFilter', { enabled: true, sessions: ['new_york'] }],
    ['newsFilter', { enabled: true, beforeMinutes: 30 }],
    ['beConfig', { enabled: true, triggerR: 0.7 }],
    ['entryConfig', { mode: 'next_bar' }],
    ['exitConfig', { timeExitMinutes: 65 }],
    ['executionPolicy', { cooldownBarsAfterLoss: 4 }],
  ])('changes research identity when SymbolCustom %s changes', (field, changedValue) => {
    const baseSymbolCustom = {
      riskConfig: { maxRiskPerTradePct: 0.05 },
      sessionFilter: { enabled: false },
      newsFilter: { enabled: false },
      beConfig: { enabled: false },
      entryConfig: { mode: 'signal_close' },
      exitConfig: { timeExitMinutes: 60 },
      executionPolicy: { cooldownBarsAfterLoss: 3 },
    };
    const baselineRiskContract = service.buildSymbolCustomRiskContract({
      symbolCustom: baseSymbolCustom,
      strategyDailyStop: { enabled: true, consecutiveLossesToStop: 2 },
    });
    const changedRiskContract = service.buildSymbolCustomRiskContract({
      symbolCustom: { ...baseSymbolCustom, [field]: changedValue },
      strategyDailyStop: { enabled: true, consecutiveLossesToStop: 2 },
    });
    const baseline = service.buildResearchIdentity({ ...baseInput, riskContract: baselineRiskContract }, {
      symbolCustomContractHashes: contractHashes,
    });
    const changed = service.buildResearchIdentity({ ...baseInput, riskContract: changedRiskContract }, {
      symbolCustomContractHashes: contractHashes,
    });

    expect(changed.researchIdentity).not.toBe(baseline.researchIdentity);
  });

  test('changes research identity when the resolved strategy daily stop changes', () => {
    const baseline = service.buildResearchIdentity({
      ...baseInput,
      riskContract: service.buildSymbolCustomRiskContract({
        strategyDailyStop: { enabled: true, consecutiveLossesToStop: 2 },
      }),
    }, { symbolCustomContractHashes: contractHashes });
    const changed = service.buildResearchIdentity({
      ...baseInput,
      riskContract: service.buildSymbolCustomRiskContract({
        strategyDailyStop: { enabled: true, consecutiveLossesToStop: 3 },
      }),
    }, { symbolCustomContractHashes: contractHashes });

    expect(changed.researchIdentity).not.toBe(baseline.researchIdentity);
  });
});
