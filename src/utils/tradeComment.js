const KNOWN_STRATEGY_NAMES = [
  'TrendFollowing',
  'MeanReversion',
  'Momentum',
  'Breakout',
  'MultiTimeframe',
  'VolumeFlowHybrid',
];

const TRUNCATED_STRATEGY_LENGTH = 13;
const BROKER_COMMENT_MAX_LENGTH = 31;
const SYMBOL_CUSTOM_STRATEGY_LABEL = 'SC';

function normalizeStrategyKey(strategy = '') {
  return String(strategy || '').trim().replace(/[\s_-]+/g, '').toLowerCase();
}

const STRATEGY_NAME_ALIASES = new Map();
KNOWN_STRATEGY_NAMES.forEach((name) => {
  STRATEGY_NAME_ALIASES.set(normalizeStrategyKey(name), name);
  const truncated = name.slice(0, TRUNCATED_STRATEGY_LENGTH);
  if (truncated && truncated !== name) {
    STRATEGY_NAME_ALIASES.set(normalizeStrategyKey(truncated), name);
  }
});

function normalizeStrategyName(strategy = '') {
  const raw = String(strategy || '').trim();
  if (!raw) return '';

  const key = normalizeStrategyKey(raw);
  const directMatch = STRATEGY_NAME_ALIASES.get(key);
  if (directMatch) return directMatch;

  const prefixMatch = KNOWN_STRATEGY_NAMES.find((name) => {
    const canonicalKey = normalizeStrategyKey(name);
    return canonicalKey.startsWith(key) || key.startsWith(canonicalKey);
  });

  return prefixMatch || raw;
}

function getStrategyNameAliases(strategy = '') {
  const canonical = normalizeStrategyName(strategy);
  if (!canonical) return [];

  const aliases = new Set([canonical]);
  const truncated = canonical.slice(0, TRUNCATED_STRATEGY_LENGTH);
  if (truncated && truncated !== canonical) aliases.add(truncated);

  const raw = String(strategy || '').trim();
  if (raw) aliases.add(raw);

  return [...aliases];
}

function parseStrategyFromBrokerComment(comment = '') {
  const parts = String(comment || '').split('|').map((part) => part.trim()).filter(Boolean);
  return parts.length >= 2 ? normalizeStrategyName(parts[1]) : null;
}

function isSymbolCustomSignal(signal = {}) {
  return signal.source === 'symbolCustom' || signal.strategyType === 'SymbolCustom' || Boolean(signal.symbolCustomName);
}

function formatConfidence(value) {
  return Number.isFinite(value) ? Number(value).toFixed(2) : 'NA';
}

function buildSymbolCustomBrokerComment(signal = {}, prefix = 'QM') {
  const symbol = String(signal.symbol || 'SYM').replace(/[^A-Za-z0-9]/g, '').slice(0, 10) || 'SYM';
  const side = String(signal.signal || signal.type || 'NA').toUpperCase().slice(0, 1) || 'N';
  const confidence = formatConfidence(signal.confidence);
  const raw = [prefix, SYMBOL_CUSTOM_STRATEGY_LABEL, symbol, side, confidence].join('|');
  return raw.slice(0, BROKER_COMMENT_MAX_LENGTH);
}

function buildBrokerComment(signal = {}, prefix = 'QM') {
  if (isSymbolCustomSignal(signal)) {
    return buildSymbolCustomBrokerComment(signal, prefix);
  }

  const strategy = normalizeStrategyName(signal.strategy || 'Strategy') || 'Strategy';
  const side = signal.signal || signal.type || 'NA';
  const confidence = formatConfidence(signal.confidence);
  const raw = [prefix, strategy, side, confidence].join('|');
  return raw.length <= BROKER_COMMENT_MAX_LENGTH ? raw : raw.slice(0, BROKER_COMMENT_MAX_LENGTH);
}

function buildTradeComment(signal = {}, fallbackComment = '') {
  const strategy = normalizeStrategyName(signal.strategy || parseStrategyFromBrokerComment(fallbackComment) || 'Unknown') || 'Unknown';
  const side = signal.signal || signal.type || null;
  const confidence = Number.isFinite(signal.confidence)
    ? `${Math.round(Number(signal.confidence) * 100)}%`
    : null;
  const reason = String(signal.reason || '').trim();

  const parts = [`Strategy=${strategy}`];
  if (side) parts.push(`Signal=${side}`);
  if (confidence) parts.push(`Confidence=${confidence}`);
  if (reason) parts.push(`Reason=${reason}`);

  return parts.join(' | ');
}

module.exports = {
  normalizeStrategyName,
  getStrategyNameAliases,
  parseStrategyFromBrokerComment,
  buildBrokerComment,
  buildTradeComment,
};
