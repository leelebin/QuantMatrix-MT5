const express = require('express');
const router = express.Router();
const { protect, authorizeTradingOperator } = require('../middleware/auth');
const {
  getStrategyInstances,
  getParametersLibrary,
  getRuntimeMatrix,
  getStrategyInstancesByStrategyName,
  getStrategyInstanceByKey,
  updateRuntimeMatrix,
  upsertStrategyInstance,
} = require('../controllers/strategyInstanceController');

router.use(protect);

router.get('/', getStrategyInstances);
router.get('/library/parameters', getParametersLibrary);
router.get('/runtime-matrix', getRuntimeMatrix);
router.put('/runtime-matrix', authorizeTradingOperator, updateRuntimeMatrix);
router.get('/:strategyName', getStrategyInstancesByStrategyName);
router.get('/:strategyName/:symbol', getStrategyInstanceByKey);
router.put('/:strategyName/:symbol', authorizeTradingOperator, upsertStrategyInstance);

module.exports = router;
