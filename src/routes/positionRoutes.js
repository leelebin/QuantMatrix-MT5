const express = require('express');
const router = express.Router();
const { protect, authorizeTradingOperator } = require('../middleware/auth');
const {
  getPositions,
  getPosition,
  closePosition,
  getTrades,
  getTradeStats,
} = require('../controllers/positionController');

router.use(protect);

router.get('/', getPositions);
router.get('/:id', getPosition);
router.post('/:id/close', authorizeTradingOperator, closePosition);

module.exports = router;
