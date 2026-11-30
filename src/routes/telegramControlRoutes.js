const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const {
  getStatus,
  start,
  stop,
  testCommand,
} = require('../controllers/telegramControlController');

router.use(protect);

router.get('/status', getStatus);
router.post('/start', start);
router.post('/stop', stop);
router.post('/test-command', testCommand);

module.exports = router;
