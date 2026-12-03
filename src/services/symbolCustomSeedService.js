const SymbolCustom = require('../models/SymbolCustom');
const { getDefaultSymbolCustomDrafts } = require('../config/defaultSymbolCustoms');

function toBacktestOnlyDraft(draft = {}) {
  return {
    ...draft,
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
  };
}

function normalizeDefaultDraftsForEnsure(defaultDrafts, options = {}) {
  const drafts = Array.isArray(defaultDrafts) ? defaultDrafts : getDefaultSymbolCustomDrafts();
  if (!options.backtestOnly) return drafts;
  return drafts.map(toBacktestOnlyDraft);
}

async function ensureDefaultSymbolCustomDrafts(defaultDrafts = getDefaultSymbolCustomDrafts(), options = {}) {
  const drafts = normalizeDefaultDraftsForEnsure(defaultDrafts, options);
  const created = [];
  const existing = [];

  for (const draft of drafts) {
    const existingDraft = await SymbolCustom.findByName(draft.symbol, draft.symbolCustomName);
    if (existingDraft) {
      existing.push(existingDraft);
      continue;
    }

    created.push(await SymbolCustom.create(draft));
  }

  return {
    created,
    existing,
    createdCount: created.length,
    existingCount: existing.length,
    totalCount: created.length + existing.length,
    symbolCustoms: [...existing, ...created],
  };
}

module.exports = {
  ensureDefaultSymbolCustomDrafts,
  normalizeDefaultDraftsForEnsure,
};
