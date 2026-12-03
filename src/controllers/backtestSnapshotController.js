const snapshotService = require('../services/backtestSnapshotService');

exports.getSnapshot = async (req, res) => {
  try {
    const snapshot = await snapshotService.getSnapshot(req.params.snapshotId);
    if (!snapshot) return res.status(404).json({ success: false, message: 'Backtest snapshot not found' });
    return res.json({ success: true, data: snapshot });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.verifySnapshot = async (req, res) => {
  try {
    const verification = await snapshotService.verifySnapshot(req.params.snapshotId);
    const statusCode = verification.status === 'not_found' ? 404 : (verification.valid ? 200 : 422);
    return res.status(statusCode).json({ success: verification.valid, data: verification });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
