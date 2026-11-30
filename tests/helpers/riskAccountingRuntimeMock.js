// Boundary fixture for pre-existing executor/monitor/risk unit tests. This is
// not an accounting acceptance fixture; the real service has its own suite.
function createRuntimeMock() {
  const projectAccount = jest.fn(async ({ scope, accountInfo, now = new Date() }) => ({
    accountKey: require('../../src/utils/tradeAccountIdentity').buildTradeAccountFields(accountInfo).accountKey,
    scope, currency: accountInfo.currency, utcDay: now.toISOString().slice(0, 10),
    finalizedLifecycleLossUtcDay: 0, strategyStops: [], unresolved: [], internallyConsistent: true,
  }));
  return {
    commitClosed: jest.fn(async ({ scope, position, patch }) => {
      const db = require('../../src/config/db');
      const store = scope === 'paper' ? db.tradeLogDb : db.tradesDb;
      return store.update({ positionDbId: position._id, accountKey: position.accountKey,
        mt5PositionId: position.mt5PositionId, status: { $ne: 'CLOSED' } }, { $set: patch });
    }),
    replayClosed: jest.fn(async () => ({ delivered: true })),
    drain: jest.fn(async () => ({ delivered: 0, entryAuthorized: false })),
    projectAccount,
    evaluateEntry: jest.fn(async args => ({ blocked: false, sourceCoverageVerified: true, projection: await projectAccount(args) })),
  };
}
module.exports = { createRuntimeMock };
