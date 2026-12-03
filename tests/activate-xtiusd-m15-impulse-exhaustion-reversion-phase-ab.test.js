'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const subject = require('../scripts/activate-xtiusd-m15-impulse-exhaustion-reversion-phase-ab');

const {
  RESEARCH_ID,
  CONTRACT_KIND,
  EXPECTED_STEP_MS,
  UPSTREAM_CONTRACT,
  ACTIVATION_EVIDENCE,
  WINDOWS,
  REQUIRED_COVERED_RANGES,
  ALLOWED_PRE_2026_CHUNK_MONTHS,
  BASE_PARAMETERS,
  PERTURBATIONS,
  CANDIDATE_OUTPUT_ALLOWLIST,
  PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN,
  POST_IMPLEMENTATION_SOURCE_AUDIT_BLOCKERS,
  POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN,
  PUBLIC_ENTRYPOINT_LOCK_ERROR_CODE,
  REJECTED_ACTIVATION_CONTRACT_V1_SHA256,
  REJECTED_DECLARED_SEMANTICS_V2_SHA256,
  REJECTED_ACTIVATION_CONTRACT_V2_SHA256,
  REJECTED_ACTIVATION_V2_SOURCE_SHA256,
  REJECTED_ACTIVATION_V2_TEST_SHA256,
  SEMANTICS_V1,
  SEMANTICS_V1_SHA256,
  ACTIVATION_RECEIPT_CONTRACT,
  FLAWED_DECLARED_SEMANTICS_V2,
  SEMANTICS_V2,
  FLAWED_ACTIVATION_CONTRACT_V2,
  ACTIVATION_CONTRACT,
  ACTIVATION_CONTRACT_SHA256,
  canonicalJson,
  sha256,
  assertNoOutcomeFields,
  projectInputCandle,
  projectInjectedRows,
  resolveDecisionSpreadPrice,
  normalizeChunkReceipts,
  groupProjectedRowsByMonth,
  buildInputIdentity,
  validateManifestMetadata,
  buildGapResetStructure,
  median,
  buildCausalIndicators,
  candidateTimestampOnly,
  buildRawConfirmationFromBars,
  scanRawConfirmations,
  applyExecutabilityAndIndependence,
  summarizeExecutableEvents,
  buildSignalFunnel,
  compareEventSets,
  compareRowDirectionIdentity,
  auditInjectedRows,
  assertRowsInsideFrozenPreOutcome,
  validateActivationReceipt,
  executeInjectedPhaseAB,
  buildPhaseABReport,
  validatePhaseABReport,
  writeOncePhaseABReport,
  FORENSIC_TEST_ONLY,
} = subject;

const {
  validateActivationReceipt: forensicValidateActivationReceipt,
  executeInjectedPhaseAB: forensicExecuteInjectedPhaseAB,
  buildPhaseABReport: forensicBuildPhaseABReport,
  validatePhaseABReport: forensicValidatePhaseABReport,
} = FORENSIC_TEST_ONLY;

const ROOT = path.resolve(__dirname, '..');
const ACTIVATION_SCRIPT = path.join(
  ROOT,
  'scripts',
  'activate-xtiusd-m15-impulse-exhaustion-reversion-phase-ab.js',
);
const UPSTREAM_SCRIPT = path.join(
  ROOT,
  'scripts',
  'explore-xtiusd-m15-impulse-exhaustion-reversion.js',
);
const START = Date.parse('2024-07-02T01:00:00.000Z');
const LAST_W1_CANDIDATE = Date.parse('2025-07-02T23:45:00.000Z');

function candle(index, overrides = {}, origin = START) {
  return {
    time: origin + index * EXPECTED_STEP_MS,
    open: 70,
    high: 75,
    low: 65,
    close: 70,
    tickVolume: 100,
    spread: 1,
    ...overrides,
  };
}

function bullishBoundaryPattern(origin = START) {
  return {
    preImpulseClose: 70,
    impulseRows: [
      candle(21, {
        open: 70,
        high: 76,
        low: 69,
        close: 75,
        tickVolume: 140,
      }, origin),
      candle(22, {
        open: 75,
        high: 81,
        low: 74,
        close: 80,
        tickVolume: 140,
      }, origin),
      candle(23, {
        open: 80,
        high: 86,
        low: 79,
        close: 85,
        tickVolume: 140,
      }, origin),
      candle(24, {
        open: 85,
        high: 91,
        low: 84,
        close: 90,
        tickVolume: 140,
      }, origin),
    ],
    rejectionBar: candle(25, {
      open: 90,
      high: 91.5,
      low: 86.5,
      close: 88,
      tickVolume: 120,
      spread: 1,
    }, origin),
    confirmationBar: candle(26, {
      open: 88,
      high: 91.5,
      low: 86.5,
      close: 87,
      tickVolume: 110,
      spread: 1,
    }, origin),
    candidateRow: candle(27, {}, origin),
  };
}

