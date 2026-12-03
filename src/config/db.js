const Datastore = require('nedb-promises');
const path = require('path');
const fs = require('fs');

const IS_TEST_ENV = process.env.NODE_ENV === 'test'
  || typeof process.env.JEST_WORKER_ID !== 'undefined';

// Data directory for storing database files
const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_GROUP_DIRS = Object.freeze({
  config: path.join(DATA_DIR, 'config'),
  trading: path.join(DATA_DIR, 'trading'),
  history: path.join(DATA_DIR, 'history'),
});

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function getDataFilePath(filename, group = 'config') {
  const groupDir = DATA_GROUP_DIRS[group] || DATA_DIR;
  return path.join(groupDir, filename);
}

function migrateLegacyDataFile(filename, targetPath) {
  const legacyPath = path.join(DATA_DIR, filename);
  if (legacyPath === targetPath || !fs.existsSync(legacyPath) || fs.existsSync(targetPath)) {
    return;
  }

  fs.renameSync(legacyPath, targetPath);
  console.log(`[DB] Moved legacy data file ${filename} -> ${path.relative(DATA_DIR, targetPath)}`);
}

// Ensure data directories exist
if (!IS_TEST_ENV) {
  ensureDir(DATA_DIR);
  Object.values(DATA_GROUP_DIRS).forEach(ensureDir);
}

function createLazyCursor(loadDatastore, method, args) {
  const operations = [];
  const cursor = {
    sort(...operationArgs) {
      operations.push({ method: 'sort', args: operationArgs });
      return cursor;
    },
    skip(...operationArgs) {
      operations.push({ method: 'skip', args: operationArgs });
      return cursor;
    },
    limit(...operationArgs) {
      operations.push({ method: 'limit', args: operationArgs });
      return cursor;
    },
    project(...operationArgs) {
      operations.push({ method: 'project', args: operationArgs });
      return cursor;
    },
    projection(...operationArgs) {
      operations.push({ method: 'projection', args: operationArgs });
      return cursor;
    },
    async exec() {
      const datastore = await loadDatastore();
      let realCursor = datastore[method](...args);

      for (const operation of operations) {
        const operationMethod = realCursor[operation.method]
          || (operation.method === 'projection' ? realCursor.project : null);
        realCursor = operationMethod.apply(realCursor, operation.args);
      }

      return typeof realCursor.exec === 'function' ? realCursor.exec() : realCursor;
    },
    then(onFulfilled, onRejected) {
      return cursor.exec().then(onFulfilled, onRejected);
    },
    catch(onRejected) {
      return cursor.exec().catch(onRejected);
    },
    finally(onFinally) {
      return cursor.exec().finally(onFinally);
    },
  };

  return cursor;
}

function createLazyDatastore(datastorePath, options = {}) {
  const pendingIndexes = [];
  let datastore = null;
  let loadPromise = null;

  const loadDatastore = async () => {
    if (datastore) return datastore;

    if (!loadPromise) {
      loadPromise = Promise.resolve().then(async () => {
        // Optional one-time step before NeDB reads the whole file into memory
        // (decision_audit.db uses it to drop records past the retention window).
        if (typeof options.beforeLoad === 'function') {
          await options.beforeLoad(datastorePath);
        }
        const created = Datastore.create({
          filename: datastorePath,
          autoload: true,
        });

        for (const indexOptions of pendingIndexes) {
          await created.ensureIndex(indexOptions);
        }

        datastore = created;
        return datastore;
      }).catch((error) => {
        loadPromise = null;
        throw error;
      });
    }

    return loadPromise;
  };

  return new Proxy({}, {
    get(_target, property) {
      if (property === '__isLazyDatastore') return true;
      if (property === '__load') return loadDatastore;
      if (property === '__isLoaded') return () => Boolean(datastore);
      if (property === 'then') return undefined;
      if (property === 'find') {
        return (...args) => createLazyCursor(loadDatastore, 'find', args);
      }
      if (property === 'ensureIndex') {
        return (indexOptions) => {
          pendingIndexes.push(indexOptions);
          if (datastore) return datastore.ensureIndex(indexOptions);
          return Promise.resolve();
        };
      }

      return async (...args) => {
        const realDatastore = await loadDatastore();
        const member = realDatastore[property];
        if (typeof member !== 'function') return member;
        return member.apply(realDatastore, args);
      };
    },
  });
}

