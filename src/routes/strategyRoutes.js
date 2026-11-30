const express = require('express');
const router = express.Router();
const { protect, authorizeTradingOperator } = require('../middleware/auth');
const {
  getStrategies,
  getAssignments,
  getStrategy,
  updateStrategy,
  updateAssignments,
  resetAssignments,
  toggleStrategy,
  getSignals,
} = require('../controllers/strategyController');

router.use(protect);

router.get('/', getStrategies);
router.get('/assignments', getAssignments);
router.put('/assignments', authorizeTradingOperator, updateAssignments);
router.post('/assignments/reset', authorizeTradingOperator, resetAssignments);
router.get('/:id', getStrategy);
router.put('/:id', authorizeTradingOperator, updateStrategy);
router.put('/:id/toggle', authorizeTradingOperator, toggleStrategy);
router.get('/:id/signals', getSignals);

module.exports = router;
