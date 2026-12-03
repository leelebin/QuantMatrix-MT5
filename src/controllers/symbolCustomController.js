const symbolCustomService = require('../services/symbolCustomService');
const symbolCustomSeedService = require('../services/symbolCustomSeedService');
const symbolCustomBacktestService = require('../services/symbolCustomBacktestService');
const symbolCustomEngine = require('../services/symbolCustomEngine');
const symbolCustomReportService = require('../services/symbolCustomReportService');
const symbolCustomOptimizerService = require('../services/symbolCustomOptimizerService');
const symbolCustomSafetyAuditService = require('../services/symbolCustomSafetyAuditService');
const symbolCustomPaperRuntimeService = require('../services/symbolCustomPaperRuntimeService');
const symbolCustomLiveRuntimeService = require('../services/symbolCustomLiveRuntimeService');
const symbolCustomPaperCandleProviderService = require('../services/symbolCustomPaperCandleProviderService');
const symbolCustomEvaluationService = require('../services/symbolCustomEvaluationService');
const symbolCustomPresetComparisonService = require('../services/symbolCustomPresetComparisonService');
const symbolCustomCandidateValidationService = require('../services/symbolCustomCandidateValidationService');
const symbolCustomBacktestProgressService = require('../services/symbolCustomBacktestProgressService');
const symbolCustomBacktestQueueService = require('../services/symbolCustomBacktestQueueService');
const researchTaskQueueService = require('../services/researchTaskQueueService');

function sendMutationResponse(res, result) {
  const payload = {
    success: true,
    data: result.symbolCustom,
  };

  if (Array.isArray(result.warnings) && result.warnings.length > 0) {
    payload.warning = result.warnings[0];
    payload.warnings = result.warnings;
  }

  return res.json(payload);
}

function handleError(res, error, fallbackMessage) {
  const statusCode = error.statusCode || 500;
  return res.status(statusCode).json({
    success: false,
    message: error.message || fallbackMessage,
    reasonCode: error.reasonCode || undefined,
    hint: error.hint || undefined,
    errors: error.details || undefined,
  });
}

exports.list = async (req, res) => {
  try {
    const symbolCustoms = await symbolCustomService.listSymbolCustoms(req.query || {});
    res.json({
      success: true,
      count: symbolCustoms.length,
      symbolCustoms,
    });
  } catch (error) {
    handleError(res, error, 'Failed to list SymbolCustom records');
  }
};

exports.getById = async (req, res) => {
  try {
    const symbolCustom = await symbolCustomService.getSymbolCustom(req.params.id);
    if (!symbolCustom) {
      return res.status(404).json({ success: false, message: 'SymbolCustom not found' });
    }
    return res.json({ success: true, data: symbolCustom });
  } catch (error) {
    return handleError(res, error, 'Failed to load SymbolCustom');
  }
};

exports.getBySymbol = async (req, res) => {
  try {
    const symbolCustoms = await symbolCustomService.getSymbolCustomsBySymbol(req.params.symbol);
    res.json({
      success: true,
      count: symbolCustoms.length,
      symbolCustoms,
    });
  } catch (error) {
    handleError(res, error, 'Failed to load SymbolCustom records for symbol');
  }
};

exports.create = async (req, res) => {
  try {
    const result = await symbolCustomService.createSymbolCustom(req.body || {});
    return sendMutationResponse(res, result);
  } catch (error) {
    return handleError(res, error, 'Failed to create SymbolCustom');
  }
};

exports.ensureDefaults = async (req, res) => {
  try {
    const result = await symbolCustomSeedService.ensureDefaultSymbolCustomDrafts(undefined, req.body || {});
    return res.json({
      success: true,
      createdCount: result.createdCount,
      existingCount: result.existingCount,
      totalCount: result.totalCount,
      created: result.created,
      existing: result.existing,
      symbolCustoms: result.symbolCustoms,
    });
  } catch (error) {
    return handleError(res, error, 'Failed to ensure default SymbolCustom drafts');
  }
};

exports.report = async (req, res) => {
  try {
    const report = await symbolCustomReportService.buildSymbolCustomReport(req.query || {});
    return res.json(report);
  } catch (error) {
    return handleError(res, error, 'Failed to build SymbolCustom report');
  }
};

exports.safetyAudit = async (req, res) => {
  try {
    const audit = await symbolCustomSafetyAuditService.runSymbolCustomPhase1SafetyAudit();
    return res.json(audit);
  } catch (error) {
    return handleError(res, error, 'Failed to run SymbolCustom safety audit');
  }
};

