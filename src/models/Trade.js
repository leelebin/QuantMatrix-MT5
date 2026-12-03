const { tradesDb } = require('../config/db');
const { normalizeDateStart, normalizeDateEnd } = require('../utils/tradeExport');
const { normalizeStrategyName, getStrategyNameAliases } = require('../utils/tradeComment');
const liveTradeArchiveService = require('../services/liveTradeArchiveService');
const { normalizeTradeAccountFields } = require('../utils/tradeAccountIdentity');

const UNKNOWN_STRATEGY = 'Unknown';

function normalizeStrategy(strategy) {
  const normalized = normalizeStrategyName(strategy);
  return String(normalized || '').trim() || UNKNOWN_STRATEGY;
}

function normalizeTradeRecord(trade = null) {
  if (!trade) return trade;
  const strategy = String(trade.strategy || '').trim();
  return normalizeTradeAccountFields({
    ...trade,
    ...(strategy ? { strategy: normalizeStrategy(strategy) } : {}),
  });
}

function normalizeTradeWriteFields(fields = {}, { partial = false } = {}) {
  if (!fields) return fields;
  const strategy = String(fields.strategy || '').trim();
  const normalized = {
    ...fields,
    ...(strategy ? { strategy: normalizeStrategy(strategy) } : {}),
  };
  const hasAccountIdentity = [
    'accountKey', 'accountBroker', 'accountLogin', 'accountServer', 'accountMode',
    'accountScope', 'accountHistoryLabel', 'accountIdentitySource',
  ].some((key) => Object.prototype.hasOwnProperty.call(fields, key));
  return partial && !hasAccountIdentity ? normalized : normalizeTradeAccountFields(normalized);
}

function getLatestTimestamp(trade = null) {
  if (!trade) return null;
  const candidates = [trade.closedAt, trade.openedAt, trade.brokerSyncedAt]
    .map((value) => (value instanceof Date ? value : new Date(value)))
    .filter((value) => !Number.isNaN(value.getTime()));

  if (candidates.length === 0) return null;
  return candidates.reduce((latest, current) => (
    !latest || current.getTime() > latest.getTime() ? current : latest
  ), null);
}

