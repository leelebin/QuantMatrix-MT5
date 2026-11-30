const telegramUpdateReceiverService = require('../services/telegramUpdateReceiverService');
const telegramCommandRouterService = require('../services/telegramCommandRouterService');

exports.getStatus = async (req, res) => {
  try {
    res.json({ success: true, data: telegramUpdateReceiverService.getStatus() });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.start = async (req, res) => {
  try {
    const status = telegramUpdateReceiverService.start();
    res.json({ success: true, message: 'Telegram control polling start requested', data: status });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.stop = async (req, res) => {
  try {
    const status = telegramUpdateReceiverService.stop();
    res.json({ success: true, message: 'Telegram control polling stopped', data: status });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.testCommand = async (req, res) => {
  try {
    const command = req.body?.command || '/status';
    const result = await telegramCommandRouterService.testCommand(command);
    res.json({
      success: true,
      data: {
        command,
        text: result.text,
        keyboard: result.keyboard || null,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
