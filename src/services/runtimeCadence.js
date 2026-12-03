// Shared cadence and instrument-category helpers for the position monitors
// (live positionMonitor and the paper execution service). These used to live in
// assignmentRuntimeService together with the legacy classic-strategy scanner.
const { getInstrument, INSTRUMENT_CATEGORIES } = require('../config/instruments');

const CATEGORY_GROUPS = Object.freeze({
  FOREX: 'forex',
  METALS: 'metals',
  ENERGY: 'energy',
  CRYPTO: 'crypto',
  INDICES: 'indices',
});

const POSITION_STATE_PRIORITY = Object.freeze([
  'news_fast_mode',
  'just_opened',
  'protected',
  'normal',
]);

const POSITION_MONITOR_CADENCE_MS = Object.freeze({
  [CATEGORY_GROUPS.FOREX]: Object.freeze({
    just_opened: Object.freeze({ lightCadenceMs: 15 * 1000, heavyCadenceMs: 60 * 1000 }),
    normal: Object.freeze({ lightCadenceMs: 30 * 1000, heavyCadenceMs: 180 * 1000 }),
    protected: Object.freeze({ lightCadenceMs: 60 * 1000, heavyCadenceMs: 180 * 1000 }),
    news_fast_mode: Object.freeze({ lightCadenceMs: 15 * 1000, heavyCadenceMs: 60 * 1000 }),
  }),
  [CATEGORY_GROUPS.METALS]: Object.freeze({
    just_opened: Object.freeze({ lightCadenceMs: 15 * 1000, heavyCadenceMs: 60 * 1000 }),
    normal: Object.freeze({ lightCadenceMs: 15 * 1000, heavyCadenceMs: 60 * 1000 }),
    protected: Object.freeze({ lightCadenceMs: 30 * 1000, heavyCadenceMs: 180 * 1000 }),
    news_fast_mode: Object.freeze({ lightCadenceMs: 15 * 1000, heavyCadenceMs: 60 * 1000 }),
  }),
  [CATEGORY_GROUPS.ENERGY]: Object.freeze({
    just_opened: Object.freeze({ lightCadenceMs: 15 * 1000, heavyCadenceMs: 60 * 1000 }),
    normal: Object.freeze({ lightCadenceMs: 15 * 1000, heavyCadenceMs: 60 * 1000 }),
    protected: Object.freeze({ lightCadenceMs: 30 * 1000, heavyCadenceMs: 180 * 1000 }),
    news_fast_mode: Object.freeze({ lightCadenceMs: 15 * 1000, heavyCadenceMs: 60 * 1000 }),
  }),
  [CATEGORY_GROUPS.CRYPTO]: Object.freeze({
    just_opened: Object.freeze({ lightCadenceMs: 15 * 1000, heavyCadenceMs: 60 * 1000 }),
    normal: Object.freeze({ lightCadenceMs: 15 * 1000, heavyCadenceMs: 60 * 1000 }),
    protected: Object.freeze({ lightCadenceMs: 30 * 1000, heavyCadenceMs: 180 * 1000 }),
    news_fast_mode: Object.freeze({ lightCadenceMs: 15 * 1000, heavyCadenceMs: 60 * 1000 }),
  }),
  [CATEGORY_GROUPS.INDICES]: Object.freeze({
    just_opened: Object.freeze({ lightCadenceMs: 15 * 1000, heavyCadenceMs: 60 * 1000 }),
    normal: Object.freeze({ lightCadenceMs: 15 * 1000, heavyCadenceMs: 60 * 1000 }),
    protected: Object.freeze({ lightCadenceMs: 30 * 1000, heavyCadenceMs: 180 * 1000 }),
    news_fast_mode: Object.freeze({ lightCadenceMs: 15 * 1000, heavyCadenceMs: 60 * 1000 }),
  }),
});

const warnedCategoryFallbacks = new Set();

function toIsoOrNull(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function mapCategoryToGroup(rawCategory) {
  switch (rawCategory) {
    case INSTRUMENT_CATEGORIES.METALS:
      return CATEGORY_GROUPS.METALS;
    case INSTRUMENT_CATEGORIES.ENERGY:
      return CATEGORY_GROUPS.ENERGY;
    case INSTRUMENT_CATEGORIES.CRYPTO:
      return CATEGORY_GROUPS.CRYPTO;
    case INSTRUMENT_CATEGORIES.INDICES:
      return CATEGORY_GROUPS.INDICES;
    case INSTRUMENT_CATEGORIES.FOREX_MAJOR:
    case INSTRUMENT_CATEGORIES.FOREX_CROSS:
      return CATEGORY_GROUPS.FOREX;
    default:
      return null;
  }
}

function warnCategoryFallbackOnce(symbol, rawCategory, source = 'runtime') {
  const key = `${source}:${symbol}:${rawCategory || 'null'}`;
  if (warnedCategoryFallbacks.has(key)) {
    return;
  }

  warnedCategoryFallbacks.add(key);
  console.warn(
    `[Runtime] Unknown instrument category for ${symbol}: ${rawCategory || 'null'}; falling back to forex cadence`
  );
}

function resolveCategoryContext(symbol, rawCategory = undefined, { warnSource = null } = {}) {
  const instrument = getInstrument(symbol);
  const categoryValue = rawCategory !== undefined ? rawCategory : instrument?.category;
  const mapped = mapCategoryToGroup(categoryValue);
  if (mapped) {
    return {
      category: mapped,
      rawCategory: categoryValue || null,
      categoryFallback: false,
    };
  }

  if (warnSource) {
    warnCategoryFallbackOnce(symbol, categoryValue, warnSource);
  }

  return {
    category: CATEGORY_GROUPS.FOREX,
    rawCategory: categoryValue || null,
    categoryFallback: true,
  };
}

function getPositionCadenceProfile(category = CATEGORY_GROUPS.FOREX, state = 'normal') {
  const categoryProfile = POSITION_MONITOR_CADENCE_MS[category] || POSITION_MONITOR_CADENCE_MS[CATEGORY_GROUPS.FOREX];
  return categoryProfile[state] || categoryProfile.normal;
}

function getScanReason(state = 'normal', forcedSync = false) {
  if (forcedSync) {
    return 'forced_sync';
  }

  if (state === 'news_fast_mode') return 'news_fast_mode';
  if (state === 'just_opened') return 'just_opened';
  if (state === 'protected') return 'protected';
  return 'cadence';
}

function normalizeAssignmentScope(scope) {
  return String(scope || 'paper').toLowerCase() === 'live' ? 'live' : 'paper';
}

function getFastMonitorIntervalMsForPositions(positions = []) {
  let fastestInterval = 30 * 1000;

  for (const position of positions) {
    const instrument = getInstrument(position.symbol);
    const categoryContext = resolveCategoryContext(position.symbol, instrument?.category);
    const cadence = getPositionCadenceProfile(categoryContext.category, 'normal').lightCadenceMs;
    if (cadence < fastestInterval) {
      fastestInterval = cadence;
    }
  }

  return fastestInterval;
}

module.exports = {
  CATEGORY_GROUPS,
  POSITION_STATE_PRIORITY,
  POSITION_MONITOR_CADENCE_MS,
  getFastMonitorIntervalMsForPositions,
  getPositionCadenceProfile,
  getScanReason,
  normalizeAssignmentScope,
  resolveCategoryContext,
  toIsoOrNull,
  warnCategoryFallbackOnce,
};
