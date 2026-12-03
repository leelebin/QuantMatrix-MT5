'use strict';

// The frozen V1 public-pilot outcome has been exposed and formally rejected.
// This tombstone verifies the immutable audit chain and cannot run a new diagnostic.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const sealedData = require('./fetch-xauusd-comex-price-discovery-lag-v1-data');

const ROOT = path.join(__dirname, '..');
const PREREG_PATH = path.join(ROOT, 'reports', 'xauusd-comex-price-discovery-lag-v1-preregistration.json');
const REPORT_PATH = path.join(ROOT, 'reports', 'xauusd-comex-price-discovery-lag-v1-diagnostic.json');
const ADJUDICATION_PATH = path.join(ROOT, 'reports', 'xauusd-comex-price-discovery-lag-v1-adjudication.json');
const EXECUTED_SOURCE_ARCHIVE_PATH = path.join(
  ROOT,
  'reports',
  'xauusd-comex-price-discovery-lag-v1-executed-diagnostic-ff62261b.js.base64'
);

const EXPECTED = Object.freeze({
  preregSha256: '6cce5ac5e4e2b16cd00cbb94d543aa513631b2d85fc46978df3e3b7c7673b8cf',
  reportFileSha256: '13132949707146b7f0aef36c30edc317f45637c30bcfc127147091b888e49665',
  reportOutcomeSha256: 'a3b17301620e61b7ca530c830dae1d731516f18216953c1316e3a64b19e81edc',
  executedSourceSha256: 'ff62261b0c490e1993905386ee02025f2d1155c667966e8b0da03d468bfd732c',
  adjudicationCoreSha256: '11851937fe9d492b96a99a4bfc2a89a206f90c87350b545bc3d240d5ba963156',
});

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function readRequired(filePath) {
  if (!fs.existsSync(filePath)) throw new Error(`Terminated evidence is missing: ${filePath}`);
  return fs.readFileSync(filePath);
}

function decodeSourceArchive(filePath) {
  const encoded = readRequired(filePath).toString('ascii').trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error(`Executed source archive is not canonical Base64: ${filePath}`);
  }
  const decoded = Buffer.from(encoded, 'base64');
  if (decoded.toString('base64') !== encoded) {
    throw new Error(`Executed source archive does not round-trip: ${filePath}`);
  }
  return decoded;
}

function verifyTerminatedEvidence() {
  const preregBytes = readRequired(PREREG_PATH);
  const reportBytes = readRequired(REPORT_PATH);
  const adjudicationBytes = readRequired(ADJUDICATION_PATH);
  const executedSource = decodeSourceArchive(EXECUTED_SOURCE_ARCHIVE_PATH);
  if (sha256(preregBytes) !== EXPECTED.preregSha256) throw new Error('Frozen preregistration changed');
  if (sha256(reportBytes) !== EXPECTED.reportFileSha256) throw new Error('Frozen diagnostic report changed');
  if (sha256(executedSource) !== EXPECTED.executedSourceSha256) {
    throw new Error('Executed diagnostic-source identity changed');
  }

  const report = JSON.parse(reportBytes);
  const storedOutcomeSha256 = report.outcomeSha256;
  delete report.outcomeSha256;
  const recomputedOutcomeSha256 = sha256(JSON.stringify(report));
  if (storedOutcomeSha256 !== EXPECTED.reportOutcomeSha256
    || recomputedOutcomeSha256 !== EXPECTED.reportOutcomeSha256) {
    throw new Error('Frozen diagnostic outcome hash does not verify');
  }
  if (report.inputs?.preregistrationSha256 !== EXPECTED.preregSha256
    || report.inputs?.diagnosticScriptSha256 !== EXPECTED.executedSourceSha256
    || report.status !== 'pilot_rejected'
    || report.preCodeDecision !== 'NO_CODE_REJECT:public_sample_route') {
    throw new Error('Frozen diagnostic decision contract changed');
  }

  const adjudication = JSON.parse(adjudicationBytes);
  const storedAdjudicationHash = adjudication.adjudicationCoreSha256;
  delete adjudication.adjudicationCoreSha256;
  if (storedAdjudicationHash !== EXPECTED.adjudicationCoreSha256
    || sha256(JSON.stringify(adjudication)) !== EXPECTED.adjudicationCoreSha256
    || adjudication.status !== 'formal_rejection_audited_no_rerun'
    || adjudication.adjudication?.rerunThisIdentity !== false
    || adjudication.invalidControl?.evidentiaryUse !== 'invalid_do_not_use_for_acceptance_or_rejection') {
    throw new Error('Frozen adjudication contract changed');
  }

  const data = sealedData.verifyTerminatedSeal();
  return {
    status: 'terminated_no_rerun',
    decision: 'NO_CODE_REJECT:public_sample_route',
    evidenceLevel: 'public_sample_diagnostic_only_not_E2',
    outcomeSha256: EXPECTED.reportOutcomeSha256,
    adjudicationCoreSha256: EXPECTED.adjudicationCoreSha256,
    data,
    invalidControl: 'shiftedTimePlacebos_and_beatsShiftPlacebo_do_not_use',
    runtimeChangesAuthorized: false,
  };
}

if (require.main === module) {
  try {
    console.log(JSON.stringify(verifyTerminatedEvidence(), null, 2));
  } catch (error) {
    console.error(error.stack || error.message || error);
    process.exitCode = 1;
  }
}

module.exports = {
  ADJUDICATION_PATH,
  EXPECTED,
  REPORT_PATH,
  verifyTerminatedEvidence,
};
