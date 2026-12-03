const { isSymbolCustomRegistered } = require('../symbolCustom/registry');
const { PLACEHOLDER_SYMBOL_CUSTOM } = require('../symbolCustom/logics/PlaceholderSymbolCustom');

function resolveLogicName(record = {}) {
  return String(
    record.logicName
    || record.registryLogicName
    || record.symbolCustomName
    || ''
  ).trim();
}

function getEligibility(record = {}) {
  const status = String(record.status || '').trim().toLowerCase();
  const logicName = resolveLogicName(record);

  if (!record._id) return { eligible: false, reason: 'missing_id', logicName };
  if (!logicName || logicName === PLACEHOLDER_SYMBOL_CUSTOM) {
    return { eligible: false, reason: 'placeholder', logicName };
  }
  if (status === 'archived') return { eligible: false, reason: 'archived', logicName };
  if (status === 'disabled') return { eligible: false, reason: 'disabled', logicName };
  if (!isSymbolCustomRegistered(logicName)) {
    return { eligible: false, reason: 'unregistered', logicName };
  }
  return { eligible: true, reason: null, logicName };
}

function isEligible(record = {}) {
  return getEligibility(record).eligible;
}

function sortEligibleRecords(records = []) {
  return (Array.isArray(records) ? records : [])
    .filter(isEligible)
    .slice()
    .sort((left, right) => {
      const symbolOrder = String(left.symbol || '').localeCompare(String(right.symbol || ''));
      if (symbolOrder !== 0) return symbolOrder;
      const leftName = left.symbolCustomName || left.displayName || left._id || '';
      const rightName = right.symbolCustomName || right.displayName || right._id || '';
      return String(leftName).localeCompare(String(rightName));
    });
}

function decorate(record = {}) {
  return {
    ...record,
    backtestEligibility: getEligibility(record),
  };
}

module.exports = {
  resolveLogicName,
  getEligibility,
  isEligible,
  sortEligibleRecords,
  decorate,
};
