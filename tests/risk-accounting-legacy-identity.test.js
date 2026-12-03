'use strict';

const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { buildAccountKey } = require('../src/utils/tradeAccountIdentity');
const { FILES } = require('../src/services/riskAccountingFileReaders');
const { classifyIdentity, classifyScope, summarizeRows, auditLegacyIdentity }
  = require('../scripts/audit-risk-accounting-legacy-identity');

function fixture(patch = {}) {
  return { _id: 'LOCAL_PRIVATE_ROW', accountLogin: '12345', accountServer: 'PRIVATE-SERVER', accountMode: 'DEMO',
    accountKey: buildAccountKey({ login: '12345', server: 'PRIVATE-SERVER', mode: 'DEMO' }),
    mt5PositionId: '7001', positionDbId: 'PRIVATE_LOCAL_POSITION', accountScope: 'paper', scope: 'paper',
    status: 'CLOSED', accountIdentitySource: 'paper_executor', ...patch };
}

test('matching raw key components are self-consistent only, never external ownership proof', () => {
  const row = fixture(); const before = structuredClone(row);
  expect(classifyIdentity(row)).toBe('DECLARATION_SELF_CONSISTENT');
  const summary = summarizeRows('paperLedgers', [row]);
  expect(summary).toMatchObject({ selfConsistentAttributionRows: 1, distinctCanonicalDeclaredKeys: 1,
    distinctSelfConsistentDeclaredKeys: 1, brokerOwnershipVerified: false, cutoverEligible: false, backfillAuthorized: false });
  expect(row).toEqual(before);
  const serialized = JSON.stringify(summary);
  for (const secret of [row._id, row.accountKey, row.accountLogin, row.accountServer, row.positionDbId]) {
    expect(serialized).not.toContain(secret);
  }
});

test.each([
  [{ accountKey: null }, 'KEY_MISSING'], [{ accountKey: '' }, 'KEY_MISSING'],
  [{ accountKey: undefined }, 'KEY_MISSING'], [{ accountKey: 'forged' }, 'KEY_NONCANONICAL'],
  [{ accountKey: 'acct_' + 'a'.repeat(20) }, 'KEY_FIELDS_CONFLICT'],
  [{ accountLogin: null }, 'DECLARATION_INCOMPLETE'], [{ accountLogin: Number.MAX_SAFE_INTEGER + 1 }, 'DECLARATION_INCOMPLETE'],
  [{ accountServer: ' PRIVATE-SERVER ' }, 'DECLARATION_INCOMPLETE'], [{ accountMode: 'UNKNOWN' }, 'DECLARATION_INCOMPLETE'],
  [{ accountMode: 'demo' }, 'DECLARATION_INCOMPLETE'], [{ accountMode: 0 }, 'DECLARATION_INCOMPLETE'],
])('does not normalize or repair incomplete/mismatched raw fields: %j', (patch, category) => {
  const row = fixture(patch); const before = structuredClone(row);
  expect(classifyIdentity(row)).toBe(category); expect(row).toEqual(before);
});

test('same broker account key may serve Live and Paper; mode never substitutes for workflow scope', () => {
  const paper = fixture(); const live = fixture({ accountScope: 'live', scope: 'live' });
  expect(paper.accountKey).toBe(live.accountKey);
  expect(classifyIdentity(live)).toBe('DECLARATION_SELF_CONSISTENT');
  expect(classifyScope(live, 'live')).toBe('DECLARED_MATCH');
  expect(classifyScope(live, 'paper')).toBe('CONFLICT');
  expect(summarizeRows('paperLedgers', [live]).selfConsistentAttributionRows).toBe(0);
});

test.each([
  [{}, 'UNDECLARED'], [{ accountScope: null }, 'NONCANONICAL'], [{ scope: 'PAPER' }, 'NONCANONICAL'],
  [{ scope: 'live' }, 'CONFLICT'], [{ accountScope: 'live', scope: 'paper' }, 'CONFLICT'],
  [{ accountScope: 'paper' }, 'DECLARED_MATCH'], [{ scope: 'paper' }, 'DECLARED_MATCH'],
])('scope declarations remain explicit: %j', (row, category) => {
  expect(classifyScope(row, 'paper')).toBe(category);
});

test('account key alone is not enough to self-certify legacy attribution', () => {
  const row = fixture(); delete row.accountLogin; delete row.accountServer;
  const result = summarizeRows('paperLedgers', [row]);
  expect(result.identity.DECLARATION_INCOMPLETE).toBe(1); expect(result.selfConsistentAttributionRows).toBe(0);
});

test('unknown labels are counted without echoing arbitrary source strings', () => {
  const result = summarizeRows('paperLedgers', [fixture({ accountIdentitySource: 'PRIVATE_TOKEN_LIKE_LABEL', status: 'SECRET_STATUS' })]);
  expect(result.identityOriginLabel.OTHER).toBe(1); expect(result.status.OTHER).toBe(1);
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE_TOKEN|SECRET_STATUS/);
});

