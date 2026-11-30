const fs = require('fs');
const path = require('path');

const {
  evaluateSymbolCustomLivePromotion,
  promoteSymbolCustomToLiveReady,
} = require('../src/services/symbolCustomLivePromotionService');

function getArg(name, fallback = null) {
  const index = process.argv.indexOf(name);
  if (index === -1 || index + 1 >= process.argv.length) return fallback;
  return process.argv[index + 1];
}

function hasFlag(name) {
  return process.argv.includes(name);
}

function buildTimestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function resolveOutputPath(apply) {
  const explicit = getArg('--out');
  if (explicit) {
    return path.isAbsolute(explicit) ? explicit : path.resolve(process.cwd(), explicit);
  }

  const mode = apply ? 'apply' : 'dry-run';
  return path.resolve(
    process.cwd(),
    'reports',
    `symbol-custom-live-promotion-${mode}-${buildTimestamp()}.json`
  );
}

async function main() {
  const apply = hasFlag('--apply');
  const symbolCustomId = getArg('--id', process.env.SYMBOL_CUSTOM_PROMOTION_ID);
  const validationReportPath = getArg(
    '--validation-report',
    process.env.SYMBOL_CUSTOM_PROMOTION_VALIDATION_REPORT
      || 'reports/xauusd-ema50-rolling-loss-selected-validation-2026-06-04.json'
  );
  const evidenceManifestPath = getArg(
    '--evidence-manifest',
    process.env.SYMBOL_CUSTOM_PROMOTION_EVIDENCE_MANIFEST
  );
  const approvalPublicKeyPath = getArg(
    '--approval-public-key',
    process.env.SYMBOL_CUSTOM_PROMOTION_APPROVAL_PUBLIC_KEY
  );

  if (!symbolCustomId) {
    throw new Error('Missing SymbolCustom id. Pass --id <symbolCustomId>.');
  }

  const options = {
    symbolCustomId,
    validationReportPath,
    evidenceManifestPath,
    approvalPublicKeyPath,
  };
  const result = apply
    ? await promoteSymbolCustomToLiveReady(options)
    : await evaluateSymbolCustomLivePromotion(options);
  const outputPath = resolveOutputPath(apply);

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`);

  console.log(JSON.stringify({
    reportPath: outputPath,
    mode: result.mode,
    success: result.success,
    eligible: result.eligible,
    applied: result.applied === true,
    decision: result.decision,
    summary: result.summary,
    symbolCustomId: result.symbolCustomId,
    symbolCustomName: result.symbolCustomName,
    evidenceManifestPath: result.evidenceManifestPath,
    evidenceManifestDigest: result.evidenceManifestDigest,
    approvalPublicKeyPath: result.approvalPublicKeyPath,
    flagsBefore: result.flagsBefore,
    flagsAfter: result.flagsAfter,
    plannedPatch: result.plannedPatch,
    appliedPatch: result.appliedPatch,
  }, null, 2));

  if (apply && result.applied !== true) {
    process.exitCode = 1;
  } else if (!result.eligible) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
