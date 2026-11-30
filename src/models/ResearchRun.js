const { researchRunsDb } = require('../config/db');

function legacyMetadata(run = {}) {
  const v2 = Boolean(run.simulationContract?.version === 'v2_next_bar_open' && run.dataSnapshot?.snapshotId);
  return {
    ...run,
    legacy: !v2,
    reproducibility: v2 ? 'full' : 'partial',
  };
}

const ResearchRun = {
  async create(payload = {}) {
    const now = new Date().toISOString();
    return researchRunsDb.insert({
      schemaVersion: 2,
      status: 'validation_complete',
      source: 'core',
      validationMode: 'anchored_walk_forward_v2',
      candidates: [],
      folds: [],
      baselines: {},
      holdout: { status: 'sealed', exposedAt: null, results: null },
      ...payload,
      createdAt: payload.createdAt || now,
      updatedAt: now,
    });
  },

  async findById(id) {
    const run = await researchRunsDb.findOne({ _id: id });
    return run ? legacyMetadata(run) : null;
  },

  async findAll(limit = 50) {
    const rows = await researchRunsDb.find({}).sort({ createdAt: -1 }).limit(Math.max(1, Math.min(100, Number(limit) || 50)));
    return rows.map(legacyMetadata);
  },

  async update(id, patch = {}) {
    await researchRunsDb.update({ _id: id }, { $set: { ...patch, updatedAt: new Date().toISOString() } }, {});
    return this.findById(id);
  },

  async exposeHoldout(id, patch = {}) {
    const updated = await researchRunsDb.update(
      { _id: id, 'holdout.status': 'sealed' },
      { $set: { ...patch, updatedAt: new Date().toISOString() } },
      { returnUpdatedDocs: true }
    );
    return updated ? legacyMetadata(updated) : null;
  },

  legacyMetadata,
};

module.exports = ResearchRun;
