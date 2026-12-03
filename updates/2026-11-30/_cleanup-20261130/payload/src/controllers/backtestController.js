// Batch (shared-portfolio) SymbolCustom backtests. The legacy single-strategy
// backtest, run-all-strategies and parameter-preset endpoints were removed with
// the classic strategies and the classic backtest engine.
const batchBacktestService = require('../services/batchBacktestService');
const websocketService = require('../services/websocketService');

// @desc    Start batch backtest job
// @route   POST /api/backtest/batch/run
exports.runBatchBacktest = async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      initialBalance,
      ruinThreshold,
      timeframeMode,
      forcedTimeframe,
      strategyScopeMode,
      runModel,
      symbolCustomEnabled,
      costModel,
      simulationContractVersion = 'v2_next_bar_open',
      dataPolicy = 'strict',
    } = req.body;
    const job = await batchBacktestService.startJob(
      {
        startDate,
        endDate,
        initialBalance,
        ruinThreshold,
        timeframeMode,
        forcedTimeframe,
        strategyScopeMode,
        runModel,
        symbolCustomEnabled,
        costModel,
        simulationContractVersion,
        dataPolicy,
      },
      {
        onProgress: (data) => {
          websocketService.broadcast('status', 'batch_backtest_progress', data);
        },
        onComplete: (data) => {
          websocketService.broadcast('status', 'batch_backtest_complete', data);
        },
        onError: (data) => {
          websocketService.broadcast('status', 'batch_backtest_error', data);
        },
      }
    );

    res.json({
      success: true,
      message: 'Batch backtest started',
      data: await batchBacktestService.getJob(job._id),
    });
  } catch (err) {
    const statusCode = err.statusCode || 500;
    res.status(statusCode).json({ success: false, message: err.message });
  }
};

// @desc    Get batch backtest jobs
// @route   GET /api/backtest/batch/jobs
exports.getBatchJobs = async (req, res) => {
  try {
    const limit = parseInt(req.query.limit, 10) || 20;
    const jobs = await batchBacktestService.getJobs(limit);
    res.json({ success: true, data: jobs, count: jobs.length });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get batch backtest job summary
// @route   GET /api/backtest/batch/jobs/:id
exports.getBatchJob = async (req, res) => {
  try {
    const job = await batchBacktestService.getJob(req.params.id);
    if (!job) {
      return res.status(404).json({ success: false, message: 'Batch backtest job not found' });
    }
    res.json({ success: true, data: job });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get batch backtest job results
// @route   GET /api/backtest/batch/jobs/:id/results
exports.getBatchJobResults = async (req, res) => {
  try {
    const payload = await batchBacktestService.getJobResults(req.params.id, {
      page: req.query.page,
      pageSize: req.query.pageSize,
      strategy: req.query.strategy,
      symbol: req.query.symbol,
      status: req.query.status,
      minTrades: req.query.minTrades,
      sortBy: req.query.sortBy,
      sortDir: req.query.sortDir,
    });

    if (!payload) {
      return res.status(404).json({ success: false, message: 'Batch backtest job not found' });
    }

    res.json({
      success: true,
      data: payload.items,
      pagination: payload.pagination,
      filters: payload.filters,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get batch backtest report
// @route   GET /api/backtest/batch/jobs/:id/report
exports.getBatchJobReport = async (req, res) => {
  try {
    const report = await batchBacktestService.getJobReport(req.params.id);
    if (!report) {
      return res.status(404).json({ success: false, message: 'Batch backtest job not found' });
    }
    res.json({ success: true, data: report });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get child backtest result for a batch job
// @route   GET /api/backtest/batch/jobs/:id/child/:backtestId
exports.getBatchJobChildResult = async (req, res) => {
  try {
    const result = await batchBacktestService.getJobChildResult(req.params.id, req.params.backtestId);
    if (!result) {
      return res.status(404).json({ success: false, message: 'Batch child backtest not found' });
    }
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
