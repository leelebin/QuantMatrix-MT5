const express = require('express');
const { protect, authorizeTradingOperator } = require('../middleware/auth');
const {
  getCacheStatus,
  clearCache,
  getResourceStatus,
  getDatabaseStatus,
  compactDatabases,
  cleanupOldRecords,
  getLiveTradeArchiveStatus,
  archiveClosedLiveTrades,
  exportWeeklyTradeReviews,
} = require('../controllers/maintenanceController');

const router = express.Router();

router.use(protect);

router.get('/cache/status', getCacheStatus);
router.post('/cache/clear', authorizeTradingOperator, clearCache);
router.get('/resources', getResourceStatus);
router.get('/databases', getDatabaseStatus);
router.post('/databases/compact', compactDatabases);
router.post('/databases/cleanup', authorizeTradingOperator, cleanupOldRecords);
router.get('/live-trades/archive', getLiveTradeArchiveStatus);
router.post('/live-trades/archive', authorizeTradingOperator, archiveClosedLiveTrades);
router.post('/history/export-weekly-trades', exportWeeklyTradeReviews);

module.exports = router;
