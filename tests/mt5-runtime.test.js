const mt5Service = require('../src/services/mt5Service');

const RUNTIME_ENV_KEYS = [
  'MT5_LOGIN',
  'MT5_PASSWORD',
  'MT5_SERVER',
  'MT5_PATH',
  'MT5_LIVE_LOGIN',
  'MT5_LIVE_PASSWORD',
  'MT5_LIVE_SERVER',
  'MT5_LIVE_PATH',
  'MT5_PAPER_LOGIN',
  'MT5_PAPER_PASSWORD',
  'MT5_PAPER_SERVER',
  'MT5_PAPER_PATH',
  'MT5_ENTRY_DEAL_RETRY_ATTEMPTS',
  'MT5_ENTRY_DEAL_RETRY_DELAY_MS',
  'MT5_LIVE_ENTRY_DEAL_RETRY_ATTEMPTS',
  'MT5_LIVE_ENTRY_DEAL_RETRY_DELAY_MS',
  'MT5_PAPER_ENTRY_DEAL_RETRY_ATTEMPTS',
  'MT5_PAPER_ENTRY_DEAL_RETRY_DELAY_MS',
  'MT5_STRICT_RUNTIME_ISOLATION',
];

function resetRuntimeFlags() {
  const live = mt5Service.getScopedService('live');
  const paper = mt5Service.getScopedService('paper');
  [live, paper].forEach((service) => {
    service.connected = false;
    service.ready = false;
    service.connecting = false;
  });
}

function withCleanRuntimeEnv(overrides, callback) {
  const live = mt5Service.getScopedService('live');
  const paper = mt5Service.getScopedService('paper');
  const previousEnv = Object.fromEntries(
    RUNTIME_ENV_KEYS.map((key) => [key, process.env[key]])
  );
  const previousReadEnvFileValues = new Map([
    [live, live._readEnvFileValues],
    [paper, paper._readEnvFileValues],
  ]);
  const cleanReader = () => ({});

  try {
    RUNTIME_ENV_KEYS.forEach((key) => {
      delete process.env[key];
    });
    Object.entries(overrides || {}).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
    live._readEnvFileValues = cleanReader;
    paper._readEnvFileValues = cleanReader;
    resetRuntimeFlags();
    return callback({ live, paper });
  } finally {
    RUNTIME_ENV_KEYS.forEach((key) => {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    });
    previousReadEnvFileValues.forEach((reader, service) => {
      service._readEnvFileValues = reader;
    });
    resetRuntimeFlags();
  }
}

function placeApprovedOrder(service, symbol, type, volume, sl, tp, comment) {
  const accountInfo = { login: 1234, server: 'Fixture', tradeMode: 2, marginMode: 2, currency: 'USD',
    bridgeSessionId: 'a'.repeat(32) };
  service.getAccountInfo = jest.fn(async () => accountInfo);
  const entryAuthorization = { ...service._buildEntryAuthorization(accountInfo, 100),
    request: { symbol, type: type === 'BUY' ? 0 : 1, volume, sl, tp, comment } };
  return service.placeOrder(symbol, type, volume, sl, tp, comment,
    { accountInfo, preflight: { allowed: true, entryAuthorization } });
}

