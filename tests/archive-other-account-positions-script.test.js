const fs = require('fs');
const os = require('os');
const path = require('path');
const Datastore = require('nedb-promises');
const {
  archiveOtherAccountPositions, classifyRow, main, CONFIRM_TOKEN, ARCHIVE_REASON,
} = require('../scripts/archive-other-account-positions');

const oldAccount = { _id: 'aee6khWP0GBiuh7f', accountKey: 'acct_aad1fa4fc2c7d362a02b', accountLogin: '51518212',
  accountServer: 'PepperstoneBS-MT5-Live01', symbol: 'GBPUSD', type: 'BUY', lotSize: 0.01,
  status: 'UNMATCHED_BROKER_POSITION_QUARANTINED', mt5PositionId: '315047794', openedAt: new Date('2026-08-10T15:02:01.735Z') };
const currentAccount = { _id: 'cur1', accountLogin: '44938841', accountServer: 'Elev8-Real2', symbol: 'XAUUSD',
  type: 'SELL', lotSize: 0.01, status: 'OPEN', mt5PositionId: '900' };
const noIdentity = { _id: 'bare1', symbol: 'US30', type: 'BUY', status: 'OPEN', mt5PositionId: '901' };

afterEach(() => jest.restoreAllMocks());

function memory() {
  return Datastore.create({ inMemoryOnly: true });
}

test('rows are classified by account login, and by server only when one is given', () => {
  expect(classifyRow(oldAccount, { keepLogin: '44938841' })).toBe('other_account');
  expect(classifyRow(currentAccount, { keepLogin: '44938841' })).toBe('keep');
  expect(classifyRow(currentAccount, { keepLogin: '44938841', keepServer: 'elev8-real2' })).toBe('keep');
  expect(classifyRow(currentAccount, { keepLogin: '44938841', keepServer: 'elev8-demo2' })).toBe('other_account');
  expect(classifyRow(noIdentity, { keepLogin: '44938841' })).toBe('unknown_account');
});

test('dry run reports the plan and changes nothing', async () => {
  const store = memory();
  await store.insert([oldAccount, currentAccount, noIdentity]);
  const result = await archiveOtherAccountPositions({ store, keepLogin: '44938841' });
  expect(result).toMatchObject({ applied: false, kept: 1 });
  expect(result.plan.map((row) => row.id)).toEqual(['aee6khWP0GBiuh7f']);
  expect(result.leftWithoutAccount.map((row) => row.id)).toEqual(['bare1']);
  expect(await store.count({})).toBe(3);
});

test('apply moves only other-account rows and keeps their content in the archive', async () => {
  const store = memory();
  const archiveStore = memory();
  await store.insert([oldAccount, currentAccount, noIdentity]);
  const now = new Date('2026-11-30T03:30:00Z');
  const result = await archiveOtherAccountPositions({ store, archiveStore, keepLogin: '44938841', apply: true, now });
  expect(result.applied).toBe(true);
  expect((await store.find({})).map((row) => row._id).sort()).toEqual(['bare1', 'cur1']);
  expect(await archiveStore.findOne({ archivedFromId: 'aee6khWP0GBiuh7f' })).toMatchObject({
    symbol: 'GBPUSD', mt5PositionId: '315047794', accountLogin: '51518212',
    archiveReason: ARCHIVE_REASON, archivedKeepLogin: '44938841', archivedAt: now });
});

test('keepLogin is required', async () => {
  await expect(archiveOtherAccountPositions({ store: memory(), keepLogin: '' })).rejects.toThrow('--keepLogin');
});

test('file run requires the confirm token, backs up, and survives a reload', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-positions-'));
  const dbPath = path.join(dir, 'positions.db');
  fs.writeFileSync(dbPath, [oldAccount, currentAccount].map((r) => JSON.stringify(r)).join('\n') + '\n');
  jest.spyOn(console, 'log').mockImplementation(() => {});
  await expect(main([`--dbPath=${dbPath}`, '--allowRunningService'])).rejects.toThrow('--keepLogin');
  await expect(main([`--dbPath=${dbPath}`, '--keepLogin=44938841', '--apply', '--allowRunningService']))
    .rejects.toThrow(CONFIRM_TOKEN);
  await main([`--dbPath=${dbPath}`, '--keepLogin=44938841', '--apply', `--confirm=${CONFIRM_TOKEN}`, '--allowRunningService']);
  expect(fs.readdirSync(dir).some((f) => f.startsWith('positions.db.bak-'))).toBe(true);
  const reloaded = Datastore.create({ filename: dbPath, autoload: false });
  await reloaded.load();
  expect((await reloaded.find({})).map((row) => row._id)).toEqual(['cur1']);
  const archive = Datastore.create({ filename: path.join(dir, 'positions_other_account_archive.db'), autoload: false });
  await archive.load();
  expect(await archive.count({ archivedFromId: 'aee6khWP0GBiuh7f' })).toBe(1);
});

test('a dry run leaves positions.db byte-for-byte unchanged', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-positions-dry-'));
  const dbPath = path.join(dir, 'positions.db');
  // Two lines for one _id: NeDB would compact this on load.
  const content = [oldAccount, { ...oldAccount, unrealizedPl: 0.45 }, currentAccount].map((r) => JSON.stringify(r)).join('\n') + '\n';
  fs.writeFileSync(dbPath, content);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  const result = await main([`--dbPath=${dbPath}`, '--keepLogin=44938841']);
  expect(result.plan).toHaveLength(1);
  expect(fs.readFileSync(dbPath, 'utf8')).toBe(content);
  expect(fs.readdirSync(dir)).toEqual(['positions.db']);
});