function createDatastore(filename, group = 'config', options = {}) {
  if (IS_TEST_ENV) {
    return Datastore.create({ inMemoryOnly: true });
  }

  const datastorePath = getDataFilePath(filename, group);
  migrateLegacyDataFile(filename, datastorePath);

  if (options.lazy) {
    return createLazyDatastore(datastorePath, options);
  }

  return Datastore.create({
    filename: datastorePath,
    autoload: true,
  });
}

function enableAutocompaction(db, intervalMs = 15 * 60 * 1000) {
  if (IS_TEST_ENV || !db || db.__isLazyDatastore) return;
  if (typeof db.setAutocompactionInterval === 'function') {
    db.setAutocompactionInterval(intervalMs);
  } else if (db.persistence && typeof db.persistence.setAutocompactionInterval === 'function') {
    db.persistence.setAutocompactionInterval(intervalMs);
  }

  if (
    db._autocompactionIntervalId
    && typeof db._autocompactionIntervalId.unref === 'function'
  ) {
    db._autocompactionIntervalId.unref();
  }
}

// Create database instances
const usersDb = createDatastore('users.db', 'config');
const strategiesDb = createDatastore('strategies.db', 'config');
const tradesDb = createDatastore('trades.db', 'trading', { lazy: process.env.TRADES_DB_LAZY !== 'false' });
const positionsDb = createDatastore('positions.db', 'trading');
const backtestsDb = createDatastore('backtests.db', 'history');
const tradeLogDb = createDatastore('trade_log.db', 'trading');
const paperPositionsDb = createDatastore('paper_positions.db', 'trading');
const positionCloseClaimsDb = createDatastore('position_close_claims.db', 'trading', { lazy: true });
const riskAccountingJournalDb = createDatastore('risk_accounting_journal.db', 'trading', { lazy: true });
const paperTradingStateDb = createDatastore('paper_trading_state.db', 'trading');
const riskStateDb = createDatastore('risk_state.db', 'config');
const riskProfilesDb = createDatastore('risk_profiles.db', 'config');
const executionAuditDb = createDatastore('execution_audit.db', 'history');
const batchBacktestJobsDb = createDatastore('batch_backtest_jobs.db', 'history');
const decisionAuditDb = createDatastore('decision_audit.db', 'history', {
  lazy: true,
  beforeLoad: (filePath) => require('../services/decisionAuditFileTrim').trimBeforeLoad(filePath),
});
const optimizerRunsDb = createDatastore('optimizer_runs.db', 'history');
const researchRunsDb = createDatastore('research_runs.db', 'history', { lazy: true });
const parityAuditsDb = createDatastore('parity_audits.db', 'history', { lazy: true });
const strategyInstancesDb = createDatastore('strategyInstances.db', 'config');
const strategyDailyStopsDb = createDatastore('strategy_daily_stops.db', 'trading');
const notificationDeliveriesDb = createDatastore('notification_deliveries.db', 'history');
const telegramControlAuditDb = createDatastore('telegram_control_audit.db', 'history');
const symbolCustomsDb = createDatastore('symbol_customs.db', 'trading');
const symbolCustomBacktestsDb = createDatastore('symbol_custom_backtests.db', 'trading', { lazy: true });
const symbolCustomBacktestJobsDb = createDatastore('symbol_custom_backtest_jobs.db', 'history', { lazy: true });
const symbolCustomOptimizerRunsDb = createDatastore('symbol_custom_optimizer_runs.db', 'trading');

function dbEntry(group, filename, db) {
  return {
    group,
    filename,
    path: getDataFilePath(filename, group),
    db,
    lazy: Boolean(db.__isLazyDatastore),
  };
}

