// Provenance only: do not infer a broker timezone or rewrite the rendered time.
function sourceEpochFields(value, unit) {
  const scalar = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '');
  if (!scalar || !Number.isSafeInteger(Number(value))) return {};
  return {
    sourceEpoch: Number(value),
    ...(['seconds', 'milliseconds'].includes(unit) ? { sourceEpochUnit: unit } : {}),
  };
}

module.exports = { sourceEpochFields };