describe('MT5 scoped runtime services', () => {
  test('live execution requires an explicit RETAIL_HEDGING bridge attestation', () => {
    const service = new mt5Service.MT5Service({
      scope: 'live',
      symbolResolver: { resolveForBroker: (symbol) => symbol },
    });

    expect(service.ensureLiveHedgingAccount({
      marginMode: 2,
      marginModeName: 'RETAIL_HEDGING',
      isHedging: true,
    })).toEqual(expect.objectContaining({
      marginMode: 2,
      marginModeName: 'RETAIL_HEDGING',
      isHedging: true,
    }));

    for (const unsafe of [
      { marginMode: 0, marginModeName: 'RETAIL_NETTING', isHedging: false },
      { marginMode: 1, marginModeName: 'EXCHANGE', isHedging: false },
      { marginMode: 2, marginModeName: 'RETAIL_HEDGING' },
      {},
    ]) {
      expect(() => service.ensureLiveHedgingAccount(unsafe)).toThrow(
        expect.objectContaining({ code: 'LIVE_HEDGING_ACCOUNT_REQUIRED' })
      );
    }
  });

  test('entry deal retry window can be configured per MT5 scope', () => {
    withCleanRuntimeEnv({
      MT5_ENTRY_DEAL_RETRY_ATTEMPTS: '7',
      MT5_ENTRY_DEAL_RETRY_DELAY_MS: '300',
      MT5_LIVE_ENTRY_DEAL_RETRY_ATTEMPTS: '12',
      MT5_LIVE_ENTRY_DEAL_RETRY_DELAY_MS: '200',
    }, () => {
      const live = new mt5Service.MT5Service({
        scope: 'live',
        envPrefix: 'MT5_LIVE',
        symbolResolver: { resolveForBroker: (symbol) => symbol },
      });
      const paper = new mt5Service.MT5Service({
        scope: 'paper',
        envPrefix: 'MT5_PAPER',
        symbolResolver: { resolveForBroker: (symbol) => symbol },
      });

      expect(live.entryDealRetryAttempts).toBe(12);
      expect(live.entryDealRetryDelayMs).toBe(200);
      expect(paper.entryDealRetryAttempts).toBe(7);
      expect(paper.entryDealRetryDelayMs).toBe(300);
    });
  });

  test('getCandles forwards an explicit closed-bar start position', async () => {
    const service = new mt5Service.MT5Service({
      symbolResolver: { resolveForBroker: (symbol) => symbol },
    });
    service.connected = true;
    service._sendCommand = jest.fn(async () => []);

    await service.getCandles('US30', '5m', null, 500, null, { startPosition: 1 });

    expect(service._sendCommand).toHaveBeenCalledWith('getCandles', {
      symbol: 'US30',
      timeframe: '5m',
      startTime: null,
      endTime: null,
      limit: 500,
      startPosition: 1,
    });
  });

  test('getCandles forwards the strict closed-only contract', async () => {
    const service = new mt5Service.MT5Service({
      symbolResolver: { resolveForBroker: (symbol) => symbol },
    });
    service.connected = true;
    service._sendCommand = jest.fn(async () => []);

    await service.getCandles(
      'US30',
      '5m',
      new Date('2026-08-10T12:00:00Z'),
      500,
      new Date('2026-08-10T16:00:00Z'),
      { closedOnly: true }
    );

    expect(service._sendCommand).toHaveBeenCalledWith('getCandles', expect.objectContaining({
      symbol: 'US30',
      startTime: '2026-08-10T12:00:00.000Z',
      endTime: '2026-08-10T16:00:00.000Z',
      closedOnly: true,
    }));
  });

  test('cancelOrder forwards the exact broker order ticket', async () => {
    const service = new mt5Service.MT5Service({
      symbolResolver: { resolveForBroker: (symbol) => symbol },
    });
    service.connected = true;
    service._sendCommand = jest.fn(async () => ({
      orderId: '5020', cancelled: true, brokerAccepted: true,
    }));

    const result = await service.cancelOrder('5020');

    expect(service._sendCommand).toHaveBeenCalledWith('cancelOrder', { orderId: '5020' });
    expect(result).toEqual(expect.objectContaining({ orderId: '5020', cancelled: true }));
  });

  test('placeOrder polls exact deal identities until the broker entry fill is available', async () => {
    const service = new mt5Service.MT5Service({
      symbolResolver: { resolveForBroker: (symbol) => symbol },
      entryDealRetryAttempts: 3,
      entryDealRetryDelayMs: 0,
    });
    service.connected = true;
    let orderLookups = 0;
    service._sendCommand = jest.fn(async (command, params) => {
      if (command === 'placeOrder') {
        return {
          positionId: '7001',
          orderId: '5001',
          dealId: '0',
          price: 53058,
          entryDeal: null,
        };
      }
      if (command === 'getDeals' && params.ticket === '5001') {
        orderLookups += 1;
        return orderLookups < 2 ? [] : [{
          id: '9001',
          orderId: '5001',
          positionId: '7001',
          entryName: 'IN',
          symbol: 'US30', magic: 202400, comment: 'test', typeName: 'SELL',
          volume: 0.1,
          price: 53095,
          time: '2026-08-03T18:40:56.000Z',
          timeMsc: 1,
        }];
      }
      if (command === 'getDeals' && params.positionId === '7001') return [];
      throw new Error(`Unexpected command ${command}`);
    });

    const result = await placeApprovedOrder(service, 'US30', 'SELL', 0.1, 53120, 52989, 'test');

    expect(result.entryDeal).toEqual(expect.objectContaining({
      id: '9001',
      price: 53095,
    }));
    expect(result.entryReconciliation).toEqual(expect.objectContaining({
      status: 'CONFIRMED',
      source: 'ORDER_DEALS',
      attempts: 2,
    }));
    expect(result.entryReconciliationPending).toBe(false);
  });

  test('placeOrder uses the volume-weighted price when bridge returns multiple immediate fills', async () => {
    const service = new mt5Service.MT5Service({
      symbolResolver: { resolveForBroker: (symbol) => symbol },
      entryDealRetryDelayMs: 0,
    });
    service.connected = true;
    service._sendCommand = jest.fn(async (command) => {
      if (command !== 'placeOrder') throw new Error(`Unexpected command ${command}`);
      return {
        positionId: '7020',
        orderId: '5020',
        dealId: '9021',
        symbolDigits: 1,
        price: 99.9,
        entryDeal: {
          id: '9021',
          positionId: '7020',
          entryName: 'IN',
          volume: 0.06,
          price: 101,
          time: '2026-08-18T10:00:00.010Z',
          timeMsc: 10,
        },
        entryDeals: [{
          id: '9020',
          positionId: '7020',
          entryName: 'IN',
          volume: 0.04,
          price: 100,
          time: '2026-08-18T10:00:00.000Z',
          timeMsc: 0,
        }, {
          id: '9021',
          positionId: '7020',
          entryName: 'IN',
          volume: 0.06,
          price: 101,
          time: '2026-08-18T10:00:00.010Z',
          timeMsc: 10,
        }],
      };
    });

    const result = await placeApprovedOrder(service, 'US30', 'BUY', 0.1, 95, 110, 'test');

    expect(result.entryDeal).toEqual(expect.objectContaining({
      price: 100.6,
      volume: 0.1,
      componentDealIds: ['9020', '9021'],
    }));
    expect(result.entryReconciliation).toEqual(expect.objectContaining({
      status: 'CONFIRMED',
      source: 'BRIDGE',
      attempts: 0,
    }));
    expect(service._sendCommand).toHaveBeenCalledTimes(1);
  });

  test('placeOrder preserves DONE_PARTIAL and exposes exact reconciled fill volume', async () => {
    const service = new mt5Service.MT5Service({
      symbolResolver: { resolveForBroker: (symbol) => symbol },
      entryDealRetryDelayMs: 0,
    });
    service.connected = true;
    service._sendCommand = jest.fn(async (command) => {
      if (command !== 'placeOrder') throw new Error(`Unexpected command ${command}`);
      return {
        retcode: 10010,
        retcodeName: 'DONE_PARTIAL',
        brokerAccepted: true,
        brokerAcceptanceStatus: 'DONE_PARTIAL',
        positionId: '7030',
        orderId: '5030',
        dealId: '9031',
        requestedVolume: 0.1,
        volume: 0.06,
        executedVolume: 0.06,
        symbolDigits: 1,
        entryDeals: [{
          id: '9030', positionId: '7030', entryName: 'IN', volume: 0.04,
          price: 100, time: '2026-08-18T10:00:00.000Z', timeMsc: 0,
        }, {
          id: '9031', positionId: '7030', entryName: 'IN', volume: 0.02,
          price: 101, time: '2026-08-18T10:00:00.010Z', timeMsc: 10,
        }],
      };
    });

    const result = await placeApprovedOrder(service, 'US30', 'BUY', 0.1, 95, 110, 'qmx-partial');

    expect(result).toEqual(expect.objectContaining({
      retcode: 10010,
      retcodeName: 'DONE_PARTIAL',
      brokerAccepted: true,
      requestedVolume: 0.1,
      executedVolume: 0.06,
      entryReconciliationPending: false,
    }));
    expect(result.entryDeal).toEqual(expect.objectContaining({
      positionId: '7030',
      volume: 0.06,
      price: 100.3,
      componentDealIds: ['9030', '9031'],
    }));
  });

  test('placeOrder keeps PLACED broker acceptance pending when no deal exists yet', async () => {
    const service = new mt5Service.MT5Service({
      symbolResolver: { resolveForBroker: (symbol) => symbol },
      entryDealRetryAttempts: 1,
      entryDealRetryDelayMs: 0,
    });
    service.connected = true;
    service._sendCommand = jest.fn(async (command, params) => {
      if (command === 'placeOrder') {
        return {
          retcode: 10008,
          retcodeName: 'PLACED',
          brokerAccepted: true,
          brokerAcceptanceStatus: 'PLACED',
          positionId: null,
          orderId: '5040',
          dealId: '0',
          requestedVolume: 0.1,
          volume: 0,
          executedVolume: null,
          entryDeal: null,
          entryDeals: [],
        };
      }
      if (command === 'getDeals' && params.ticket === '5040') return [];
      throw new Error(`Unexpected command ${command}`);
    });

    const result = await placeApprovedOrder(service, 'US30', 'SELL', 0.1, 53120, 52989, 'qmx-placed');

    expect(result).toEqual(expect.objectContaining({
      retcode: 10008,
      retcodeName: 'PLACED',
      brokerAccepted: true,
      orderId: '5040',
      positionId: null,
      entryDeal: null,
      entryReconciliationPending: true,
      entryReconciliation: expect.objectContaining({
        status: 'PENDING',
        code: 'ENTRY_DEAL_UNAVAILABLE',
      }),
    }));
  });

  test('placeOrder reports reconciliation pending instead of trusting result.price', async () => {
    const service = new mt5Service.MT5Service({
      symbolResolver: { resolveForBroker: (symbol) => symbol },
      entryDealRetryAttempts: 2,
      entryDealRetryDelayMs: 0,
    });
    service.connected = true;
    service._sendCommand = jest.fn(async (command) => {
      if (command === 'placeOrder') {
        return {
          positionId: '7001',
          orderId: '5001',
          dealId: '0',
          price: 53058,
          entryDeal: null,
        };
      }
      if (command === 'getDeals') return [];
      throw new Error(`Unexpected command ${command}`);
    });

    const result = await placeApprovedOrder(service, 'US30', 'SELL', 0.1, 53120, 52989, 'test');

    expect(result.entryDeal).toBeNull();
    expect(result.entryReconciliationPending).toBe(true);
    expect(result.entryReconciliation).toEqual(expect.objectContaining({
      status: 'PENDING',
      code: 'ENTRY_DEAL_UNAVAILABLE',
      attempts: 2,
    }));
  });

  test('placeOrder default reconciliation window polls ten times over 2.5 seconds', async () => {
    const wait = jest.fn(async () => {});
    const service = new mt5Service.MT5Service({
      symbolResolver: { resolveForBroker: (symbol) => symbol },
      wait,
    });
    service.connected = true;
    let orderLookups = 0;
    service._sendCommand = jest.fn(async (command, params) => {
      if (command === 'placeOrder') {
        return {
          positionId: '7010',
          orderId: '5010',
          dealId: '0',
          price: 53058,
          entryDeal: null,
        };
      }
      if (command === 'getDeals' && params.ticket === '5010') {
        orderLookups += 1;
        if (orderLookups < 10) return [];
        return [{
          id: '9010',
          orderId: '5010',
          positionId: '7010',
          entryName: 'IN',
          symbol: 'US30', magic: 202400, comment: 'test', typeName: 'SELL',
          volume: 0.1,
          price: 53095,
          time: '2026-08-03T18:40:56.000Z',
          timeMsc: 1,
        }];
      }
      if (command === 'getDeals' && params.positionId === '7010') return [];
      throw new Error(`Unexpected command ${command}`);
    });

    const result = await placeApprovedOrder(service, 'US30', 'SELL', 0.1, 53120, 52989, 'test');

    expect(service.entryDealRetryAttempts).toBe(10);
    expect(service.entryDealRetryDelayMs).toBe(250);
    expect(wait).toHaveBeenCalledTimes(10);
    expect(wait).toHaveBeenCalledWith(250);
    expect(result.entryReconciliation).toEqual(expect.objectContaining({
      status: 'CONFIRMED',
      attempts: 10,
    }));
    expect(result.entryDeal).toEqual(expect.objectContaining({
      id: '9010',
      price: 53095,
    }));
  });

  test('live and paper services use independent symbol resolver caches', () => {
    const live = mt5Service.getScopedService('live');
    const paper = mt5Service.getScopedService('paper');

    live.symbolResolver.clear();
    paper.symbolResolver.clear();
    live.symbolResolver.setManualResolution('BTCUSD', 'BTCUSD.live');
    paper.symbolResolver.setManualResolution('BTCUSD', 'BTCUSD.paper');

    expect(live).toBe(mt5Service);
    expect(paper).not.toBe(live);
    expect(live._resolveSymbol('BTCUSD')).toBe('BTCUSD.live');
    expect(paper._resolveSymbol('BTCUSD')).toBe('BTCUSD.paper');
  });

  test('scoped connection config prefers live and paper env values over legacy MT5 values', () => {
    const previous = {
      MT5_LOGIN: process.env.MT5_LOGIN,
      MT5_PASSWORD: process.env.MT5_PASSWORD,
      MT5_SERVER: process.env.MT5_SERVER,
      MT5_LIVE_LOGIN: process.env.MT5_LIVE_LOGIN,
      MT5_LIVE_PASSWORD: process.env.MT5_LIVE_PASSWORD,
      MT5_LIVE_SERVER: process.env.MT5_LIVE_SERVER,
      MT5_PAPER_LOGIN: process.env.MT5_PAPER_LOGIN,
      MT5_PAPER_PASSWORD: process.env.MT5_PAPER_PASSWORD,
      MT5_PAPER_SERVER: process.env.MT5_PAPER_SERVER,
    };

    try {
      process.env.MT5_LOGIN = 'legacy-login';
      process.env.MT5_PASSWORD = 'legacy-password';
      process.env.MT5_SERVER = 'legacy-server';
      process.env.MT5_LIVE_LOGIN = 'live-login';
      process.env.MT5_LIVE_PASSWORD = 'live-password';
      process.env.MT5_LIVE_SERVER = 'live-server';
      process.env.MT5_PAPER_LOGIN = 'paper-login';
      process.env.MT5_PAPER_PASSWORD = 'paper-password';
      process.env.MT5_PAPER_SERVER = 'paper-server';

      expect(mt5Service.getScopedService('live').getConnectionConfig()).toEqual(expect.objectContaining({
        login: 'live-login',
        password: 'live-password',
        server: 'live-server',
      }));
      expect(mt5Service.getScopedService('paper').getConnectionConfig()).toEqual(expect.objectContaining({
        login: 'paper-login',
        password: 'paper-password',
        server: 'paper-server',
      }));
    } finally {
      Object.entries(previous).forEach(([key, value]) => {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
    }
  });

  test('detects when the connected account does not match the scoped config', () => {
    const previous = {
      MT5_LIVE_LOGIN: process.env.MT5_LIVE_LOGIN,
      MT5_LIVE_SERVER: process.env.MT5_LIVE_SERVER,
    };

    try {
      process.env.MT5_LIVE_LOGIN = '44938841';
      process.env.MT5_LIVE_SERVER = 'Elev8-Real2';

      const live = mt5Service.getScopedService('live');
      expect(live.getAccountConfigMatch({
        login: '230044684',
        server: 'Elev8-Demo2',
      })).toEqual(expect.objectContaining({
        matches: false,
        loginMatches: false,
        serverMatches: false,
      }));
      expect(live.getAccountConfigMatch({
        login: '44938841',
        server: 'Elev8-Real2',
      })).toEqual(expect.objectContaining({
        matches: true,
        loginMatches: true,
        serverMatches: true,
      }));
    } finally {
      Object.entries(previous).forEach(([key, value]) => {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
    }
  });

  test('builds live connection diagnostics without exposing the password', () => {
    withCleanRuntimeEnv({
      MT5_LIVE_LOGIN: '44938841',
      MT5_LIVE_PASSWORD: 'secret-password',
      MT5_LIVE_SERVER: 'Elev8-Real2',
    }, ({ live }) => {
      const diagnostics = live.getConnectionDiagnostics();

      expect(diagnostics).toEqual(expect.objectContaining({
        scope: 'live',
        expectedAccount: {
          login: '44938841',
          server: 'Elev8-Real2',
        },
        config: expect.objectContaining({
          login: '44938841',
          server: 'Elev8-Real2',
          pathConfigured: false,
        }),
        likelyReasons: expect.arrayContaining([
          expect.stringContaining('MT5_LIVE_PATH is not configured'),
        ]),
      }));
      expect(JSON.stringify(diagnostics)).not.toContain('secret-password');
    });
  });

  test('hard-fails when live and paper are active and live path is missing', () => {
    withCleanRuntimeEnv({
      MT5_PAPER_PATH: 'C:\\MT5-Paper\\terminal64.exe',
    }, ({ live, paper }) => {
      paper.connected = true;
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        expect(() => live._checkTerminalIsolation(live.getConnectionConfig()))
          .toThrow(/MT5_LIVE_PATH is required/);
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('MT5_LIVE_PATH is required'));
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  test('hard-fails when live and paper are active and paper path is missing', () => {
    withCleanRuntimeEnv({
      MT5_LIVE_PATH: 'C:\\MT5-Live\\terminal64.exe',
    }, ({ live, paper }) => {
      live.connected = true;
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        expect(() => paper._checkTerminalIsolation(paper.getConnectionConfig()))
          .toThrow(/MT5_PAPER_PATH is required/);
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('MT5_PAPER_PATH is required'));
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  test('hard-fails when live and paper paths normalize to the same terminal', () => {
    withCleanRuntimeEnv({
      MT5_LIVE_PATH: 'C:\\MT5\\terminal64.exe',
      MT5_PAPER_PATH: '  c:/mt5/terminal64.exe/  ',
    }, ({ live, paper }) => {
      live.connected = true;
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        expect(() => paper._checkTerminalIsolation(paper.getConnectionConfig()))
          .toThrow(/resolve to the same terminal path/);
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('resolve to the same terminal path'));
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  test('strict=false warns but does not hard-fail on path isolation risk', () => {
    withCleanRuntimeEnv({
      MT5_STRICT_RUNTIME_ISOLATION: 'false',
      MT5_LIVE_PATH: 'C:\\MT5\\terminal64.exe',
      MT5_PAPER_PATH: 'c:/mt5/terminal64.exe',
    }, ({ live, paper }) => {
      live.connected = true;
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

      try {
        expect(() => paper._checkTerminalIsolation(paper.getConnectionConfig())).not.toThrow();
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('MT5_STRICT_RUNTIME_ISOLATION=false'));
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('account-mixing risk'));
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  test('only live active does not require MT5_PAPER_PATH', () => {
    withCleanRuntimeEnv({
      MT5_LIVE_PATH: 'C:\\MT5-Live\\terminal64.exe',
    }, ({ live }) => {
      expect(() => live._checkTerminalIsolation(live.getConnectionConfig())).not.toThrow();
    });
  });

  test('only paper active does not require MT5_LIVE_PATH', () => {
    withCleanRuntimeEnv({
      MT5_PAPER_PATH: 'C:\\MT5-Paper\\terminal64.exe',
    }, ({ paper }) => {
      expect(() => paper._checkTerminalIsolation(paper.getConnectionConfig())).not.toThrow();
    });
  });

  test('paper runtime hard-fails when account mode is REAL', () => {
    withCleanRuntimeEnv({
      MT5_PAPER_LOGIN: '230044684',
      MT5_PAPER_SERVER: 'Elev8-Demo2',
    }, ({ paper }) => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        expect(() => paper.validateRuntimeAccountIdentity({
          login: '230044684',
          server: 'Elev8-Demo2',
          tradeModeName: 'REAL',
        })).toThrow(/Paper MT5 runtime must not use a REAL account/);
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Account identity validation failed'));
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  test('paper login mismatch hard-fails when strict isolation is enabled', () => {
    withCleanRuntimeEnv({
      MT5_PAPER_LOGIN: '230044684',
      MT5_PAPER_SERVER: 'Elev8-Demo2',
    }, ({ paper }) => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        expect(() => paper.validateRuntimeAccountIdentity({
          login: '111111',
          server: 'Elev8-Demo2',
          tradeModeName: 'DEMO',
        })).toThrow(/connected account mismatch/);
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('connected account mismatch'));
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  test('paper login mismatch warns when strict isolation is disabled', () => {
    withCleanRuntimeEnv({
      MT5_STRICT_RUNTIME_ISOLATION: 'false',
      MT5_PAPER_LOGIN: '230044684',
      MT5_PAPER_SERVER: 'Elev8-Demo2',
    }, ({ paper }) => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

      try {
        const validation = paper.validateRuntimeAccountIdentity({
          login: '111111',
          server: 'Elev8-Demo2',
          tradeModeName: 'DEMO',
        });
        expect(validation.ok).toBe(true);
        expect(validation.warnings).toEqual(expect.arrayContaining([
          expect.stringContaining('MT5_STRICT_RUNTIME_ISOLATION=false'),
        ]));
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('identity mismatch risk'));
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  test('live DEMO account hard-fails when strict isolation is enabled', () => {
    withCleanRuntimeEnv({
      MT5_LIVE_LOGIN: '44938841',
      MT5_LIVE_SERVER: 'Elev8-Real2',
    }, ({ live }) => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        expect(() => live.validateRuntimeAccountIdentity({
          login: '44938841',
          server: 'Elev8-Real2',
          tradeModeName: 'DEMO',
        })).toThrow(/Live MT5 runtime expects a REAL account/);
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Live MT5 runtime expects a REAL account'));
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  test('live DEMO account warns when strict isolation is disabled', () => {
    withCleanRuntimeEnv({
      MT5_STRICT_RUNTIME_ISOLATION: 'false',
      MT5_LIVE_LOGIN: '44938841',
      MT5_LIVE_SERVER: 'Elev8-Real2',
    }, ({ live }) => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

      try {
        const validation = live.validateRuntimeAccountIdentity({
          login: '44938841',
          server: 'Elev8-Real2',
          tradeModeName: 'DEMO',
        });
        expect(validation.ok).toBe(true);
        expect(validation.warnings).toEqual(expect.arrayContaining([
          expect.stringContaining('MT5_STRICT_RUNTIME_ISOLATION=false'),
        ]));
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Live MT5 runtime expects a REAL account'));
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  test('normalizes account trade modes from bridge variants', () => {
    const live = mt5Service.getScopedService('live');

    expect(live.normalizeAccountMode({ tradeMode: 2 })).toEqual(expect.objectContaining({
      tradeModeName: 'REAL',
      isReal: true,
      isDemo: false,
    }));
    expect(live.normalizeAccountMode({ accountInfo: { trade_mode: 0 } })).toEqual(expect.objectContaining({
      tradeModeName: 'DEMO',
      isReal: false,
      isDemo: true,
    }));
    expect(live.normalizeAccountMode({ trade_mode: 'ACCOUNT_TRADE_MODE_CONTEST' })).toEqual(expect.objectContaining({
      tradeModeName: 'CONTEST',
      isReal: false,
      isDemo: false,
      isContest: true,
    }));
    expect(live.normalizeAccountMode({ tradeModeName: 'FULL' })).toEqual(expect.objectContaining({
      tradeModeName: 'UNKNOWN',
      isReal: false,
      isDemo: false,
    }));
  });

  test('builds runtime identity status with path and validated account mode', () => {
    withCleanRuntimeEnv({
      MT5_PAPER_LOGIN: '230044684',
      MT5_PAPER_SERVER: 'Elev8-Demo2',
      MT5_PAPER_PATH: 'C:\\MT5-Paper\\terminal64.exe',
    }, ({ paper }) => {
      paper.connected = true;
      const status = paper.buildRuntimeIdentityStatus({
        login: '230044684',
        server: 'Elev8-Demo2',
        tradeModeName: 'DEMO',
        balance: 10000,
        equity: 10050,
        currency: 'USD',
      });

      expect(status).toEqual(expect.objectContaining({
        scope: 'paper',
        connected: true,
        mt5Path: 'C:\\MT5-Paper\\terminal64.exe',
        account: expect.objectContaining({
          login: '230044684',
          server: 'Elev8-Demo2',
          tradeModeName: 'DEMO',
          isReal: false,
          isDemo: true,
          balance: 10000,
          equity: 10050,
          currency: 'USD',
        }),
        validation: expect.objectContaining({
          ok: true,
          errors: [],
        }),
      }));
    });
  });
});
