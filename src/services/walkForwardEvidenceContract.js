const VERSION = 'walk_forward_selection_usage_v1';
const validRange = range => range && typeof range.start === 'string' && typeof range.end === 'string'
  && Number.isFinite(Date.parse(range.start)) && Date.parse(range.start) < Date.parse(range.end);

function buildSelectionUsage(researchRun = {}, candidate = researchRun.promotionEvidence?.frozenCandidate) {
  const folds = Array.isArray(researchRun.folds) ? researchRun.folds : [];
  if (!folds.length || folds.some(fold => !validRange(fold.train) || !validRange(fold.validation))) return null;
  return {
    version: VERSION,
    researchIdentity: researchRun.researchIdentity,
    candidateParameterHash: candidate?.parameterHash || null,
    selectionPolicy: 'walk_forward_rank_v1',
    // Ranking uses every validation window; later anchored training may reuse
    // earlier validation too. Preserve the complete selection exposure union.
    ranges: folds.flatMap((fold, index) => ['train', 'validation'].map(stage => ({
      foldId: fold.id || `fold-${index + 1}`, stage, start: fold[stage].start, end: fold[stage].end,
    }))),
  };
}

function isIndependentWindow(window, usage, { researchIdentity, parameterHash } = {}) {
  if (!validRange(window) || usage?.version !== VERSION || usage.selectionPolicy !== 'walk_forward_rank_v1'
    || !/^[a-f0-9]{64}$/i.test(usage.candidateParameterHash || '')
    || !/^[a-f0-9]{64}$/i.test(usage.researchIdentity || '')
    || (researchIdentity && usage.researchIdentity !== researchIdentity)
    || (parameterHash && usage.candidateParameterHash !== parameterHash)
    || !Array.isArray(usage.ranges) || !usage.ranges.length
    || usage.ranges.some(range => !validRange(range) || !['train', 'validation'].includes(range.stage))) return false;
  const start = Date.parse(window.start);
  const end = Date.parse(window.end);
  return start >= Math.max(...usage.ranges.map(range => Date.parse(range.end)))
    && usage.ranges.every(range => end <= Date.parse(range.start) || start >= Date.parse(range.end));
}

module.exports = { VERSION, buildSelectionUsage, isIndependentWindow };
