const { _internals: { createRepeatFilter } } = require('../src/services/fileLogger');
const criticalAlertService = require('../src/services/criticalAlertService');

describe('fileLogger repeat filter', () => {
  test('writes the first copy, suppresses repeats in the window, then summarises', () => {
    const alerts = [];
    const filter = createRepeatFilter({ windowMs: 60000, alertThreshold: 3, onAlert: (details) => alerts.push(details) });
    const t0 = Date.parse('2026-11-30T08:00:00Z');

    expect(filter.accept('[ERROR] scan failed: code 10003', t0)).toHaveLength(1);
    expect(filter.accept('[ERROR] scan failed: code 10004', t0 + 1000)).toEqual([]);
    expect(filter.accept('[ERROR] scan failed: code 10005', t0 + 2000)).toEqual([]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].count).toBe(3);
    expect(filter.accept('[ERROR] other problem', t0 + 3000)).toHaveLength(1);

    const next = filter.accept('[ERROR] scan failed: code 10003', t0 + 61000);
    expect(next).toHaveLength(2);
    expect(next[0]).toContain('[REPEAT] x2 more');
    expect(next[1]).toContain('scan failed');
  });

  test('flush emits pending summaries once the window closed', () => {
    const filter = createRepeatFilter({ windowMs: 60000 });
    const t0 = Date.parse('2026-11-30T08:00:00Z');
    filter.accept('[LOG] tick', t0);
    filter.accept('[LOG] tick', t0 + 10);
    expect(filter.flush(t0 + 30000)).toEqual([]);
    const lines = filter.flush(t0 + 60001);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('x1 more');
  });
});

describe('criticalAlertService', () => {
  afterEach(() => criticalAlertService._resetForTests());

  test('live risk blocks alert once per reason per hour; paper and info do not alert', () => {
    const sent = [];
    let now = Date.parse('2026-11-30T08:00:00Z');
    criticalAlertService._setSenderForTests((payload) => { sent.push(payload); return Promise.resolve(); });
    criticalAlertService._setClockForTests(() => now);

    const block = { scope: 'live', stage: 'RISK_REJECTED', symbol: 'US30', reasonCode: 'RISK_STATE_ACCOUNT_UNVERIFIED', reasonText: 'Account-bound risk state could not be verified' };
    expect(criticalAlertService.onDecisionAudit(block)).toBe(true);
    expect(criticalAlertService.onDecisionAudit(block)).toBe(false);
    expect(criticalAlertService.onDecisionAudit({ ...block, scope: 'paper' })).toBe(false);
    expect(criticalAlertService.onDecisionAudit({ ...block, stage: 'NO_SETUP' })).toBe(false);
    now += 61 * 60 * 1000;
    expect(criticalAlertService.onDecisionAudit(block)).toBe(true);

    expect(sent).toHaveLength(2);
    expect(sent[0]).toEqual(expect.objectContaining({ type: 'critical_alert', priority: 9 }));
    expect(sent[0].message).toContain('RISK_STATE_ACCOUNT_UNVERIFIED');
  });

  test('sends nothing in tests unless a sender is injected', () => {
    expect(criticalAlertService.onDecisionAudit({ scope: 'live', stage: 'ORDER_FAILED', symbol: 'US30' })).toBe(false);
  });
});

describe('auditService file log trimming', () => {
  test('routine stages are kept in the database but not written to log files', async () => {
    jest.resetModules();
    const signalAudit = jest.fn();
    const executionAudit = jest.fn();
    jest.doMock('../src/services/fileLogger', () => ({ signalAudit, executionAudit, error: jest.fn() }));
    jest.doMock('../src/models/DecisionAudit', () => ({
      STAGES: {},
      STATUSES: {},
      create: jest.fn(async (event) => ({ _id: 'x', ...event })),
    }));
    const auditService = require('../src/services/auditService');
    await auditService.noSetup({ symbol: 'US30', scope: 'live' });
    await auditService.duplicate({ symbol: 'US30', scope: 'live' });
    await auditService.scan({ symbol: 'US30', scope: 'live' });
    await auditService.triggered({ symbol: 'US30', scope: 'live' });
    await auditService.orderOpened({ symbol: 'US30', scope: 'live' });
    expect(signalAudit).toHaveBeenCalledTimes(1);
    expect(executionAudit).toHaveBeenCalledTimes(1);
    jest.dontMock('../src/services/fileLogger');
    jest.dontMock('../src/models/DecisionAudit');
  });
});