exports.paperRuntimeStatus = async (req, res) => {
  try {
    return res.json({
      success: true,
      ...symbolCustomPaperRuntimeService.getStatus(),
    });
  } catch (error) {
    return handleError(res, error, 'Failed to load SymbolCustom paper runtime status');
  }
};

exports.scanPaperRuntimeOnce = async (req, res) => {
  try {
    const result = await symbolCustomPaperRuntimeService.runPaperScan({
      force: req.body?.force === true,
    });
    return res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    return handleError(res, error, 'Failed to scan SymbolCustom paper runtime');
  }
};

exports.liveChecklist = async (req, res) => {
  try {
    const symbolCustomLiveChecklistService = require('../services/symbolCustomLiveChecklistService');
    return res.json({
      success: true,
      data: await symbolCustomLiveChecklistService.buildChecklist(),
    });
  } catch (error) {
    return handleError(res, error, 'Failed to build SymbolCustom live checklist');
  }
};

exports.liveRuntimeStatus = async (req, res) => {
  try {
    return res.json({
      success: true,
      ...symbolCustomLiveRuntimeService.getStatus(),
    });
  } catch (error) {
    return handleError(res, error, 'Failed to load SymbolCustom live runtime status');
  }
};

exports.startLiveRuntime = async (req, res) => {
  try {
    const result = symbolCustomLiveRuntimeService.start({
      getCandlesFn: symbolCustomPaperCandleProviderService.getSymbolCustomLiveCandles,
    });
    return res.json({
      success: result.success !== false,
      ...result,
    });
  } catch (error) {
    return handleError(res, error, 'Failed to start SymbolCustom live runtime');
  }
};

exports.stopLiveRuntime = async (req, res) => {
  try {
    const result = symbolCustomLiveRuntimeService.stop();
    return res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    return handleError(res, error, 'Failed to stop SymbolCustom live runtime');
  }
};

exports.scanLiveRuntimeOnce = async (req, res) => {
  try {
    const result = await symbolCustomLiveRuntimeService.runLiveScan({
      getCandlesFn: symbolCustomPaperCandleProviderService.getSymbolCustomLiveCandles,
    });
    return res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    return handleError(res, error, 'Failed to scan SymbolCustom live runtime');
  }
};

exports.runBacktest = async (req, res) => {
  try {
    const requestBody = req.body || {};
    const payload = {
      ...requestBody,
      symbolCustomId: req.params.id,
    };
    const progressRunId = requestBody.progressRunId || requestBody.options?.progressRunId;
    if (progressRunId) payload.progressRunId = progressRunId;
    const backtest = await researchTaskQueueService.enqueue({
      type: 'single',
      id: progressRunId ? `symbol-custom-backtest-${progressRunId}` : undefined,
    }, () => symbolCustomBacktestService.runSymbolCustomBacktest({ ...payload }));
    const evaluation = symbolCustomEvaluationService.evaluateSymbolCustomBacktest(backtest);
    return res.json({ success: true, backtest, evaluation });
  } catch (error) {
    return handleError(res, error, 'Failed to run SymbolCustom backtest');
  }
};

exports.getBacktestProgress = (req, res) => {
  const progress = symbolCustomBacktestProgressService.getRun(req.params.runId);
  if (!progress) {
    return res.status(404).json({
      success: false,
      message: 'Backtest progress not found',
    });
  }
  return res.json({
    success: true,
    progress,
  });
};

exports.createBacktestJobs = async (req, res) => {
  try {
    const result = await symbolCustomBacktestQueueService.enqueue(req.body || {});
    return res.status(202).json({ success: true, ...result });
  } catch (error) {
    return handleError(res, error, 'Failed to queue SymbolCustom backtest');
  }
};

exports.listBacktestJobs = async (req, res) => {
  try {
    const queue = await symbolCustomBacktestQueueService.getQueueSnapshot({
      queueLimit: req.query?.queueLimit,
      recentLimit: req.query?.recentLimit,
    });
    return res.json({ success: true, queue });
  } catch (error) {
    return handleError(res, error, 'Failed to list SymbolCustom backtest jobs');
  }
};

exports.getBacktestJob = async (req, res) => {
  try {
    const job = await symbolCustomBacktestQueueService.getJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ success: false, message: 'SymbolCustom backtest job not found' });
    }
    return res.json({ success: true, job });
  } catch (error) {
    return handleError(res, error, 'Failed to load SymbolCustom backtest job');
  }
};

function getBacktestCancellationRequester(req = {}) {
  return req.user?._id
    || req.user?.id
    || req.user?.email
    || req.user?.username
    || 'dashboard';
}

