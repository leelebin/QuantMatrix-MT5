const fs = require('fs');
const Module = require('module');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PARENT_AUDIT_PATH = path.join(ROOT, 'scripts', 'audit-xauusd-macro-failed-reclaim-fade-v2-signal-funnel.js');

function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) {
    throw new Error(`Reviewed V3 funnel transform expected exactly one match: ${before}`);
  }
  return source.replace(before, after);
}

function buildV3AuditSource() {
  let source = fs.readFileSync(PARENT_AUDIT_PATH, 'utf8');
  source = replaceOnce(
    source,
    "research-xauusd-macro-failed-reclaim-fade-v2.js",
    "research-xauusd-macro-failed-reclaim-local-stop-v3.js"
  );
  source = replaceOnce(
    source,
    "xauusd-macro-failed-reclaim-fade-v2-preregistration.json",
    "xauusd-macro-failed-reclaim-local-stop-v3-preregistration.json"
  );
  source = replaceOnce(
    source,
    "xauusd-macro-failed-reclaim-fade-v2-development.json",
    "xauusd-macro-failed-reclaim-local-stop-v3-development.json"
  );
  source = replaceOnce(
    source,
    "xauusd-macro-failed-reclaim-fade-v2-signal-funnel.json",
    "xauusd-macro-failed-reclaim-local-stop-v3-signal-funnel.json"
  );
  source = replaceOnce(source, "v2Report.status !== 'v2_rejected'", "v2Report.status !== 'v3_rejected'");
  source = replaceOnce(
    source,
    'Math.min(Number(active.impulse.low), attempt.low)',
    'attempt.low'
  );
  source = replaceOnce(
    source,
    'Math.max(Number(active.impulse.high), attempt.high)',
    'attempt.high'
  );
  source = replaceOnce(
    source,
    "status: 'post_outcome_signal_funnel_audit'",
    "status: 'post_outcome_local_stop_signal_funnel_audit'"
  );
  source = replaceOnce(
    source,
    "evidenceUse: 'Implementation audit only. It cannot modify or rescue the frozen V2 identity.'",
    "evidenceUse: 'Implementation audit only. It cannot modify or rescue the frozen V3 identity.'"
  );
  source = replaceOnce(source, 'v2OutcomeSha256: v2Report.outcomeSha256', 'v3OutcomeSha256: v2Report.outcomeSha256');
  source = replaceOnce(source, 'v2SourceSha256: fileHash(V2_SOURCE_PATH)', 'v3SourceSha256: fileHash(V2_SOURCE_PATH)');
  return source;
}

function main() {
  const transformed = buildV3AuditSource();
  const auditModule = new Module(`${PARENT_AUDIT_PATH}.local-stop-v3`, module);
  auditModule.filename = PARENT_AUDIT_PATH;
  auditModule.paths = Module._nodeModulePaths(path.dirname(PARENT_AUDIT_PATH));
  auditModule._compile(`${transformed}\nmain();\n`, PARENT_AUDIT_PATH);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}

module.exports = { buildV3AuditSource };
