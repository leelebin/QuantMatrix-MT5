const parityAuditService = require('../services/parityAuditService');
const { compareTradeLifecycle } = require('../services/tradeLifecycleReplayService');

exports.list = async (req, res) => {
  try {
    const rows = await parityAuditService.listAudits({ limit: req.query.limit, status: req.query.status });
    res.json({ success: true, data: rows, count: rows.length });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.get = async (req, res) => {
  try {
    const row = await parityAuditService.getAudit(req.params.id);
    if (!row) return res.status(404).json({ success: false, message: 'Parity audit not found' });
    return res.json({ success: true, data: row });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.compareTrade = async (req, res) => {
  try {
    return res.json({ success: true, data: await compareTradeLifecycle(req.body) });
  } catch (error) {
    const status = [409, 422].includes(error.statusCode) ? error.statusCode : 500;
    return res.status(status).json({ success: false, code: error.code || 'TRADE_REPLAY_UNAVAILABLE' });
  }
};