exports.cancelBacktestJob = async (req, res) => {
  try {
    const result = await symbolCustomBacktestQueueService.cancelJob(req.params.jobId, {
      reason: req.body?.reason,
      requestedBy: getBacktestCancellationRequester(req),
    });
    const statusCode = result.job?.status === 'cancelling' ? 202 : 200;
    return res.status(statusCode).json({ success: true, ...result });
  } catch (error) {
    return handleError(res, error, 'Failed to cancel SymbolCustom backtest job');
  }
};

exports.cancelBacktestJobGroup = async (req, res) => {
  try {
    const result = await symbolCustomBacktestQueueService.cancelGroup(req.params.groupId, {
      reason: req.body?.reason,
      includeRunning: req.body?.includeRunning === true,
      requestedBy: getBacktestCancellationRequester(req),
    });
    const statusCode = result.cancellingCount > 0 ? 202 : 200;
    return res.status(statusCode).json({ success: true, ...result });
  } catch (error) {
    return handleError(res, error, 'Failed to cancel SymbolCustom backtest group');
  }
};

exports.runPresetComparison = async (req, res) => {
  try {
    const comparison = await symbolCustomPresetComparisonService.runSymbolCustomPresetComparison({
      ...(req.body || {}),
      symbolCustomId: req.params.id,
    });
    return res.json({ success: true, ...comparison });
  } catch (error) {
    return handleError(res, error, 'Failed to run SymbolCustom preset comparison');
  }
};

exports.runCandidateValidation = async (req, res) => {
  try {
    const validation = await symbolCustomCandidateValidationService.runSymbolCustomCandidateValidation({
      ...(req.body || {}),
      symbolCustomId: req.params.id,
    });
    return res.json({ success: true, ...validation });
  } catch (error) {
    return handleError(res, error, 'Failed to run SymbolCustom candidate validation');
  }
};

exports.analyzePaperOnce = async (req, res) => {
  try {
    const symbolCustom = await symbolCustomService.getSymbolCustom(req.params.id);
    if (!symbolCustom) {
      return res.status(404).json({ success: false, message: 'SymbolCustom not found' });
    }

    const body = req.body || {};
    const signal = await symbolCustomEngine.analyzeSymbolCustom(symbolCustom, null, {
      scope: 'paper',
      candles: body.candles,
      context: body.context,
      timestamp: body.timestamp,
    });

    return res.json({ success: true, signal });
  } catch (error) {
    return handleError(res, error, 'Failed to analyze SymbolCustom paper signal');
  }
};

exports.syncSchema = async (req, res) => {
  try {
    const result = await symbolCustomService.syncSymbolCustomSchemaFromLogic(req.params.id, req.body || {});
    if (!result) {
      return res.status(404).json({ success: false, message: 'SymbolCustom not found' });
    }
    return res.json({
      success: true,
      symbolCustom: result.symbolCustom,
      addedParameters: result.addedParameters || [],
      keptParameters: result.keptParameters || [],
      addedSchemaFields: result.addedSchemaFields || [],
    });
  } catch (error) {
    return handleError(res, error, 'Failed to sync SymbolCustom schema');
  }
};

exports.applyCandidateParameters = async (req, res) => {
  try {
    const result = await symbolCustomService.applySymbolCustomCandidateParameters(
      req.params.id,
      req.body?.candidateName,
      req.body?.parameters || req.body?.candidateParameters || {}
    );
    if (!result) {
      return res.status(404).json({ success: false, message: 'SymbolCustom not found' });
    }
    return res.json({
      success: true,
      symbolCustom: result.symbolCustom,
      candidateName: result.candidateName,
      appliedParameters: result.appliedParameters,
      changedParameters: result.changedParameters,
      unchangedParameters: result.unchangedParameters,
      beforeParameters: result.beforeParameters,
      afterParameters: result.afterParameters,
    });
  } catch (error) {
    return handleError(res, error, 'Failed to apply SymbolCustom candidate parameters');
  }
};

exports.createOptimizerRun = async (req, res) => {
  try {
    const optimizerRun = await researchTaskQueueService.enqueue({
      type: 'optimizer',
      requestedWorkers: req.body?.parallelWorkers,
    }, () => symbolCustomOptimizerService.createOptimizerRun({
      ...(req.body || {}), symbolCustomId: req.params.id,
    }));
    return res.json({ success: true, optimizerRun });
  } catch (error) {
    return handleError(res, error, 'Failed to create SymbolCustom optimizer run');
  }
};

