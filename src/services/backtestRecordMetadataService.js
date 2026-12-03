const V2_SIMULATION_CONTRACT = 'v2_next_bar_open';

function getSimulationContractVersion(record = {}) {
  return record.simulationContract?.version
    || record.simulationContractVersion
    || null;
}

function collectSnapshotIds(record = {}) {
  const ids = new Set();
  const add = (value) => {
    if (typeof value === 'string' && value.trim()) ids.add(value.trim());
  };

  add(record.dataSnapshot?.snapshotId);
  for (const value of record.dataSnapshot?.snapshotIds || []) add(value);
  for (const dataset of record.dataSnapshot?.datasets || []) add(dataset?.snapshotId);
  for (const result of record.results || []) {
    add(result?.dataSnapshot?.snapshotId);
    for (const value of result?.dataSnapshot?.snapshotIds || []) add(value);
    for (const dataset of result?.dataSnapshot?.datasets || []) add(dataset?.snapshotId);
  }
  return [...ids];
}

function decorate(record = {}) {
  if (!record || typeof record !== 'object') return record;
  const simulationContractVersion = getSimulationContractVersion(record);
  const snapshotIds = collectSnapshotIds(record);
  const contractIsV2 = simulationContractVersion === V2_SIMULATION_CONTRACT;
  const hasSnapshot = snapshotIds.length > 0;
  const legacy = record.legacy === true || !contractIsV2;

  return {
    ...record,
    legacy,
    reproducibility: legacy || !hasSnapshot ? 'partial' : 'full',
    researchRecordVersion: legacy ? 'legacy' : 'v2',
    snapshotIds,
  };
}

module.exports = {
  V2_SIMULATION_CONTRACT,
  collectSnapshotIds,
  decorate,
  getSimulationContractVersion,
};
