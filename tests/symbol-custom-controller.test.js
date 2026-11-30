jest.mock('../src/services/symbolCustomService', () => ({
  listSymbolCustoms: jest.fn(),
  getSymbolCustom: jest.fn(),
  getSymbolCustomsBySymbol: jest.fn(),
  createSymbolCustom: jest.fn(),
  updateSymbolCustom: jest.fn(),
  deleteSymbolCustom: jest.fn(),
  duplicateSymbolCustom: jest.fn(),
  syncSymbolCustomSchemaFromLogic: jest.fn(),
  applySymbolCustomCandidateParameters: jest.fn(),
}));

jest.mock('../src/services/symbolCustomSeedService', () => ({
  ensureDefaultSymbolCustomDrafts: jest.fn(),
}));

jest.mock('../src/services/symbolCustomBacktestService', () => ({
  runSymbolCustomBacktest: jest.fn(),
  listSymbolCustomBacktests: jest.fn(),
  listSymbolCustomBacktestsPage: jest.fn(),
  getSymbolCustomBacktest: jest.fn(),
  deleteSymbolCustomBacktest: jest.fn(),
}));

jest.mock('../src/services/symbolCustomEngine', () => ({
  analyzeSymbolCustom: jest.fn(),
}));

jest.mock('../src/services/symbolCustomReportService', () => ({
  buildSymbolCustomReport: jest.fn(),
}));

jest.mock('../src/services/symbolCustomOptimizerService', () => ({
  createOptimizerRun: jest.fn(),
  listOptimizerRuns: jest.fn(),
  getOptimizerRun: jest.fn(),
  deleteOptimizerRun: jest.fn(),
}));

jest.mock('../src/services/symbolCustomSafetyAuditService', () => ({
  runSymbolCustomPhase1SafetyAudit: jest.fn(),
}));

jest.mock('../src/services/symbolCustomPaperRuntimeService', () => ({
  getStatus: jest.fn(),
  runPaperScan: jest.fn(),
}));

jest.mock('../src/services/symbolCustomPresetComparisonService', () => ({
  runSymbolCustomPresetComparison: jest.fn(),
}));

jest.mock('../src/services/symbolCustomCandidateValidationService', () => ({
  runSymbolCustomCandidateValidation: jest.fn(),
}));

jest.mock('../src/services/symbolCustomBacktestQueueService', () => ({
  enqueue: jest.fn(),
  getQueueSnapshot: jest.fn(),
  getJob: jest.fn(),
  cancelJob: jest.fn(),
  cancelGroup: jest.fn(),
}));

const controller = require('../src/controllers/symbolCustomController');
const symbolCustomService = require('../src/services/symbolCustomService');
const symbolCustomSeedService = require('../src/services/symbolCustomSeedService');
const symbolCustomBacktestService = require('../src/services/symbolCustomBacktestService');
const symbolCustomEngine = require('../src/services/symbolCustomEngine');
const symbolCustomReportService = require('../src/services/symbolCustomReportService');
const symbolCustomOptimizerService = require('../src/services/symbolCustomOptimizerService');
const symbolCustomSafetyAuditService = require('../src/services/symbolCustomSafetyAuditService');
const symbolCustomPaperRuntimeService = require('../src/services/symbolCustomPaperRuntimeService');
const symbolCustomPresetComparisonService = require('../src/services/symbolCustomPresetComparisonService');
const symbolCustomCandidateValidationService = require('../src/services/symbolCustomCandidateValidationService');
const symbolCustomBacktestQueueService = require('../src/services/symbolCustomBacktestQueueService');

function createRes() {
  return {
    statusCode: 200,
    payload: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.payload = body;
      return this;
    },
  };
}

