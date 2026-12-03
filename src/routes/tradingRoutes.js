const express = require('express');
const router = express.Router();
const { protect, authorizeTradingOperator } = require('../middleware/auth');
const {
  startTrading,
  stopTrading,
  getStatus,
  getAccount,
  testOrder,
  getSymbolsStatus,
  rediscoverSymbols,
} = require('../controllers/tradingController');

router.use(protect);

router.post('/start', authorizeTradingOperator, startTrading);
router.post('/stop', authorizeTradingOperator, stopTrading);
router.get('/status', getStatus);
router.get('/account', getAccount);
router.post('/test-order', authorizeTradingOperator, testOrder);
router.get('/symbols', getSymbolsStatus);
router.post('/symbols/rediscover', authorizeTradingOperator, rediscoverSymbols);

module.exports = router;
