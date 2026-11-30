jest.mock('../src/models/User', () => ({ findById: jest.fn() }));
jest.mock('../src/controllers/tradingController', () => Object.fromEntries([
  'startTrading', 'stopTrading', 'getStatus', 'getAccount', 'testOrder', 'getSymbolsStatus', 'rediscoverSymbols',
].map(name => [name, jest.fn((_req, res) => res.json({ action: name }))])));

jest.mock('../src/controllers/positionController', () => new Proxy({}, {
  get: (_target, action) => (_req, res) => res.json({ action }),
}));
jest.mock('../src/controllers/paperTradingController', () => new Proxy({}, {
  get: (_target, action) => (_req, res) => res.json({ action }),
}));
jest.mock('../src/controllers/riskSettingsController', () => new Proxy({}, {
  get: (_target, action) => (_req, res) => res.json({ action }),
}));
jest.mock('../src/controllers/strategyInstanceController', () => new Proxy({}, {
  get: (_target, action) => (_req, res) => res.json({ action }),
}));
jest.mock('../src/controllers/strategyController', () => new Proxy({}, {
  get: (_target, action) => (_req, res) => res.json({ action }),
}));
jest.mock('../src/controllers/symbolCustomController', () => new Proxy({}, {
  get: (_target, action) => (_req, res) => res.json({ action }),
}));
jest.mock('../src/controllers/maintenanceController', () => new Proxy({}, {
  get: (_target, action) => (_req, res) => res.json({ action }),
}));

const express = require('express');
const request = require('supertest');
const User = require('../src/models/User');
const { generateAccessToken } = require('../src/config/jwt');
const controllers = require('../src/controllers/tradingController');
const router = require('../src/routes/tradingRoutes');

const app = express();
app.use(router);
app.use('/positions', require('../src/routes/positionRoutes'));
app.use('/paper-trading', require('../src/routes/paperTradingRoutes'));
app.use('/risk-settings', require('../src/routes/riskSettingsRoutes'));
app.use('/strategy-instances', require('../src/routes/strategyInstanceRoutes'));
app.use('/strategies', require('../src/routes/strategyRoutes'));
app.use('/symbol-customs', require('../src/routes/symbolCustomRoutes'));
app.use('/trades', require('../src/routes/tradeRoutes'));
app.use('/maintenance', require('../src/routes/maintenanceRoutes'));

