// One switch per SymbolCustom config: off / paper / live.
// "live" also keeps the paper shadow running so live and paper can be compared.
// The legacy booleans (paperEnabled, liveEnabled, allowLive, isPrimaryLive) are
// kept only as mirrors of runMode so old reports and records stay readable.

const RUN_MODE_OFF = 'off';
const RUN_MODE_PAPER = 'paper';
const RUN_MODE_LIVE = 'live';
const RUN_MODES = Object.freeze([RUN_MODE_OFF, RUN_MODE_PAPER, RUN_MODE_LIVE]);
const LIVE_READY_STATUSES = Object.freeze(['validated', 'live_ready']);
const LEGACY_FLAG_FIELDS = Object.freeze(['paperEnabled', 'liveEnabled', 'isPrimaryLive', 'allowLive']);

function normalizeRunMode(value) {
  const mode = String(value == null ? '' : value).trim().toLowerCase();
  return RUN_MODES.includes(mode) ? mode : null;
}

// Records written before runMode existed: live only when all three legacy live
// flags agree (the old runtime required all three), paper when paperEnabled.
function deriveRunModeFromLegacyFlags(record = {}) {
  if (record.liveEnabled === true && record.allowLive === true && record.isPrimaryLive === true) {
    return RUN_MODE_LIVE;
  }
  if (record.paperEnabled === true) return RUN_MODE_PAPER;
  return RUN_MODE_OFF;
}

function getRunMode(record = {}) {
  return normalizeRunMode(record && record.runMode) || deriveRunModeFromLegacyFlags(record || {});
}

function legacyFlagsForRunMode(mode) {
  const normalized = normalizeRunMode(mode) || RUN_MODE_OFF;
  const live = normalized === RUN_MODE_LIVE;
  return {
    paperEnabled: normalized !== RUN_MODE_OFF,
    liveEnabled: live,
    allowLive: live,
    isPrimaryLive: live,
  };
}

function runsPaper(record) {
  const mode = getRunMode(record);
  return mode === RUN_MODE_PAPER || mode === RUN_MODE_LIVE;
}

function runsLive(record) {
  return getRunMode(record) === RUN_MODE_LIVE;
}

module.exports = {
  RUN_MODE_OFF,
  RUN_MODE_PAPER,
  RUN_MODE_LIVE,
  RUN_MODES,
  LIVE_READY_STATUSES,
  LEGACY_FLAG_FIELDS,
  normalizeRunMode,
  deriveRunModeFromLegacyFlags,
  getRunMode,
  legacyFlagsForRunMode,
  runsPaper,
  runsLive,
};
