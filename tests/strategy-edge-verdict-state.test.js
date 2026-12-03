const {
  VERDICTS,
  createEmptyState,
  applyStateCache,
  notifyLiveCandidates,
  buildLiveCandidateTelegramMessage,
} = require('../scripts/generate-strategy-edge-verdict');

function row(overrides = {}) {
  return {
    type: 'symbol_custom',
    symbol: 'XAUUSD',
    strategy: 'TEST_SYMBOL_CUSTOM',
    timeframe: '30m/30m/30m',
    currentStatus: 'paper_testing',
    paperEnabled: true,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    backtestSummary: { totalTrades: 100, netProfitMoney: 10, profitFactor: 1.4 },
    costSensitivityResult: { status: 'PASS' },
    walkForwardOutOfSampleResult: { status: 'PASS' },
    paperDemoConsistency: true,
    suggestedRiskPerTrade: 0.0025,
    finalVerdict: VERDICTS.PROMOTE_TO_PAPER,
    reasons: ['test'],
    riskNotes: [],
    evidenceFiles: [],
    notes: [],
    strategyKey: 'symbol_custom|XAUUSD|TEST_SYMBOL_CUSTOM|30m/30m/30m',
    verdictHash: 'verdict-hash-1',
    changeFingerprint: 'fingerprint-1',
    ...overrides,
  };
}

