const entryTails = new Map();

async function withAccountEntryLock(scope, accountKey, execute) {
  const key = [scope, accountKey || 'unverified'].join(':');
  const previous = entryTails.get(key);
  let release;
  const current = new Promise(resolve => { release = resolve; });
  entryTails.set(key, current);
  await previous;
  try {
    return await execute();
  } finally {
    release();
    if (entryTails.get(key) === current) entryTails.delete(key);
  }
}

function capRequestedVolume(riskCheck, requestedVolume) {
  if (!riskCheck.allowed || requestedVolume == null) return riskCheck;
  if (!Number.isFinite(requestedVolume) || requestedVolume <= 0 || requestedVolume > riskCheck.lotSize + 1e-8) {
    return { ...riskCheck, allowed: false, lotSize: 0, reasonCode: 'MANUAL_VOLUME_EXCEEDS_RISK_LIMIT',
      reason: 'Requested lot size exceeds the allowed risk size' };
  }
  const ratio = requestedVolume / riskCheck.lotSize;
  return { ...riskCheck, lotSize: requestedVolume, plannedRiskAmount: riskCheck.plannedRiskAmount * ratio };
}

function applyApprovedEntry(signal, riskCheck, preflight) {
  const authorization = preflight.entryAuthorization;
  if (!authorization) return riskCheck;
  signal.originalRequestedSl = signal.sl;
  signal.originalRequestedTp = signal.tp;
  signal.sl = authorization.request.sl;
  signal.tp = authorization.request.tp;
  signal.entryPrice = authorization.request.price;
  return { ...riskCheck, plannedRiskAmount: authorization.expectedLossAmount };
}

module.exports = { withAccountEntryLock, capRequestedVolume, applyApprovedEntry };
