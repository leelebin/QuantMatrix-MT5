const { batchBacktestJobsDb } = require('../config/db');
const backtestRecordMetadataService = require('../services/backtestRecordMetadataService');

function toSummary(job) {
  if (!job) return null;

  const decorated = backtestRecordMetadataService.decorate({
    jobId: job._id,
    status: job.status,
    scope: job.scope,
    runModel: job.runModel || 'independent',
    symbolCustomEnabled: job.symbolCustomEnabled === true,
    period: job.period,
    initialBalance: job.initialBalance,
    ruinThreshold: job.ruinThreshold != null ? job.ruinThreshold : 0,
    strategyScopeMode: job.strategyScopeMode || 'enabled_assigned_only',
    timeframeMode: job.timeframeMode,
    forcedTimeframe: job.forcedTimeframe || null,
    costModel: job.costModel || null,
    brokerValuationContracts: job.brokerValuationContracts || {},
    requireBrokerValuationContract: job.requireBrokerValuationContract === true,
    simulationContractVersion: job.simulationContractVersion || null,
    dataPolicy: job.dataPolicy || null,
    performance: job.performance || null,
    progress: job.progress || null,
    aggregate: job.aggregate || null,
    portfolioResult: job.portfolioResult || null,
    createdAt: job.createdAt,
    startedAt: job.startedAt || null,
    completedAt: job.completedAt || null,
    results: job.results || [],
  });
  delete decorated.results;
  return decorated;
}

const BatchBacktestJob = {
  async create(data) {
    return batchBacktestJobsDb.insert({
      ...data,
      createdAt: data.createdAt || new Date().toISOString(),
    });
  },

  async findById(id) {
    const job = await batchBacktestJobsDb.findOne({ _id: id });
    return job ? backtestRecordMetadataService.decorate(job) : null;
  },

  async update(id, fields) {
    await batchBacktestJobsDb.update({ _id: id }, { $set: fields });
    return this.findById(id);
  },

  async findAll(limit = 20) {
    const jobs = await batchBacktestJobsDb.find({}).sort({ createdAt: -1 }).limit(limit);
    return jobs.map(backtestRecordMetadataService.decorate);
  },

  toSummary,
};

module.exports = BatchBacktestJob;
