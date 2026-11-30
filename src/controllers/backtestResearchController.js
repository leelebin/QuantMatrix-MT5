const ResearchRun = require('../models/ResearchRun');
const walkForwardResearchService = require('../services/walkForwardResearchService');
const trialLedgerService = require('../services/researchTrialLedgerService');

exports.getResearchRun = async (req, res) => {
  try {
    const run = await ResearchRun.findById(req.params.id);
    if (!run) return res.status(404).json({ success: false, message: 'Research run not found' });
    let trialLedgerVerification = null;
    if (run.trialLedger) trialLedgerVerification = await trialLedgerService.verifyLedger(run.trialLedger);
    return res.json({ success: true, data: { ...run, trialLedgerVerification } });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.runHoldout = async (req, res) => {
  try {
    const run = await walkForwardResearchService.runHoldout(req.params.id);
    if (!run) return res.status(404).json({ success: false, message: 'Research run not found' });
    return res.json({ success: true, data: run });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};
