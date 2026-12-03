// Synthetic broker evidence plus real in-memory source/journal stores. No
// application database, broker connection or account provider is imported.
const Datastore = require('nedb-promises');
const { buildTradeAccountFields } = require('../../src/utils/tradeAccountIdentity');
const { brokerPosition, brokerSummary } = require('./brokerSettlementFixtures');
const { policy, fixtureClock } = require('./riskAccountingFixtures');

async function accountingIntegrationFixture(scope) {
  const { RiskAccountingService } = jest.requireActual('../../src/services/riskAccountingService');
  const account = { login: 10101, server: 'Fixture-Demo', tradeMode: 0, currency: 'USD' };
  const accountKey = buildTradeAccountFields(account).accountKey;
  const position = brokerPosition({ _id: 'accounting-integration-position', accountKey, status: 'RECONCILIATION_PENDING',
    actualFilledVolume: 0.1, fillVolumeSource: 'EXACT_POSITION_ENTRY_DEALS', mt5EntryDealId: '9001', mt5OrderId: '8001',
    strategy: 'FIXTURE', setupTimeframe: '5m', plannedRiskAmount: 10, openedAt: new Date('2026-09-01T10:00:00Z') });
  const summary = brokerSummary(); summary.queryReceipt.accountKey = accountKey;
  const stores = Array.from({ length: 4 }, () => Datastore.create({ inMemoryOnly: true }));
  const sourceStore = stores[scope === 'live' ? 0 : 1];
  await sourceStore.insert({ _id: 'accounting-ledger', positionDbId: position._id, accountKey, mt5PositionId: '7001', status: 'OPEN' });
  const service = new RiskAccountingService({ tradesStore: stores[0], paperTradesStore: stores[1], claimsStore: stores[2],
    journalStore: stores[3], accountProvider: async () => account, policyProvider: async () => policy, resolveDealClock: fixtureClock });
  return { position, summary, sourceStore, journalStore: stores[3], service };
}
module.exports = { accountingIntegrationFixture };
