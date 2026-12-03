const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const {
  runBatchBacktest,
  getBatchJobs,
  getBatchJob,
  getBatchJobResults,
  getBatchJobReport,
  getBatchJobChildResult,
} = require('../controllers/backtestController');
const backtestSnapshotController = require('../controllers/backtestSnapshotController');
const backtestResearchController = require('../controllers/backtestResearchController');
const parityAuditController = require('../controllers/parityAuditController');

router.use(protect);

router.get('/snapshots/:snapshotId', backtestSnapshotController.getSnapshot);
router.post('/snapshots/:snapshotId/verify', backtestSnapshotController.verifySnapshot);
router.get('/research-runs/:id', backtestResearchController.getResearchRun);
router.post('/research-runs/:id/holdout/run', backtestResearchController.runHoldout);
router.get('/parity-audits', parityAuditController.list);
router.post('/parity-audits/trade-lifecycle', parityAuditController.compareTrade);
router.get('/parity-audits/:id', parityAuditController.get);
router.post('/batch/run', runBatchBacktest);
router.get('/batch/jobs', getBatchJobs);
router.get('/batch/jobs/:id', getBatchJob);
router.get('/batch/jobs/:id/results', getBatchJobResults);
router.get('/batch/jobs/:id/report', getBatchJobReport);
router.get('/batch/jobs/:id/child/:backtestId', getBatchJobChildResult);

module.exports = router;