const DATABASES = Object.freeze({
  users: dbEntry('config', 'users.db', usersDb),
  strategies: dbEntry('config', 'strategies.db', strategiesDb),
  trades: dbEntry('trading', 'trades.db', tradesDb),
  positions: dbEntry('trading', 'positions.db', positionsDb),
  backtests: dbEntry('history', 'backtests.db', backtestsDb),
  tradeLog: dbEntry('trading', 'trade_log.db', tradeLogDb),
  paperPositions: dbEntry('trading', 'paper_positions.db', paperPositionsDb),
  positionCloseClaims: dbEntry('trading', 'position_close_claims.db', positionCloseClaimsDb),
  riskAccountingJournal: dbEntry('trading', 'risk_accounting_journal.db', riskAccountingJournalDb),
  paperTradingState: dbEntry('trading', 'paper_trading_state.db', paperTradingStateDb),
  riskState: dbEntry('config', 'risk_state.db', riskStateDb),
  riskProfiles: dbEntry('config', 'risk_profiles.db', riskProfilesDb),
  executionAudit: dbEntry('history', 'execution_audit.db', executionAuditDb),
  batchBacktestJobs: dbEntry('history', 'batch_backtest_jobs.db', batchBacktestJobsDb),
  decisionAudit: dbEntry('history', 'decision_audit.db', decisionAuditDb),
    optimizerRuns: dbEntry('history', 'optimizer_runs.db', optimizerRunsDb),
    researchRuns: dbEntry('history', 'research_runs.db', researchRunsDb),
    parityAudits: dbEntry('history', 'parity_audits.db', parityAuditsDb),
  strategyInstances: dbEntry('config', 'strategyInstances.db', strategyInstancesDb),
  strategyDailyStops: dbEntry('trading', 'strategy_daily_stops.db', strategyDailyStopsDb),
  notificationDeliveries: dbEntry('history', 'notification_deliveries.db', notificationDeliveriesDb),
  telegramControlAudit: dbEntry('history', 'telegram_control_audit.db', telegramControlAuditDb),
  symbolCustoms: dbEntry('trading', 'symbol_customs.db', symbolCustomsDb),
  symbolCustomBacktests: dbEntry('trading', 'symbol_custom_backtests.db', symbolCustomBacktestsDb),
  symbolCustomBacktestJobs: dbEntry('history', 'symbol_custom_backtest_jobs.db', symbolCustomBacktestJobsDb),
  symbolCustomOptimizerRuns: dbEntry('trading', 'symbol_custom_optimizer_runs.db', symbolCustomOptimizerRunsDb),
});