describe('trading operator route authorization', () => {
  const previous = { secret: process.env.JWT_SECRET, operators: process.env.TRADING_OPERATOR_USER_IDS };
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.JWT_SECRET = 'isolated-fixture-key';
    process.env.TRADING_OPERATOR_USER_IDS = 'owner-id';
    User.findById.mockImplementation(async id => ({ _id: id, isActive: true, role: id === 'admin-id' ? 'admin' : 'user' }));
  });
  afterEach(() => {
    for (const [key, value] of [['JWT_SECRET', previous.secret], ['TRADING_OPERATOR_USER_IDS', previous.operators]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test.each(['/start', '/stop', '/test-order', '/symbols/rediscover'])('%s denies missing, ordinary, and passwordless operator tokens', async route => {
    await request(app).post(route).expect(401);
    for (const [id, passwordAuthenticated] of [['ordinary-id', true], ['admin-id', false], ['owner-id', false]]) {
      await request(app).post(route)
        .set('Authorization', 'Bearer ' + generateAccessToken(id, { passwordAuthenticated })).expect(403);
    }
    expect(controllers.startTrading).not.toHaveBeenCalled();
    expect(controllers.testOrder).not.toHaveBeenCalled();
    expect(controllers.stopTrading).not.toHaveBeenCalled();
  });

  test.each(['admin-id', 'owner-id'])('password sign-in for %s can use all trading operations', async id => {
    const token = 'Bearer ' + generateAccessToken(id, { passwordAuthenticated: true });
    await request(app).post('/start').set('Authorization', token).expect(200, { action: 'startTrading' });
    await request(app).post('/stop').set('Authorization', token).expect(200, { action: 'stopTrading' });
    await request(app).post('/test-order').set('Authorization', token).expect(200, { action: 'testOrder' });
  });

  test('the 403 says which step is missing', async () => {
    const passwordless = await request(app).post('/start')
      .set('Authorization', 'Bearer ' + generateAccessToken('owner-id')).expect(403);
    expect(passwordless.body).toMatchObject({ success: false, code: 'PASSWORD_SIGN_IN_REQUIRED' });
    const ordinary = await request(app).post('/start')
      .set('Authorization', 'Bearer ' + generateAccessToken('ordinary-id', { passwordAuthenticated: true })).expect(403);
    expect(ordinary.body).toMatchObject({ success: false, code: 'TRADING_OPERATOR_NOT_AUTHORIZED', userId: 'ordinary-id' });
    expect(ordinary.body.message).toContain('TRADING_OPERATOR_USER_IDS=ordinary-id');
    expect(controllers.startTrading).not.toHaveBeenCalled();
  });

  test('ordinary signed-in users retain status access', async () => {
    await request(app).get('/status').set('Authorization', 'Bearer ' + generateAccessToken('ordinary-id'))
      .expect(200, { action: 'getStatus' });
  });
  test.each([
    ['post', '/positions/fixture-id/close', 'closePosition'],
    ['post', '/paper-trading/start', 'startPaperTrading'],
    ['post', '/paper-trading/stop', 'stopPaperTrading'],
    ['post', '/paper-trading/reset', 'resetPaperTrading'],
    ['post', '/paper-trading/positions/fixture-id/close', 'closePosition'],
    ['post', '/risk-settings/profiles', 'createRiskProfile'],
    ['put', '/risk-settings/profiles/fixture-id', 'updateRiskProfile'],
    ['delete', '/risk-settings/profiles/fixture-id', 'deleteRiskProfile'],
    ['post', '/risk-settings/profiles/fixture-id/activate', 'activateRiskProfile'],
    ['post', '/risk-settings/strategy-daily-stops/reset', 'resetStrategyDailyStop'],
    ['put', '/strategy-instances/runtime-matrix', 'updateRuntimeMatrix'],
    ['put', '/strategy-instances/fixture-id/fixture-id', 'upsertStrategyInstance'],
    ['put', '/strategies/assignments', 'updateAssignments'],
    ['post', '/strategies/assignments/reset', 'resetAssignments'],
    ['put', '/strategies/fixture-id', 'updateStrategy'],
    ['put', '/strategies/fixture-id/toggle', 'toggleStrategy'],
    ['post', '/symbol-customs', 'create'],
    ['post', '/symbol-customs/defaults/ensure', 'ensureDefaults'],
    ['post', '/symbol-customs/paper-runtime/scan-once', 'scanPaperRuntimeOnce'],
    ['post', '/symbol-customs/live-runtime/start', 'startLiveRuntime'],
    ['post', '/symbol-customs/live-runtime/stop', 'stopLiveRuntime'],
    ['post', '/symbol-customs/live-runtime/scan-once', 'scanLiveRuntimeOnce'],
    ['post', '/symbol-customs/fixture-id/sync-schema', 'syncSchema'],
    ['post', '/symbol-customs/fixture-id/apply-candidate', 'applyCandidateParameters'],
    ['put', '/symbol-customs/fixture-id', 'update'],
    ['delete', '/symbol-customs/fixture-id', 'remove'],
    ['post', '/symbol-customs/fixture-id/duplicate', 'duplicate'],
    ['post', '/trades/reconcile', 'reconcileTrades'],
    ['post', '/maintenance/cache/clear', 'clearCache'],
    ['post', '/maintenance/databases/cleanup', 'cleanupOldRecords'],
    ['post', '/maintenance/live-trades/archive', 'archiveClosedLiveTrades'],
  ])('%s %s requires an operator session', async (method, route, action) => {
    await request(app)[method](route).expect(401);
    for (const [id, passwordAuthenticated] of [['ordinary-id', true], ['admin-id', false]]) {
      await request(app)[method](route)
        .set('Authorization', 'Bearer ' + generateAccessToken(id, { passwordAuthenticated })).expect(403);
    }
    await request(app)[method](route)
      .set('Authorization', 'Bearer ' + generateAccessToken('owner-id', { passwordAuthenticated: true }))
      .expect(200, { action });
  });

  test('ordinary sessions retain read access and research-only analysis', async () => {
    const auth = 'Bearer ' + generateAccessToken('ordinary-id');
    await request(app).get('/paper-trading/status').set('Authorization', auth).expect(200, { action: 'getStatus' });
    await request(app).post('/symbol-customs/fixture-id/analyze-paper-once').set('Authorization', auth)
      .expect(200, { action: 'analyzePaperOnce' });
  });
});