describe('strategy edge verdict state cache', () => {
  test('completed strategy is skipped on next unchanged run', () => {
    const nowIso = '2026-06-20T00:00:00.000Z';
    const completedRow = row({ finalVerdict: VERDICTS.PROMOTE_TO_PAPER });
    const previousReport = { generatedAt: '2026-06-19T00:00:00.000Z', rows: [completedRow] };
    const state = createEmptyState(nowIso);
    state.strategies[completedRow.strategyKey] = {
      strategyKey: completedRow.strategyKey,
      finalVerdict: VERDICTS.PROMOTE_TO_PAPER,
      verdictHash: completedRow.verdictHash,
      changeFingerprint: completedRow.changeFingerprint,
      lastScannedAt: '2026-06-19T00:00:00.000Z',
    };

    const result = applyStateCache([completedRow], previousReport, state, { nowIso });

    expect(result.rows[0].scanStatus).toBe('SKIPPED_COMPLETED_UNCHANGED');
    expect(result.rows[0].skippedByStateCache).toBe(true);
    expect(result.state.strategies[completedRow.strategyKey].lastSkippedAt).toBe(nowIso);
  });

  test('REWORK strategy continues into the next run', () => {
    const reworkRow = row({
      finalVerdict: VERDICTS.NEEDS_REWORK,
      verdictHash: 'needs-rework-hash',
    });
    const previousReport = { generatedAt: '2026-06-19T00:00:00.000Z', rows: [reworkRow] };
    const state = createEmptyState('2026-06-20T00:00:00.000Z');
    state.strategies[reworkRow.strategyKey] = {
      strategyKey: reworkRow.strategyKey,
      finalVerdict: VERDICTS.NEEDS_REWORK,
      verdictHash: reworkRow.verdictHash,
      changeFingerprint: reworkRow.changeFingerprint,
    };

    const result = applyStateCache([reworkRow], previousReport, state, {
      nowIso: '2026-06-20T00:00:00.000Z',
    });

    expect(result.rows[0].scanStatus).toBe('SCANNED_REWORK');
    expect(result.rows[0].skippedByStateCache).toBe(false);
  });

  test('NEEDS_MANUAL_THESIS is treated as completed on unchanged next run', () => {
    const manualRow = row({
      finalVerdict: VERDICTS.NEEDS_MANUAL_THESIS,
      verdictHash: 'manual-thesis-hash',
      changeFingerprint: 'manual-thesis-fingerprint',
    });
    const previousReport = { generatedAt: '2026-06-20T00:00:00.000Z', rows: [manualRow] };
    const state = createEmptyState('2026-06-21T00:00:00.000Z');
    state.strategies[manualRow.strategyKey] = {
      strategyKey: manualRow.strategyKey,
      finalVerdict: VERDICTS.NEEDS_MANUAL_THESIS,
      verdictHash: manualRow.verdictHash,
      changeFingerprint: manualRow.changeFingerprint,
      lastScannedAt: '2026-06-20T00:00:00.000Z',
    };

    const result = applyStateCache([manualRow], previousReport, state, {
      nowIso: '2026-06-21T00:00:00.000Z',
    });

    expect(result.rows[0].scanStatus).toBe('SKIPPED_COMPLETED_UNCHANGED');
    expect(result.rows[0].skippedByStateCache).toBe(true);
  });

  test('first LIVE_CANDIDATE sends one Telegram review notice', async () => {
    const liveRow = row({
      finalVerdict: VERDICTS.LIVE_CANDIDATE,
      verdictHash: 'live-hash-1',
    });
    const notificationService = {
      enabled: true,
      getStatus: jest.fn(() => ({ telegramConfigured: true })),
      sendTelegram: jest.fn(() => Promise.resolve({ ok: true })),
    };

    const result = await notifyLiveCandidates([liveRow], createEmptyState(), {
      nowIso: '2026-06-20T01:00:00.000Z',
      notificationService,
    });

    expect(notificationService.sendTelegram).toHaveBeenCalledTimes(1);
    const message = notificationService.sendTelegram.mock.calls[0][0];
    expect(message).toContain('[LIVE CANDIDATE]');
    expect(message).toContain('Manual review required');
    expect(message).toContain('No liveEnabled / allowLive / isPrimaryLive changes were made');
    expect(result.sent).toHaveLength(1);
    expect(Object.keys(result.state.telegram.sent)).toHaveLength(1);
  });

  test('repeat LIVE_CANDIDATE run does not send duplicate Telegram', async () => {
    const liveRow = row({
      finalVerdict: VERDICTS.LIVE_CANDIDATE,
      verdictHash: 'live-hash-1',
    });
    const state = createEmptyState();
    state.telegram.sent[`${liveRow.strategyKey}:${liveRow.verdictHash}`] = {
      strategyKey: liveRow.strategyKey,
      verdictHash: liveRow.verdictHash,
      status: 'sent',
    };
    const notificationService = {
      enabled: true,
      getStatus: jest.fn(() => ({ telegramConfigured: true })),
      sendTelegram: jest.fn(() => Promise.resolve({ ok: true })),
    };

    const result = await notifyLiveCandidates([liveRow], state, {
      nowIso: '2026-06-20T01:05:00.000Z',
      notificationService,
    });

    expect(notificationService.sendTelegram).not.toHaveBeenCalled();
    expect(result.sent).toHaveLength(0);
    expect(result.warnings).toHaveLength(0);
  });

  test('Telegram not configured records warning and does not throw', async () => {
    const liveRow = row({
      finalVerdict: VERDICTS.LIVE_CANDIDATE,
      verdictHash: 'live-hash-no-telegram',
    });
    const notificationService = {
      enabled: false,
      getStatus: jest.fn(() => ({ telegramConfigured: false })),
      sendTelegram: jest.fn(() => Promise.resolve({ ok: true })),
    };

    const result = await notifyLiveCandidates([liveRow], createEmptyState(), {
      nowIso: '2026-06-20T01:10:00.000Z',
      notificationService,
    });

    expect(notificationService.sendTelegram).not.toHaveBeenCalled();
    expect(result.sent).toHaveLength(0);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0].type).toBe('telegram_not_configured');
  });

  test('LIVE_CANDIDATE Telegram message escapes HTML-sensitive strategy text', () => {
    const message = buildLiveCandidateTelegramMessage(row({
      strategy: 'A<B&C>',
      symbol: 'XAUUSD',
      finalVerdict: VERDICTS.LIVE_CANDIDATE,
    }));

    expect(message).toContain('A&lt;B&amp;C&gt;');
  });
});
