const { diagnoseCash, inspectSignalLinks } = require('../scripts/audit-us30-settlement-valuation');
const contract = require('./helpers/brokerValuationFixture');
const hash = (s) => require('crypto').createHash('sha256').update(s).digest('hex').slice(0, 16);
test('native cash diagnostic uses actual fills, not a division of old ledger P/L', () => {
  const rows = [{ positionRef: 'fixture', brokerEvidenceStatus: 'verified', aggregate: {
    side: 'SELL', entryVwap: 52660, exitVwap: 52613, entryVolume: 0.1,
    entryDealCount: 1, exitDealCount: 1, commission: -0.1, swap: 0, fee: 0, net: 4.6,
  } }];
  expect(diagnoseCash(rows, contract())[0]).toMatchObject({ matched: true, brokerNet: 4.6 });
  rows[0].aggregate.exitDealCount = 2;
  expect(() => diagnoseCash(rows, contract())).toThrow('ONE_ENTRY_ONE_EXIT');
});
test('signal provenance never uses a nearby timestamp as an identity join', () => {
  const identity = { scope: 'live', strategy: 'US30_FIXTURE', symbol: 'US30' };
  const open = { ...identity, positionDbId: 'local-1', stage: 'ORDER_OPENED', details: { mt5PositionId: '7001' } };
  const local = [{ positionRef: hash('7001'), auditSource: { file: 'audit', line: 1 },
    storedSource: { file: 'ledger', line: 1 }, stored: { signalCandle: null } }];
  const audits = [{ file: 'audit', line: 1, value: open }, { file: 'audit', line: 2,
    value: { ...identity, stage: 'SIGNAL', entryCandleTime: '2026-07-13T10:00:00Z', researchIdentity: 'nearby-not-linked' } }];
  const stored = { ...identity, mt5PositionId: '7001' };
  const result = inspectSignalLinks(local, audits, [{ file: 'ledger', line: 1, value: stored }])[0];
  expect(result).toMatchObject({ sourceCandleMissing: true, linkedAuditRows: 1,
    anyExplicitSourceCandle: false, researchIdentityPresent: false, canonicalClockAttested: false });
  expect(() => inspectSignalLinks(local, audits, [{ file: 'ledger', line: 1,
    value: { ...stored, mt5PositionId: '7002' } }])).toThrow('SOURCE_IDENTITY_DRIFT');
});
