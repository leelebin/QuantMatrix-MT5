const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { getCoverage, getHealth } = require('../controllers/candleCacheController');

router.use(protect);

router.get('/health', getHealth);
router.get('/coverage/:symbol/:timeframe', getCoverage);

module.exports = router;
