'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const fetchTombstone = require('../scripts/fetch-xauusd-comex-price-discovery-lag-v1-data');
const diagnosticTombstone = require('../scripts/diagnose-xauusd-comex-price-discovery-lag-v1');

const ROOT = path.join(__dirname, '..');
const PREREG_PATH = path.join(ROOT, 'reports', 'xauusd-comex-price-discovery-lag-v1-preregistration.json');
const REPORT_PATH = path.join(ROOT, 'reports', 'xauusd-comex-price-discovery-lag-v1-diagnostic.json');
const ADJUDICATION_PATH = path.join(ROOT, 'reports', 'xauusd-comex-price-discovery-lag-v1-adjudication.json');
const DIAGNOSTIC_SOURCE_ARCHIVE = path.join(
  ROOT,
  'reports',
  'xauusd-comex-price-discovery-lag-v1-executed-diagnostic-ff62261b.js.base64'
);
const FETCH_SOURCE_ARCHIVE = path.join(
  ROOT,
  'reports',
  'fetch-xauusd-comex-price-discovery-lag-v1-data-76f2b0eb.js.base64'
);

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function decodeCanonicalBase64(filePath) {
  const encoded = fs.readFileSync(filePath, 'ascii').trim();
  expect(encoded).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
  const decoded = Buffer.from(encoded, 'base64');
  expect(decoded.toString('base64')).toBe(encoded);
  return decoded;
}

describe('XAUUSD COMEX price-discovery lag V1 terminated evidence integrity', () => {
  test('pins the exact preregistration identity', () => {
    const bytes = fs.readFileSync(PREREG_PATH);
    expect(sha256(bytes)).toBe(
      '6cce5ac5e4e2b16cd00cbb94d543aa513631b2d85fc46978df3e3b7c7673b8cf'
    );
    const prereg = JSON.parse(bytes);
    expect(prereg).toMatchObject({
      researchId: 'xauusd-comex-price-discovery-lag-v1-20260721',
      status: 'frozen_before_public_pilot_outcome_access',
      preCodeDecision: 'DIAGNOSTIC_ONLY:data_acquisition',
      finalHoldoutExposed: false,
      trialBudget: {
        parameterCandidates: 1,
        robustnessVariants: 1,
        noPostOutcomeExpansion: true,
      },
    });
  });

  test('keeps all runtime and trading implementation boundaries disabled', () => {
    const prereg = JSON.parse(fs.readFileSync(PREREG_PATH));
    expect(prereg.implementationBoundary).toMatchObject({
      strategyLogic: false,
      coreRunnerChanges: false,
      registry: false,
      defaultSeed: false,
      persistence: false,
      paper: false,
      live: false,
      mt5OrBrokerFetch: false,
      tradingActions: false,
    });
  });

  test('preserves the executed fetch source only as canonical Base64', () => {
    expect(sha256(decodeCanonicalBase64(FETCH_SOURCE_ARCHIVE))).toBe(
      '76f2b0ebe2b88d1e35742e82f932427468a6b3beb2a9d3773b65100403efe21e'
    );
    expect(fs.existsSync(path.join(ROOT, 'reports', 'fetch-xauusd-comex-price-discovery-lag-v1-data.js')))
      .toBe(false);
  });

  test('preserves the executed diagnostic source only as canonical Base64', () => {
    expect(sha256(decodeCanonicalBase64(DIAGNOSTIC_SOURCE_ARCHIVE))).toBe(
      'ff62261b0c490e1993905386ee02025f2d1155c667966e8b0da03d468bfd732c'
    );
    expect(fs.existsSync(path.join(
      ROOT,
      'reports',
      'xauusd-comex-price-discovery-lag-v1-executed-diagnostic-ff62261b.js'
    ))).toBe(false);
  });

  test('Base64 source archives are not directly executable Node entry points', () => {
    for (const archivePath of [FETCH_SOURCE_ARCHIVE, DIAGNOSTIC_SOURCE_ARCHIVE]) {
      const result = spawnSync(process.execPath, [archivePath], {
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true,
      });
      expect(result.status).not.toBe(0);
    }
  });

  test('fetch tombstone verifies the fixed archive and all six raw entries without writing', () => {
    expect(fetchTombstone.verifyTerminatedSeal()).toMatchObject({
      status: 'terminated_sealed_verify_only',
      researchId: 'xauusd-comex-price-discovery-lag-v1-20260721',
      manifestSha256: '5b9417e89fcb03d9d6dbf46ec1cd2d3b27e204f1341817cb65451c12037e9711',
      filesVerified: 6,
    });
  });

  test('diagnostic tombstone verifies the rejection and refuses a research rerun', () => {
    expect(diagnosticTombstone.verifyTerminatedEvidence()).toMatchObject({
      status: 'terminated_no_rerun',
      decision: 'NO_CODE_REJECT:public_sample_route',
      evidenceLevel: 'public_sample_diagnostic_only_not_E2',
      invalidControl: 'shiftedTimePlacebos_and_beatsShiftPlacebo_do_not_use',
      runtimeChangesAuthorized: false,
    });
  });

  test('recomputes the immutable diagnostic file and outcome hashes', () => {
    const bytes = fs.readFileSync(REPORT_PATH);
    expect(sha256(bytes)).toBe(
      '13132949707146b7f0aef36c30edc317f45637c30bcfc127147091b888e49665'
    );
    const report = JSON.parse(bytes);
    const stored = report.outcomeSha256;
    delete report.outcomeSha256;
    expect(stored).toBe('a3b17301620e61b7ca530c830dae1d731516f18216953c1316e3a64b19e81edc');
    expect(sha256(JSON.stringify(report))).toBe(stored);
  });

  test('adjudication excludes the invalid placebo fields from evidentiary use', () => {
    const adjudication = JSON.parse(fs.readFileSync(ADJUDICATION_PATH));
    expect(adjudication.invalidControl).toMatchObject({
      fields: [
        'results.shiftedTimePlacebos',
        'gate.checks.beatsShiftPlacebo',
        'gate.maxPlaceboMean',
      ],
      evidentiaryUse: 'invalid_do_not_use_for_acceptance_or_rejection',
    });
    const stored = adjudication.adjudicationCoreSha256;
    delete adjudication.adjudicationCoreSha256;
    expect(stored).toBe('11851937fe9d492b96a99a4bfc2a89a206f90c87350b545bc3d240d5ba963156');
    expect(sha256(JSON.stringify(adjudication))).toBe(stored);
  });

  test('formal rejection rests on six placebo-independent failures and forbids rescue', () => {
    const adjudication = JSON.parse(fs.readFileSync(ADJUDICATION_PATH));
    expect(adjudication.validFindings).toMatchObject({
      mainIndependentEvents: 19,
      minimumIndependentEvents: 30,
      positiveFiveMinuteNetMoveRate: 0.421053,
      meanFiveMinuteNetMoveUsd: -0.435053,
      medianFiveMinuteNetMoveUsd: -0.674,
      topFivePercentRemovedNetFiveMinuteMoveUsd: -12.152,
      unaffectedFailedGates: [
        'eventCount',
        'positiveRate',
        'medianFiveMinute',
        'chronologicalFolds',
        'topFivePercentRemoved',
        'improvesGcImpulseOnly',
      ],
    });
    expect(adjudication.adjudication).toMatchObject({
      rerunThisIdentity: false,
      repairAndRescueThisIdentity: false,
      strategyLogicPermitted: false,
      fullRunnerApplicable: false,
      holdoutApplicable: false,
      paperPermitted: false,
      livePermitted: false,
    });
  });
});
