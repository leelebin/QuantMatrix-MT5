const express = require('express');
const router = express.Router();
const { protect, authorizeTradingOperator } = require('../middleware/auth');
const {
  getTrades,
  getTradeStats,
  getTradeAccounts,
  exportTradesCsv,
  reconcileTrades,
  getTradeLedger,
  getTradeLedgerStats,
  getExecutionAudits,
} = require('../controllers/positionController');

router.use(protect);

router.get('/', getTrades);
router.get('/stats', getTradeStats);
router.get('/accounts', getTradeAccounts);
router.get('/export.csv', exportTradesCsv);
router.post('/reconcile', authorizeTradingOperator, reconcileTrades);
router.get('/ledger/stats', getTradeLedgerStats);
router.get('/ledger', getTradeLedger);
router.get('/execution-audits', getExecutionAudits);

module.exports = router;
