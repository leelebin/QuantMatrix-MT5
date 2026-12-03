const { reconcileCollection } = require('../scripts/build-us30-broker-reconciliation-report');

const envelope = () => ({ status: 'BROKER_EVIDENCE_COLLECTED', accountIdentityVerified: true,
  terminalIsolated: true, terminalAlgoTradingEnabled: false, tradeCalls: 0, marginMode: 2, currency: 'USD', rows: [] });

test.each(['accountIdentityVerified', 'terminalIsolated'])('rejects an unverified %s envelope', (key) => {
  expect(() => reconcileCollection({ ...envelope(), [key]: false }, { rows: [] })).toThrow('ENVELOPE_REQUIRED');
});
test.each([{ terminalAlgoTradingEnabled: true }, { tradeCalls: 1 }, { marginMode: 0 }, { currency: 'EUR' }])(
  'rejects unsafe or incompatible envelope %j', (patch) => {
    expect(() => reconcileCollection({ ...envelope(), ...patch }, { rows: [] })).toThrow('ENVELOPE_REQUIRED');
  });
test('rejects an empty incident instead of claiming zero trades', () => {
  expect(() => reconcileCollection(envelope(), { rows: [] })).toThrow('TWENTY_POSITION');
});
test('rejects duplicate incident IDs', () => {
  const rows = Array.from({ length: 20 }, () => ({ positionRef: 'aaaaaaaaaaaaaaaa' }));
  expect(() => reconcileCollection({ ...envelope(), rows }, { rows })).toThrow('TWENTY_POSITION');
});
test('rejects a substituted incident position set', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ positionRef: String(i + 1).padStart(16, '0') }));
  expect(() => reconcileCollection({ ...envelope(), rows }, { rows: rows.map((r) => ({ positionRef: 'f' + r.positionRef.slice(1) })) }))
    .toThrow('POSITION_SET_MISMATCH');
});
