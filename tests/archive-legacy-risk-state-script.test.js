const fs = require('fs');
const os = require('os');
const path = require('path');
const Datastore = require('nedb-promises');
const { archiveLegacyRows, main, parseScopes, CONFIRM_TOKEN } = require('../scripts/archive-legacy-risk-state');

const legacyLive = { _id: 'live', scope: 'live', peakBalance: 853.1, peakEquity: 894.08, dailyLossTracker: { '2026-08-10': 97.2 } };
const legacyPaper = { _id: 'paper', scope: 'paper', peakBalance: 1001.57, peakEquity: 1030.87, dailyLossTracker: {} };
const accountRow = { _id: 'paper:acct_ac69c374907a41443c3e', version: 'account_risk_state_v1', scope: 'paper',
  accountKey: 'acct_ac69c374907a41443c3e', currency: 'USD', dailyLossTracker: {}, peakBalance: 431.26, peakEquity: 587.56 };

afterEach(() => jest.restoreAllMocks());

test('dry run reports the plan and changes nothing', async () => {
  const store = Datastore.create({ inMemoryOnly: true });
  await store.insert([legacyLive, legacyPaper, accountRow]);
  const result = await archiveLegacyRows({ store, apply: false, now: new Date('2026-11-30T02:00:00Z') });
  expect(result.applied).toBe(false);
  expect(result.plan.map((p) => p.fromId).sort()).toEqual(['live', 'paper']);
  expect(await store.count({})).toBe(3);
});

test('apply moves only the scope-only rows and keeps their content', async () => {
  const store = Datastore.create({ inMemoryOnly: true });
  await store.insert([legacyLive, legacyPaper, accountRow]);
  const now = new Date('2026-11-30T02:00:00Z');
  await archiveLegacyRows({ store, scopes: ['live'], apply: true, now });
  expect(await store.findOne({ _id: 'live' })).toBeNull();
  expect(await store.findOne({ _id: 'paper' })).not.toBeNull();
  const archived = await store.findOne({ archivedFromId: 'live' });
  expect(archived).toMatchObject({ peakBalance: 853.1, dailyLossTracker: { '2026-08-10': 97.2 },
    archiveReason: 'OPERATOR_REVIEWED_LEGACY_SCOPE_RISK_STATE' });
  expect(await store.findOne({ _id: accountRow._id })).toMatchObject({ peakEquity: 587.56 });
});

test('scope list is validated', () => {
  expect(parseScopes(undefined)).toEqual(['live', 'paper']);
  expect(parseScopes('paper')).toEqual(['paper']);
  expect(() => parseScopes('live,demo')).toThrow();
});

test('file run requires the confirm token, backs up, and survives a reload', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-risk-state-'));
  const dbPath = path.join(dir, 'risk_state.db');
  fs.writeFileSync(dbPath, [legacyLive, legacyPaper, accountRow].map((r) => JSON.stringify(r)).join('\n') + '\n');
  jest.spyOn(console, 'log').mockImplementation(() => {});
  await expect(main([`--dbPath=${dbPath}`, '--apply', '--allowRunningService'])).rejects.toThrow(CONFIRM_TOKEN);
  await main([`--dbPath=${dbPath}`, '--apply', `--confirm=${CONFIRM_TOKEN}`, '--allowRunningService']);
  expect(fs.readdirSync(dir).some((f) => f.startsWith('risk_state.db.bak-'))).toBe(true);
  const reloaded = Datastore.create({ filename: dbPath, autoload: false });
  await reloaded.load();
  expect(await reloaded.find({ _id: { $in: ['live', 'paper'] } })).toEqual([]);
  expect(await reloaded.count({ archivedFromId: { $in: ['live', 'paper'] } })).toBe(2);
  expect(await reloaded.findOne({ _id: accountRow._id })).toMatchObject({ accountKey: accountRow.accountKey });
});

test('a dry run leaves risk_state.db byte-for-byte unchanged', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-risk-state-dry-'));
  const dbPath = path.join(dir, 'risk_state.db');
  const content = [legacyLive, { ...legacyLive, peakEquity: 900 }, accountRow].map((r) => JSON.stringify(r)).join('\n') + '\n';
  fs.writeFileSync(dbPath, content);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  const result = await main([`--dbPath=${dbPath}`]);
  expect(result.plan).toHaveLength(1);
  expect(fs.readFileSync(dbPath, 'utf8')).toBe(content);
  expect(fs.readdirSync(dir)).toEqual(['risk_state.db']);
});
