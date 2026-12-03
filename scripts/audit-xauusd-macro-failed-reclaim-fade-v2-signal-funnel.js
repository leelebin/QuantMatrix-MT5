const crypto = require('crypto');
const fs = require('fs');
const Module = require('module');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const V1_SOURCE_PATH = path.join(ROOT, 'scripts', 'diagnose-xauusd-macro-shock-pullback-v1.js');
const V2_SOURCE_PATH = path.join(ROOT, 'scripts', 'research-xauusd-macro-failed-reclaim-fade-v2.js');
const PREREG_PATH = path.join(ROOT, 'reports', 'xauusd-macro-failed-reclaim-fade-v2-preregistration.json');
const V2_REPORT_PATH = path.join(ROOT, 'reports', 'xauusd-macro-failed-reclaim-fade-v2-development.json');
const OUTPUT_PATH = path.join(ROOT, 'reports', 'xauusd-macro-failed-reclaim-fade-v2-signal-funnel.json');
const MINUTE_MS = 60000;
const ENTRY_COST = 0.252;

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function fileHash(filePath) {
  return sha256(fs.readFileSync(filePath));
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function loadInternals() {
  const source = fs.readFileSync(V1_SOURCE_PATH, 'utf8');
  const auditModule = new Module(`${V1_SOURCE_PATH}.failed-reclaim-funnel`, module);
  auditModule.filename = V1_SOURCE_PATH;
  auditModule.paths = Module._nodeModulePaths(path.dirname(V1_SOURCE_PATH));
  auditModule._compile(`${source}\nmodule.exports.__funnel = { loadXauusd, loadMacro, annotateMacro, addAtr, impulseSide, epoch };\n`, V1_SOURCE_PATH);
  return auditModule.exports.__funnel;
}

function failedSide(bar, previous, impulseSide, midpoint) {
  const close = Number(bar.close);
  if (impulseSide === 'BUY'
    && close < Number(bar.open)
    && close < Number(previous.low)
    && close < midpoint) return 'SELL';
  if (impulseSide === 'SELL'
    && close > Number(bar.open)
    && close > Number(previous.high)
    && close > midpoint) return 'BUY';
  return 'NONE';
}

function main() {
  const prereg = readJson(PREREG_PATH);
  const v2Report = readJson(V2_REPORT_PATH);
  if (v2Report.status !== 'v2_rejected' || v2Report.holdout.exposed !== false) {
    throw new Error('Signal funnel requires the rejected V2 report with unexposed holdout');
  }
  const internals = loadInternals();
  const xau = internals.loadXauusd();
  const macro = internals.loadMacro();
  const designEnd = internals.epoch(prereg.split.design.to);
  const m5 = internals.addAtr(internals.annotateMacro(
    xau.m5.filter((bar) => internals.epoch(bar.time) < designEnd),
    macro,
    5
  ));
  const m15 = internals.addAtr(internals.annotateMacro(
    xau.m15.filter((bar) => internals.epoch(bar.time) < designEnd),
    macro,
    15
  ));
  const candidate = {
    macroLookbackObservations: 3,
    macroZThreshold: 0.5,
    macroMode: 'joint_strict',
    m15ImpulseAtr: 1.1,
  };
  const counts = {
    macroAlignedImpulses: 0,
    reclaimAttempts: 0,
    failuresWithin10Minutes: 0,
    failuresWithin20Minutes: 0,
    executableWithin10Minutes: 0,
    executableWithin20Minutes: 0,
    rejectedStructuralStopOver1_5AtrWithin20Minutes: 0,
    rejectedInvalidStopWithin20Minutes: 0,
  };
  const examples = [];
  let m15Index = -1;
  let active = null;

  for (let index = 1; index < m5.length - 1; index += 1) {
    const bar = m5[index];
    while (m15Index + 1 < m15.length && m15[m15Index + 1]._closeTime <= bar._closeTime) {
      m15Index += 1;
      const impulse = m15[m15Index];
      const side = internals.impulseSide(impulse, candidate, 'strategy');
      if (side !== 'NONE') {
        counts.macroAlignedImpulses += 1;
        active = {
          impulse,
          side,
          low: Infinity,
          high: -Infinity,
          attempt: null,
          finished: false,
        };
      }
    }
    if (!active || active.finished) continue;
    const elapsed = (bar._closeTime - active.impulse._closeTime) / MINUTE_MS;
    if (elapsed < 5) continue;
    active.low = Math.min(active.low, Number(bar.low));
    active.high = Math.max(active.high, Number(bar.high));
    const impulseRange = Number(active.impulse.high) - Number(active.impulse.low);
    const midpoint = (Number(active.impulse.high) + Number(active.impulse.low)) / 2;

    if (!active.attempt) {
      if (elapsed > 60) {
        active.finished = true;
        continue;
      }
      const pullback = active.side === 'BUY'
        ? (Number(active.impulse.high) - active.low) / impulseRange
        : (active.high - Number(active.impulse.low)) / impulseRange;
      if (pullback < 0.2 || pullback > 0.55) continue;
      const range = Number(bar.high) - Number(bar.low);
      if (!(range > 0 && Number(bar._atr) > 0)) continue;
      const location = (Number(bar.close) - Number(bar.low)) / range;
      const previous = m5[index - 1];
      const reclaimed = active.side === 'BUY'
        ? Number(bar.close) > Number(bar.open)
          && location >= 0.65
          && Number(bar.close) > Number(previous.high)
          && Number(bar.close) > midpoint
        : Number(bar.close) < Number(bar.open)
          && location <= 0.35
          && Number(bar.close) < Number(previous.low)
          && Number(bar.close) < midpoint;
      if (!reclaimed) continue;
      counts.reclaimAttempts += 1;
      active.attempt = {
        reclaimTime: bar.time,
        closeTime: bar._closeTime,
        high: Number(bar.high),
        low: Number(bar.low),
      };
      continue;
    }

    const attempt = active.attempt;
    attempt.high = Math.max(attempt.high, Number(bar.high));
    attempt.low = Math.min(attempt.low, Number(bar.low));
    const failureMinutes = (bar._closeTime - attempt.closeTime) / MINUTE_MS;
    if (failureMinutes > 20) {
      active.finished = true;
      continue;
    }
    const side = failedSide(bar, m5[index - 1], active.side, midpoint);
    if (side === 'NONE') continue;
    if (failureMinutes <= 10) counts.failuresWithin10Minutes += 1;
    counts.failuresWithin20Minutes += 1;
    const nextBar = m5[index + 1];
    const entryPrice = side === 'BUY'
      ? Number(nextBar.open) + ENTRY_COST
      : Number(nextBar.open) - ENTRY_COST;
    const structuralStop = side === 'BUY'
      ? Math.min(Number(active.impulse.low), attempt.low) - Number(bar._atr) * 0.1
      : Math.max(Number(active.impulse.high), attempt.high) + Number(bar._atr) * 0.1;
    const distance = Math.abs(entryPrice - structuralStop);
    const atrMultiple = distance / Number(bar._atr);
    const executable = distance > 0 && atrMultiple <= 1.5;
    if (executable) {
      if (failureMinutes <= 10) counts.executableWithin10Minutes += 1;
      counts.executableWithin20Minutes += 1;
    } else if (!(distance > 0)) {
      counts.rejectedInvalidStopWithin20Minutes += 1;
    } else {
      counts.rejectedStructuralStopOver1_5AtrWithin20Minutes += 1;
    }
    if (examples.length < 20) {
      examples.push({
        impulseTime: active.impulse.time,
        reclaimTime: attempt.reclaimTime,
        failureTime: bar.time,
        side,
        failureMinutes,
        structuralStopAtr: Number(atrMultiple.toFixed(6)),
        executable,
      });
    }
    active.finished = true;
  }

  const report = {
    generatedAt: new Date().toISOString(),
    status: 'post_outcome_signal_funnel_audit',
    evidenceUse: 'Implementation audit only. It cannot modify or rescue the frozen V2 identity.',
    v2OutcomeSha256: v2Report.outcomeSha256,
    v1SourceSha256: fileHash(V1_SOURCE_PATH),
    v2SourceSha256: fileHash(V2_SOURCE_PATH),
    preregistrationSha256: fileHash(PREREG_PATH),
    window: prereg.split.design,
    holdout: { status: 'not_loaded_not_sampled', exposed: false },
    counts,
    examples,
  };
  report.outcomeSha256 = sha256(JSON.stringify({ counts, examples }));
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: OUTPUT_PATH, counts, outcomeSha256: report.outcomeSha256 }, null, 2));
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