function mirrorBar(row) {
  const mirror = (value) => 140 - value;
  return {
    ...row,
    open: mirror(row.open),
    high: mirror(row.low),
    low: mirror(row.high),
    close: mirror(row.close),
  };
}

function buildRawEvent(overrides = {}) {
  const pattern = bullishBoundaryPattern();
  return buildRawConfirmationFromBars({
    ...pattern,
    candidateIndex: 27,
    confirmationIndex: 26,
    segmentId: 0,
    barsSinceGap: 27,
    atrReference: 10,
    priorTrueRangeMedian: 10,
    priorTickVolumeMedian: 100,
    parameters: BASE_PARAMETERS,
    ...overrides,
  });
}

function rowsWithOnePattern(origin = START) {
  const pattern = bullishBoundaryPattern(origin);
  return [
    ...Array.from({ length: 21 }, (_, index) => candle(index, {}, origin)),
    ...pattern.impulseRows,
    pattern.rejectionBar,
    pattern.confirmationBar,
    pattern.candidateRow,
  ];
}

function shaFile(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function validActivationReceipt(overrides = {}) {
  return {
    receiptKind: ACTIVATION_RECEIPT_CONTRACT.receiptKind,
    reportByteSha256: ACTIVATION_EVIDENCE.precedingWriteOnceReportSha256,
    reportByteLength: 12345,
    hashComputedFromReportBytes: true,
    fieldsParsedFromSameReportBytes: true,
    researchId: ACTIVATION_EVIDENCE.precedingResearchId,
    decision: 'STOP_SIGNAL_INSTABILITY',
    phaseCStatus: 'NOT_RUN',
    causalInputBoundaryMaintained: true,
    ...overrides,
  };
}

function validManifestMetadata(overrides = {}) {
  return {
    schemaVersion: 1,
    symbol: 'XTIUSD',
    timeframe: '15m',
    coveredRanges: REQUIRED_COVERED_RANGES.map((range) => ({ ...range })),
    ...overrides,
  };
}

function inputIdentityForProjectedRows(projectedRows, overrides = {}) {
  const grouped = groupProjectedRowsByMonth(projectedRows);
  const chunkReceipts = [...grouped.entries()].map(([monthKey, monthRows]) => ({
    monthKey,
    sourceByteSha256: sha256(Buffer.from(`synthetic-source-${monthKey}`)),
    sourceByteLength: 1000 + monthRows.length,
    projectedRowsSha256: sha256(canonicalJson(monthRows)),
    projectedRowCount: monthRows.length,
    derivedFromSourceBytes: true,
  }));
  return {
    manifestReceipt: {
      sourceByteSha256: UPSTREAM_CONTRACT.manifestSha256,
      sourceByteLength: 4096,
      derivedFromSourceBytes: true,
    },
    chunkReceipts,
    ...overrides,
  };
}

function executeSmall(rows = rowsWithOnePattern()) {
  const projected = projectInjectedRows(rows);
  return forensicExecuteInjectedPhaseAB({
    rows,
    activationReceipt: validActivationReceipt(),
    inputIdentity: inputIdentityForProjectedRows(projected),
    manifestMetadata: validManifestMetadata(),
  });
}

describe('V1/V2 forensic rejection lock and immutable upstream identity', () => {
  test('retains both rejected V1 hashes literally and marks them DO_NOT_RUN', () => {
    expect(SEMANTICS_V1_SHA256).toBe(
      '2c891a1a85331c246284a9561538fcbbaec876bfa476f58a79d4e9728d7b5724',
    );
    expect(REJECTED_ACTIVATION_CONTRACT_V1_SHA256).toBe(
      '31290aceeed0f8c5644bc10a2bd64f0033b9fcfd3c1b58d269d037ecd241c7f4',
    );
    expect(PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN).toEqual(
      expect.objectContaining({
        status: 'PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN',
        rejectedSemanticsV1Sha256: SEMANTICS_V1_SHA256,
        rejectedActivationContractV1Sha256:
          REJECTED_ACTIVATION_CONTRACT_V1_SHA256,
        rejectionRecordedBeforeAnyRealXtiRowRead: true,
        upstreamFrozenContractMutated: false,
      }),
    );
    expect(SEMANTICS_V1.status).toBe('PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN');
  });

  test('preserves the flawed V2 hashes only as rejected evidence', () => {
    expect(FLAWED_DECLARED_SEMANTICS_V2).toEqual(expect.objectContaining({
      supplementKind: 'XTIUSD_M15_PHASE_AB_SEMANTICS_V2',
      status: 'ACTIVE_PRE_DATA_CONTRACT',
    }));
    expect(REJECTED_DECLARED_SEMANTICS_V2_SHA256).toBe(
      '87fecb2a7039859c0f8b228ef1a98af7faae2778bd3a14c8c36a08833e18ccca',
    );
    expect(REJECTED_DECLARED_SEMANTICS_V2_SHA256).toBe(
      sha256(canonicalJson(FLAWED_DECLARED_SEMANTICS_V2)),
    );
    expect(REJECTED_ACTIVATION_CONTRACT_V2_SHA256).toBe(
      '8a6a5c22dcfbf5cb53cc0d135d3c72746400a180a97d838e85152d4ecae6d3b6',
    );
    expect(REJECTED_ACTIVATION_CONTRACT_V2_SHA256).toBe(
      sha256(canonicalJson(FLAWED_ACTIVATION_CONTRACT_V2)),
    );
    expect(REJECTED_ACTIVATION_V2_SOURCE_SHA256).toBe(
      'b2b3bd5bbe08bd8f0b8648a08797523ec60127b12890a4289ff9d204dd526938',
    );
    expect(REJECTED_ACTIVATION_V2_TEST_SHA256).toBe(
      'c1dd0577860a6b7ca694292243bdbd4bb2580685aaa8bb61ba23a2b680266f22',
    );
  });

  test('makes the current V2 and activation status unambiguously DO_NOT_RUN', () => {
    expect(SEMANTICS_V2).toEqual(expect.objectContaining({
      supplementKind: 'XTIUSD_M15_PHASE_AB_SEMANTICS_V2',
      status: 'POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN',
      rejectedDeclaredSemanticsV2Sha256:
        REJECTED_DECLARED_SEMANTICS_V2_SHA256,
    }));
    expect(ACTIVATION_CONTRACT.schemaVersion).toBe(3);
    expect(ACTIVATION_CONTRACT.status).toBe(
      'POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN',
    );
    expect(ACTIVATION_CONTRACT.semanticsSupplement).toEqual(
      expect.objectContaining({
        supplementKind: 'XTIUSD_M15_PHASE_AB_SEMANTICS_V2',
        status: 'POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN',
      }),
    );
    expect(ACTIVATION_CONTRACT_SHA256).toBe(
      sha256(canonicalJson(ACTIVATION_CONTRACT)),
    );
    expect(ACTIVATION_CONTRACT_SHA256).not.toBe(
      REJECTED_ACTIVATION_CONTRACT_V2_SHA256,
    );
  });

  test('records both source-only audits and the sealed-metadata incident', () => {
    expect(POST_IMPLEMENTATION_SOURCE_AUDIT_BLOCKERS.map(({ id }) => id))
      .toEqual([
        'writer_report_state_inconsistency',
        'activation_receipts_attestational_and_missing_nas_predecessor',
        'chunk_receipts_unbound_to_source_bytes',
        'candidate_fields_overread_claim',
        'permissive_time_parser',
        'spread_text_conflict',
        'manifest_outcome_getter_before_audit',
        'incomplete_outcome_blacklist',
        'timestamp_shift_into_hard_island',
        'forged_perturbation_result',
        'missing_executor_source_binding_and_final_decision',
      ]);
    expect(POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN).toEqual(
      expect.objectContaining({
        status: 'POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN',
        sourceAuditCount: 2,
        implementationOrResearchMayResume: false,
        noDataNoOutcomeBoundary: {
          sourceAndTestInspectionOnly: true,
          realMarketDataRowsReadForAudit: false,
          pnlOrFutureOutcomeReadForAudit: false,
          phaseAExecuted: false,
          phaseBExecuted: false,
          phaseCExecuted: false,
          formalReportWritten: false,
        },
        sealedMetadataEnumerationIncident: expect.objectContaining({
          occurred: true,
          sealedChunkBytesOpened: false,
          candleRowsRead: false,
          outcomeValuesRead: false,
        }),
      }),
    );
  });

  test('pins the original contract/script and verifies the original file stayed byte-identical', () => {
    expect(shaFile(UPSTREAM_SCRIPT)).toBe(
      '842606d1b632c3e541c00e4e9d633b9d35744648f147731f03ad51c925c43f5c',
    );
    expect(UPSTREAM_CONTRACT.contractSha256).toBe(
      '9e734259829f5440b85fcc9b506042d1ba54b17f02e4cebe8b0f65db2158577b',
    );
  });

  test('still exports no real manifest/chunk loader or byte reader', () => {
    const source = fs.readFileSync(ACTIVATION_SCRIPT, 'utf8');
    expect(source).not.toMatch(/\breadFileSync\s*\(/);
    expect(source).not.toMatch(/\bcreateReadStream\s*\(/);
    expect(source).not.toMatch(/\bgunzip/);
    expect(source).not.toMatch(/\bMANIFEST_PATH\b/);
    expect(subject.readManifestOnly).toBeUndefined();
    expect(subject.loadPhaseABCache).toBeUndefined();
  });

  test('retains exactly the eight frozen perturbations', () => {
    expect(PERTURBATIONS).toHaveLength(8);
    expect(PERTURBATIONS.map((row) => row.id)).toEqual([
      'impulse_bars_3',
      'impulse_bars_5',
      'minimum_impulse_atr_minus_10pct',
      'minimum_impulse_atr_plus_10pct',
      'impulse_volume_ratio_minus_10pct',
      'impulse_volume_ratio_plus_10pct',
      'rejection_retrace_atr_0_30',
      'rejection_retrace_atr_0_40',
    ]);
  });
});

describe('corrected causal TR, ATR, median, and warmup semantics', () => {
  test('first segment TR is null and ATR14 seeds at offset 14 from TR[1..14]', () => {
    const rows = Array.from({ length: 16 }, (_, index) => candle(index));
    rows[15] = candle(15, {
      open: 70,
      high: 85,
      low: 65,
      close: 80,
    });
    const indicators = buildCausalIndicators(rows, buildGapResetStructure(rows));
    expect(indicators.trueRanges[0]).toBeNull();
    expect(indicators.atr.slice(0, 14)).toEqual(Array(14).fill(null));
    expect(indicators.atr[14]).toBe(10);
    expect(indicators.trueRanges[15]).toBe(20);
    expect(indicators.atr[15]).toBe((10 * 13 + 20) / 14);
  });

  test('strict prior median is unavailable at offset 20 and first available at 21', () => {
    expect(median([4, 1, 3, 2])).toBe(2.5);
    const rows = Array.from({ length: 22 }, (_, index) => candle(index, {
      tickVolume: index + 1,
    }));
    const indicators = buildCausalIndicators(rows, buildGapResetStructure(rows));
    expect(indicators.priorTrueRangeMedian[20]).toBeNull();
    expect(indicators.priorTickVolumeMedian[20]).toBeNull();
    expect(indicators.priorTrueRangeMedian[21]).toBe(10);
    expect(indicators.priorTickVolumeMedian[21]).toBe(11.5);
  });

  test('a non-exact transition resets and repeats offset-14/offset-21 warmups', () => {
    const rows = Array.from({ length: 42 }, (_, index) => candle(index));
    rows[20] = {
      ...rows[20],
      time: rows[19].time + 2 * EXPECTED_STEP_MS,
    };
    for (let index = 21; index < rows.length; index += 1) {
      rows[index] = {
        ...rows[index],
        time: rows[20].time + (index - 20) * EXPECTED_STEP_MS,
      };
    }
    const structure = buildGapResetStructure(rows);
    const indicators = buildCausalIndicators(rows, structure);
    expect(structure.segmentOffsetByIndex[20]).toBe(0);
    expect(indicators.trueRanges[20]).toBeNull();
    expect(indicators.atr[33]).toBeNull();
    expect(indicators.atr[34]).toBe(10);
    expect(indicators.priorTickVolumeMedian[40]).toBeNull();
    expect(indicators.priorTickVolumeMedian[41]).toBe(100);
  });

  test('scanner cannot form an impulse before segment offset 21', () => {
    const tooEarly = rowsWithOnePattern().slice(1);
    const projected = projectInjectedRows(tooEarly);
    expect(scanRawConfirmations(projected)).toHaveLength(0);
    expect(scanRawConfirmations(projectInjectedRows(rowsWithOnePattern())))
      .toHaveLength(1);
  });
});

describe('pre-impulse anchoring, raw boundaries, and candidate non-access', () => {
  test('anchors impulse delta/path to explicitly supplied pre-impulse close', () => {
    const pattern = bullishBoundaryPattern();
    pattern.impulseRows[0] = {
      ...pattern.impulseRows[0],
      open: 69,
    };
    const event = buildRawEvent(pattern);
    expect(event).toEqual(expect.objectContaining({
      impulseNetAtr: 2,
      pathEfficiency: 1,
    }));
    expect(buildRawConfirmationFromBars({
      ...pattern,
      preImpulseClose: undefined,
      candidateIndex: 27,
      confirmationIndex: 26,
      segmentId: 0,
      barsSinceGap: 27,
      atrReference: 10,
      priorTrueRangeMedian: 10,
      priorTickVolumeMedian: 100,
      parameters: BASE_PARAMETERS,
    })).toBeNull();
  });

  test('accepts exact raw sweep, retrace, confirmation, and no-new-extreme equality', () => {
    const event = buildRawEvent();
    expect(event).toEqual(expect.objectContaining({
      impulseDirection: 'BULL',
      direction: 'SHORT',
      directionalBodyShare: 1,
      impulseNetAtr: 2,
      pathEfficiency: 1,
      impulseMeanVolumeRatio: 1.4,
      rejectionSweepAtr: 0.05,
      rejectionRetraceAtr: 0.35,
      confirmationMoveAtr: 0.1,
      provisionalEntryPrice: 87,
      provisionalStopPrice: 92.5,
      provisionalRiskPrice: 5.5,
      provisionalRiskAtr: 0.55,
      decisionSpreadPrice: 0.001,
    }));
  });

  test('an under-boundary value by 1e-12 fails with no epsilon rescue', () => {
    const pattern = bullishBoundaryPattern();
    pattern.rejectionBar = {
      ...pattern.rejectionBar,
      high: 91.5 - 1e-12,
    };
    pattern.confirmationBar = {
      ...pattern.confirmationBar,
      high: 91.5 - 1e-12,
    };
    expect(buildRawEvent(pattern)).toBeNull();
  });

  test('confirmation equality passes but a new impulse-direction extreme fails', () => {
    expect(buildRawEvent()).not.toBeNull();
    const pattern = bullishBoundaryPattern();
    pattern.confirmationBar = {
      ...pattern.confirmationBar,
      high: 91.500001,
    };
    expect(buildRawEvent(pattern)).toBeNull();
  });

  test('bearish mirror uses the same raw formulas and explicit anchor', () => {
    const bullish = bullishBoundaryPattern();
    const event = buildRawConfirmationFromBars({
      preImpulseClose: 70,
      impulseRows: bullish.impulseRows.map(mirrorBar),
      rejectionBar: mirrorBar(bullish.rejectionBar),
      confirmationBar: mirrorBar(bullish.confirmationBar),
      candidateRow: bullish.candidateRow,
      candidateIndex: 27,
      confirmationIndex: 26,
      segmentId: 0,
      barsSinceGap: 27,
      atrReference: 10,
      priorTrueRangeMedian: 10,
      priorTickVolumeMedian: 100,
      parameters: BASE_PARAMETERS,
    });
    expect(event).toEqual(expect.objectContaining({
      impulseDirection: 'BEAR',
      direction: 'LONG',
      rejectionSweepAtr: 0.05,
      rejectionRetraceAtr: 0.35,
      confirmationMoveAtr: 0.1,
    }));
  });

  test('candidate OHLC/spread/result getters remain unread', () => {
    const candidateRow = { time: bullishBoundaryPattern().candidateRow.time };
    [
      'open',
      'high',
      'low',
      'close',
      'tickVolume',
      'spread',
      'spreadPrice',
      'futureReturn',
    ].forEach((field) => {
      Object.defineProperty(candidateRow, field, {
        enumerable: true,
        get() {
          throw new Error(`forbidden candidate getter: ${field}`);
        },
      });
    });
    expect(candidateTimestampOnly(candidateRow)).toBe(candidateRow.time);
    expect(buildRawEvent({ candidateRow })).not.toBeNull();
  });

  test('candidate output remains the exact allowlist with unrounded raw gate values', () => {
    const event = buildRawEvent();
    expect(Object.keys(event).sort()).toEqual(
      [...CANDIDATE_OUTPUT_ALLOWLIST].sort(),
    );
    Object.keys(event).forEach((field) => {
      expect(subject.isOutcomeField(field)).toBe(false);
    });
    expect(event).not.toHaveProperty('candidateOpen');
    expect(event).not.toHaveProperty('exitPrice');
  });
});

describe('strict raw candle numbers and decision spread priority', () => {
  test.each([
    ['open', null],
    ['high', '75'],
    ['low', true],
    ['close', null],
    ['tickVolume', '100'],
    ['tickVolume', -1],
    ['spread', null],
    ['spread', '1'],
    ['spreadPrice', null],
    ['spreadPrice', false],
  ])('rejects raw %s=%p without Number coercion', (field, invalidValue) => {
    const row = candle(0);
    if (field === 'spreadPrice') row.spreadPrice = 0;
    row[field] = invalidValue;
    expect(() => projectInputCandle(row, 0)).toThrow();
  });

  test('generic volume cannot substitute for missing tick volume', () => {
    const row = candle(0);
    delete row.tickVolume;
    row.volume = 999;
    expect(() => projectInputCandle(row, 0)).toThrow(/tickVolume/);
  });

  test('finite zero spreadPrice has priority over nonzero spread points', () => {
    expect(resolveDecisionSpreadPrice({
      spreadPrice: 0,
      spread: 99,
    })).toBe(0);
    expect(resolveDecisionSpreadPrice({
      spread: 4,
    })).toBe(0.004);
    expect(resolveDecisionSpreadPrice({
      spreadPrice: 0.07,
      spread: 99,
    })).toBe(0.07);
  });

  test('recursively rejects nested pnl and futureReturn keys', () => {
    expect(() => projectInputCandle({
      ...candle(0),
      nested: { pnl: 1 },
    }, 0)).toThrow(/nested\.pnl/);
    expect(() => assertNoOutcomeFields([
      { safe: { futureReturn: 0.1 } },
    ])).toThrow(/futureReturn/);
  });
});

describe('cost/risk denominator, cooldown, empty metrics, and bins', () => {
  test('two cost/risk-pass raw confirmations with one cooldown rejection have rate 1', () => {
    const base = buildRawEvent();
    const second = {
      ...base,
      eventId: 'second',
      candidateIndex: 37,
      candidateTime: new Date(START + 37 * EXPECTED_STEP_MS).toISOString(),
      confirmationIndex: 36,
    };
    const filtered = applyExecutabilityAndIndependence([base, second]);
    expect(filtered.events).toHaveLength(1);
    expect(filtered.diagnostics).toEqual(expect.objectContaining({
      rawConfirmationCount: 2,
      provisionalRiskExecutableCount: 2,
      costRiskExecutableCount: 2,
      cooldownRejectedCount: 1,
      independentExecutableCount: 1,
      rawConfirmationToExecutableRate: 1,
    }));
  });

  test('16-bar equality passes and a new segment resets cooldown', () => {
    const base = buildRawEvent();
    const raw = [
      { ...base, eventId: 'a', segmentId: 0, confirmationIndex: 10 },
      { ...base, eventId: 'b', segmentId: 0, confirmationIndex: 26 },
      { ...base, eventId: 'c', segmentId: 1, confirmationIndex: 27 },
    ];
    expect(applyExecutabilityAndIndependence(raw).events.map(
      (row) => row.eventId,
    )).toEqual(['a', 'b', 'c']);
  });

  test('empty rates, shares, Jaccard, agreement, and identity are null and fail closed', () => {
    expect(compareEventSets([], [])).toEqual(expect.objectContaining({
      countRatio: null,
      exactTimestampJaccard: null,
      sharedDirectionAgreement: null,
      emptySetFailClosed: true,
      pass: false,
    }));
    expect(compareRowDirectionIdentity([], [])).toBeNull();
    const event = buildRawEvent();
    const disjoint = {
      ...event,
      eventId: 'disjoint',
      candidateTime: new Date(START + 100 * EXPECTED_STEP_MS).toISOString(),
    };
    expect(compareEventSets([event], [disjoint])).toEqual(
      expect.objectContaining({
        exactTimestampJaccard: 0,
        sharedDirectionAgreement: null,
        pass: false,
      }),
    );
    const summary = summarizeExecutableEvents([], {
      rawConfirmationCount: 0,
      costRiskExecutableCount: 0,
      independentExecutableCount: 0,
      rawConfirmationToExecutableRate: null,
    });
    expect(summary.byMonthShare).toBeNull();
    expect(summary.byBarsSinceGapBinShare).toBeNull();
    expect(summary.maximumSingleMonthEventShare).toBeNull();
    expect(summary.topThreeMonthEventShare).toBeNull();
    expect(summary.maximumSingleBarsSinceGapBinShare).toBeNull();
    expect(buildSignalFunnel([]).summary.rawConfirmationToExecutableRate)
      .toBeNull();
  });

  test('candidate month/window and bars-since-gap bins use candidate time/index only', () => {
    const event = buildRawEvent();
    expect(event.month).toBe('2024-07');
    expect(event.window).toBe('W0');
    expect(event.barsSinceGap).toBe(27);
    expect(event.barsSinceGapBin).toBe('20_39');
    expect(subject.barsSinceGapBin(40)).toBe('40_79');
    expect(subject.barsSinceGapBin(80)).toBe('80_159');
    expect(subject.barsSinceGapBin(160)).toBe('160_PLUS');
  });
});

describe('hard-island authorization and Phase A timestamp-shift gate', () => {
  test('rejects a hard-island candidate event before it reaches the funnel', () => {
    const pattern = bullishBoundaryPattern();
    pattern.candidateRow = {
      time: Date.parse(WINDOWS.hardDataIslandBreak.from),
    };
    expect(buildRawEvent(pattern)).toBeNull();
  });

  test('rejects any injected hard-island row and any row outside W0/W1/W2', () => {
    expect(() => assertRowsInsideFrozenPreOutcome(projectInjectedRows([
      candle(0, { time: WINDOWS.hardDataIslandBreak.from }),
    ]))).toThrow(/hard island|outside W0/i);
    expect(() => assertRowsInsideFrozenPreOutcome(projectInjectedRows([
      candle(0, { time: '2024-07-02T00:45:00.000Z' }),
    ]))).toThrow(/outside the frozen pre-outcome window|outside W0/i);
  });

  test('gap structure explicitly resets between W1 and W2', () => {
    const rows = projectInjectedRows([
      candle(0, { time: '2025-07-02T23:45:00.000Z' }),
      candle(1, { time: '2025-07-17T01:00:00.000Z' }),
    ]);
    const structure = buildGapResetStructure(rows);
    expect(structure.segmentIdByIndex).toEqual([0, 1]);
    expect(structure.segmentOffsetByIndex).toEqual([0, 0]);
  });

  test('normal uniform shifts preserve the exact event row/direction identity', () => {
    const rows = projectInjectedRows(rowsWithOnePattern());
    const shifted = rows.map((row) => ({
      ...row,
      time: row.time + EXPECTED_STEP_MS,
    }));
    expect(compareRowDirectionIdentity(
      buildSignalFunnel(rows).events,
      buildSignalFunnel(shifted).events,
    )).toBe(1);
  });

  test('a +15m shift into the hard island is a Phase A STOP and Phase B is fully NOT_RUN', () => {
    const origin = LAST_W1_CANDIDATE - 27 * EXPECTED_STEP_MS;
    const rows = rowsWithOnePattern(origin);
    expect(scanRawConfirmations(projectInjectedRows(rows))).toHaveLength(1);
    const execution = executeSmall(rows);
    expect(execution.phaseA.status).toBe('STOP_DATA_CONTRACT');
    expect(execution.phaseA.blockers).toContain(
      'constant_timestamp_shift_invariance',
    );
    expect(execution.phaseA.shiftChecks).toContainEqual({
      shiftMinutes: 15,
      rowDirectionIdentity: null,
    });
    expect(execution.phaseB).toEqual({
      status: 'NOT_RUN_PHASE_A_FAILED',
      blockers: ['phase_a_failed'],
      baseline: null,
      perturbations: [],
      perturbationPassCount: 0,
      causalInputBoundaryMaintained: true,
      phaseCExecuted: false,
    });
  });
});

describe('Phase A denominators and hash/receipt data contract', () => {
  test('ATR denominator starts at bars-since-gap 20 and feature usability divides all rows', () => {
    const projected = projectInjectedRows(rowsWithOnePattern());
    const identity = buildInputIdentity(
      projected,
      inputIdentityForProjectedRows(projected),
    );
    const audit = auditInjectedRows(
      projected,
      identity,
      validManifestMetadata(),
    );
    expect(audit.metrics.atrUsableRate).toBe(1);
    expect(audit.metrics.featureUsableCount).toBe(7);
    expect(audit.metrics.usableRateAfterGapReset).toBe(7 / 28);
  });

  test('zero denominators are null and create explicit Phase A blockers', () => {
    const audit = auditInjectedRows([], {
      manifestHashMatchesFrozen: false,
      chunkReceipts: [],
      rowMonthReceiptCoverageExact: false,
    }, validManifestMetadata());
    expect(audit.metrics.exactTransitionShare).toBeNull();
    expect(audit.metrics.spreadUsableRate).toBeNull();
    expect(audit.metrics.atrUsableRate).toBeNull();
    expect(audit.metrics.usableRateAfterGapReset).toBeNull();
    expect(audit.blockers).toEqual(expect.arrayContaining([
      'minimum_exact_transition_share',
      'minimum_spread_usable_rate',
      'minimum_atr_usable_rate',
      'minimum_usable_rate_after_gap_reset',
      'constant_timestamp_shift_invariance',
    ]));
  });

  test('manifest metadata must retain both required coveredRanges', () => {
    const projected = projectInjectedRows(rowsWithOnePattern());
    const identity = buildInputIdentity(
      projected,
      inputIdentityForProjectedRows(projected),
    );
    expect(validateManifestMetadata(
      validManifestMetadata({ coveredRanges: [] }),
      identity,
    ).blockers).toContain('required_covered_ranges');
  });

  test('unrelated or sealed months cannot satisfy the frozen pre-2026 month set', () => {
    const template = {
      sourceByteSha256: 'a'.repeat(64),
      sourceByteLength: 100,
      projectedRowsSha256: 'b'.repeat(64),
      projectedRowCount: 1,
      derivedFromSourceBytes: true,
    };
    expect(() => normalizeChunkReceipts([
      { ...template, monthKey: '2024-06' },
    ])).toThrow(/Unauthorized/);
    expect(() => normalizeChunkReceipts([
      { ...template, monthKey: '2026-01' },
    ])).toThrow(/Unauthorized/);
    expect(() => normalizeChunkReceipts([
      {
        ...template,
        monthKey: '2024-07',
        path: 'forbidden/chunk.json.gz',
      },
    ])).toThrow(/fields differ/);
  });

  test('row-month and chunk receipt coverage must be exact in both directions', () => {
    const projected = projectInjectedRows(rowsWithOnePattern());
    const identity = inputIdentityForProjectedRows(projected);
    identity.chunkReceipts[0] = {
      ...identity.chunkReceipts[0],
      monthKey: '2024-08',
    };
    expect(() => buildInputIdentity(projected, identity)).toThrow(
      /row months and chunk receipt months differ/i,
    );
  });

  test('projected month hashes/counts and overall projected hash fail closed on mismatch', () => {
    const projected = projectInjectedRows(rowsWithOnePattern());
    const badMonthHash = inputIdentityForProjectedRows(projected);
    badMonthHash.chunkReceipts[0] = {
      ...badMonthHash.chunkReceipts[0],
      projectedRowsSha256: '0'.repeat(64),
    };
    expect(() => buildInputIdentity(projected, badMonthHash)).toThrow(
      /Projected rows hash mismatch/,
    );
    const badOverallHash = inputIdentityForProjectedRows(projected, {
      expectedProjectedSeriesSha256: '0'.repeat(64),
    });
    expect(() => buildInputIdentity(projected, badOverallHash)).toThrow(
      /Projected series hash mismatch/,
    );
  });

  test('byte receipts are structural attestations and remain unverified until a future byte loader', () => {
    const projected = projectInjectedRows(rowsWithOnePattern());
    const identity = buildInputIdentity(
      projected,
      inputIdentityForProjectedRows(projected),
    );
    expect(identity).toEqual(expect.objectContaining({
      manifestHashMatchesFrozen: true,
      rowMonthReceiptCoverageExact: true,
      receiptVerificationStatus:
        'STRUCTURE_AND_PROJECTED_ROWS_VERIFIED_SOURCE_BYTES_NOT_OPENED',
    }));
    expect(identity.manifestReceipt).toEqual(expect.objectContaining({
      derivedFromSourceBytes: true,
      sourceByteLength: 4096,
    }));
    expect(SEMANTICS_V2.receiptBoundary)
      .toEqual(expect.objectContaining({
        injectedReceiptsRemainUnverifiedUntilFutureByteLoader: true,
      }));
  });

  test('only an exact 18-month receipt set can clear the manifest month gate', () => {
    const projected = projectInjectedRows(rowsWithOnePattern());
    const identity = buildInputIdentity(
      projected,
      inputIdentityForProjectedRows(projected),
    );
    const metadataAudit = validateManifestMetadata(
      validManifestMetadata(),
      identity,
    );
    expect(ALLOWED_PRE_2026_CHUNK_MONTHS).toHaveLength(18);
    expect(metadataAudit.blockers).toContain('exact_pre_2026_chunk_months');

    const exactMonthRows = ALLOWED_PRE_2026_CHUNK_MONTHS.map((monthKey) => (
      candle(0, {
        time: monthKey === '2024-07'
          ? '2024-07-02T01:00:00.000Z'
          : `${monthKey}-01T00:00:00.000Z`,
      })
    ));
    const exactProjected = projectInjectedRows(exactMonthRows);
    const exactIdentity = buildInputIdentity(
      exactProjected,
      inputIdentityForProjectedRows(exactProjected),
    );
    expect(validateManifestMetadata(
      validManifestMetadata(),
      exactIdentity,
    ).blockers).not.toContain('exact_pre_2026_chunk_months');
  });
});

describe('post-implementation public entrypoint lock', () => {
  test('keeps the old receipt/report logic available only for synthetic forensics', () => {
    expect(
      forensicValidateActivationReceipt(validActivationReceipt()),
    ).toEqual(validActivationReceipt());
    expect(() => forensicValidateActivationReceipt(validActivationReceipt({
      reportByteSha256: '0'.repeat(64),
    }))).toThrow(/byte hash mismatch/);

    const execution = executeSmall();
    expect(execution.phaseA.status).toBe('STOP_DATA_CONTRACT');
    expect(execution.phaseB.status).toBe('NOT_RUN_PHASE_A_FAILED');
    const report = forensicBuildPhaseABReport(execution);
    expect(forensicValidatePhaseABReport(report)).toBe(report);

    const contaminated = JSON.parse(JSON.stringify(report));
    contaminated.phaseA.metrics.nested = {
      pnl: 1,
      deeper: [{ futureReturn: 2 }],
    };
    expect(() => forensicValidatePhaseABReport(contaminated)).toThrow(
      /Forbidden outcome field/,
    );
  });

  test.each([
    ['validateActivationReceipt', validateActivationReceipt],
    ['runInjectedPhaseB', subject.runInjectedPhaseB],
    ['executeInjectedPhaseAB', executeInjectedPhaseAB],
    ['buildPhaseABReport', buildPhaseABReport],
    ['validatePhaseABReport', validatePhaseABReport],
    ['writeOncePhaseABReport', writeOncePhaseABReport],
  ])('%s throws the permanent lock before inspecting any input', (
    entrypoint,
    invoke,
  ) => {
    let inspected = false;
    const trap = new Proxy({}, {
      get() {
        inspected = true;
        throw new Error('input getter must not be reached');
      },
      ownKeys() {
        inspected = true;
        throw new Error('input keys must not be reached');
      },
      getOwnPropertyDescriptor() {
        inspected = true;
        throw new Error('input descriptor must not be reached');
      },
    });
    expect(() => invoke(trap, trap)).toThrow(
      new RegExp(PUBLIC_ENTRYPOINT_LOCK_ERROR_CODE),
    );
    expect(inspected).toBe(false);
    try {
      invoke();
    } catch (error) {
      expect(error).toEqual(expect.objectContaining({
        code: PUBLIC_ENTRYPOINT_LOCK_ERROR_CODE,
        status: 'POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN',
        entrypoint,
      }));
    }
  });

  test('exports no writer capable of persisting a Phase A/B report', () => {
    expect(FORENSIC_TEST_ONLY.writeOncePhaseABReport).toBeUndefined();
    expect(ACTIVATION_CONTRACT).toEqual(expect.objectContaining({
      publicExecutionAllowed: false,
      publicReportBuildAllowed: false,
      publicReportValidationAllowed: false,
      publicReportWriteAllowed: false,
      formalReportWritten: false,
    }));
  });
});
