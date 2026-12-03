const express = require('express');
const { protect, authorizeTradingOperator } = require('../middleware/auth');
const {
  getRiskSettings,
  createRiskProfile,
  updateRiskProfile,
  deleteRiskProfile,
  activateRiskProfile,
  getStrategyDailyStops,
  resetStrategyDailyStop,
} = require('../controllers/riskSettingsController');

const router = express.Router();

router.use(protect);

router.get('/', getRiskSettings);
router.post('/profiles', authorizeTradingOperator, createRiskProfile);
router.put('/profiles/:id', authorizeTradingOperator, updateRiskProfile);
router.delete('/profiles/:id', authorizeTradingOperator, deleteRiskProfile);
router.post('/profiles/:id/activate', authorizeTradingOperator, activateRiskProfile);
router.get('/strategy-daily-stops', getStrategyDailyStops);
router.post('/strategy-daily-stops/reset', authorizeTradingOperator, resetStrategyDailyStop);

module.exports = router;