const Trade = {
  buildQuery(filters = {}) {
    const query = {};

    if (filters.symbol) query.symbol = filters.symbol;
    if (filters.strategy) {
      const aliases = getStrategyNameAliases(filters.strategy);
      query.strategy = aliases.length > 1 ? { $in: aliases } : aliases[0];
    }
    if (filters.status) query.status = filters.status;
    if (filters.accountKey) query.accountKey = filters.accountKey;
    if (filters.accountLogin) query.accountLogin = String(filters.accountLogin);
    if (filters.accountServer) query.accountServer = filters.accountServer;

    const startDate = normalizeDateStart(filters.startDate);
    const endDate = normalizeDateEnd(filters.endDate);

    if (startDate || endDate) {
      query.openedAt = {};
      if (startDate) query.openedAt.$gte = startDate;
      if (endDate) query.openedAt.$lte = endDate;
    }

    return query;
  },

  async findAll(query = {}, limit = 100) {
    const trades = await liveTradeArchiveService.findTrades(query, {
      sort: { openedAt: -1 },
      limit,
    });
    return trades.map((trade) => normalizeTradeRecord(trade));
  },

  async findByFilters(filters = {}, limit = 100) {
    const query = Trade.buildQuery(filters);
    const trades = await liveTradeArchiveService.findTrades(query, {
      sort: { openedAt: -1 },
      limit,
    });
    return trades.map((trade) => normalizeTradeRecord(trade));
  },

  async findForExport(filters = {}) {
    const query = Trade.buildQuery(filters);
    const trades = await liveTradeArchiveService.findTrades(query, {
      sort: { openedAt: -1 },
    });
    return trades.map((trade) => normalizeTradeRecord(trade));
  },

  async findById(id) {
    const trade = await tradesDb.findOne({ _id: id })
      || await liveTradeArchiveService.findArchivedTradeById(id);
    return normalizeTradeRecord(trade);
  },

  async create(trade) {
    return await tradesDb.insert(normalizeTradeWriteFields(trade));
  },

  async updateById(id, fields) {
    const normalizedFields = normalizeTradeWriteFields(fields, { partial: true });
    liveTradeArchiveService.assertRiskAccountingSourceMutable({}, normalizedFields);
    const updated = await tradesDb.update({ _id: id, riskAccountingOutbox: { $exists: false } }, { $set: normalizedFields });
    if (updated === 0) {
      // Zero can mean a protected hot record, not merely an archived record.
      // Never turn a failed guarded write into an unguarded archive fallback.
      const current = await tradesDb.findOne({ _id: id });
      if (current) {
        liveTradeArchiveService.assertRiskAccountingSourceMutable(current, normalizedFields);
        throw Object.assign(new Error('Trade update was not confirmed'), { code: 'TRADE_UPDATE_UNCONFIRMED' });
      }
      const archivedTrade = await liveTradeArchiveService.updateArchivedTradeById(id, normalizedFields);
      if (archivedTrade) return normalizeTradeRecord(archivedTrade);
    } else if (updated !== 1) {
      throw Object.assign(new Error('Trade update was not confirmed'), { code: 'TRADE_UPDATE_UNCONFIRMED' });
    }
    return await Trade.findById(id);
  },

  async findBrokerLinked(filters = {}) {
    const query = {
      $or: [
        { mt5PositionId: { $exists: true, $ne: null } },
        { mt5EntryDealId: { $exists: true, $ne: null } },
        { mt5CloseDealId: { $exists: true, $ne: null } },
        { mt5OrderId: { $exists: true, $ne: null } },
      ],
    };

    if (filters.symbol) query.symbol = filters.symbol;
    if (filters.accountKey) query.accountKey = filters.accountKey;

    const trades = await liveTradeArchiveService.findTrades(query);
    return trades.map((trade) => normalizeTradeRecord(trade));
  },

  async findLatestBrokerTrade(filters = {}) {
    const brokerTrades = await Trade.findBrokerLinked(filters);
    if (!brokerTrades.length) return null;

    return brokerTrades.reduce((latestTrade, trade) => {
      const latestTimestamp = getLatestTimestamp(latestTrade);
      const tradeTimestamp = getLatestTimestamp(trade);

      if (!latestTimestamp) return trade;
      if (!tradeTimestamp) return latestTrade;
      return tradeTimestamp.getTime() > latestTimestamp.getTime() ? trade : latestTrade;
    }, null);
  },

  async findByBrokerRefs({ positionId, entryDealId, closeDealId, orderId, accountKey } = {}) {
    const accountFilter = accountKey ? { accountKey } : {};
    const candidates = [
      positionId ? { ...accountFilter, mt5PositionId: String(positionId) } : null,
      entryDealId ? { ...accountFilter, mt5EntryDealId: String(entryDealId) } : null,
      closeDealId ? { ...accountFilter, mt5CloseDealId: String(closeDealId) } : null,
      orderId ? { ...accountFilter, mt5OrderId: String(orderId) } : null,
    ].filter(Boolean);

    for (const candidate of candidates) {
      const trade = await tradesDb.findOne(candidate);
      if (trade) return normalizeTradeRecord(trade);
    }

    return normalizeTradeRecord(await liveTradeArchiveService.findArchivedTradeByBrokerRefs({
      positionId,
      entryDealId,
      closeDealId,
      orderId,
      accountKey,
    }));
  },

  async listAccounts() {
    const trades = await liveTradeArchiveService.findTrades({});
    const accounts = new Map();
    for (const rawTrade of trades) {
      const trade = normalizeTradeRecord(rawTrade);
      const key = trade.accountKey || 'account_unknown';
      const current = accounts.get(key) || {
        accountKey: trade.accountKey || null,
        accountBroker: trade.accountBroker || 'Unknown Broker',
        accountLogin: trade.accountLogin || null,
        accountServer: trade.accountServer || null,
        accountMode: trade.accountMode || 'UNKNOWN',
        accountScope: trade.accountScope || 'live',
        accountHistoryLabel: trade.accountHistoryLabel || 'Unassigned legacy history',
        tradeCount: 0,
        firstTradeAt: null,
        lastTradeAt: null,
      };
      current.tradeCount += 1;
      const timestamp = getLatestTimestamp(trade);
      if (timestamp) {
        if (!current.firstTradeAt || timestamp < current.firstTradeAt) current.firstTradeAt = timestamp;
        if (!current.lastTradeAt || timestamp > current.lastTradeAt) current.lastTradeAt = timestamp;
      }
      accounts.set(key, current);
    }
    return [...accounts.values()].sort((left, right) => (
      (right.lastTradeAt?.getTime() || 0) - (left.lastTradeAt?.getTime() || 0)
    ));
  },

  async getStats(filters = {}) {
    const baseQuery = Trade.buildQuery(filters);
    if (baseQuery.status && baseQuery.status !== 'CLOSED') {
      return {
        totalTrades: 0,
        winningTrades: 0,
        losingTrades: 0,
        winRate: 0,
        totalProfit: 0,
        totalPips: 0,
        averageProfit: 0,
        averagePips: 0,
        byStrategy: {},
        bySymbol: {},
      };
    }
    const allTrades = await liveTradeArchiveService.findTrades({ ...baseQuery, status: 'CLOSED' });
    if (allTrades.length === 0) {
      return { totalTrades: 0, winRate: 0, totalProfit: 0, averageProfit: 0 };
    }

    const winners = allTrades.filter((t) => t.profitLoss > 0);
    const totalProfit = allTrades.reduce((s, t) => s + (t.profitLoss || 0), 0);
    const totalPips = allTrades.reduce((s, t) => s + (t.profitPips || 0), 0);

    // By strategy
    const byStrategy = {};
    for (const t of allTrades) {
      const strategy = normalizeStrategy(t.strategy);
      if (!byStrategy[strategy]) {
        byStrategy[strategy] = { trades: 0, wins: 0, profit: 0, pips: 0 };
      }
      byStrategy[strategy].trades++;
      if (t.profitLoss > 0) byStrategy[strategy].wins++;
      byStrategy[strategy].profit += t.profitLoss || 0;
      byStrategy[strategy].pips += t.profitPips || 0;
    }

    // By symbol
    const bySymbol = {};
    for (const t of allTrades) {
      if (!bySymbol[t.symbol]) {
        bySymbol[t.symbol] = { trades: 0, wins: 0, profit: 0, pips: 0 };
      }
      bySymbol[t.symbol].trades++;
      if (t.profitLoss > 0) bySymbol[t.symbol].wins++;
      bySymbol[t.symbol].profit += t.profitLoss || 0;
      bySymbol[t.symbol].pips += t.profitPips || 0;
    }

    return {
      totalTrades: allTrades.length,
      winningTrades: winners.length,
      losingTrades: allTrades.length - winners.length,
      winRate: parseFloat((winners.length / allTrades.length).toFixed(4)),
      totalProfit: parseFloat(totalProfit.toFixed(2)),
      totalPips: parseFloat(totalPips.toFixed(1)),
      averageProfit: parseFloat((totalProfit / allTrades.length).toFixed(2)),
      averagePips: parseFloat((totalPips / allTrades.length).toFixed(1)),
      byStrategy,
      bySymbol,
    };
  },
};

module.exports = Trade;
module.exports.UNKNOWN_STRATEGY = UNKNOWN_STRATEGY;