test('declared broker boolean and receipt presence do not validate settlement', () => {
  const result = summarizeRows('paperLedgers', [fixture({ brokerEvidenceVerified: true, settlementReceipt: null })]);
  expect(result).toMatchObject({ declaredBrokerEvidenceTrue: 1, settlementReceiptPresent: 1,
    brokerOwnershipVerified: false, cutoverEligible: false, backfillAuthorized: false });
});

test('old-looking CLOSED rows and null outbox never get automatic migration approval', () => {
  const result = summarizeRows('paperLedgers', [fixture({ closedAt: '2000-01-01', riskAccountingOutbox: null }),
    fixture({ _id: 'other', closedAt: '2000-01-01' }), fixture({ _id: 'open', status: 'OPEN' })]);
  expect(result.intent).toEqual({ FIELD_PRESENT_UNVERIFIED: 1, NO_INTENT_CLOSED: 1, NO_INTENT_NONFINAL: 1,
    NOT_APPLICABLE_ACTIVE_POSITION: 0 });
  expect(result.cutoverEligible).toBe(false); expect(result.backfillAuthorized).toBe(false);
});

test('native/local identity and source labels are not derived from nearby fields', () => {
  const row = fixture({ mt5PositionId: null, positionDbId: null, mt5OrderId: '7001', accountIdentitySource: null });
  const result = summarizeRows('paperLedgers', [row]);
  expect(result.nativePosition.MISSING).toBe(1); expect(result.localOwner.MISSING_OR_INVALID).toBe(1);
  expect(result.identityOriginLabel.MISSING).toBe(1); expect(result.selfConsistentAttributionRows).toBe(0);
});

test('active local ownership uses original row id; it does not invent a ledger reference', () => {
  const row = fixture({ positionDbId: undefined });
  expect(summarizeRows('paperPositions', [row]).localOwner.PRESENT).toBe(1);
  expect(summarizeRows('paperPositions', [row]).intent).toEqual({ FIELD_PRESENT_UNVERIFIED: 0,
    NO_INTENT_CLOSED: 0, NO_INTENT_NONFINAL: 0, NOT_APPLICABLE_ACTIVE_POSITION: 1 });
  expect(summarizeRows('paperLedgers', [row]).localOwner.MISSING_OR_INVALID).toBe(1);
});

test('duplicate raw rows remain in all counts even when declared account key is the same', () => {
  const row = fixture(); const result = summarizeRows('paperLedgers', [row, row]);
  expect(result.rows).toBe(2); expect(result.identity.DECLARATION_SELF_CONSISTENT).toBe(2);
  expect(result.distinctSelfConsistentDeclaredKeys).toBe(1);
});

test.each([null, [], 123])('invalid row fails rather than silently disappearing (%j)', (row) => {
  expect(() => summarizeRows('paperLedgers', [row])).toThrow('LEGACY_INPUT_INVALID');
});

test('real temporary-file aggregate audit stays redacted and missing new ledgers stay unavailable', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'qm-legacy-identity-'));
  const tradingDir = path.join(root, 'trading'); const archiveDir = path.join(root, 'archive');
  try {
    await fs.mkdir(tradingDir); await fs.mkdir(archiveDir);
    for (const [family, filename] of Object.entries(FILES)) {
      if (['journals', 'partialClaims'].includes(family)) continue;
      await fs.writeFile(path.join(tradingDir, filename), family === 'paperLedgers' ? JSON.stringify(fixture()) + '\n' : '');
    }
    const result = await auditLegacyIdentity({ tradingDir, archiveDir });
    expect(result).toMatchObject({ verdict: 'NEEDS_REVIEW', scanStable: false, entryAuthorized: false,
      cutoverEligible: false, backfillAuthorized: false, brokerOwnershipVerified: false });
    expect(result.observations.paperLedgers).toHaveLength(2);
    expect(result.observations.paperLedgers[1].attribution.selfConsistentAttributionRows).toBe(1);
    expect(result.observations.journals[0]).toEqual({ status: 'UNAVAILABLE', code: 'FILE_SOURCE_MISSING' });
    const encoded = JSON.stringify(result);
    expect(encoded).not.toContain('PRIVATE'); expect(encoded).not.toContain(fixture().accountKey); expect(encoded).not.toContain(root);
    await expect(fs.stat(path.join(tradingDir, FILES.journals))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    const checked = path.resolve(root);
    if (path.dirname(checked) !== path.resolve(os.tmpdir()) || !path.basename(checked).startsWith('qm-legacy-identity-')) {
      throw Error('UNSAFE_FIXTURE_CLEANUP');
    }
    await fs.rm(checked, { recursive: true, force: true });
  }
});
