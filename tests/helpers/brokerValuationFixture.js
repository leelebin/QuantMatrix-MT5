const { createBrokerValuationContract } = require('../../src/utils/brokerValuationContract');
module.exports = () => createBrokerValuationContract({ symbol: 'US30', sourceReceiptSha256: 'b'.repeat(64),
  receipt: { status: 'BROKER_EVIDENCE_COLLECTED', accountIdentityVerified: true, terminalIsolated: true,
    terminalAlgoTradingEnabled: false, tradeCalls: 0, accountRef: '1234567890abcdef', currency: 'USD',
    collectedAtUtc: '2026-09-12T00:00:00Z', instrumentSpecs: { US30: { name: 'US30', point: 0.1, digits: 1,
      trade_tick_size: 0.1, trade_tick_value: 0.1, trade_tick_value_profit: 0.1, trade_tick_value_loss: 0.1,
      trade_contract_size: 1, volume_min: 0.1, volume_step: 0.1, volume_max: 150,
      currency_profit: 'USD', trade_calc_mode: 2 } } } });
