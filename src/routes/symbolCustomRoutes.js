const express = require('express');
const router = express.Router();
const { protect, authorizeTradingOperator } = require('../middleware/auth');
const {
  list,
  getById,
  getBySymbol,
  create,
  ensureDefaults,
  report,
  safetyAudit,
  paperRuntimeStatus,
  scanPaperRuntimeOnce,
  liveRuntimeStatus,
  liveChecklist,
  startLiveRuntime,
  stopLiveRuntime,
  scanLiveRuntimeOnce,
  runBacktest,
  runPresetComparison,
  runCandidateValidation,
  analyzePaperOnce,
  createOptimizerRun,
  listOptimizerRuns,
  getOptimizerRunById,
  removeOptimizerRun,
  getBacktestProgress,
  createBacktestJobs,
  listBacktestJobs,
  getBacktestJob,
  cancelBacktestJob,
  cancelBacktestJobGroup,
  listBacktests,
  getBacktestById,
  getBacktestChartWindow,
  evaluateBacktest,
  removeBacktest,
  syncSchema,
  applyCandidateParameters,
  update,
  remove,
  duplicate,
} = require('../controllers/symbolCustomController');

router.use(protect);

router.get('/', list);
router.get('/by-symbol/:symbol', getBySymbol);
router.get('/report', report);
router.get('/safety-audit', safetyAudit);
router.get('/paper-runtime/status', paperRuntimeStatus);
router.get('/live-runtime/status', liveRuntimeStatus);
router.get('/live-checklist', liveChecklist);
router.get('/optimizer/runs', listOptimizerRuns);
router.get('/optimizer/runs/:runId', getOptimizerRunById);
router.get('/backtest-progress/:runId', getBacktestProgress);
router.get('/backtest-jobs', listBacktestJobs);
router.get('/backtest-jobs/:jobId', getBacktestJob);
router.get('/backtests', listBacktests);
router.get('/backtests/:backtestId/chart-window', getBacktestChartWindow);
router.get('/backtests/:backtestId/evaluation', evaluateBacktest);
router.get('/backtests/:backtestId', getBacktestById);
router.post('/', authorizeTradingOperator, create);
router.post('/defaults/ensure', authorizeTradingOperator, ensureDefaults);
router.post('/paper-runtime/scan-once', authorizeTradingOperator, scanPaperRuntimeOnce);
router.post('/live-runtime/start', authorizeTradingOperator, startLiveRuntime);
router.post('/live-runtime/stop', authorizeTradingOperator, stopLiveRuntime);
router.post('/live-runtime/scan-once', authorizeTradingOperator, scanLiveRuntimeOnce);
router.post('/backtests/:backtestId/evaluate', evaluateBacktest);
router.post('/backtest-jobs', createBacktestJobs);
router.post('/backtest-jobs/groups/:groupId/cancel', cancelBacktestJobGroup);
router.post('/backtest-jobs/:jobId/cancel', cancelBacktestJob);
router.post('/:id/analyze-paper-once', analyzePaperOnce);
router.post('/:id/sync-schema', authorizeTradingOperator, syncSchema);
router.post('/:id/apply-candidate', authorizeTradingOperator, applyCandidateParameters);
router.post('/:id/backtest', runBacktest);
router.post('/:id/preset-comparison', runPresetComparison);
router.post('/:id/candidate-validation', runCandidateValidation);
router.post('/:id/optimizer/run', createOptimizerRun);
router.delete('/optimizer/runs/:runId', removeOptimizerRun);
router.delete('/backtests/:backtestId', removeBacktest);
router.get('/:id', getById);
router.put('/:id', authorizeTradingOperator, update);
router.delete('/:id', authorizeTradingOperator, remove);
router.post('/:id/duplicate', authorizeTradingOperator, duplicate);

module.exports = router;