describe('symbolCustomController', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('list returns count and symbolCustoms', async () => {
    symbolCustomService.listSymbolCustoms.mockResolvedValue([
      { _id: 'sc-1', symbol: 'USDJPY' },
      { _id: 'sc-2', symbol: 'GBPJPY' },
    ]);

    const res = createRes();
    await controller.list({ query: { symbol: 'USDJPY' } }, res);

    expect(symbolCustomService.listSymbolCustoms).toHaveBeenCalledWith({ symbol: 'USDJPY' });
    expect(res.statusCode).toBe(200);
    expect(res.payload).toEqual({
      success: true,
      count: 2,
      symbolCustoms: [
        { _id: 'sc-1', symbol: 'USDJPY' },
        { _id: 'sc-2', symbol: 'GBPJPY' },
      ],
    });
  });

  test('backtest job handlers expose 202 queue, snapshot, and detail responses', async () => {
    symbolCustomBacktestQueueService.enqueue.mockResolvedValue({
      groupId: 'group-1',
      acceptedCount: 1,
      duplicateCount: 0,
      jobs: [{ jobId: 'job-1', status: 'queued' }],
      duplicates: [],
    });
    symbolCustomBacktestQueueService.getQueueSnapshot.mockResolvedValue({
      active: null,
      queued: [{ jobId: 'job-1', status: 'queued' }],
      recent: [],
      groups: {},
      maxConcurrent: 1,
    });
    symbolCustomBacktestQueueService.getJob.mockResolvedValue({ jobId: 'job-1', status: 'queued' });

    const queueRes = createRes();
    await controller.createBacktestJobs({ body: { scope: 'selected', symbolCustomId: 'sc-1' } }, queueRes);
    const listRes = createRes();
    await controller.listBacktestJobs({ query: { queueLimit: '20', recentLimit: '10' } }, listRes);
    const detailRes = createRes();
    await controller.getBacktestJob({ params: { jobId: 'job-1' } }, detailRes);

    expect(queueRes.statusCode).toBe(202);
    expect(queueRes.payload).toEqual(expect.objectContaining({ success: true, acceptedCount: 1 }));
    expect(symbolCustomBacktestQueueService.getQueueSnapshot).toHaveBeenCalledWith({
      queueLimit: '20',
      recentLimit: '10',
    });
    expect(listRes.payload.queue.maxConcurrent).toBe(1);
    expect(detailRes.payload).toEqual({ success: true, job: { jobId: 'job-1', status: 'queued' } });
  });

  test('backtest cancellation handlers expose running and group cancellation states', async () => {
    symbolCustomBacktestQueueService.cancelJob.mockResolvedValue({
      job: { jobId: 'job-1', status: 'cancelling' },
      alreadyTerminal: false,
    });
    symbolCustomBacktestQueueService.cancelGroup.mockResolvedValue({
      groupId: 'group-1',
      cancelledCount: 2,
      cancellingCount: 0,
      skippedCount: 1,
    });
    const jobRes = createRes();
    await controller.cancelBacktestJob({
      params: { jobId: 'job-1' },
      body: { reason: 'wrong range' },
      user: { _id: 'user-1' },
    }, jobRes);
    const groupRes = createRes();
    await controller.cancelBacktestJobGroup({
      params: { groupId: 'group-1' },
      body: { includeRunning: false, reason: 'cancel waiting' },
      user: { _id: 'user-1' },
    }, groupRes);

    expect(jobRes.statusCode).toBe(202);
    expect(symbolCustomBacktestQueueService.cancelJob).toHaveBeenCalledWith('job-1', {
      reason: 'wrong range',
      requestedBy: 'user-1',
    });
    expect(groupRes.statusCode).toBe(200);
    expect(symbolCustomBacktestQueueService.cancelGroup).toHaveBeenCalledWith('group-1', {
      reason: 'cancel waiting',
      includeRunning: false,
      requestedBy: 'user-1',
    });
  });

  test('getById returns data and 404 for missing records', async () => {
    symbolCustomService.getSymbolCustom.mockResolvedValueOnce({ _id: 'sc-1' });
    const foundRes = createRes();
    await controller.getById({ params: { id: 'sc-1' } }, foundRes);

    symbolCustomService.getSymbolCustom.mockResolvedValueOnce(null);
    const missingRes = createRes();
    await controller.getById({ params: { id: 'missing' } }, missingRes);

    expect(foundRes.payload).toEqual({ success: true, data: { _id: 'sc-1' } });
    expect(missingRes.statusCode).toBe(404);
    expect(missingRes.payload).toEqual({ success: false, message: 'SymbolCustom not found' });
  });

  test('getBySymbol returns matching rows', async () => {
    symbolCustomService.getSymbolCustomsBySymbol.mockResolvedValue([
      { _id: 'sc-1', symbol: 'AUDUSD' },
    ]);

    const res = createRes();
    await controller.getBySymbol({ params: { symbol: 'AUDUSD' } }, res);

    expect(symbolCustomService.getSymbolCustomsBySymbol).toHaveBeenCalledWith('AUDUSD');
    expect(res.payload).toEqual({
      success: true,
      count: 1,
      symbolCustoms: [{ _id: 'sc-1', symbol: 'AUDUSD' }],
    });
  });

  test('create, update, duplicate, and remove use service response shape', async () => {
    symbolCustomService.createSymbolCustom.mockResolvedValue({
      symbolCustom: { _id: 'sc-1', liveEnabled: true },
      warnings: ['SYMBOL_CUSTOM_LIVE_RUNTIME_SAFETY_GATED'],
    });
    symbolCustomService.updateSymbolCustom.mockResolvedValue({
      symbolCustom: { _id: 'sc-1', status: 'validated' },
      warnings: [],
    });
    symbolCustomService.duplicateSymbolCustom.mockResolvedValue({
      symbolCustom: { _id: 'sc-2' },
      warnings: [],
    });
    symbolCustomService.deleteSymbolCustom.mockResolvedValue({ _id: 'sc-1' });

    const createResponse = createRes();
    await controller.create({ body: { liveEnabled: true } }, createResponse);

    const updateRes = createRes();
    await controller.update({ params: { id: 'sc-1' }, body: { status: 'validated' } }, updateRes);

    const duplicateRes = createRes();
    await controller.duplicate({ params: { id: 'sc-1' }, body: { symbolCustomName: 'Copy' } }, duplicateRes);

    const removeRes = createRes();
    await controller.remove({ params: { id: 'sc-1' } }, removeRes);

    expect(createResponse.payload).toEqual({
      success: true,
      data: { _id: 'sc-1', liveEnabled: true },
      warning: 'SYMBOL_CUSTOM_LIVE_RUNTIME_SAFETY_GATED',
      warnings: ['SYMBOL_CUSTOM_LIVE_RUNTIME_SAFETY_GATED'],
    });
    expect(updateRes.payload).toEqual({
      success: true,
      data: { _id: 'sc-1', status: 'validated' },
    });
    expect(duplicateRes.payload).toEqual({
      success: true,
      data: { _id: 'sc-2' },
    });
    expect(removeRes.payload).toEqual({
      success: true,
      data: { _id: 'sc-1' },
    });
  });

  test('syncSchema returns added and kept schema fields', async () => {
    symbolCustomService.syncSymbolCustomSchemaFromLogic.mockResolvedValue({
      symbolCustom: { _id: 'sc-1', parameters: { lookbackBars: 36, enableBuy: true } },
      addedParameters: ['enableBuy'],
      keptParameters: ['lookbackBars'],
      addedSchemaFields: ['enableBuy'],
    });

    const res = createRes();
    await controller.syncSchema({ params: { id: 'sc-1' }, body: {} }, res);

    expect(symbolCustomService.syncSymbolCustomSchemaFromLogic).toHaveBeenCalledWith('sc-1', {});
    expect(res.statusCode).toBe(200);
    expect(res.payload).toEqual({
      success: true,
      symbolCustom: { _id: 'sc-1', parameters: { lookbackBars: 36, enableBuy: true } },
      addedParameters: ['enableBuy'],
      keptParameters: ['lookbackBars'],
      addedSchemaFields: ['enableBuy'],
    });
  });

  test('syncSchema returns 404 for missing records', async () => {
    symbolCustomService.syncSymbolCustomSchemaFromLogic.mockResolvedValue(null);

    const res = createRes();
    await controller.syncSchema({ params: { id: 'missing' }, body: {} }, res);

    expect(res.statusCode).toBe(404);
    expect(res.payload).toEqual({ success: false, message: 'SymbolCustom not found' });
  });

  test('applyCandidateParameters returns diff and updated SymbolCustom', async () => {
    symbolCustomService.applySymbolCustomCandidateParameters.mockResolvedValue({
      symbolCustom: {
        _id: 'sc-1',
        parameters: { enableBuy: true, enableSell: false },
        paperEnabled: false,
        liveEnabled: false,
        status: 'draft',
      },
      candidateName: 'buy_session_conservative',
      appliedParameters: { enableBuy: true, enableSell: false },
      changedParameters: { enableSell: { before: true, after: false } },
      unchangedParameters: ['enableBuy'],
      beforeParameters: { enableBuy: true, enableSell: true },
      afterParameters: { enableBuy: true, enableSell: false },
    });

    const res = createRes();
    await controller.applyCandidateParameters({
      params: { id: 'sc-1' },
      body: {
        candidateName: 'buy_session_conservative',
        parameters: { enableBuy: true, enableSell: false },
      },
    }, res);

    expect(symbolCustomService.applySymbolCustomCandidateParameters).toHaveBeenCalledWith(
      'sc-1',
      'buy_session_conservative',
      { enableBuy: true, enableSell: false }
    );
    expect(res.payload).toEqual({
      success: true,
      symbolCustom: {
        _id: 'sc-1',
        parameters: { enableBuy: true, enableSell: false },
        paperEnabled: false,
        liveEnabled: false,
        status: 'draft',
      },
      candidateName: 'buy_session_conservative',
      appliedParameters: { enableBuy: true, enableSell: false },
      changedParameters: { enableSell: { before: true, after: false } },
      unchangedParameters: ['enableBuy'],
      beforeParameters: { enableBuy: true, enableSell: true },
      afterParameters: { enableBuy: true, enableSell: false },
    });
  });

  test('applyCandidateParameters returns 404 for missing records', async () => {
    symbolCustomService.applySymbolCustomCandidateParameters.mockResolvedValue(null);

    const res = createRes();
    await controller.applyCandidateParameters({ params: { id: 'missing' }, body: {} }, res);

    expect(res.statusCode).toBe(404);
    expect(res.payload).toEqual({ success: false, message: 'SymbolCustom not found' });
  });

  test('ensureDefaults returns backend default draft seed result', async () => {
    symbolCustomSeedService.ensureDefaultSymbolCustomDrafts.mockResolvedValue({
      createdCount: 2,
      existingCount: 1,
      totalCount: 3,
      created: [{ _id: 'sc-new' }],
      existing: [{ _id: 'sc-existing' }],
      symbolCustoms: [{ _id: 'sc-existing' }, { _id: 'sc-new' }],
    });

    const res = createRes();
    await controller.ensureDefaults({}, res);

    expect(symbolCustomSeedService.ensureDefaultSymbolCustomDrafts).toHaveBeenCalledTimes(1);
    expect(res.payload).toEqual({
      success: true,
      createdCount: 2,
      existingCount: 1,
      totalCount: 3,
      created: [{ _id: 'sc-new' }],
      existing: [{ _id: 'sc-existing' }],
      symbolCustoms: [{ _id: 'sc-existing' }, { _id: 'sc-new' }],
    });
  });

  test('report returns SymbolCustom report service response shape', async () => {
    symbolCustomReportService.buildSymbolCustomReport.mockResolvedValue({
      success: true,
      count: 1,
      symbolCustoms: [{ symbol: 'USDJPY', recommendation: 'PLACEHOLDER_ONLY' }],
    });

    const res = createRes();
    await controller.report({ query: { symbol: 'USDJPY', status: 'draft' } }, res);

    expect(symbolCustomReportService.buildSymbolCustomReport).toHaveBeenCalledWith({
      symbol: 'USDJPY',
      status: 'draft',
    });
    expect(res.payload).toEqual({
      success: true,
      count: 1,
      symbolCustoms: [{ symbol: 'USDJPY', recommendation: 'PLACEHOLDER_ONLY' }],
    });
  });

  test('safetyAudit returns SymbolCustom safety audit response shape', async () => {
    symbolCustomSafetyAuditService.runSymbolCustomPhase1SafetyAudit.mockResolvedValue({
      success: true,
      checks: [{ name: 'placeholder does not trade', status: 'PASS', message: 'ok' }],
      summary: { pass: 1, warn: 0, fail: 0 },
    });

    const res = createRes();
    await controller.safetyAudit({}, res);

    expect(symbolCustomSafetyAuditService.runSymbolCustomPhase1SafetyAudit).toHaveBeenCalledTimes(1);
    expect(res.payload).toEqual({
      success: true,
      checks: [{ name: 'placeholder does not trade', status: 'PASS', message: 'ok' }],
      summary: { pass: 1, warn: 0, fail: 0 },
    });
  });

  test('paperRuntimeStatus returns SymbolCustom paper runtime status shape', async () => {
    symbolCustomPaperRuntimeService.getStatus.mockReturnValue({
      enabled: false,
      running: false,
      lastScanAt: null,
      lastError: null,
      activePaperCustoms: 0,
      lastSignalCount: 0,
      lastSignals: [],
    });

    const res = createRes();
    await controller.paperRuntimeStatus({}, res);

    expect(symbolCustomPaperRuntimeService.getStatus).toHaveBeenCalledTimes(1);
    expect(res.payload).toEqual({
      success: true,
      enabled: false,
      running: false,
      lastScanAt: null,
      lastError: null,
      activePaperCustoms: 0,
      lastSignalCount: 0,
      lastSignals: [],
    });
  });

  test('scanPaperRuntimeOnce runs one paper scan without starting scheduler', async () => {
    symbolCustomPaperRuntimeService.runPaperScan.mockResolvedValue({
      success: true,
      scanned: 1,
      activePaperCustoms: 1,
      signalCount: 1,
      submitted: 0,
      ignored: 1,
      enabled: false,
      forced: false,
      signals: [{ source: 'symbolCustom', scope: 'paper', signal: 'NONE' }],
      results: [],
    });

    const res = createRes();
    await controller.scanPaperRuntimeOnce({ body: {} }, res);

    expect(symbolCustomPaperRuntimeService.runPaperScan).toHaveBeenCalledWith({ force: false });
    expect(res.payload).toEqual({
      success: true,
      scanned: 1,
      activePaperCustoms: 1,
      signalCount: 1,
      submitted: 0,
      ignored: 1,
      enabled: false,
      forced: false,
      signals: [{ source: 'symbolCustom', scope: 'paper', signal: 'NONE' }],
      results: [],
    });
  });

  test('scanPaperRuntimeOnce forwards force only when body.force is true', async () => {
    symbolCustomPaperRuntimeService.runPaperScan.mockResolvedValue({
      success: true,
      enabled: false,
      forced: true,
      scanned: 1,
      activePaperCustoms: 1,
      signalCount: 1,
      submitted: 0,
      ignored: 1,
      signals: [{ source: 'symbolCustom', scope: 'paper', signal: 'NONE' }],
      results: [],
    });

    const res = createRes();
    await controller.scanPaperRuntimeOnce({ body: { force: true } }, res);

    expect(symbolCustomPaperRuntimeService.runPaperScan).toHaveBeenCalledWith({ force: true });
    expect(res.payload).toEqual(expect.objectContaining({
      success: true,
      enabled: false,
      forced: true,
      scanned: 1,
      submitted: 0,
      ignored: 1,
    }));
  });

  test('backtest handlers use SymbolCustom backtest service response shape', async () => {
    symbolCustomBacktestService.runSymbolCustomBacktest.mockResolvedValue({
      _id: 'bt-1',
      status: 'stub',
    });
    symbolCustomBacktestService.listSymbolCustomBacktestsPage.mockResolvedValue({
      backtests: [{ _id: 'bt-1' }, { _id: 'bt-2' }],
      pagination: { page: 1, pageSize: 50, total: 2, totalPages: 1, hasMore: false },
    });
    symbolCustomBacktestService.getSymbolCustomBacktest.mockResolvedValueOnce({ _id: 'bt-1' });
    symbolCustomBacktestService.getSymbolCustomBacktest.mockResolvedValueOnce({
      _id: 'bt-1',
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      summary: { trades: 0, profitFactor: 0 },
      trades: [],
    });
    symbolCustomBacktestService.deleteSymbolCustomBacktest.mockResolvedValueOnce({ _id: 'bt-1' });

    const runRes = createRes();
    await controller.runBacktest({
      params: { id: 'sc-1' },
      body: {
        startDate: '2026-01-01',
        endDate: '2026-05-01',
        initialBalance: 500,
        parameters: { lookbackBars: 50 },
        costModel: { spread: 0 },
        options: { useHistoricalCandles: true },
      },
    }, runRes);

    const listRes = createRes();
    await controller.listBacktests({ query: { symbol: 'USDJPY' } }, listRes);

    const getRes = createRes();
    await controller.getBacktestById({ params: { backtestId: 'bt-1' } }, getRes);

    const evaluationRes = createRes();
    await controller.evaluateBacktest({ params: { backtestId: 'bt-1' } }, evaluationRes);

    const deleteRes = createRes();
    await controller.removeBacktest({ params: { backtestId: 'bt-1' } }, deleteRes);

    expect(symbolCustomBacktestService.runSymbolCustomBacktest).toHaveBeenCalledWith({
      symbolCustomId: 'sc-1',
      startDate: '2026-01-01',
      endDate: '2026-05-01',
      initialBalance: 500,
      parameters: { lookbackBars: 50 },
      costModel: { spread: 0 },
      options: { useHistoricalCandles: true },
    });
    expect(runRes.payload).toEqual(expect.objectContaining({
      success: true,
      backtest: { _id: 'bt-1', status: 'stub' },
      evaluation: expect.objectContaining({
        recommendation: expect.any(Object),
      }),
    }));
    expect(listRes.payload).toEqual({
      success: true,
      count: 2,
      backtests: [{ _id: 'bt-1' }, { _id: 'bt-2' }],
      pagination: { page: 1, pageSize: 50, total: 2, totalPages: 1, hasMore: false },
    });
    expect(getRes.payload).toEqual({ success: true, backtest: { _id: 'bt-1' } });
    expect(evaluationRes.payload).toEqual(expect.objectContaining({
      success: true,
      evaluation: expect.objectContaining({
        symbol: 'USDJPY',
        directionBreakdown: expect.any(Object),
      }),
    }));
    expect(deleteRes.payload).toEqual({ success: true, backtest: { _id: 'bt-1' } });
  });

  test('runBacktest returns friendly MT5 not connected error fields', async () => {
    const error = new Error('MT5 is not connected. Please connect MT5 first before running historical SymbolCustom backtest.');
    error.statusCode = 503;
    error.reasonCode = 'SYMBOL_CUSTOM_MT5_NOT_CONNECTED';
    error.hint = 'Go to Dashboard/Diagnostics and connect MT5, then retry.';
    error.details = [
      {
        field: 'mt5',
        message: error.message,
        reasonCode: error.reasonCode,
        hint: error.hint,
      },
    ];
    symbolCustomBacktestService.runSymbolCustomBacktest.mockRejectedValueOnce(error);

    const res = createRes();
    await controller.runBacktest({
      params: { id: 'sc-1' },
      body: {
        startDate: '2026-04-01',
        endDate: '2026-05-01',
        initialBalance: 500,
        options: { useHistoricalCandles: true },
      },
    }, res);

    expect(res.statusCode).toBe(503);
    expect(res.payload).toEqual({
      success: false,
      message: error.message,
      reasonCode: error.reasonCode,
      hint: error.hint,
      errors: error.details,
    });
  });

  test('runPresetComparison returns SymbolCustom guardrail preset comparison response shape', async () => {
    symbolCustomPresetComparisonService.runSymbolCustomPresetComparison.mockResolvedValue({
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      startDate: '2025-03-15',
      endDate: '2026-05-15',
      results: [{ presetName: 'baseline', score: -5, recommendation: 'REJECT_NO_EDGE' }],
      bestPreset: { presetName: 'baseline', score: -5, recommendation: 'REJECT_NO_EDGE' },
      conclusion: { recommendation: 'REJECT_NO_EDGE', message: 'No edge' },
    });

    const res = createRes();
    await controller.runPresetComparison({
      params: { id: 'sc-usdjpy' },
      body: {
        startDate: '2025-03-15',
        endDate: '2026-05-15',
        initialBalance: 500,
        costModel: { spread: 0, commissionPerTrade: 0, slippage: 0 },
      },
    }, res);

    expect(symbolCustomPresetComparisonService.runSymbolCustomPresetComparison).toHaveBeenCalledWith({
      symbolCustomId: 'sc-usdjpy',
      startDate: '2025-03-15',
      endDate: '2026-05-15',
      initialBalance: 500,
      costModel: { spread: 0, commissionPerTrade: 0, slippage: 0 },
    });
    expect(res.payload).toEqual({
      success: true,
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      startDate: '2025-03-15',
      endDate: '2026-05-15',
      results: [{ presetName: 'baseline', score: -5, recommendation: 'REJECT_NO_EDGE' }],
      bestPreset: { presetName: 'baseline', score: -5, recommendation: 'REJECT_NO_EDGE' },
      conclusion: { recommendation: 'REJECT_NO_EDGE', message: 'No edge' },
    });
  });

  test('runPresetComparison returns clear invalid SymbolCustom error', async () => {
    const error = new Error('SymbolCustom not found');
    error.statusCode = 404;
    error.reasonCode = 'SYMBOL_CUSTOM_NOT_FOUND';
    symbolCustomPresetComparisonService.runSymbolCustomPresetComparison.mockRejectedValueOnce(error);

    const res = createRes();
    await controller.runPresetComparison({ params: { id: 'missing' }, body: {} }, res);

    expect(res.statusCode).toBe(404);
    expect(res.payload).toEqual({
      success: false,
      message: 'SymbolCustom not found',
      reasonCode: 'SYMBOL_CUSTOM_NOT_FOUND',
      hint: undefined,
      errors: undefined,
    });
  });

  test('runPresetComparison returns placeholder comparison reason', async () => {
    symbolCustomPresetComparisonService.runSymbolCustomPresetComparison.mockResolvedValue({
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_PLACEHOLDER',
      logicName: 'PLACEHOLDER_SYMBOL_CUSTOM',
      results: [],
      bestPreset: null,
      conclusion: {
        recommendation: 'REJECT_NO_EDGE',
        reasonCode: 'PLACEHOLDER_SYMBOL_CUSTOM',
        message: 'Placeholder SymbolCustom has no active backtest logic for preset comparison.',
      },
    });

    const res = createRes();
    await controller.runPresetComparison({ params: { id: 'sc-placeholder' }, body: {} }, res);

    expect(res.payload).toEqual(expect.objectContaining({
      success: true,
      results: [],
      bestPreset: null,
      conclusion: expect.objectContaining({
        reasonCode: 'PLACEHOLDER_SYMBOL_CUSTOM',
      }),
    }));
  });

  test('runCandidateValidation returns multi-window validation response shape', async () => {
    symbolCustomCandidateValidationService.runSymbolCustomCandidateValidation.mockResolvedValue({
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      candidateName: 'buy_session_conservative',
      candidateParameters: { enableBuy: true, enableSell: false },
      windows: [{ label: '2M', trades: 60, validationStatus: 'PASS', reason: 'PASS_RULES_MET' }],
      passCount: 1,
      failCount: 0,
      overallRecommendation: 'VALIDATION_PASSED',
    });

    const res = createRes();
    await controller.runCandidateValidation({
      params: { id: 'sc-usdjpy' },
      body: {
        candidateName: 'buy_session_conservative',
        candidateParameters: { enableBuy: true, enableSell: false },
        windows: [{ label: '2M', startDate: '2026-03-15', endDate: '2026-05-15' }],
        initialBalance: 500,
        costModel: { spread: 0, commissionPerTrade: 0, slippage: 0 },
      },
    }, res);

    expect(symbolCustomCandidateValidationService.runSymbolCustomCandidateValidation).toHaveBeenCalledWith({
      symbolCustomId: 'sc-usdjpy',
      candidateName: 'buy_session_conservative',
      candidateParameters: { enableBuy: true, enableSell: false },
      windows: [{ label: '2M', startDate: '2026-03-15', endDate: '2026-05-15' }],
      initialBalance: 500,
      costModel: { spread: 0, commissionPerTrade: 0, slippage: 0 },
    });
    expect(res.payload).toEqual({
      success: true,
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      candidateName: 'buy_session_conservative',
      candidateParameters: { enableBuy: true, enableSell: false },
      windows: [{ label: '2M', trades: 60, validationStatus: 'PASS', reason: 'PASS_RULES_MET' }],
      passCount: 1,
      failCount: 0,
      overallRecommendation: 'VALIDATION_PASSED',
    });
  });

  test('runCandidateValidation returns clear invalid SymbolCustom error', async () => {
    const error = new Error('SymbolCustom not found');
    error.statusCode = 404;
    error.reasonCode = 'SYMBOL_CUSTOM_NOT_FOUND';
    symbolCustomCandidateValidationService.runSymbolCustomCandidateValidation.mockRejectedValueOnce(error);

    const res = createRes();
    await controller.runCandidateValidation({ params: { id: 'missing' }, body: {} }, res);

    expect(res.statusCode).toBe(404);
    expect(res.payload).toEqual({
      success: false,
      message: 'SymbolCustom not found',
      reasonCode: 'SYMBOL_CUSTOM_NOT_FOUND',
      hint: undefined,
      errors: undefined,
    });
  });

  test('backtest get and delete return 404 for missing records', async () => {
    symbolCustomBacktestService.getSymbolCustomBacktest.mockResolvedValueOnce(null);
    symbolCustomBacktestService.deleteSymbolCustomBacktest.mockResolvedValueOnce(null);

    const getRes = createRes();
    await controller.getBacktestById({ params: { backtestId: 'missing' } }, getRes);

    symbolCustomBacktestService.getSymbolCustomBacktest.mockResolvedValueOnce(null);
    const evaluationRes = createRes();
    await controller.evaluateBacktest({ params: { backtestId: 'missing' } }, evaluationRes);

    const deleteRes = createRes();
    await controller.removeBacktest({ params: { backtestId: 'missing' } }, deleteRes);

    expect(getRes.statusCode).toBe(404);
    expect(getRes.payload).toEqual({ success: false, message: 'SymbolCustom backtest not found' });
    expect(evaluationRes.statusCode).toBe(404);
    expect(evaluationRes.payload).toEqual({ success: false, message: 'SymbolCustom backtest not found' });
    expect(deleteRes.statusCode).toBe(404);
    expect(deleteRes.payload).toEqual({ success: false, message: 'SymbolCustom backtest not found' });
  });

  test('analyzePaperOnce returns a paper signal without mutating SymbolCustom', async () => {
    const symbolCustom = {
      _id: 'sc-1',
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_PAPER',
      logicName: 'PLACEHOLDER_SYMBOL_CUSTOM',
    };
    const signal = {
      scope: 'paper',
      source: 'symbolCustom',
      signal: 'NONE',
      symbolCustomId: 'sc-1',
    };
    symbolCustomService.getSymbolCustom.mockResolvedValueOnce(symbolCustom);
    symbolCustomEngine.analyzeSymbolCustom.mockResolvedValueOnce(signal);

    const res = createRes();
    await controller.analyzePaperOnce({
      params: { id: 'sc-1' },
      body: { candles: { entry: [] }, context: { test: true }, timestamp: '2026-05-14T00:00:00.000Z' },
    }, res);

    expect(symbolCustomService.getSymbolCustom).toHaveBeenCalledWith('sc-1');
    expect(symbolCustomEngine.analyzeSymbolCustom).toHaveBeenCalledWith(symbolCustom, null, {
      scope: 'paper',
      candles: { entry: [] },
      context: { test: true },
      timestamp: '2026-05-14T00:00:00.000Z',
    });
    expect(res.payload).toEqual({ success: true, signal });
    expect(symbolCustomService.updateSymbolCustom).not.toHaveBeenCalled();
  });

  test('analyzePaperOnce returns 404 for missing SymbolCustom', async () => {
    symbolCustomService.getSymbolCustom.mockResolvedValueOnce(null);

    const res = createRes();
    await controller.analyzePaperOnce({ params: { id: 'missing' }, body: {} }, res);

    expect(res.statusCode).toBe(404);
    expect(res.payload).toEqual({ success: false, message: 'SymbolCustom not found' });
    expect(symbolCustomEngine.analyzeSymbolCustom).not.toHaveBeenCalled();
  });

  test('optimizer run handlers use SymbolCustom optimizer service response shape', async () => {
    symbolCustomOptimizerService.createOptimizerRun.mockResolvedValue({
      _id: 'opt-1',
      status: 'stub',
    });
    symbolCustomOptimizerService.listOptimizerRuns.mockResolvedValue([
      { _id: 'opt-1' },
      { _id: 'opt-2' },
    ]);
    symbolCustomOptimizerService.getOptimizerRun.mockResolvedValueOnce({ _id: 'opt-1' });
    symbolCustomOptimizerService.deleteOptimizerRun.mockResolvedValueOnce({ _id: 'opt-1' });

    const runRes = createRes();
    await controller.createOptimizerRun({
      params: { id: 'sc-1' },
      body: { maxCombinations: 25, parameterOverrides: { lookbackBars: { max: 60 } } },
    }, runRes);

    const listRes = createRes();
    await controller.listOptimizerRuns({ query: { symbol: 'USDJPY' } }, listRes);

    const getRes = createRes();
    await controller.getOptimizerRunById({ params: { runId: 'opt-1' } }, getRes);

    const deleteRes = createRes();
    await controller.removeOptimizerRun({ params: { runId: 'opt-1' } }, deleteRes);

    expect(symbolCustomOptimizerService.createOptimizerRun).toHaveBeenCalledWith({
      symbolCustomId: 'sc-1',
      maxCombinations: 25,
      parameterOverrides: { lookbackBars: { max: 60 } },
    });
    expect(runRes.payload).toEqual({ success: true, optimizerRun: { _id: 'opt-1', status: 'stub' } });
    expect(listRes.payload).toEqual({
      success: true,
      count: 2,
      optimizerRuns: [{ _id: 'opt-1' }, { _id: 'opt-2' }],
    });
    expect(getRes.payload).toEqual({ success: true, optimizerRun: { _id: 'opt-1' } });
    expect(deleteRes.payload).toEqual({ success: true, optimizerRun: { _id: 'opt-1' } });
  });

  test('optimizer get and delete return 404 for missing runs', async () => {
    symbolCustomOptimizerService.getOptimizerRun.mockResolvedValueOnce(null);
    symbolCustomOptimizerService.deleteOptimizerRun.mockResolvedValueOnce(null);

    const getRes = createRes();
    await controller.getOptimizerRunById({ params: { runId: 'missing' } }, getRes);

    const deleteRes = createRes();
    await controller.removeOptimizerRun({ params: { runId: 'missing' } }, deleteRes);

    expect(getRes.statusCode).toBe(404);
    expect(getRes.payload).toEqual({ success: false, message: 'SymbolCustom optimizer run not found' });
    expect(deleteRes.statusCode).toBe(404);
    expect(deleteRes.payload).toEqual({ success: false, message: 'SymbolCustom optimizer run not found' });
  });
});