// Ensure indexes
usersDb.ensureIndex({ fieldName: 'email', unique: true });
strategiesDb.ensureIndex({ fieldName: 'name', unique: true });
tradesDb.ensureIndex({ fieldName: 'symbol' });
tradesDb.ensureIndex({ fieldName: 'openedAt' });
tradesDb.ensureIndex({ fieldName: 'closedAt' });
tradesDb.ensureIndex({ fieldName: 'brokerSyncedAt' });
tradesDb.ensureIndex({ fieldName: 'mt5PositionId' });
tradesDb.ensureIndex({ fieldName: 'mt5OrderId' });
tradesDb.ensureIndex({ fieldName: 'mt5EntryDealId' });
tradesDb.ensureIndex({ fieldName: 'mt5CloseDealId' });
tradesDb.ensureIndex({ fieldName: 'accountKey' });
positionsDb.ensureIndex({ fieldName: 'symbol' });
tradeLogDb.ensureIndex({ fieldName: 'symbol' });
tradeLogDb.ensureIndex({ fieldName: 'closedAt' });
tradeLogDb.ensureIndex({ fieldName: 'openedAt' });
tradeLogDb.ensureIndex({ fieldName: 'accountKey' });
paperPositionsDb.ensureIndex({ fieldName: 'symbol' });
paperTradingStateDb.ensureIndex({ fieldName: '_id', unique: true });
riskProfilesDb.ensureIndex({ fieldName: 'nameKey', unique: true });
riskProfilesDb.ensureIndex({ fieldName: 'isActive' });
executionAuditDb.ensureIndex({ fieldName: 'symbol' });
executionAuditDb.ensureIndex({ fieldName: 'scope' });
executionAuditDb.ensureIndex({ fieldName: 'stage' });
executionAuditDb.ensureIndex({ fieldName: 'status' });
executionAuditDb.ensureIndex({ fieldName: 'createdAt' });
batchBacktestJobsDb.ensureIndex({ fieldName: 'status' });
batchBacktestJobsDb.ensureIndex({ fieldName: 'createdAt' });
batchBacktestJobsDb.ensureIndex({ fieldName: 'completedAt' });
optimizerRunsDb.ensureIndex({ fieldName: 'symbol' });
optimizerRunsDb.ensureIndex({ fieldName: 'strategy' });
optimizerRunsDb.ensureIndex({ fieldName: 'completedAt' });
researchRunsDb.ensureIndex({ fieldName: 'createdAt' });
researchRunsDb.ensureIndex({ fieldName: 'researchIdentity' });
researchRunsDb.ensureIndex({ fieldName: 'holdout.status' });
parityAuditsDb.ensureIndex({ fieldName: 'createdAt' });
parityAuditsDb.ensureIndex({ fieldName: 'status' });
strategyInstancesDb.ensureIndex({ fieldName: 'strategyName' });
strategyInstancesDb.ensureIndex({ fieldName: 'symbol' });
strategyInstancesDb.ensureIndex({ fieldName: '_id', unique: true });
strategyDailyStopsDb.ensureIndex({ fieldName: 'key' });
strategyDailyStopsDb.ensureIndex({ fieldName: 'tradingDay' });
strategyDailyStopsDb.ensureIndex({ fieldName: 'stopped' });
notificationDeliveriesDb.ensureIndex({ fieldName: 'status' });
notificationDeliveriesDb.ensureIndex({ fieldName: 'type' });
notificationDeliveriesDb.ensureIndex({ fieldName: 'scope' });
notificationDeliveriesDb.ensureIndex({ fieldName: 'priority' });
notificationDeliveriesDb.ensureIndex({ fieldName: 'dedupeKey' });
notificationDeliveriesDb.ensureIndex({ fieldName: 'createdAt' });
notificationDeliveriesDb.ensureIndex({ fieldName: 'nextAttemptAt' });
notificationDeliveriesDb.ensureIndex({ fieldName: 'sentAt' });
telegramControlAuditDb.ensureIndex({ fieldName: 'updateId' });
telegramControlAuditDb.ensureIndex({ fieldName: 'chatId' });
telegramControlAuditDb.ensureIndex({ fieldName: 'userId' });
telegramControlAuditDb.ensureIndex({ fieldName: 'command' });
telegramControlAuditDb.ensureIndex({ fieldName: 'callbackData' });
telegramControlAuditDb.ensureIndex({ fieldName: 'status' });
telegramControlAuditDb.ensureIndex({ fieldName: 'createdAt' });
symbolCustomsDb.ensureIndex({ fieldName: 'symbol' });
symbolCustomsDb.ensureIndex({ fieldName: 'symbolCustomName' });
symbolCustomsDb.ensureIndex({ fieldName: 'status' });
symbolCustomsDb.ensureIndex({ fieldName: 'updatedAt' });
symbolCustomBacktestsDb.ensureIndex({ fieldName: 'symbol' });
symbolCustomBacktestsDb.ensureIndex({ fieldName: 'symbolCustomId' });
symbolCustomBacktestsDb.ensureIndex({ fieldName: 'createdAt' });
symbolCustomBacktestsDb.ensureIndex({ fieldName: 'queueJobId' });
symbolCustomBacktestJobsDb.ensureIndex({ fieldName: 'status' });
symbolCustomBacktestJobsDb.ensureIndex({ fieldName: 'priority' });
symbolCustomBacktestJobsDb.ensureIndex({ fieldName: 'groupId' });
symbolCustomBacktestJobsDb.ensureIndex({ fieldName: 'createdAt' });
symbolCustomBacktestJobsDb.ensureIndex({ fieldName: 'activeDedupeKey', unique: true, sparse: true });
symbolCustomOptimizerRunsDb.ensureIndex({ fieldName: 'symbol' });
symbolCustomOptimizerRunsDb.ensureIndex({ fieldName: 'symbolCustomId' });
symbolCustomOptimizerRunsDb.ensureIndex({ fieldName: 'completedAt' });
decisionAuditDb.ensureIndex({ fieldName: 'symbol' });
decisionAuditDb.ensureIndex({ fieldName: 'strategy' });
decisionAuditDb.ensureIndex({ fieldName: 'stage' });
decisionAuditDb.ensureIndex({ fieldName: 'status' });
decisionAuditDb.ensureIndex({ fieldName: 'reasonCode' });
decisionAuditDb.ensureIndex({ fieldName: 'module' });
decisionAuditDb.ensureIndex({ fieldName: 'timestamp' });
decisionAuditDb.ensureIndex({ fieldName: 'createdAt' });

