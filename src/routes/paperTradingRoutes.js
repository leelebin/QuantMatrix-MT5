const express = require('express');
const router = express.Router();
const { protect, authorizeTradingOperator } = require('../middleware/auth');
const {
  startPaperTrading,
  stopPaperTrading,
  resetPaperTrading,
  getStatus,
  getPositions,
  closePosition,
  getTradeLog,
  getStats,
  generateReport,
} = require('../controllers/paperTradingController');

router.use(protect);

router.post('/start', authorizeTradingOperator, startPaperTrading);
router.post('/stop', authorizeTradingOperator, stopPaperTrading);
router.post('/reset', authorizeTradingOperator, resetPaperTrading);
router.get('/status', getStatus);
router.get('/positions', getPositions);
router.post('/positions/:id/close', authorizeTradingOperator, closePosition);
router.get('/trade-log', getTradeLog);
router.get('/stats', getStats);
router.post('/report', generateReport);

module.exports = router;