exports.listOptimizerRuns = async (req, res) => {
  try {
    const optimizerRuns = await symbolCustomOptimizerService.listOptimizerRuns(req.query || {});
    return res.json({
      success: true,
      count: optimizerRuns.length,
      optimizerRuns,
    });
  } catch (error) {
    return handleError(res, error, 'Failed to list SymbolCustom optimizer runs');
  }
};

exports.getOptimizerRunById = async (req, res) => {
  try {
    const optimizerRun = await symbolCustomOptimizerService.getOptimizerRun(req.params.runId);
    if (!optimizerRun) {
      return res.status(404).json({ success: false, message: 'SymbolCustom optimizer run not found' });
    }
    return res.json({ success: true, optimizerRun });
  } catch (error) {
    return handleError(res, error, 'Failed to load SymbolCustom optimizer run');
  }
};

exports.removeOptimizerRun = async (req, res) => {
  try {
    const optimizerRun = await symbolCustomOptimizerService.deleteOptimizerRun(req.params.runId);
    if (!optimizerRun) {
      return res.status(404).json({ success: false, message: 'SymbolCustom optimizer run not found' });
    }
    return res.json({ success: true, optimizerRun });
  } catch (error) {
    return handleError(res, error, 'Failed to delete SymbolCustom optimizer run');
  }
};

exports.listBacktests = async (req, res) => {
  try {
    const result = await symbolCustomBacktestService.listSymbolCustomBacktestsPage(req.query || {});
    return res.json({
      success: true,
      count: result.backtests.length,
      backtests: result.backtests,
      pagination: result.pagination,
    });
  } catch (error) {
    return handleError(res, error, 'Failed to list SymbolCustom backtests');
  }
};

exports.getBacktestById = async (req, res) => {
  try {
    const backtest = await symbolCustomBacktestService.getSymbolCustomBacktest(req.params.backtestId);
    if (!backtest) {
      return res.status(404).json({ success: false, message: 'SymbolCustom backtest not found' });
    }
    return res.json({ success: true, backtest });
  } catch (error) {
    return handleError(res, error, 'Failed to load SymbolCustom backtest');
  }
};

exports.getBacktestChartWindow = async (req, res) => {
  try {
    const result = await symbolCustomBacktestService.getSymbolCustomBacktestChartWindow(
      req.params.backtestId,
      req.query || {}
    );
    if (!result) {
      return res.status(404).json({ success: false, message: 'SymbolCustom backtest not found' });
    }
    return res.json({ success: true, ...result });
  } catch (error) {
    return handleError(res, error, 'Failed to load SymbolCustom chart window');
  }
};

exports.evaluateBacktest = async (req, res) => {
  try {
    const backtest = await symbolCustomBacktestService.getSymbolCustomBacktest(req.params.backtestId);
    if (!backtest) {
      return res.status(404).json({ success: false, message: 'SymbolCustom backtest not found' });
    }
    const evaluation = symbolCustomEvaluationService.evaluateSymbolCustomBacktest(backtest);
    return res.json({ success: true, evaluation });
  } catch (error) {
    return handleError(res, error, 'Failed to evaluate SymbolCustom backtest');
  }
};

exports.removeBacktest = async (req, res) => {
  try {
    const backtest = await symbolCustomBacktestService.deleteSymbolCustomBacktest(req.params.backtestId);
    if (!backtest) {
      return res.status(404).json({ success: false, message: 'SymbolCustom backtest not found' });
    }
    return res.json({ success: true, backtest });
  } catch (error) {
    return handleError(res, error, 'Failed to delete SymbolCustom backtest');
  }
};

exports.update = async (req, res) => {
  try {
    const result = await symbolCustomService.updateSymbolCustom(req.params.id, req.body || {});
    if (!result) {
      return res.status(404).json({ success: false, message: 'SymbolCustom not found' });
    }
    return sendMutationResponse(res, result);
  } catch (error) {
    return handleError(res, error, 'Failed to update SymbolCustom');
  }
};

exports.remove = async (req, res) => {
  try {
    const removed = await symbolCustomService.deleteSymbolCustom(req.params.id);
    if (!removed) {
      return res.status(404).json({ success: false, message: 'SymbolCustom not found' });
    }
    return res.json({ success: true, data: removed });
  } catch (error) {
    return handleError(res, error, 'Failed to delete SymbolCustom');
  }
};

exports.duplicate = async (req, res) => {
  try {
    const result = await symbolCustomService.duplicateSymbolCustom(req.params.id, req.body || {});
    if (!result) {
      return res.status(404).json({ success: false, message: 'SymbolCustom not found' });
    }
    return sendMutationResponse(res, result);
  } catch (error) {
    return handleError(res, error, 'Failed to duplicate SymbolCustom');
  }
};