enableAutocompaction(positionsDb);
enableAutocompaction(paperPositionsDb);
enableAutocompaction(paperTradingStateDb);
enableAutocompaction(tradesDb);

const connectDB = async () => {
  try {
    const preloadLazyDatabases = process.env.DB_PRELOAD_LAZY === 'true';
    const lazyDatabases = [];

    for (const [name, entry] of Object.entries(DATABASES)) {
      if (entry.lazy && !preloadLazyDatabases) {
        lazyDatabases.push(name);
        continue;
      }

      await entry.db.count({});
    }

    if (IS_TEST_ENV) {
      console.log('Database Connected: NeDB (in-memory test storage)');
    } else {
      console.log('Database Connected: NeDB (local file storage)');
      console.log(`Data directory: ${DATA_DIR}`);
      console.log(`Config data: ${DATA_GROUP_DIRS.config}`);
      console.log(`Trading data: ${DATA_GROUP_DIRS.trading}`);
      console.log(`History data: ${DATA_GROUP_DIRS.history}`);
      if (lazyDatabases.length > 0) {
        console.log(`Lazy databases: ${lazyDatabases.join(', ')}`);
      }
    }
  } catch (error) {
    console.error(`Database error: ${error.message}`);
    process.exit(1);
  }
};

module.exports = connectDB;
module.exports.usersDb = usersDb;
module.exports.strategiesDb = strategiesDb;
module.exports.tradesDb = tradesDb;
module.exports.positionsDb = positionsDb;
module.exports.backtestsDb = backtestsDb;
module.exports.tradeLogDb = tradeLogDb;
module.exports.paperPositionsDb = paperPositionsDb;
module.exports.positionCloseClaimsDb = positionCloseClaimsDb;
module.exports.riskAccountingJournalDb = riskAccountingJournalDb;
module.exports.paperTradingStateDb = paperTradingStateDb;
module.exports.riskStateDb = riskStateDb;
module.exports.riskProfilesDb = riskProfilesDb;
module.exports.executionAuditDb = executionAuditDb;
module.exports.batchBacktestJobsDb = batchBacktestJobsDb;
module.exports.optimizerRunsDb = optimizerRunsDb;
module.exports.researchRunsDb = researchRunsDb;
module.exports.parityAuditsDb = parityAuditsDb;
module.exports.strategyInstancesDb = strategyInstancesDb;
module.exports.strategyDailyStopsDb = strategyDailyStopsDb;
module.exports.notificationDeliveriesDb = notificationDeliveriesDb;
module.exports.telegramControlAuditDb = telegramControlAuditDb;
module.exports.symbolCustomsDb = symbolCustomsDb;
module.exports.symbolCustomBacktestsDb = symbolCustomBacktestsDb;
module.exports.symbolCustomBacktestJobsDb = symbolCustomBacktestJobsDb;
module.exports.symbolCustomOptimizerRunsDb = symbolCustomOptimizerRunsDb;
module.exports.decisionAuditDb = decisionAuditDb;
module.exports.DATA_DIR = DATA_DIR;
module.exports.DATA_GROUP_DIRS = DATA_GROUP_DIRS;
module.exports.DATABASES = DATABASES;
