const {
  findMissingParameterSchemaFields,
  findMissingParameterKeys,
  hasMissingLogicSchema,
  buildSchemaSyncWarning,
  buildPaperReadiness,
  getSymbolCustomStrategyProfile,
  XAUUSD_EMA50_PULLBACK_TREND_V1,
  XAUUSD_EMA50_PULLBACK_TREND_PRESET,
  XAUUSD_EMA50_PULLBACK_TREND_PARAMETERS,
  XAUUSD_VOLUME_PROFILE_STRATEGY_V1,
  XAUUSD_VOLUME_PROFILE_STRATEGY_PRESET,
  XAUUSD_VOLUME_PROFILE_STRATEGY_PARAMETERS,
  XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
  XAUUSD_ASIA_RANGE_BREAKOUT_PRESET,
  XAUUSD_ASIA_RANGE_BREAKOUT_PARAMETERS,
} = require('../public/js/symbolCustomManager');

describe('symbolCustomManager schema sync UI helpers', () => {
  test('detects missing schema fields by comparing record schema to logic schema', () => {
    const record = {
      parameterSchema: [{ key: 'lookbackBars', type: 'number' }],
      parameters: { lookbackBars: 36 },
    };
    const logicSchema = [
      { key: 'lookbackBars', type: 'number' },
      { key: 'enableBuy', type: 'boolean' },
      { key: 'enableSell', type: 'boolean' },
    ];

    expect(findMissingParameterSchemaFields(record, logicSchema)).toEqual(['enableBuy', 'enableSell']);
  });

  test('detects missing parameter keys from logic defaults', () => {
    const record = {
      parameters: {
        lookbackBars: 36,
        enableBuy: false,
      },
    };

    expect(findMissingParameterKeys(record, {
      lookbackBars: 36,
      enableBuy: true,
      enableSell: true,
    })).toEqual(['enableSell']);
  });

  test('uses backend schemaSyncStatus when present', () => {
    const record = {
      schemaSyncStatus: {
        hasMissing: true,
        missingSchemaFields: ['cooldownBarsAfterSL'],
        missingParameters: ['cooldownBarsAfterSL'],
      },
    };

    expect(hasMissingLogicSchema(record)).toBe(true);
    expect(findMissingParameterSchemaFields(record)).toEqual(['cooldownBarsAfterSL']);
    expect(findMissingParameterKeys(record)).toEqual(['cooldownBarsAfterSL']);
    expect(buildSchemaSyncWarning(record)).toBe(
      'This SymbolCustom is missing parameters from its registered logic. Run Sync Parameters From Logic.'
    );
  });

  test('does not warn when schema and parameters are complete', () => {
    const record = {
      parameterSchema: [{ key: 'enableBuy' }],
      parameters: { enableBuy: true },
    };
    const logicSchema = [{ key: 'enableBuy' }];
    const logicDefaults = { enableBuy: true };

    expect(hasMissingLogicSchema(record, logicSchema, logicDefaults)).toBe(false);
    expect(buildSchemaSyncWarning(record, logicSchema, logicDefaults)).toBe('');
  });

  test('builds USDJPY paper readiness from stored candidate parameters and env status', () => {
    const readiness = buildPaperReadiness({
      _id: 'sc-usdjpy',
      logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      paperEnabled: false,
      liveEnabled: false,
      allowLive: false,
      isPrimaryLive: false,
      parameters: {
        enableBuy: true,
        enableSell: false,
        allowedUtcHours: '23,0,1,7,8,9,10',
        blockedUtcHours: '',
        cooldownBarsAfterAnyExit: 6,
        cooldownBarsAfterSL: 18,
        maxDailyLosses: 3,
        maxDailyTrades: 6,
      },
    }, { enabled: true });

    expect(readiness).toEqual(expect.objectContaining({
      backtestValidated: true,
      candidatePresetApplied: true,
      candidatePreset: 'buy_session_conservative',
      paperAllowedByLogic: true,
      paperEnabled: false,
      envEnabled: true,
      liveEnabled: false,
      allowLive: false,
      isPrimaryLive: false,
      liveReadySwitches: false,
    }));
    expect(readiness.note).toContain('Paper uses paperEnabled');
    expect(readiness.note).toContain('Live uses liveEnabled, allowLive, isPrimaryLive');
  });

  test('builds XAUUSD EMA50 pullback strategy profile for UI display', () => {
    const profile = getSymbolCustomStrategyProfile({
      _id: 'sc-xauusd-ema50',
      logicName: XAUUSD_EMA50_PULLBACK_TREND_V1,
      parameters: {
        ...XAUUSD_EMA50_PULLBACK_TREND_PARAMETERS,
        enabled: true,
      },
    });

    expect(profile).toEqual(expect.objectContaining({
      logicName: XAUUSD_EMA50_PULLBACK_TREND_V1,
      label: 'XAUUSD M30 EMA50 Pullback Trend',
      candidatePreset: XAUUSD_EMA50_PULLBACK_TREND_PRESET,
      candidatePresetApplied: true,
      parameterEnabled: true,
    }));
    expect(profile.setup).toContain('EMA50 pullback');
    expect(profile.risk).toContain('SL 2.0 ATR14');
  });

  test('builds XAUUSD Volume Profile strategy profile for UI display', () => {
    const profile = getSymbolCustomStrategyProfile({
      _id: 'sc-xauusd-volume-profile',
      logicName: XAUUSD_VOLUME_PROFILE_STRATEGY_V1,
      parameters: {
        ...XAUUSD_VOLUME_PROFILE_STRATEGY_PARAMETERS,
        enabled: true,
      },
    });

    expect(profile).toEqual(expect.objectContaining({
      logicName: XAUUSD_VOLUME_PROFILE_STRATEGY_V1,
      label: 'XAUUSD Volume Profile Strategy',
      candidatePreset: XAUUSD_VOLUME_PROFILE_STRATEGY_PRESET,
      candidatePresetApplied: true,
      parameterEnabled: true,
    }));
    expect(profile.setup).toContain('XAUUSD Volume Profile');
    expect(profile.setup).toContain('BUY-only');
    expect(profile.setup).toContain('0.40 ATR');
    expect(profile.risk).toContain('RR 1:1.5');
    expect(profile.filters).toContain('max 5 trades/day');
    expect(profile.filters).toContain('rolling 2-loss cooldown 24 hours');
  });

  test('builds XAUUSD Asia range breakout strategy profile for UI display', () => {
    const profile = getSymbolCustomStrategyProfile({
      _id: 'sc-xauusd-asia-range',
      logicName: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
      parameters: {
        ...XAUUSD_ASIA_RANGE_BREAKOUT_PARAMETERS,
        enabled: true,
      },
    });

    expect(profile).toEqual(expect.objectContaining({
      logicName: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
      label: 'XAUUSD Asia Range Breakout London/NY',
      candidatePreset: XAUUSD_ASIA_RANGE_BREAKOUT_PRESET,
      candidatePresetApplied: true,
      parameterEnabled: true,
    }));
    expect(profile.setup).toContain('UTC 00-07 Asia range');
    expect(profile.risk).toContain('TP1 1.2R');
    expect(profile.filters).toContain('M15 momentum confirmation');
  });

  test('does not show a strategy profile for unrelated SymbolCustom logic', () => {
    expect(getSymbolCustomStrategyProfile({
      _id: 'sc-other',
      logicName: 'PLACEHOLDER_SYMBOL_CUSTOM',
      parameters: {},
    })).toBeNull();
  });
});
