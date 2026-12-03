'use strict';

const {
  PREREGISTRATION_ID,
  CONTRACT_STATUS,
  UPSTREAM_XTI_OUTCOME,
  CANONICALIZATION,
  PRE_DATA_AUDIT_REJECTED_HASHES,
  GLOBAL_BOUNDARY,
  EXACT_NUMERIC_CONTRACT,
  STRICT_TIMESTAMP_CONTRACT,
  SERIES_HASH_SERIALIZATION_CONTRACT,
  CONSTANT_LABEL_SHIFT_CONTRACT,
  WILDER_ATR14_CONTRACT,
  PHASE_C_EXECUTION_CONTRACT,
  IMPLEMENTATION_LIFECYCLE_CONTRACT,
  NAS100_BASE_SIGNAL,
  NAS100_PERTURBATIONS,
  NAS100_PHASE_C_CANDIDATES,
  FALLBACK_4,
  XAUUSD_BASE_SIGNAL,
  XAUUSD_PERTURBATIONS,
  XAUUSD_PHASE_C_CANDIDATES,
  FALLBACK_5,
  PREREGISTRATION,
  CANONICAL_JSON,
  CANONICAL_HASHES,
  stableStringify,
} = require('../scripts/preregister-ordered-fallbacks-4-5');

describe('ordered fallback 4/5 contract-only preregistration', () => {
  test('freezes the identity, ordering, and unread upstream XTI outcome', () => {
    expect(PREREGISTRATION_ID).toBe(
      'ORDERED_FALLBACKS_4_5_CONTRACT_ONLY_PREREGISTRATION_20260730',
    );
    expect(CONTRACT_STATUS).toBe('CONTRACT_ONLY_FROZEN_DORMANT');
    expect(UPSTREAM_XTI_OUTCOME).toBe('UNKNOWN_NOT_READ');
    expect(PREREGISTRATION.ordering).toEqual({
      fixedRanks: [4, 5],
      activationOrder: [
        'NAS100_M15_VOLATILITY_FEEDBACK_PERSISTENCE_EXPLORATORY_20260730',
        'XAUUSD_M15_ROUND_NUMBER_PIN_RELEASE_EXPLORATORY_20260730',
      ],
      parallelActivation: false,
      resultBasedReordering: 'FORBIDDEN',
      upstreamXtiOutcomeAtFreeze: 'UNKNOWN_NOT_READ',
    });
    expect(FALLBACK_4.rank).toBe(4);
    expect(FALLBACK_5.rank).toBe(5);
    expect(FALLBACK_4.activation.predecessorOutcomeAtFreeze).toBe(
      'UNKNOWN_NOT_READ',
    );
    expect(FALLBACK_5.activation.predecessorOutcomeAtFreeze).toBe(
      'UNKNOWN_NOT_RUN',
    );
    expect(FALLBACK_4.activation.autoActivation).toBe(false);
    expect(FALLBACK_5.activation.autoActivation).toBe(false);
    for (const fallback of [FALLBACK_4, FALLBACK_5]) {
      expect(fallback.input.sealedMetadataStatus).toEqual({
        preExistingExistenceAndHashMetadataKnown: true,
        sealedCandleOrOutcomeBytesOpened: false,
        untouchedFinalHoldoutClaimAllowed: false,
      });
      expect(fallback.input.sealedRule).toMatch(
        /pre-existing full-manifest existence\/hash metadata is known/,
      );
      expect(fallback.phaseC.noFinalHoldoutClaim).toBe(true);
    }
  });

  test('is data-only and declares no filesystem, network, runner, report, runtime, or DB access', () => {
    expect(GLOBAL_BOUNDARY.allowedRuntimeDependencies).toEqual(['crypto']);
    expect(GLOBAL_BOUNDARY).toMatchObject({
      upstreamOutcomeReadBeforeFreeze: false,
      marketDataReadByThisArtifact: false,
      manifestReadByThisArtifact: false,
      candleChunkReadByThisArtifact: false,
      outcomeReadByThisArtifact: false,
      reportReadByThisArtifact: false,
      runtimeReadByThisArtifact: false,
      databaseReadByThisArtifact: false,
      preRegistrationInventoryUsedFullManifestMetadata: true,
      sealed2026ExistenceAndHashMetadataKnownBeforeThisArtifact: true,
      sealed2026PriceRowOhlcSpreadSignalOutcomeBytesOpened: false,
      finalUntouchedHoldoutClaim: false,
      writersPresent: false,
    });
    expect(GLOBAL_BOUNDARY.forbiddenDependencies).toEqual(
      expect.arrayContaining([
        'fs',
        'http',
        'https',
        'net',
        'child_process',
        'symbolCustomBacktestRunnerService',
        'historicalExecutionKernel',
        'backtestSnapshotService',
        'database',
        'reportWriter',
      ]),
    );
    expect(GLOBAL_BOUNDARY.forbiddenActions).toEqual(
      expect.arrayContaining([
        'read_market_data',
        'read_manifest',
        'read_candle_chunk',
        'read_outcome',
        'read_report',
        'read_runtime',
        'read_database',
        'write_report',
        'write_database',
        'start_runner',
      ]),
    );
    const exportedData = {
      GLOBAL_BOUNDARY,
      FALLBACK_4,
      FALLBACK_5,
      PREREGISTRATION,
      CANONICAL_HASHES,
    };
    expect(
      Object.values(exportedData).some((value) => typeof value === 'function'),
    ).toBe(false);
  });

  test('does not select outcomes or register Paper/Live/runtime strategies', () => {
    expect(PREREGISTRATION.noOutcomeSelection).toEqual({
      phaseAOutcomeAccess: 'FORBIDDEN',
      phaseBOutcomeAccess: 'FORBIDDEN',
      phaseCOnlyAfterAllPrerequisites: true,
      bestOnlyOutput: 'FORBIDDEN',
      finalistSelection: 'FORBIDDEN',
      postOutcomeContractMutation: 'FORBIDDEN',
      stoppedIdentityParameterRescue: 'FORBIDDEN',
    });
    expect(PREREGISTRATION.registrationPolicy).toEqual({
      contractOnlyIdentitiesExecutable: false,
      stoppedIdentitiesExecutable: false,
      implementationOnlyAfterOwnPass: true,
      paperOrLivePermission: false,
    });
    for (const fallback of PREREGISTRATION.fallbacks) {
      expect(fallback.phaseA.outcomeAccess).toBe('FORBIDDEN');
      expect(fallback.phaseB.outcomeAccess).toBe('FORBIDDEN');
      expect(fallback.phaseC.finalistSelection).toBe('FORBIDDEN');
      expect(fallback.phaseC.outputRule).toMatch(/output all/i);
      expect(fallback.frontendAfterPass.defaultFlags).toEqual({
        enabled: false,
        paperEnabled: false,
        liveEnabled: false,
        allowLive: false,
        isPrimaryLive: false,
      });
      expect(fallback.frontendAfterPass.lifecycle.preCodeStop).toMatchObject({
        registry: 'DO_NOT_ADD',
        defaults: 'DO_NOT_ADD',
        persistence: 'DO_NOT_ENSURE',
        frontend: 'DO_NOT_CLAIM_VISIBLE',
      });
      expect(
        fallback.frontendAfterPass.lifecycle.preCodeStop.appliesWhen,
      ).toMatch(/exploratory Phase C/);
      expect(
        fallback.frontendAfterPass.lifecycle.implementedThenRejected,
      ).toMatchObject({
        registry: 'RETAIN_BACKTEST_ONLY',
        defaults: 'RETAIN_DISABLED_BACKTEST_ONLY',
        frontend: 'RETAIN_FOR_HUMAN_REPLAY_AND_AUDIT',
        displayNamePrefix: '[Rejected Research]',
        designNotesMarker: 'REJECTED_RESEARCH_IDENTITY',
        deletionForPoorPerformance: 'PROHIBITED',
      });
      expect(
        fallback.frontendAfterPass.lifecycle.browserVisibleClaim,
      ).toMatchObject({
        sourceWiringAloneSufficient: false,
        requiredPersistenceStep:
          'POST /api/symbol-customs/defaults/ensure with body {backtestOnly:true}',
        claimAllowedOnlyAfterAllChecksPass: true,
      });
      expect(
        fallback.frontendAfterPass.lifecycle.browserVisibleClaim
          .requiredApiChecks,
      ).toHaveLength(3);
      expect(
        fallback.frontendAfterPass.lifecycle.browserVisibleClaim
          .requiredBrowserChecks,
      ).toHaveLength(3);
      expect(fallback.frontendAfterPass.lifecycle.immutableRuntimeFlags).toEqual(
        {
          enabled: false,
          paperEnabled: false,
          liveEnabled: false,
          allowLive: false,
          isPrimaryLive: false,
        },
      );
    }
    expect(GLOBAL_BOUNDARY.registrationState).toEqual({
      registry: 'ABSENT_REQUIRED',
      defaults: 'ABSENT_REQUIRED',
      persistence: 'ABSENT_REQUIRED',
      frontend: 'ABSENT_REQUIRED',
      paper: 'PROHIBITED',
      live: 'PROHIBITED',
    });
  });

  test('freezes exact arithmetic, Wilder ATR reset/seed, and Phase A denominators', () => {
    expect(EXACT_NUMERIC_CONTRACT).toMatchObject({
      thresholdComparison:
        'use the written <, <=, >, or >= comparison directly on raw values',
      epsilon: 'FORBIDDEN',
      preComparisonRounding: 'FORBIDDEN',
      decimalStringFormattingForComparison: 'FORBIDDEN',
      exactTimestampComparison:
        'integer epoch difference must equal 900000 milliseconds exactly',
      nonFinitePolicy: 'fail closed before the affected formula or gate',
    });
    expect(STRICT_TIMESTAMP_CONTRACT).toMatchObject({
      acceptedRawType: 'string only',
      acceptedSyntax:
        'exact YYYY-MM-DDTHH:mm:ss.sssZ matching /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$/',
      parseRule:
        'epochMs=Date.parse(rawTime); require Number.isSafeInteger(epochMs) and new Date(epochMs).toISOString()===rawTime',
      semanticLimit:
        'strict Z syntax proves only cache-label representation; it does not prove original broker/source epoch or canonical market-session UTC',
    });
    expect(SERIES_HASH_SERIALIZATION_CONTRACT).toEqual({
      rowOrder:
        'preserve projected source order exactly; never sort, deduplicate, repair, or omit a projected row before hashing',
      projectedColumns: ['time', 'open', 'high', 'low', 'close', 'spread'],
      rowEncoding:
        'JSON.stringify([rawTimeString,rawOpenNumber,rawHighNumber,rawLowNumber,rawCloseNumber,rawSpreadNumber])',
      numberRule:
        'all five numeric fields must be finite Number values and not negative zero; use raw Number values with no rounding, epsilon, toFixed, or decimal reformatting',
      seriesEncoding:
        'join encoded rows with one LF character and no trailing LF',
      digest: 'SHA-256 of exact UTF-8 seriesEncoding bytes, lowercase hex',
      structuralFailure:
        'hash may be recorded for the admitted projection, but any invalid timestamp, non-finite field, negative zero, duplicate, out-of-order row, or geometry error independently fails Phase A',
    });
    expect(CONSTANT_LABEL_SHIFT_CONTRACT).toMatchObject({
      offsetsMs: [-300000, 300000],
      baselineAdmission:
        'first admit only original rows whose strict raw labels are inside the frozen half-open input and whose file path is authorized; never fetch an extra boundary row',
      identityNormalization:
        'subtract the applied offset from every shifted candidate epoch, then compare the exact ordered sequence of normalized candidate epoch plus direction against baseline',
      requiredAgreement:
        'both offsets require identical ordered identities, identical counts, and direction agreement 1.0; month/level concentration gates continue to use original unshifted labels',
      failureStatus: 'STOP_SIGNAL_INSTABILITY',
    });
    expect(WILDER_ATR14_CONTRACT).toEqual({
      period: 14,
      segmentReset:
        'start a new segment after every non-exact M15 transition; no true range or ATR state crosses the transition',
      firstTrueRange:
        'for segment-local index 0, TR_0=high_0-low_0',
      laterTrueRange:
        'for segment-local index j>0, TR_j=max(high_j-low_j,abs(high_j-close_j-1),abs(low_j-close_j-1))',
      seed:
        'ATR14 first exists at segment-local index 13 as arithmeticMean(TR_0 through TR_13)',
      recurrence:
        'for segment-local index j>=14, ATR14_j=(13*ATR14_j-1+TR_j)/14',
      priorOnlyAtEvent:
        'an event at index i uses ATR14_i-1; current event-bar TR never enters its own normalization',
      rounding: 'NONE',
    });
    expect(PHASE_C_EXECUTION_CONTRACT).toEqual({
      rawEntry:
        'candidate timestamp candle raw open before spread, slippage, or commission',
      protectiveActivation:
        'SL and TP are active from the candidate entry candle immediately after its open fill',
      sameBarCollision:
        'if SL and TP are both touched, execute SL first',
      holdBarCounting:
        'the candidate entry candle is holding bar 1; count only observed exact M15 candles',
      timeExit:
        'after maxHoldBars holding candles have closed without SL or TP, emit a close decision and execute it at the next exact M15 open',
      futureGapExclusion: false,
      gapHandling:
        'never remove a trade because a future gap is known; an open trade that encounters a non-exact transition is handled causally at the first observed post-gap open by the shared kernel',
      spreadApplication:
        'effectiveSpreadPrice is a full round-trip price cost applied exactly once as one-half adverse price on entry and one-half adverse price on exit',
      slippageApplication:
        'slippagePerSide is adverse once at entry and once at exit',
      commissionApplication:
        'verified round-turn commission is applied exactly once per completed trade',
      controlParity:
        'every candidate and control uses the same fill, barrier, collision, hold counting, gap, spread, slippage, commission, and applicable swap rules',
    });
    for (const fallback of [FALLBACK_4, FALLBACK_5]) {
      expect(fallback.input.numericContract).toBe(EXACT_NUMERIC_CONTRACT);
      expect(fallback.input.timestampContract).toBe(
        STRICT_TIMESTAMP_CONTRACT,
      );
      expect(fallback.input.seriesHashSerialization).toBe(
        SERIES_HASH_SERIALIZATION_CONTRACT,
      );
      expect(fallback.input.atr14Contract).toBe(WILDER_ATR14_CONTRACT);
      expect(fallback.phaseB.constantLabelShiftTest).toBe(
        CONSTANT_LABEL_SHIFT_CONTRACT,
      );
      expect(fallback.phaseA.comparisonRule).toBe(EXACT_NUMERIC_CONTRACT);
      expect(fallback.phaseA.denominators.projectedRawRows).toMatch(
        /frozen half-open interval/,
      );
      expect(fallback.phaseA.denominators.exactTransitionCount).toMatch(
        /900000 exactly/,
      );
      expect(fallback.phaseA.denominators.causalFeatureReadyRows).toMatch(
        /denominator is structurallyValidRows/,
      );
      expect(fallback.phaseA.denominators.positiveSpreadFieldRate).toMatch(
        /denominator is all structurallyValidRows before gap warmup/,
      );
    }
  });

  test('freezes NAS100 windows, hashes, lineage gates, formulas, support, and budgets', () => {
    expect(FALLBACK_4.input).toMatchObject({
      symbol: 'NAS100',
      timeframe: '15m',
      exactDeltaMs: 900000,
      halfOpen: {
        from: '2023-07-01T00:00:00.000Z',
        toExclusive: '2026-01-01T00:00:00.000Z',
      },
      sealedFrom: '2026-01-01T00:00:00.000Z',
      frozenKnownHashes: {
        manifestSha256:
          '8579b1ca4ccd3eca93b65c7717d35f05bea359deb4586145d5e31d96c49836a8',
        seriesSha256:
          'f8102d5da02b50c5c17d4b193ee82e967b3de5463492e6a08b53998c3a13317f',
        activationRule: 'both hashes must match exactly before Phase A',
      },
      constantLabelShiftInvariant: true,
    });
    expect(FALLBACK_4.phaseA.gates).toMatchObject({
      minimumRows: 57000,
      minimumObservedCacheLabelMonths: 30,
      minimumExactConsecutiveM15Transitions: 56000,
      minimumCausalFeatureReadyRows: 25000,
      minimumPositiveSpreadFieldRate: 0.985,
      maximumFeatureCrossGapCount: 0,
      openedSealedChunk: false,
    });
    expect(NAS100_BASE_SIGNAL).toEqual({
      atrPeriod: 14,
      causalMedianTrueRangeBars: 32,
      minimumShockRangeToPriorAtr: 1.6,
      minimumShockRangeToPriorMedianTrueRange: 1.8,
      minimumShockBodyToRange: 0.65,
      minimumDirectionalCloseLocation: 0.8,
      maximumRetentionAdverseExcursionShockRange: 0.45,
      cooldownExactCandidateBars: 16,
    });
    expect(FALLBACK_4.phaseB.formulas.priorAtr14).toMatch(/through i-1 only/);
    expect(FALLBACK_4.phaseB.formulas.priorMedianTrueRange).toBe(
      'sort the 32 raw complete true ranges i-32 through i-1 ascending within the same exact segment; with zero-based order statistics r[0..31], median32=(r[15]+r[16])/2 using raw values and no rounding',
    );
    expect(FALLBACK_4.phaseB.formulas.candidate).toMatch(
      /candidate OHLC and spread remain unread/,
    );
    expect(FALLBACK_4.phaseB.gates).toMatchObject({
      minimumIndependentEvents: 300,
      minimumDesignEvents: 180,
      minimumValidationEvents: 90,
      minimumMinorityDirectionEvents: 100,
      minimumEventLabelMonths: 24,
      minimumPerturbationCountRatio: 0.65,
      maximumPerturbationCountRatio: 1.35,
      requiredSharedTimestampDirectionAgreement: 1,
      minimumPerturbationJaccard: 0.45,
      allEightPerturbationsRequired: true,
    });
    expect(NAS100_PERTURBATIONS).toHaveLength(8);
    expect(NAS100_PERTURBATIONS.map((row) => row.id)).toEqual([
      'shock_atr_1_40',
      'shock_atr_1_80',
      'shock_median_tr_1_60',
      'shock_median_tr_2_00',
      'shock_body_ratio_0_55',
      'shock_body_ratio_0_75',
      'retention_retrace_0_35',
      'retention_retrace_0_55',
    ]);
    expect(NAS100_PHASE_C_CANDIDATES).toHaveLength(8);
    expect(FALLBACK_4.phaseC.candidateBudget).toBe(8);
    expect(FALLBACK_4.phaseC.futureGapExclusion).toBe(false);
    expect(FALLBACK_4.phaseC.executionContract).toBe(
      PHASE_C_EXECUTION_CONTRACT,
    );
    expect(FALLBACK_4.phaseC.protectiveLevels).toEqual({
      stopDistance:
        'candidate stopATR multiplied by event referenceAtr',
      longStop: 'rawEntryPrice-stopATR*referenceAtr',
      shortStop: 'rawEntryPrice+stopATR*referenceAtr',
      longTarget:
        'rawEntryPrice+targetR*(stopATR*referenceAtr)',
      shortTarget:
        'rawEntryPrice-targetR*(stopATR*referenceAtr)',
      outwardDirectionRequired: true,
    });
    expect(FALLBACK_4.phaseC.timeExit).toBe(
      'maxHoldBars is 4 or 8; entry candle is bar 1; after that numbered bar closes, exit at the next exact M15 open',
    );
    expect(FALLBACK_4.phaseC.costScenarios).toEqual([
      {
        id: 'BASELINE_VERIFIED_ACTUAL_SPREAD_PLUS_0_5_PER_SIDE',
        effectiveSpreadPriceFormula:
          'verifiedActualEntryCandleSpreadPrice',
        effectiveSpreadAppliedCount: 1,
        slippagePerSideIndexPoints: 0.5,
        commission:
          'verified round-turn commission, applied exactly once',
      },
      {
        id: 'STRESS_1_5X_VERIFIED_ACTUAL_SPREAD_PLUS_1_0_PER_SIDE',
        effectiveSpreadPriceFormula:
          '1.5*verifiedActualEntryCandleSpreadPrice',
        effectiveSpreadAppliedCount: 1,
        slippagePerSideIndexPoints: 1,
        commission:
          'verified round-turn commission, applied exactly once',
      },
    ]);
    expect(FALLBACK_4.phaseC.controls).toHaveLength(6);
    for (const control of FALLBACK_4.phaseC.controls) {
      expect(control).toEqual(
        expect.objectContaining({
          id: expect.any(String),
          comparisonClass: expect.any(String),
          eventSource: expect.any(String),
          direction: expect.any(String),
          entry: expect.any(String),
          exitAndCost: expect.stringMatching(/every.*frozen Phase C.*tuple/i),
        }),
      );
    }
    expect(
      FALLBACK_4.phaseC.controls
        .filter((row) => row.comparisonClass === 'MATCHED_ACCEPTANCE_CONTROL')
        .map((row) => row.id),
    ).toEqual([
      'SAME_EVENT_FIXED_LONG',
      'SAME_EVENT_FIXED_SHORT',
      'SAME_EVENT_FIXED_SEED_RANDOM_DIRECTION',
    ]);
    expect(FALLBACK_4.phaseC.controlComparisonRule).toMatch(
      /MATCHED_ACCEPTANCE_CONTROL/,
    );
    expect(FALLBACK_4.phaseC.acceptance).toMatchObject({
      strongestControlPopulation: 'MATCHED_ACCEPTANCE_CONTROL_ONLY',
      minimumProfitFactorLeadOverStrongestMatchedControl: 0.15,
      minimumAverageRLeadOverStrongestMatchedControl: 0.05,
    });
    expect(FALLBACK_4.prePhaseCExecutionContract).toMatchObject({
      required: true,
      statusAtFreeze: 'UNPROVEN_NO_READ',
      missingAnyStatus: 'STOP_EXECUTION_CONTRACT',
      fallbackSpreadConversionAllowed: false,
    });
  });

  test('freezes XAUUSD windows, unresolved input hashes, formulas, support, risk, and budgets', () => {
    expect(FALLBACK_5.input).toMatchObject({
      symbol: 'XAUUSD',
      timeframe: '15m',
      exactDeltaMs: 900000,
      halfOpen: {
        from: '2024-07-01T00:00:00.000Z',
        toExclusive: '2026-01-01T00:00:00.000Z',
      },
      sealedFrom: '2026-01-01T00:00:00.000Z',
      frozenKnownHashes: {
        manifestSha256: 'NOT_USED_DIRECT_PRE_2026_PATH_ALLOWLIST',
        allowlistSha256: 'UNRESOLVED_NOT_READ_AT_PREREGISTRATION',
        seriesSha256: 'UNRESOLVED_NOT_READ_AT_PREREGISTRATION',
      },
      constantLabelShiftInvariant: true,
    });
    expect(FALLBACK_5.input.directPre2026ReadRoute).toMatchObject({
      manifestParsing: 'FORBIDDEN',
      reportParsing: 'FORBIDDEN',
      baseDirectory: 'data/trading/historical_candles/XAUUSD/15m',
    });
    expect(
      FALLBACK_5.input.directPre2026ReadRoute.allowedLabelMonths,
    ).toEqual([
      '2024-07',
      '2024-08',
      '2024-09',
      '2024-10',
      '2024-11',
      '2024-12',
      '2025-01',
      '2025-02',
      '2025-03',
      '2025-04',
      '2025-05',
      '2025-06',
      '2025-07',
      '2025-08',
      '2025-09',
      '2025-10',
      '2025-11',
      '2025-12',
    ]);
    expect(FALLBACK_5.input.directPre2026ReadRoute.pathAdmission).toMatch(
      /reject extra, missing, duplicate, redirected, or 2026-and-later paths/,
    );
    expect(FALLBACK_5.input.metadataKnownBeforeThisArtifact).toMatchObject({
      observedRows: 35099,
      observedLabelMonths: 18,
      observedFailedRanges: 3,
    });
    expect(FALLBACK_5.phaseA.gates).toMatchObject({
      minimumRows: 34000,
      minimumObservedCacheLabelMonths: 18,
      minimumExactConsecutiveM15Transitions: 32000,
      minimumCausalFeatureReadyRows: 24000,
      maximumUnclassifiedOverlappingFailedRanges: 0,
      maximumPriceTickGridViolationCount: 0,
      usd10StepTicksMustBePositiveInteger: true,
      openedSealedChunk: false,
    });
    expect(FALLBACK_5.input.priceTickContract).toMatchObject({
      tickSizeStatusAtFreeze: 'UNPROVEN_NO_READ',
      requiredBeforePhaseB: true,
      normalize:
        'priceTicks=Math.round(rawPrice/verifiedTickSize); require rawPrice===priceTicks*verifiedTickSize exactly or record one tick-grid violation',
      usd10StepTicks:
        'stepTicks=10/verifiedTickSize must be a positive integer exactly',
      evenWindowMedian:
        'sort integer close ticks ascending; medianTwiceTicks=sortedCloseTicks[3]+sortedCloseTicks[4] for the baseline 8-bar pin window',
      exactHalfTie:
        'if lower and upper USD 10 levels have equal doubled tick distance, choose the upper level toward positive infinity',
    });
    expect(XAUUSD_BASE_SIGNAL).toEqual({
      atrPeriod: 14,
      roundNumberStepUsd: 10,
      pinWindowBars: 8,
      minimumPinnedCloses: 6,
      pinRadiusAtr: 0.25,
      minimumLevelTouchBars: 2,
      maximumPinWindowRangeAtr: 2.5,
      minimumReleaseDistanceAtr: 0.5,
      minimumReleaseBodyToRange: 0.65,
      minimumReleaseTrueRangeAtr: 1,
      minimumDirectionalCloseLocation: 0.8,
      cooldownExactCandidateBars: 16,
    });
    expect(FALLBACK_5.phaseB.formulas.pinLevel).toMatch(
      /upper-level exact-half-tie rule/,
    );
    expect(FALLBACK_5.phaseB.formulas.longOutwardStop).toBe(
      'minimum raw low across the pin window minus 0.15*priorAtr14',
    );
    expect(FALLBACK_5.phaseB.formulas.shortOutwardStop).toBe(
      'maximum raw high across the pin window plus 0.15*priorAtr14',
    );
    expect(FALLBACK_5.phaseB.formulas.candidate).toMatch(
      /candidate OHLC and spread remain unread/,
    );
    expect(FALLBACK_5.phaseB.gates).toMatchObject({
      minimumIndependentEvents: 160,
      minimumDesignEvents: 100,
      minimumValidationEvents: 45,
      minimumMinorityDirectionEvents: 60,
      minimumEventLabelMonths: 15,
      minimumDistinctUsd10Levels: 20,
      minimumStructureStopProxyAtr: 0.5,
      maximumStructureStopProxyAtr: 1.5,
      minimumEventsWithinRiskGeometryShare: 0.8,
      minimumPerturbationCountRatio: 0.65,
      maximumPerturbationCountRatio: 1.35,
      minimumPerturbationJaccard: 0.4,
      allEightPerturbationsRequired: true,
    });
    expect(XAUUSD_PERTURBATIONS).toHaveLength(8);
    expect(XAUUSD_PERTURBATIONS.map((row) => row.id)).toEqual([
      'pin_window_6_min_5',
      'pin_window_10_min_7',
      'pin_radius_atr_0_20',
      'pin_radius_atr_0_30',
      'release_distance_atr_0_40',
      'release_distance_atr_0_60',
      'release_body_ratio_0_55',
      'release_body_ratio_0_75',
    ]);
    expect(XAUUSD_PHASE_C_CANDIDATES).toHaveLength(4);
    expect(
      XAUUSD_PHASE_C_CANDIDATES.every(
        (row) => row.stopModel === 'DIRECTIONAL_OUTWARD_PIN_EXTREME_0_15_ATR',
      ),
    ).toBe(true);
    expect(FALLBACK_5.phaseC.candidateBudget).toBe(4);
    expect(FALLBACK_5.phaseC.futureGapExclusion).toBe(false);
    expect(FALLBACK_5.phaseC.executionContract).toBe(
      PHASE_C_EXECUTION_CONTRACT,
    );
    expect(FALLBACK_5.phaseC.directionalOutwardStop).toEqual({
      longStop:
        'minimum raw low across the event pin window minus 0.15*referenceAtr',
      shortStop:
        'maximum raw high across the event pin window plus 0.15*referenceAtr',
      longRiskDistance: 'rawEntryPrice-longStop',
      shortRiskDistance: 'shortStop-rawEntryPrice',
      gate:
        'selected-direction riskDistance/referenceAtr must be inclusively within [0.50,1.50] on raw values or the event fails closed',
      longTarget: 'rawEntryPrice+targetR*longRiskDistance',
      shortTarget: 'rawEntryPrice-targetR*shortRiskDistance',
      outwardDirectionRequired: true,
    });
    expect(FALLBACK_5.phaseC.timeExit).toBe(
      'maxHoldBars is 8 or 16; entry candle is bar 1; after that numbered bar closes, exit at the next exact M15 open',
    );
    expect(FALLBACK_5.phaseC.costScenarios).toEqual([
      {
        id: 'BASELINE_VERIFIED_XAU_COST',
        effectiveSpreadPriceFormula:
          'max(verifiedActualEntryCandleSpreadPrice,0.25)',
        effectiveSpreadAppliedCount: 1,
        slippagePerSideUsd: 0.002,
        commission:
          'verified round-turn commission, applied exactly once',
        swap:
          'verified applicable rollover charge, applied only when the frozen broker rollover boundary is crossed',
      },
      {
        id: 'STRESS_VERIFIED_XAU_COST',
        effectiveSpreadPriceFormula:
          'max(1.5*verifiedActualEntryCandleSpreadPrice,0.35)',
        effectiveSpreadAppliedCount: 1,
        slippagePerSideUsd: 0.005,
        commission:
          'verified round-turn commission, applied exactly once',
        swap:
          'conservative verified one-rollover charge applied to every stress trade',
      },
    ]);
    for (const scenario of FALLBACK_5.phaseC.costScenarios) {
      expect(scenario).not.toHaveProperty('spreadMultiplier');
      expect(scenario.effectiveSpreadAppliedCount).toBe(1);
    }
    expect(FALLBACK_5.phaseC.controls).toHaveLength(6);
    for (const control of FALLBACK_5.phaseC.controls) {
      expect(control).toEqual(
        expect.objectContaining({
          id: expect.any(String),
          comparisonClass: expect.any(String),
          eventSource: expect.any(String),
          direction: expect.any(String),
          entry: expect.any(String),
          stop: expect.any(String),
          exitAndCost: expect.stringMatching(/every.*frozen Phase C/i),
        }),
      );
    }
    expect(
      FALLBACK_5.phaseC.controls
        .filter((row) => row.comparisonClass === 'MATCHED_ACCEPTANCE_CONTROL')
        .map((row) => row.id),
    ).toEqual([
      'SAME_EVENT_FIXED_LONG',
      'SAME_EVENT_FIXED_SHORT',
      'SAME_EVENT_FIXED_SEED_RANDOM_DIRECTION',
    ]);
    const xauMatchedControls = FALLBACK_5.phaseC.controls.filter(
      (row) => row.comparisonClass === 'MATCHED_ACCEPTANCE_CONTROL',
    );
    expect(
      xauMatchedControls.every((row) => (
        row.eventSource
          === 'exact baseline accepted Phase B candidate timestamps after baseline cooldown'
      )),
    ).toBe(true);
    expect(
      xauMatchedControls.every((row) => /baseline strategy event accepted directional riskDistance/.test(row.stop)),
    ).toBe(true);
    expect(FALLBACK_5.phaseC.acceptance).toMatchObject({
      strongestControlPopulation: 'MATCHED_ACCEPTANCE_CONTROL_ONLY',
      minimumProfitFactorLeadOverStrongestMatchedControl: 0.15,
      minimumAverageRLeadOverStrongestMatchedControl: 0.05,
    });
    expect(FALLBACK_5.prePhaseCExecutionContract.requiredLineage).toContain(
      'worst-one-rollover swap treatment for a possible four-hour hold',
    );
  });

  test('freezes canonical hashes and recursive canonical JSON', () => {
    expect(CANONICALIZATION).toBe(
      'recursive_key_sort_json_utf8_sha256_v1',
    );
    expect(PRE_DATA_AUDIT_REJECTED_HASHES).toEqual({
      status: 'PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN',
      fallback4Sha256:
        '45e8b5b507b5640d9c30cec1c057a3d2217edeec5b2352d57413d41be3593cd2',
      fallback5Sha256:
        '36931f66d9b28372e4335b1f70b49e478e01db46a52ffc60a972372017ffd570',
      combinedSha256:
        'e06daf28c30bc93b439e841400813aaab4b8a4369d4cece252f8069e234be120',
      reason:
        'retained audit evidence for the superseded contract before lifecycle, exact Phase C controls/costs, numeric denominators, directional stops, and tick normalization were clarified',
      executable: false,
      activationAllowed: false,
    });
    expect(PREREGISTRATION.supersededContractEvidence).toBe(
      PRE_DATA_AUDIT_REJECTED_HASHES,
    );
    expect(CANONICAL_JSON).toBe(stableStringify(PREREGISTRATION));
    expect(CANONICAL_HASHES).toEqual({
      fallback4Sha256:
        '092896706b109b24348e8ff2c4f71cb60ce9f35a393888092117a3830eee990e',
      fallback5Sha256:
        'be8119052d54ed4ef323200e90428c40ba239560f5fafa0ec98f530404c24db6',
      combinedSha256:
        '03d3599ab4836dfea6acb23961f049337a85745f18d3f520b8c8fbc8e5daaab8',
    });
    expect(Object.isFrozen(PREREGISTRATION)).toBe(true);
    expect(Object.isFrozen(FALLBACK_4.phaseB.formulas)).toBe(true);
    expect(Object.isFrozen(FALLBACK_5.phaseB.formulas)).toBe(true);
  });
});
