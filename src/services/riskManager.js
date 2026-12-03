/**
 * Risk Manager
 * Controls position sizing, validates trades against risk rules
 */

const { getInstrument } = require('../config/instruments');
const { buildTradeAccountFields } = require('../utils/tradeAccountIdentity');
const { positionsDb, paperPositionsDb, riskStateDb, tradesDb, tradeLogDb } = require('../config/db');
const RiskProfile = require('../models/RiskProfile');
const auditService = require('./auditService');
const mt5Service = require('./mt5Service');
const strategyDailyStopService = require('./strategyDailyStopService');
const riskAccountingService = require('./riskAccountingService');
const { policySha256 } = require('./riskAccountingJournal');
const { resolveEntryMode, projectFromLocalLedger, ENTRY_MODE_LOCAL_LEDGER } = require('./riskLocalLedgerProjection');
const { calculateExecutionScore, DEFAULT_EXECUTION_POLICY } = require('./executionPolicyService');
const { estimateBarDistance } = require('../utils/timeframe');
const {
  buildClosedLifecycleValuation,
  verifyLifecycleAccount,
  verifyLifecycleEstimate,
} = require('../utils/closedLifecycleValuation');
const {
  validateProtectiveGeometry,
} = require('./protectiveOrderService');
const {
  COOLDOWN_AFTER_ANY_EXIT,
  evaluateClosedTradeCooldown,
} = require('./symbolCustomExecutionEligibilityService');

function isAccountProjection(projection, scope, accountKey, currency, now) {
  return projection != null && projection.accountKey === accountKey && projection.scope === scope && projection.currency === currency
    && projection.utcDay === now.toISOString().slice(0, 10)
    && Number.isFinite(projection.finalizedLifecycleLossUtcDay) && projection.finalizedLifecycleLossUtcDay >= 0
    && Array.isArray(projection.strategyStops) && projection.strategyStops.every(row =>
      Array.isArray(row?.route) && row.route.length === 3 && row.route.every(value => typeof value === 'string' && value.trim())
      && /^\d{4}-\d{2}-\d{2}$/.test(row.tradingDay || '') && typeof row.stopped === 'boolean'
      && /^[a-f0-9]{64}$/.test(row.policySha256 || ''))
    && Array.isArray(projection.unresolved);
}

const US30_PROBABILITY_RANGE_SCALPER_V1 = 'US30_PROBABILITY_RANGE_SCALPER_V1';

const MIN_LOT_OPT_IN_LOGICS = new Set(['METALS_SQUEEZE_BREAKOUT_V1', 'INDEX_RSI2_PULLBACK_V1', 'RSI2_REVERSION_BOTH_V1', 'INDEX_OPEN_DRIVE_V1', 'MONDAY_GAP_FADE_V1', 'SQUEEZE_BREAKOUT_D1_V1']);

class RiskManager {
  constructor() {
    this.stateByScope = new Map();
    this.stateLoadPromises = new Map();
    this.stateMutationPromises = new Map();
  }

  _normalizeScope(scope = 'live') {
    const normalized = String(scope).trim().toLowerCase();
    if (!['live', 'paper'].includes(normalized)) throw Object.assign(new Error('Invalid risk scope'), { code: 'RISK_STATE_SCOPE_INVALID' });
    return normalized;
  }

  _accountIdentity(accountInfo, scope) {
    const fields = buildTradeAccountFields(accountInfo, { scope });
    if (!fields.accountKey || !/^[1-9]\d*$/.test(fields.accountLogin || '') || !['REAL', 'DEMO', 'CONTEST'].includes(fields.accountMode)
      || !/^[A-Z]{3}$/.test(accountInfo?.currency || '')
      || (accountInfo?.accountKey != null && accountInfo.accountKey !== fields.accountKey)
      || (accountInfo?.accountScope != null && accountInfo.accountScope !== scope)) {
      throw Object.assign(new Error('Risk state requires an exact current account identity and currency'), { code: 'RISK_STATE_ACCOUNT_UNVERIFIED' });
    }
    return { accountKey: fields.accountKey, currency: accountInfo.currency };
  }

  _stateKey(scope, accountKey) {
    if (!/^acct_[a-f0-9]{20}$/.test(accountKey || '')) {
      throw Object.assign(new Error('Risk state requires an account key'), { code: 'RISK_STATE_ACCOUNT_UNVERIFIED' });
    }
    return this._normalizeScope(scope) + ':' + accountKey;
  }

  _getState(scope, accountKey) {
    const stateKey = this._stateKey(scope, accountKey);
    if (!this.stateByScope.has(stateKey)) {
      this.stateByScope.set(stateKey, {
        version: 'account_risk_state_v1', scope: this._normalizeScope(scope), accountKey, currency: null,
        dailyLossTracker: {}, peakBalance: 0, peakEquity: 0, brokerRiskParityBlocks: {},
        createdAt: null, legacyStatePresent: false, loaded: false,
      });
    }
    return this.stateByScope.get(stateKey);
  }

  _getPositionsStore(scope = 'live', overrideStore = null) {
    if (overrideStore) return overrideStore;
    return this._normalizeScope(scope) === 'paper' ? paperPositionsDb : positionsDb;
  }

  _getTradesStore(scope = 'live', overrideStore = null) {
    if (overrideStore) return overrideStore;
    const store = this._normalizeScope(scope) === 'paper' ? tradeLogDb : tradesDb;
    return store && typeof store.find === 'function' ? store : null;
  }

  _isTradingEnabled(scope = 'live', override = null) {
    if (typeof override === 'boolean') return override;
    return this._normalizeScope(scope) === 'paper'
      ? process.env.PAPER_TRADING_ENABLED === 'true'
      : process.env.TRADING_ENABLED === 'true';
  }

  async getActiveRiskSettings() {
    const profile = await RiskProfile.getActive();
    return RiskProfile.toRuntimeSettings(profile);
  }

  async ensureLoaded(scope = 'live', accountKey) {
    const normalizedScope = this._normalizeScope(scope);
    const stateKey = this._stateKey(normalizedScope, accountKey);
    const state = this._getState(normalizedScope, accountKey);
    if (state.loaded) return state;
    if (!this.stateLoadPromises.has(stateKey)) {
      const loading = (async () => {
        const [persisted, legacy] = await Promise.all([
          riskStateDb.findOne({ _id: stateKey }), riskStateDb.findOne({ _id: normalizedScope }),
        ]);
        if (persisted) {
          if (persisted.version !== 'account_risk_state_v1' || persisted.accountKey !== accountKey
            || persisted.scope !== normalizedScope || !/^[A-Z]{3}$/.test(persisted.currency || '')
            || ![persisted.peakBalance, persisted.peakEquity].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0)
            || !persisted.dailyLossTracker || typeof persisted.dailyLossTracker !== 'object'
            || Array.isArray(persisted.dailyLossTracker)
            || Object.values(persisted.dailyLossTracker).some(n => typeof n !== 'number' || !Number.isFinite(n) || n < 0)
            || !persisted.brokerRiskParityBlocks || typeof persisted.brokerRiskParityBlocks !== 'object'
            || Array.isArray(persisted.brokerRiskParityBlocks)
            || Object.entries(persisted.brokerRiskParityBlocks).some(([key, block]) => !block || typeof block !== 'object'
              || block.key !== key || block.accountKey !== accountKey || block.receipt?.accountKey !== accountKey
              || block.receipt?.accountCurrency !== persisted.currency
              || !Number.isFinite(Date.parse(block.blockedAt)) || !Number.isFinite(Date.parse(block.blockedUntil)))) {
            throw Object.assign(new Error('Persisted risk state identity or values conflict'), { code: 'RISK_STATE_IDENTITY_CONFLICT' });
          }
          Object.assign(state, persisted);
        }
        state.legacyStatePresent = !!legacy;
        state.loaded = true;
        return state;
      })();
      this.stateLoadPromises.set(stateKey, loading);
      loading.finally(() => this.stateLoadPromises.delete(stateKey)).catch(() => {});
    }
    return this.stateLoadPromises.get(stateKey);
  }

  _getDateKey(date = new Date()) {
    return new Date(date).toISOString().split('T')[0];
  }

  _pruneDailyLossTracker(state, maxDays = 45) {
    const cutoff = Date.now() - (maxDays * 24 * 60 * 60 * 1000);

    for (const dateKey of Object.keys(state.dailyLossTracker)) {
      const timestamp = new Date(`${dateKey}T00:00:00.000Z`).getTime();
      if (!Number.isFinite(timestamp) || timestamp < cutoff) {
        delete state.dailyLossTracker[dateKey];
      }
    }
  }

  async _persistState(scope, accountKey, state) {
    const stateKey = this._stateKey(scope, accountKey);
    this._pruneDailyLossTracker(state);
    if (!state.createdAt) state.createdAt = new Date();
    const persisted = {
      _id: stateKey, version: 'account_risk_state_v1', scope, accountKey, currency: state.currency,
      dailyLossTracker: state.dailyLossTracker, peakBalance: state.peakBalance, peakEquity: state.peakEquity,
      brokerRiskParityBlocks: state.brokerRiskParityBlocks, createdAt: state.createdAt, updatedAt: new Date(),
    };
    const count = await riskStateDb.update({ _id: stateKey }, persisted, { upsert: true });
    if (count !== 1 && count?.numAffected !== 1) {
      throw Object.assign(new Error('Risk state write not confirmed'), { code: 'RISK_STATE_WRITE_UNCONFIRMED' });
    }
  }

  async _mutateState(scope, identity, mutate) {
    const stateKey = this._stateKey(scope, identity.accountKey);
    // Serialize this process's writers by account; commit memory only after storage confirms.
    const previous = this.stateMutationPromises.get(stateKey) || Promise.resolve();
    const pending = previous.catch(() => {}).then(async () => {
      const original = await this.ensureLoaded(scope, identity.accountKey);
      if (original.currency && original.currency !== identity.currency) {
        throw Object.assign(new Error('Risk state accounting currency changed'), { code: 'RISK_STATE_CURRENCY_CONFLICT' });
      }
      const state = { ...original, currency: identity.currency,
        dailyLossTracker: { ...original.dailyLossTracker }, brokerRiskParityBlocks: { ...original.brokerRiskParityBlocks },
        legacyStatePresent: !!(await riskStateDb.findOne({ _id: scope })),
      };
      // Never import a scope-only historical peak/loss/reset into a newly observed account.
      const changed = mutate(state);
      if (changed || !original.currency) await this._persistState(scope, identity.accountKey, state);
      this.stateByScope.set(stateKey, state);
      return state;
    });
    this.stateMutationPromises.set(stateKey, pending);
    try { return await pending; }
    finally { if (this.stateMutationPromises.get(stateKey) === pending) this.stateMutationPromises.delete(stateKey); }
  }

  async syncAccountState(accountInfo = {}, scope = 'live') {
    const normalizedScope = this._normalizeScope(scope);
    const identity = this._accountIdentity(accountInfo, normalizedScope);
    const { balance, equity } = accountInfo;
    if (![balance, equity].every(n => typeof n === 'number' && Number.isFinite(n)) || balance < 0) {
      throw Object.assign(new Error('Current account balance/equity is unverified'), { code: 'RISK_STATE_ACCOUNT_UNVERIFIED' });
    }
    const state = await this._mutateState(normalizedScope, identity, draft => {
      const peakBalance = Math.max(draft.peakBalance, balance);
      const peakEquity = Math.max(draft.peakEquity, equity);
      const changed = peakBalance !== draft.peakBalance || peakEquity !== draft.peakEquity;
      draft.peakBalance = peakBalance; draft.peakEquity = peakEquity;
      return changed;
    });
    return { accountKey: identity.accountKey, currency: identity.currency,
      peakBalance: state.peakBalance, peakEquity: state.peakEquity,
      todayLoss: this._getTodayLossSync(normalizedScope, new Date(), identity.accountKey),
      brokerRiskParityBlocks: { ...state.brokerRiskParityBlocks }, legacyStatePresent: state.legacyStatePresent };
  }

  async resetAccountState(accountInfo = {}, scope = 'live') {
    const normalizedScope = this._normalizeScope(scope);
    const identity = this._accountIdentity(accountInfo, normalizedScope);
    const { balance, equity } = accountInfo;
    if (![balance, equity].every(n => typeof n === 'number' && Number.isFinite(n)) || balance < 0 || equity < 0) {
      throw Object.assign(new Error('Reset account values are unverified'), { code: 'RISK_STATE_ACCOUNT_UNVERIFIED' });
    }
    const state = await this._mutateState(normalizedScope, identity, draft => {
      draft.dailyLossTracker = {}; draft.brokerRiskParityBlocks = {};
      draft.peakBalance = balance; draft.peakEquity = equity;
      return true;
    });
    return { peakBalance: state.peakBalance, peakEquity: state.peakEquity, todayLoss: 0 };
  }

  _getCurrentDrawdown(peakEquity, equity) {
    const normalizedPeak = Number(peakEquity) || 0;
    const normalizedEquity = Number(equity) || 0;
    return normalizedPeak > 0 ? (normalizedPeak - normalizedEquity) / normalizedPeak : 0;
  }

  _getSignalRiskPercent(signal, instrument, settings) {
    const strategyRiskPercent = Number(signal?.strategyParams?.riskPercent);
    const signalRiskPercent = Number(signal?.riskPercent);
    const isSymbolCustom = String(signal?.source || '').trim().toLowerCase() === 'symbolcustom';
    const configuredCap = signal?.riskConfig?.maxRiskPerTradePct;
    let symbolCustomRiskPercent = null;
    if (isSymbolCustom && configuredCap != null) {
      // A per-strategy risk ceiling is independent of permission to round up to
      // the broker minimum lot. Explicit malformed/zero caps must fail closed.
      if ((typeof configuredCap !== 'number' && typeof configuredCap !== 'string')
        || (typeof configuredCap === 'string' && !configuredCap.trim())) return NaN;
      const configuredPercent = Number(configuredCap);
      if (!Number.isFinite(configuredPercent) || configuredPercent <= 0) return NaN;
      symbolCustomRiskPercent = configuredPercent / 100;
    }
    const instrumentRiskPercent = Number(instrument?.riskParams?.riskPercent);
    const requestedRiskPercent = strategyRiskPercent
      || signalRiskPercent
      || symbolCustomRiskPercent
      || instrumentRiskPercent
      || settings.maxRiskPerTrade;
    return Math.min(
      settings.maxRiskPerTrade,
      requestedRiskPercent,
      symbolCustomRiskPercent ?? settings.maxRiskPerTrade
    );
  }

  _isUs30ProbabilityRangeScalper(signal = {}) {
    if (String(signal.source || '').trim().toLowerCase() !== 'symbolcustom') return false;
    if (String(signal.symbol || '').trim().toUpperCase() !== 'US30') return false;

    const strategyNames = [
      signal.logicName,
      signal.symbolCustomName,
      signal.strategy,
    ].map((value) => String(value || '').trim().toUpperCase());

    return strategyNames.includes(US30_PROBABILITY_RANGE_SCALPER_V1);
  }

  // Research 2026-11-30 logics may opt in to minimum-lot rounding per config
  // (riskConfig.allowAggressiveMinLot), bounded by riskConfig.maxMinLotRiskPct.
  _isMinLotOptInLogic(signal = {}) {
    if (String(signal.source || '').trim().toLowerCase() !== 'symbolcustom') return false;
    const logicName = String(signal.logicName || signal.metadata?.logicName || '').trim().toUpperCase();
    return MIN_LOT_OPT_IN_LOGICS.has(logicName);
  }

  _allowsScopedAggressiveMinLot(signal = {}) {
    return (this._isUs30ProbabilityRangeScalper(signal) || this._isMinLotOptInLogic(signal))
      && signal.riskConfig?.allowAggressiveMinLot === true;
  }

  requiresBrokerNativeRiskReceipt(signal = {}) {
    return this._isUs30ProbabilityRangeScalper(signal);
  }

  _normalizeLotSize(value, lotStep) {
    const normalizedStep = Number(lotStep) > 0 ? Number(lotStep) : 0.01;
    const floored = Math.floor((Number(value) || 0) / normalizedStep) * normalizedStep;
    return parseFloat(Math.max(floored, 0).toFixed(4));
  }

  _resolveLotPrecision(minLot, lotStep) {
    const raw = String(lotStep || minLot || '0.01');
    if (raw.includes('e-')) {
      return parseInt(raw.split('e-')[1], 10);
    }

    const decimalPart = raw.split('.')[1];
    return decimalPart ? decimalPart.length : 2;
  }

  async _getBrokerSizingContext(signal, instrument, brokerService = mt5Service) {
    if (!brokerService || !brokerService.isConnected()) {
      return null;
    }

    const entryPrice = Number(signal?.entryPrice) || 0;
    const stopLoss = Number(signal?.sl) || 0;
    const type = String(signal?.signal || '').toUpperCase();
    if (entryPrice <= 0 || stopLoss <= 0 || entryPrice === stopLoss || (type !== 'BUY' && type !== 'SELL')) {
      return null;
    }

    try {
      const symbolInfo = await brokerService.getResolvedSymbolInfo(signal.symbol);
      const minLot = Number(symbolInfo?.volumeMin) > 0
        ? Number(symbolInfo.volumeMin)
        : Number(instrument?.minLot);
      const lotStep = Number(symbolInfo?.volumeStep) > 0
        ? Number(symbolInfo.volumeStep)
        : Number(instrument?.lotStep);
      if (!(minLot > 0) || !(lotStep > 0)) {
        return null;
      }

      const profitEstimate = await brokerService.calculateOrderProfit(
        signal.symbol,
        type,
        minLot,
        entryPrice,
        stopLoss
      );
      const minimumLotProfit = Number(profitEstimate?.profit);
      if (!Number.isFinite(minimumLotProfit) || minimumLotProfit >= 0) return null;

      const minimumLotRisk = Math.abs(minimumLotProfit);
      const riskPerLot = minimumLotRisk / minLot;
      if (!(riskPerLot > 0)) return null;

      const minimumLotReceipt = {
        method: 'mt5_order_calc_profit_exact_volume',
        requestedSymbol: signal.symbol,
        resolvedSymbol: profitEstimate?.symbol || symbolInfo?.symbol || signal.symbol,
        side: type,
        volume: minLot,
        entryPrice,
        stopLoss,
        expectedProfit: minimumLotProfit,
        expectedLossAmount: minimumLotRisk,
        currencyProfit: symbolInfo?.currencyProfit || profitEstimate?.symbolInfo?.currencyProfit || null,
      };

      return {
        riskPerLot,
        minLot,
        lotStep,
        sizingMethod: 'broker_order_profit_min_volume',
        brokerSymbolInfo: symbolInfo || null,
        minimumLotReceipt,
      };
    } catch (error) {
      return null;
    }
  }

  async buildExactBrokerRiskReceipt(signal, volume, brokerService = mt5Service, sizingContext = null) {
    if (!brokerService || !brokerService.isConnected()) return null;

    const entryPrice = Number(signal?.entryPrice);
    const stopLoss = Number(signal?.sl);
    const side = String(signal?.signal || '').trim().toUpperCase();
    const normalizedVolume = Number(volume);
    const geometry = validateProtectiveGeometry({
      side,
      entryPrice,
      sl: stopLoss,
      tp: signal?.tp,
    });
    if (!geometry.valid || !(normalizedVolume > 0)) return null;

    const minimumReceipt = sizingContext?.minimumLotReceipt || null;
    if (
      minimumReceipt
      && Math.abs(Number(minimumReceipt.volume) - normalizedVolume) <= 1e-10
      && Number(minimumReceipt.entryPrice) === entryPrice
      && Number(minimumReceipt.stopLoss) === stopLoss
    ) {
      return {
        ...minimumReceipt,
        brokerVolumeMin: sizingContext.minLot,
        brokerVolumeStep: sizingContext.lotStep,
        symbolInfo: sizingContext.brokerSymbolInfo || null,
        calculatedAt: new Date().toISOString(),
      };
    }

    try {
      const estimate = await brokerService.calculateOrderProfit(
        signal.symbol,
        side,
        normalizedVolume,
        entryPrice,
        stopLoss
      );
      const expectedProfit = Number(estimate?.profit);
      const receiptVolume = Number(estimate?.volume ?? normalizedVolume);
      if (
        !Number.isFinite(expectedProfit)
        || expectedProfit >= 0
        || !Number.isFinite(receiptVolume)
        || Math.abs(receiptVolume - normalizedVolume) > 1e-8
      ) {
        return null;
      }

      const linearEstimate = Number(sizingContext?.riskPerLot) > 0
        ? Number(sizingContext.riskPerLot) * normalizedVolume
        : null;
      const expectedLossAmount = Math.abs(expectedProfit);
      const linearityDeviationPct = Number.isFinite(linearEstimate) && linearEstimate > 0
        ? Math.abs(expectedLossAmount - linearEstimate) / linearEstimate
        : null;

      return {
        method: 'mt5_order_calc_profit_exact_volume',
        requestedSymbol: signal.symbol,
        resolvedSymbol: estimate?.symbol
          || estimate?.symbolInfo?.symbol
          || sizingContext?.brokerSymbolInfo?.symbol
          || signal.symbol,
        side,
        volume: normalizedVolume,
        entryPrice,
        stopLoss,
        expectedProfit,
        expectedLossAmount,
        currencyProfit: estimate?.symbolInfo?.currencyProfit
          || sizingContext?.brokerSymbolInfo?.currencyProfit
          || null,
        brokerVolumeMin: sizingContext?.minLot || null,
        brokerVolumeStep: sizingContext?.lotStep || null,
        minimumLotExpectedLossAmount: sizingContext?.minimumLotReceipt?.expectedLossAmount || null,
        linearEstimate,
        linearityDeviationPct,
        symbolInfo: estimate?.symbolInfo || sizingContext?.brokerSymbolInfo || null,
        calculatedAt: new Date().toISOString(),
      };
    } catch (_) {
      return null;
    }
  }

  calculateLotSizeDetails(signal, instrument, balance, settings, sizingContext = null) {
    const effectiveRiskPercent = this._getSignalRiskPercent(signal, instrument, settings);
    const riskAmount = balance * effectiveRiskPercent;
    const currentPrice = Number(signal.entryPrice) || Number(signal.tp) || 0;
    const stopLoss = Number(signal.sl) || 0;
    const slDistance = Math.abs(currentPrice - stopLoss);
    const minLot = Number(sizingContext?.minLot) > 0 ? Number(sizingContext.minLot) : Number(instrument.minLot) || 0.01;
    const lotStep = Number(sizingContext?.lotStep) > 0 ? Number(sizingContext.lotStep) : Number(instrument.lotStep) || 0.01;
    const lotPrecision = this._resolveLotPrecision(minLot, lotStep);
    const brokerRiskPerLot = Number(sizingContext?.riskPerLot) || 0;
    const slPips = instrument.pipSize > 0 ? slDistance / instrument.pipSize : 0;

    if (!Number.isFinite(Number(balance)) || Number(balance) <= 0
      || !Number.isFinite(Number(settings.maxRiskPerTrade)) || Number(settings.maxRiskPerTrade) <= 0
      || !Number.isFinite(effectiveRiskPercent) || effectiveRiskPercent <= 0
      || !Number.isFinite(riskAmount) || riskAmount <= 0) {
      return {
        allowed: false,
        reason: 'A finite positive balance and risk budget are required for position sizing',
        reasonCode: 'INVALID_RISK_BUDGET',
        finalLotSize: 0,
        theoreticalLotSize: 0,
        effectiveRiskPercent,
        riskAmount,
        overrideApplied: false,
        auditMessage: null,
        sizingMethod: sizingContext?.sizingMethod || 'config_pip_value',
        minLot,
        lotStep,
      };
    }


    if (currentPrice <= 0 || stopLoss <= 0 || slDistance <= 0 || (brokerRiskPerLot <= 0 && slPips <= 0)) {
      return {
        allowed: false,
        reason: 'Invalid stop loss distance for risk sizing',
        finalLotSize: 0,
        theoreticalLotSize: 0,
        effectiveRiskPercent,
        riskAmount,
        overrideApplied: false,
        auditMessage: null,
        sizingMethod: sizingContext?.sizingMethod || 'config_pip_value',
        minLot,
        lotStep,
      };
    }

    const riskPerLot = brokerRiskPerLot > 0
      ? brokerRiskPerLot
      : slPips * Number(instrument.pipValue || 0);

    if (!(riskPerLot > 0)) {
      return {
        allowed: false,
        reason: 'Instrument risk specification is invalid for position sizing',
        finalLotSize: 0,
        theoreticalLotSize: 0,
        effectiveRiskPercent,
        riskAmount,
        overrideApplied: false,
        auditMessage: null,
        sizingMethod: sizingContext?.sizingMethod || 'config_pip_value',
        minLot,
        lotStep,
      };
    }

    let theoreticalLotSize = this._normalizeLotSize(riskAmount / riskPerLot, lotStep);

    const cappedLotSize = Math.min(theoreticalLotSize, 5.0);

    if (cappedLotSize < minLot) {
      if (settings.allowAggressiveMinLot) {
        const finalLotSize = parseFloat(minLot.toFixed(lotPrecision));
        return {
          allowed: true,
          reason: 'All risk checks passed',
          finalLotSize,
          theoreticalLotSize: cappedLotSize,
          effectiveRiskPercent,
          riskAmount,
          plannedRiskAmount: parseFloat((riskPerLot * finalLotSize).toFixed(4)),
          overrideApplied: true,
          auditMessage: `Aggressive min-lot override applied: theoretical ${cappedLotSize.toFixed(4)} < minimum ${minLot.toFixed(lotPrecision)}. Using ${finalLotSize.toFixed(lotPrecision)}.`,
          sizingMethod: sizingContext?.sizingMethod || 'config_pip_value',
          minLot,
          lotStep,
        };
      }

      return {
        allowed: false,
        reason: `Calculated lot size ${cappedLotSize.toFixed(4)} below minimum ${minLot.toFixed(lotPrecision)}. Enable aggressive min-lot mode to allow the minimum lot.`,
        finalLotSize: 0,
        theoreticalLotSize: cappedLotSize,
        effectiveRiskPercent,
        riskAmount,
        overrideApplied: false,
        auditMessage: null,
        sizingMethod: sizingContext?.sizingMethod || 'config_pip_value',
        minLot,
        lotStep,
      };
    }

    return {
      allowed: true,
      reason: 'All risk checks passed',
      finalLotSize: parseFloat(cappedLotSize.toFixed(lotPrecision)),
      theoreticalLotSize: cappedLotSize,
      effectiveRiskPercent,
      riskAmount,
      plannedRiskAmount: parseFloat((riskPerLot * cappedLotSize).toFixed(4)),
      overrideApplied: false,
      auditMessage: null,
      sizingMethod: sizingContext?.sizingMethod || 'config_pip_value',
      minLot,
      lotStep,
    };
  }

  _getBrokerParityBlockKey(signal = {}) {
    return [
      String(signal.symbol || '').trim().toUpperCase(),
      String(signal.strategy || signal.symbolCustomName || signal.logicName || '').trim().toUpperCase(),
    ].join(':');
  }

  _getActiveBrokerParityBlock(state, signal, now = new Date()) {
    if (!this.requiresBrokerNativeRiskReceipt(signal)) return null;
    const key = this._getBrokerParityBlockKey(signal);
    const block = state?.brokerRiskParityBlocks?.[key] || null;
    if (!block) return null;
    const blockedUntil = new Date(block.blockedUntil || 0).getTime();
    if (Number.isFinite(blockedUntil) && blockedUntil > now.getTime()) return block;
    delete state.brokerRiskParityBlocks[key];
    return null;
  }

  async _recordBrokerParityBlock(position, receipt, scope = 'live') {
    const normalizedScope = this._normalizeScope(scope);
    if (!position?.accountKey || receipt?.accountKey !== position.accountKey
      || !/^[A-Z]{3}$/.test(receipt?.accountCurrency || '')) {
      throw Object.assign(new Error('Parity block account is unverified'), { code: 'RISK_STATE_ACCOUNT_UNVERIFIED' });
    }
    const settings = await this.getActiveRiskSettings();
    const closedAt = new Date(receipt.closedAt);
    const { resetAt } = strategyDailyStopService.resolveTradingDay(closedAt, settings.strategyDailyStop || {});
    const key = this._getBrokerParityBlockKey(position);
    const state = await this._mutateState(normalizedScope,
      { accountKey: position.accountKey, currency: receipt.accountCurrency }, draft => {
        draft.brokerRiskParityBlocks[key] = {
          key, accountKey: position.accountKey, symbol: position.symbol,
          strategy: position.strategy || position.symbolCustomName || position.logicName,
          reasonCode: auditService.REASON.BROKER_PNL_PARITY_MISMATCH,
          blockedAt: closedAt.toISOString(), blockedUntil: resetAt, receipt,
        };
        return true;
      });
    return state.brokerRiskParityBlocks[key];
  }

  async reconcileClosedTradeRisk(position = {}, closedSnapshot = {}, options = {}) {
    const scopedSignal = {
      ...position,
      source: position.source || 'symbolCustom',
      strategy: position.strategy || position.symbolCustomName || position.logicName,
    };
    if (!this.requiresBrokerNativeRiskReceipt(scopedSignal)) return null;

    const brokerService = options.mt5Service || mt5Service;
    const side = String(position.type || position.side || '').trim().toUpperCase();
    const closedAtDate = new Date(closedSnapshot.closedAt || NaN);
    const closedAt = Number.isFinite(closedAtDate.getTime()) ? closedAtDate.toISOString() : null;
    const baseReceipt = {
      method: 'mt5_order_calc_profit_close_parity',
      version: 'verified_closed_lifecycle_native_valuation_v1',
      valuationScope: 'CURRENT_NATIVE_CONTRACT_DIAGNOSTIC',
      historicalApplicability: 'UNATTESTED',
      historicalParityVerified: false,
      symbol: position.symbol,
      strategy: scopedSignal.strategy,
      side,
      closedAt,
      available: false,
      passed: null,
      needsReview: true,
    };

    if (
      !brokerService
      || typeof brokerService.isConnected !== 'function'
      || typeof brokerService.getAccountInfo !== 'function'
      || typeof brokerService.calculateOrderProfit !== 'function'
      || !closedAt
      || (side !== 'BUY' && side !== 'SELL')
    ) {
      return { ...baseReceipt, reasonCode: 'LIFECYCLE_BROKER_QUERY_UNAVAILABLE',
        reason: 'Broker-native lifecycle query or final close time is unavailable' };
    }

    try {
      if (!brokerService.isConnected()) {
        return { ...baseReceipt, reasonCode: 'LIFECYCLE_BROKER_QUERY_UNAVAILABLE',
          reason: 'Broker-native lifecycle query is disconnected' };
      }
      const lifecycle = buildClosedLifecycleValuation(position, closedSnapshot);
      let expectedGrossProfit = 0;
      let contract = null;
      let accountCurrency = null;
      const valuedLegs = [];
      for (const leg of lifecycle.legs) {
        const before = verifyLifecycleAccount(await brokerService.getAccountInfo(), lifecycle.accountKey);
        if (accountCurrency && before.currency !== accountCurrency) {
          throw Object.assign(new Error('LIFECYCLE_ACCOUNT_CURRENCY_CHANGED'), { code: 'LIFECYCLE_ACCOUNT_CURRENCY_CHANGED' });
        }
        accountCurrency = before.currency;
        const estimate = await brokerService.calculateOrderProfit(
          lifecycle.symbol, lifecycle.side, leg.volume, leg.openPrice, leg.closePrice
        );
        const after = verifyLifecycleAccount(await brokerService.getAccountInfo(), lifecycle.accountKey);
        if (after.currency !== before.currency) {
          throw Object.assign(new Error('LIFECYCLE_ACCOUNT_CURRENCY_CHANGED'), { code: 'LIFECYCLE_ACCOUNT_CURRENCY_CHANGED' });
        }
        const validated = verifyLifecycleEstimate(estimate, lifecycle, leg, after, contract);
        contract = validated.contract;
        expectedGrossProfit += validated.profit;
        if (!Number.isFinite(expectedGrossProfit)) {
          throw Object.assign(new Error('LIFECYCLE_NATIVE_PROFIT_INVALID'), { code: 'LIFECYCLE_NATIVE_PROFIT_INVALID' });
        }
        valuedLegs.push({ ...leg, expectedGrossProfit: validated.profit });
      }
      const actualGrossProfit = lifecycle.actualGrossProfit;

      const absoluteDeviation = Math.abs(actualGrossProfit - expectedGrossProfit);
      const tolerance = Math.max(1, Math.abs(expectedGrossProfit) * 0.05);
      const passed = absoluteDeviation <= tolerance;
      const receipt = {
        ...baseReceipt,
        available: true,
        passed,
        needsReview: !passed,
        accountKey: lifecycle.accountKey,
        positionId: lifecycle.positionId,
        dealsSha256: lifecycle.dealsSha256,
        volume: lifecycle.exitVolume,
        entryVolume: lifecycle.entryVolume,
        exitVolume: lifecycle.exitVolume,
        entryPrice: lifecycle.entryPrice,
        exitPrice: lifecycle.exitPrice,
        valuationLegs: valuedLegs,
        expectedGrossProfit,
        actualGrossProfit,
        absoluteDeviation,
        tolerance,
        deviationPct: Math.abs(expectedGrossProfit) > 0
          ? absoluteDeviation / Math.abs(expectedGrossProfit)
          : null,
        resolvedSymbol: lifecycle.symbol,
        currencyProfit: contract.currencyProfit,
        accountCurrency,
        nativeContract: contract,
      };

      if (!passed) {
        const block = await this._recordBrokerParityBlock(position, receipt, options.scope || 'live');
        auditService.riskRejected({
          symbol: position.symbol,
          strategy: scopedSignal.strategy,
          module: 'riskManager',
          scope: options.scope || 'live',
          signal: side,
          reasonCode: auditService.REASON.BROKER_PNL_PARITY_MISMATCH,
          reasonText: `Broker P/L parity mismatch: expected ${expectedGrossProfit}, actual ${actualGrossProfit}`,
          details: { receipt, block },
        });
      }
      return receipt;
    } catch (error) {
      const reasonCode = /^(LIFECYCLE_|BROKER_)[A-Z0-9_]+$/.test(error?.code || '')
        ? error.code : 'LIFECYCLE_BROKER_QUERY_FAILED';
      return { ...baseReceipt, reasonCode, reason: reasonCode };
    }
  }

  /**
   * Check all risk rules before placing a trade
   * @param {object} signal - { symbol, signal, sl, tp }
   * @param {object} accountInfo - { balance, equity }
   * @param {object} options - { scope, positionsStore, tradingEnabled }
   * @returns {{ allowed: boolean, reason: string, lotSize: number }}
   */
  async validateTrade(signal, accountInfo, options = {}) {
    const scope = this._normalizeScope(options.scope || 'live');
    let state;
    try { state = await this.syncAccountState(accountInfo, scope); }
    catch (error) {
      const reasonCode = error?.code || 'RISK_STATE_UNAVAILABLE';
      auditService.riskRejected({ symbol: signal?.symbol, scope, module: 'riskManager', reasonCode,
        reasonText: 'Account-bound risk state could not be verified' });
      return { allowed: false, lotSize: 0, reasonCode, reason: 'Account-bound risk state could not be verified' };
    }
    const settings = await this.getActiveRiskSettings();
    const instrument = getInstrument(signal.symbol);
    const executionPolicy = signal.executionPolicy || DEFAULT_EXECUTION_POLICY;

    const auditBase = {
      symbol: signal?.symbol || null,
      strategy: signal?.strategy || null,
      module: 'riskManager',
      scope,
      signal: signal?.signal || null,
      confidence: typeof signal?.confidence === 'number' ? signal.confidence : null,
      sl: typeof signal?.sl === 'number' ? signal.sl : null,
      tp: typeof signal?.tp === 'number' ? signal.tp : null,
      setupTimeframe: signal?.setupTimeframe || null,
      entryTimeframe: signal?.entryTimeframe || null,
    };

    const emitReject = (reasonCode, reasonText, extras = {}) => {
      auditService.riskRejected({
        ...auditBase,
        reasonCode,
        reasonText,
        riskCheck: { reasonCode, reasonText, ...extras },
        details: extras,
      });
    };

    if (!instrument) {
      const reasonText = `Unknown instrument: ${signal.symbol}`;
      emitReject(auditService.REASON.UNKNOWN_INSTRUMENT, reasonText);
      return { allowed: false, reason: reasonText, reasonCode: auditService.REASON.UNKNOWN_INSTRUMENT, lotSize: 0 };
    }

    const positionsStore = this._getPositionsStore(scope, options.positionsStore);
    const tradesStore = this._getTradesStore(scope, options.tradesStore);
    const { balance, equity } = accountInfo;
    const brokerNativeRiskRequired = this.requiresBrokerNativeRiskReceipt(signal);

    if (!this._isTradingEnabled(scope, options.tradingEnabled)) {
      const reasonText = scope === 'paper'
        ? 'Paper trading is disabled'
        : 'Trading is disabled (TRADING_ENABLED=false)';
      emitReject(auditService.REASON.TRADING_DISABLED, reasonText);
      return { allowed: false, reason: reasonText, reasonCode: auditService.REASON.TRADING_DISABLED, lotSize: 0 };
    }

    const protectiveGeometry = validateProtectiveGeometry({
      side: signal.signal,
      entryPrice: signal.entryPrice,
      sl: signal.sl,
      tp: signal.tp,
    });
    if (brokerNativeRiskRequired && !protectiveGeometry.valid) {
      const reasonCode = auditService.REASON[protectiveGeometry.reasonCode]
        || protectiveGeometry.reasonCode;
      emitReject(reasonCode, protectiveGeometry.reason, { protectiveGeometry });
      return {
        allowed: false,
        reason: protectiveGeometry.reason,
        reasonCode,
        lotSize: 0,
        protectiveGeometry,
      };
    }

    if (state.legacyStatePresent) {
      const reasonCode = 'RISK_STATE_LEGACY_REVIEW_REQUIRED';
      emitReject(reasonCode, 'Scope-only historical risk state requires independent account/cutover review');
      return { allowed: false, lotSize: 0, reasonCode, reason: 'Historical risk state account/cutover is unverified' };
    }
    const brokerParityBlock = this._getActiveBrokerParityBlock(state, signal);
    if (brokerParityBlock) {
      const reasonText = `Broker risk parity block active until ${brokerParityBlock.blockedUntil}`;
      emitReject(auditService.REASON.BROKER_RISK_PARITY_BLOCKED, reasonText, { brokerParityBlock });
      return {
        allowed: false,
        reason: reasonText,
        reasonCode: auditService.REASON.BROKER_RISK_PARITY_BLOCKED,
        lotSize: 0,
        brokerParityBlock,
      };
    }

    const now = new Date();
    let accountingGate;
    try {
      accountingGate = await riskAccountingService.evaluateEntry({ scope, accountInfo, now,
        ...(settings?.strategyDailyStop ? { policy: settings.strategyDailyStop } : {}) });
      // Strict mode needs independently verified source coverage. The opt-in
      // local-ledger mode (RISK_ACCOUNTING_ENTRY_MODE=local_ledger) is accepted
      // only when the operator explicitly authorized it for this process.
      const gateAuthorized = accountingGate?.sourceCoverageVerified === true
        || (accountingGate?.operatorAuthorized === true && accountingGate?.entryMode === 'local_ledger');
      if (!accountingGate || accountingGate.blocked !== false || !gateAuthorized) {
        const code = accountingGate?.code || 'RISK_ACCOUNTING_UNAVAILABLE';
        emitReject(code, 'Account-bound risk accounting is not verified', { accountingGate });
        return { allowed: false, reason: 'Account-bound risk accounting is not verified', reasonCode: code, lotSize: 0 };
      }
    } catch (_) {
      emitReject('RISK_ACCOUNTING_UNAVAILABLE', 'Risk accounting could not be read');
      return { allowed: false, reason: 'Risk accounting could not be read', reasonCode: 'RISK_ACCOUNTING_UNAVAILABLE', lotSize: 0 };
    }

    const projection = accountingGate.projection;
    if (!isAccountProjection(projection, scope, state.accountKey, state.currency, now)
      || projection.internallyConsistent !== true || projection.unresolved.length > 0) {
      const reasonCode = 'RISK_ACCOUNTING_PROJECTION_UNVERIFIED';
      emitReject(reasonCode, 'Account-bound risk projection is unavailable');
      return { allowed: false, lotSize: 0, reasonCode, reason: 'Account-bound risk projection is unavailable' };
    }
    const todayLoss = projection.finalizedLifecycleLossUtcDay;
    if (todayLoss >= balance * settings.maxDailyLoss) {
      const reasonText = `Daily loss limit reached: ${todayLoss.toFixed(2)} >= ${(balance * settings.maxDailyLoss).toFixed(2)}`;
      emitReject(auditService.REASON.DAILY_LOSS_LIMIT, reasonText, {
        todayLoss,
        limit: balance * settings.maxDailyLoss,
      });
      return { allowed: false, reason: reasonText, reasonCode: auditService.REASON.DAILY_LOSS_LIMIT, lotSize: 0 };
    }

    const strategyStopTimeframe = signal?.setupTimeframe || signal?.entryTimeframe || null;
    if (signal?.strategy && signal?.symbol && strategyStopTimeframe && settings?.strategyDailyStop?.enabled !== false) {
      try {
        const config = settings.strategyDailyStop || await strategyDailyStopService.getActiveConfig();
        const { tradingDay } = strategyDailyStopService.resolveTradingDay(now, config);
        const route = [signal.strategy, signal.symbol, strategyStopTimeframe].map(value => String(value).trim());
        const matches = projection.strategyStops.filter(row => row.tradingDay === tradingDay
          && Array.isArray(row.route) && route.every((value, i) => value === row.route[i]));
        if (matches.length > 1 || matches.some(row => row.policySha256 !== policySha256(config)
          || typeof row.stopped !== 'boolean')) throw new Error('Strategy daily-stop projection is unverified');
        const record = matches[0];
        if (record?.stopped) {
          const reasonText = `Strategy daily stop active for ${route.join(':')} (tradingDay=${tradingDay})`;
          strategyDailyStopService.recordBlockedEntry({
            scope,
            strategy: signal.strategy,
            symbol: signal.symbol,
            timeframe: strategyStopTimeframe,
            tradingDay,
            record,
            details: { scope, signal: signal?.signal || null },
          });
          return {
            allowed: false,
            reason: reasonText,
            reasonCode: auditService.REASON.STRATEGY_DAILY_STOP_ACTIVE,
            lotSize: 0,
          };
        }
      } catch (_) {
        const reasonCode = 'STRATEGY_DAILY_STOP_UNAVAILABLE';
        const reason = 'Strategy daily-stop state could not be verified; new entry blocked';
        emitReject(reasonCode, reason);
        return { allowed: false, reason, reasonCode, lotSize: 0 };
      }
    }

    const currentDrawdown = this._getCurrentDrawdown(state.peakEquity, equity);
    if (currentDrawdown >= settings.maxDrawdown) {
      const reasonText = `Max drawdown reached: ${(currentDrawdown * 100).toFixed(1)}% >= ${(settings.maxDrawdown * 100).toFixed(1)}%`;
      emitReject(auditService.REASON.MAX_DRAWDOWN, reasonText, {
        currentDrawdown,
        limit: settings.maxDrawdown,
      });
      return { allowed: false, reason: reasonText, reasonCode: auditService.REASON.MAX_DRAWDOWN, lotSize: 0 };
    }

    const openPositions = await positionsStore.count({});
    if (openPositions >= settings.maxConcurrentPositions) {
      const reasonText = `Max positions reached: ${openPositions} >= ${settings.maxConcurrentPositions}`;
      emitReject(auditService.REASON.MAX_POSITIONS_REACHED, reasonText, {
        openPositions,
        maxConcurrentPositions: settings.maxConcurrentPositions,
      });
      return { allowed: false, reason: reasonText, reasonCode: auditService.REASON.MAX_POSITIONS_REACHED, lotSize: 0 };
    }

    const symbolPositions = await positionsStore.count({ symbol: signal.symbol });
    if (symbolPositions >= settings.maxPositionsPerSymbol) {
      const reasonText = `Max positions for ${signal.symbol} reached: ${symbolPositions} >= ${settings.maxPositionsPerSymbol}`;
      emitReject(auditService.REASON.SYMBOL_EXPOSURE_LIMIT, reasonText, {
        symbolPositions,
        maxPositionsPerSymbol: settings.maxPositionsPerSymbol,
      });
      return { allowed: false, reason: reasonText, reasonCode: auditService.REASON.SYMBOL_EXPOSURE_LIMIT, lotSize: 0 };
    }

    const categoryPositions = await this._getCategoryPositionCount(instrument.category, positionsStore);
    if (categoryPositions >= 3) {
      const reasonText = `Max correlated positions for ${instrument.category}: ${categoryPositions} >= 3`;
      emitReject(auditService.REASON.CATEGORY_EXPOSURE_LIMIT, reasonText, {
        category: instrument.category,
        categoryPositions,
      });
      return { allowed: false, reason: reasonText, reasonCode: auditService.REASON.CATEGORY_EXPOSURE_LIMIT, lotSize: 0 };
    }

    const openPositionsByDirection = await positionsStore.find({});
    const sameDirectionSymbolPositions = openPositionsByDirection.filter((position) => (
      position.symbol === signal.symbol
      && String(position.type || '').toUpperCase() === String(signal.signal || '').toUpperCase()
    )).length;
    if (sameDirectionSymbolPositions >= executionPolicy.maxSameDirectionPositionsPerSymbol) {
      const reasonText = `Max same-direction positions for ${signal.symbol} reached: ${sameDirectionSymbolPositions} >= ${executionPolicy.maxSameDirectionPositionsPerSymbol}`;
      emitReject(auditService.REASON.SAME_DIRECTION_SYMBOL_LIMIT, reasonText, {
        sameDirectionSymbolPositions,
        limit: executionPolicy.maxSameDirectionPositionsPerSymbol,
      });
      return {
        allowed: false,
        reason: reasonText,
        reasonCode: auditService.REASON.SAME_DIRECTION_SYMBOL_LIMIT,
        lotSize: 0,
      };
    }

    const sameDirectionCategoryPositions = openPositionsByDirection.filter((position) => {
      if (String(position.type || '').toUpperCase() !== String(signal.signal || '').toUpperCase()) {
        return false;
      }
      const positionInstrument = getInstrument(position.symbol);
      return positionInstrument && positionInstrument.category === instrument.category;
    }).length;
    if (sameDirectionCategoryPositions >= executionPolicy.maxSameDirectionPositionsPerCategory) {
      const reasonText = `Max same-direction positions for ${instrument.category} reached: ${sameDirectionCategoryPositions} >= ${executionPolicy.maxSameDirectionPositionsPerCategory}`;
      emitReject(auditService.REASON.SAME_DIRECTION_CATEGORY_LIMIT, reasonText, {
        sameDirectionCategoryPositions,
        limit: executionPolicy.maxSameDirectionPositionsPerCategory,
        category: instrument.category,
      });
      return {
        allowed: false,
        reason: reasonText,
        reasonCode: auditService.REASON.SAME_DIRECTION_CATEGORY_LIMIT,
        lotSize: 0,
      };
    }

    const signalCandleTime = signal.entryCandleTime || signal.setupCandleTime || signal.timestamp || new Date().toISOString();
    const entryWindowBars = Number(executionPolicy.duplicateEntryWindowBars) || 0;
    const cooldownBarsAfterLoss = Number(executionPolicy.cooldownBarsAfterLoss) || 0;
    const comparableTimeframe = signal.setupTimeframe || signal.entryTimeframe || '1h';
    const historicalTrades = tradesStore
      ? await tradesStore.find({
          symbol: signal.symbol,
          strategy: signal.strategy,
        })
      : [];
    const orderedTrades = [...historicalTrades].sort((left, right) => {
      const leftTime = new Date(left.closedAt || left.openedAt || 0).getTime();
      const rightTime = new Date(right.closedAt || right.openedAt || 0).getTime();
      return rightTime - leftTime;
    });

    const duplicateReference = orderedTrades.find((trade) => {
      if (String(trade.type || trade.side || '').toUpperCase() !== String(signal.signal || '').toUpperCase()) {
        return false;
      }
      const referenceTime = trade.entryCandleTime || trade.setupCandleTime || trade.openedAt;
      if (!referenceTime) return false;
      return estimateBarDistance(referenceTime, signalCandleTime, comparableTimeframe) <= entryWindowBars;
    });
    if (duplicateReference && entryWindowBars > 0) {
      const reasonText = `Duplicate entry blocked within ${entryWindowBars} bar(s) for ${signal.symbol}/${signal.strategy}`;
      emitReject(auditService.REASON.DUPLICATE_ENTRY_WINDOW, reasonText, {
        duplicateEntryWindowBars: entryWindowBars,
        previousTradeId: duplicateReference._id || duplicateReference.positionDbId || null,
      });
      return {
        allowed: false,
        reason: reasonText,
        reasonCode: auditService.REASON.DUPLICATE_ENTRY_WINDOW,
        lotSize: 0,
      };
    }

    if (brokerNativeRiskRequired) {
      const cooldownBarsAfterAnyExit = Number(
        signal.parameters?.cooldownBarsAfterAnyExit
        ?? signal.parameterSnapshot?.cooldownBarsAfterAnyExit
        ?? signal.metadata?.parameterSnapshot?.cooldownBarsAfterAnyExit
        ?? 0
      ) || 0;
      const cooldown = evaluateClosedTradeCooldown({
        closedTrades: orderedTrades.filter((trade) => trade.status === 'CLOSED'),
        signalCandleTime,
        timeframe: comparableTimeframe,
        cooldownBarsAfterAnyExit,
        cooldownBarsAfterLoss,
      });
      if (!cooldown.allowed) {
        const reasonCode = cooldown.reasonCode === COOLDOWN_AFTER_ANY_EXIT
          ? auditService.REASON.COOLDOWN_AFTER_ANY_EXIT
          : auditService.REASON.COOLDOWN_AFTER_LOSS;
        const reasonText = `${cooldown.reason} for ${signal.symbol}/${signal.strategy}`;
        emitReject(reasonCode, reasonText, {
          cooldownBarsAfterAnyExit,
          cooldownBarsAfterLoss,
          barDistance: cooldown.barDistance,
          comparableExitCandleTime: cooldown.comparableExitCandleTime,
          previousTradeId: cooldown.previousTrade?._id || cooldown.previousTrade?.positionDbId || null,
        });
        return {
          allowed: false,
          reason: reasonText,
          reasonCode,
          lotSize: 0,
          cooldown,
        };
      }
    } else {
      const lastLossTrade = orderedTrades.find((trade) => (
        trade.status === 'CLOSED'
        && Number(trade.profitLoss) < 0
        && trade.closedAt
      ));
      if (
        lastLossTrade
        && cooldownBarsAfterLoss > 0
        && estimateBarDistance(lastLossTrade.closedAt, signalCandleTime, comparableTimeframe) <= cooldownBarsAfterLoss
      ) {
        const reasonText = `Cooldown active after losing trade for ${signal.symbol}/${signal.strategy}`;
        emitReject(auditService.REASON.COOLDOWN_AFTER_LOSS, reasonText, {
          cooldownBarsAfterLoss,
          previousTradeId: lastLossTrade._id || lastLossTrade.positionDbId || null,
        });
        return {
          allowed: false,
          reason: reasonText,
          reasonCode: auditService.REASON.COOLDOWN_AFTER_LOSS,
          lotSize: 0,
        };
      }
    }

    const executionScore = calculateExecutionScore(signal, executionPolicy, {
      sameDirectionSymbolPositions,
      sameDirectionCategoryPositions,
      duplicatePenalty: Boolean(duplicateReference && entryWindowBars > 0),
    });
    if (executionScore.score < executionPolicy.minExecutionScore) {
      const reasonText = `Execution score too low: ${executionScore.score.toFixed(2)} < ${executionPolicy.minExecutionScore.toFixed(2)}`;
      emitReject(auditService.REASON.EXECUTION_SCORE_TOO_LOW, reasonText, {
        executionScore,
      });
      return {
        allowed: false,
        reason: reasonText,
        reasonCode: auditService.REASON.EXECUTION_SCORE_TOO_LOW,
        lotSize: 0,
        executionScore: executionScore.score,
        executionScoreDetails: executionScore.details,
        executionPolicy,
      };
    }

    const brokerSizingContext = await this._getBrokerSizingContext(
      signal,
      instrument,
      options.mt5Service || mt5Service
    );
    if (brokerNativeRiskRequired && !brokerSizingContext) {
      const reasonText = 'Broker-native risk receipt is required but minimum-volume order_calc_profit is unavailable';
      emitReject(auditService.REASON.BROKER_RISK_RECEIPT_UNAVAILABLE, reasonText, {
        symbol: signal.symbol,
        strategy: signal.strategy,
      });
      return {
        allowed: false,
        reason: reasonText,
        reasonCode: auditService.REASON.BROKER_RISK_RECEIPT_UNAVAILABLE,
        lotSize: 0,
        brokerNativeRiskRequired: true,
      };
    }
    const scopedAggressiveMinLot = this._allowsScopedAggressiveMinLot(signal);
    const sizingSettings = scopedAggressiveMinLot
      ? { ...settings, allowAggressiveMinLot: true }
      : settings;
    const sizing = this.calculateLotSizeDetails(signal, instrument, balance, sizingSettings, brokerSizingContext);
    if (!sizing.allowed) {
      const reasonCode = sizing.reasonCode || (/below minimum/i.test(sizing.reason)
        ? auditService.REASON.LOT_BELOW_MIN
        : auditService.REASON.INVALID_SL);
      emitReject(reasonCode, sizing.reason, {
        theoreticalLotSize: sizing.theoreticalLotSize,
        minLot: sizing.minLot,
        effectiveRiskPercent: sizing.effectiveRiskPercent,
        sizingMethod: sizing.sizingMethod,
      });
      return {
        allowed: false,
        reason: sizing.reason,
        reasonCode,
        lotSize: 0,
        theoreticalLotSize: sizing.theoreticalLotSize,
        effectiveRiskPercent: sizing.effectiveRiskPercent,
        overrideApplied: false,
        profileName: settings.profile?.name || null,
        sizingMethod: sizing.sizingMethod,
        executionScore: executionScore.score,
        executionScoreDetails: executionScore.details,
        executionPolicy,
      };
    }

    const minLotRiskCapPct = Number(signal.riskConfig?.maxMinLotRiskPct);
    if (sizing.overrideApplied && this._isMinLotOptInLogic(signal)
      && Number.isFinite(minLotRiskCapPct) && minLotRiskCapPct > 0) {
      const plannedRisk = Number(sizing.plannedRiskAmount);
      const capAmount = Number(balance) * minLotRiskCapPct / 100;
      if (!Number.isFinite(plannedRisk) || plannedRisk > capAmount) {
        const reasonText = `Minimum-lot risk ${Number.isFinite(plannedRisk) ? plannedRisk.toFixed(2) : 'unknown'} exceeds cap ${capAmount.toFixed(2)} (${minLotRiskCapPct}% of balance)`;
        emitReject('MIN_LOT_RISK_TOO_HIGH', reasonText, { plannedRiskAmount: plannedRisk, capAmount });
        return {
          allowed: false,
          reason: reasonText,
          reasonCode: 'MIN_LOT_RISK_TOO_HIGH',
          lotSize: 0,
          theoreticalLotSize: sizing.theoreticalLotSize,
          effectiveRiskPercent: sizing.effectiveRiskPercent,
          overrideApplied: true,
          profileName: settings.profile?.name || null,
          sizingMethod: sizing.sizingMethod,
        };
      }
    }

    const brokerRiskReceipt = brokerSizingContext
      ? await this.buildExactBrokerRiskReceipt(
          signal,
          sizing.finalLotSize,
          options.mt5Service || mt5Service,
          brokerSizingContext
        )
      : null;
    if (brokerNativeRiskRequired && !brokerRiskReceipt) {
      const reasonText = 'Broker-native risk receipt for the final order volume is unavailable or invalid';
      emitReject(auditService.REASON.BROKER_RISK_RECEIPT_UNAVAILABLE, reasonText, {
        finalLotSize: sizing.finalLotSize,
        sizingMethod: sizing.sizingMethod,
      });
      return {
        allowed: false,
        reason: reasonText,
        reasonCode: auditService.REASON.BROKER_RISK_RECEIPT_UNAVAILABLE,
        lotSize: 0,
        brokerNativeRiskRequired: true,
      };
    }

    if (brokerRiskReceipt) {
      const exactLoss = Number(brokerRiskReceipt.expectedLossAmount);
      const tolerance = Math.max(1e-8, Math.abs(sizing.riskAmount) * 1e-10);
      if (!Number.isFinite(exactLoss) || exactLoss <= 0
        || (!sizing.overrideApplied && exactLoss > sizing.riskAmount + tolerance)) {
        const reasonCode = 'RISK_BUDGET_EXCEEDED';
        const reason = 'Exact broker stop-loss risk exceeds the permitted position-sizing budget';
        emitReject(reasonCode, reason, { requestedRiskAmount: sizing.riskAmount,
          plannedRiskAmount: exactLoss, brokerRiskReceipt });
        return { allowed: false, reason, reasonCode, lotSize: 0,
          requestedRiskAmount: sizing.riskAmount, plannedRiskAmount: exactLoss, brokerRiskReceipt };
      }
      sizing.plannedRiskAmount = parseFloat(exactLoss.toFixed(4));
      sizing.sizingMethod = 'broker_order_profit_exact_volume';
    }

    const entryPrice = Number(signal.entryPrice) || 0;
    if (entryPrice > 0 && Number(signal.sl) > 0) {
      const slDistance = Math.abs(entryPrice - signal.sl);
      const minSlDistance = instrument.spread * instrument.pipSize * 3;
      if (slDistance < minSlDistance) {
        const reasonText = `SL too close: ${slDistance.toFixed(5)} < ${minSlDistance.toFixed(5)} (3x spread)`;
        emitReject(auditService.REASON.SL_TOO_CLOSE, reasonText, {
          slDistance,
          minSlDistance,
        });
        return { allowed: false, reason: reasonText, reasonCode: auditService.REASON.SL_TOO_CLOSE, lotSize: 0 };
      }
    }

    return {
      allowed: true,
      reason: sizing.reason,
      reasonCode: 'RISK_OK',
      lotSize: sizing.finalLotSize,
      theoreticalLotSize: sizing.theoreticalLotSize,
      effectiveRiskPercent: sizing.effectiveRiskPercent,
      overrideApplied: sizing.overrideApplied,
      auditMessage: sizing.auditMessage,
      profileName: settings.profile?.name || null,
      allowAggressiveMinLot: sizingSettings.allowAggressiveMinLot,
      minLotOverrideSource: scopedAggressiveMinLot ? US30_PROBABILITY_RANGE_SCALPER_V1 : null,
      sizingMethod: sizing.sizingMethod,
      plannedRiskAmount: sizing.plannedRiskAmount,
      maxEntryLoss: sizing.overrideApplied ? sizing.plannedRiskAmount : sizing.riskAmount,
      brokerNativeRiskRequired,
      brokerRiskReceipt,
      executionScore: executionScore.score,
      executionScoreDetails: executionScore.details,
      executionPolicy,
    };
  }

  calculateLotSize(signal, instrument, balance, settingsOverride = null) {
    const settings = settingsOverride || {
      maxRiskPerTrade: Number(instrument?.riskParams?.riskPercent) || 0,
      allowAggressiveMinLot: true,
    };
    return this.calculateLotSizeDetails(signal, instrument, balance, settings).finalLotSize;
  }

  async recordLoss(amount, recordedAt = new Date(), scope = 'live', accountInfo) {
    const normalizedScope = this._normalizeScope(scope);
    const identity = this._accountIdentity(accountInfo, normalizedScope);
    const normalizedAmount = Math.abs(amount);
    if (typeof amount !== 'number' || !Number.isFinite(normalizedAmount)) {
      throw Object.assign(new Error('Risk loss amount is unverified'), { code: 'RISK_STATE_AMOUNT_INVALID' });
    }
    const dateKey = this._getDateKey(recordedAt);
    if (normalizedAmount === 0) return;
    // Legacy administrative API only. Settlement callers use the source-backed journal/outbox.
    await this._mutateState(normalizedScope, identity, draft => {
      draft.dailyLossTracker[dateKey] = (draft.dailyLossTracker[dateKey] || 0) + normalizedAmount;
      return true;
    });
  }

  _getTodayLossSync(scope, date = new Date(), accountKey) {
    return this._getState(scope, accountKey).dailyLossTracker[this._getDateKey(date)] || 0;
  }

  async _readAccountState(scope, accountInfo) {
    const normalizedScope = this._normalizeScope(scope);
    const identity = this._accountIdentity(accountInfo, normalizedScope);
    const state = await this.ensureLoaded(normalizedScope, identity.accountKey);
    if (!state.currency) throw Object.assign(new Error('Account risk state is not initialized'), { code: 'RISK_STATE_UNINITIALIZED' });
    if (state.currency !== identity.currency) {
      throw Object.assign(new Error('Risk state accounting currency changed'), { code: 'RISK_STATE_CURRENCY_CONFLICT' });
    }
    return state;
  }

  async getTodayLoss(date = new Date(), scope = 'live', accountInfo) {
    const state = await this._readAccountState(scope, accountInfo);
    return state.dailyLossTracker[this._getDateKey(date)] || 0;
  }

  async getPeakBalance(scope = 'live', accountInfo) {
    return (await this._readAccountState(scope, accountInfo)).peakBalance;
  }

  async getPeakEquity(scope = 'live', accountInfo) {
    return (await this._readAccountState(scope, accountInfo)).peakEquity;
  }

  async _getCategoryPositionCount(category, positionsStore = positionsDb) {
    const allPositions = await positionsStore.find({});
    return allPositions.filter((position) => {
      const instrument = getInstrument(position.symbol);
      return instrument && instrument.category === category;
    }).length;
  }

  async getRiskStatus(accountInfo, options = {}) {
    const scope = this._normalizeScope(options.scope || 'live');
    const settings = await this.getActiveRiskSettings();
    const state = await this.syncAccountState(accountInfo, scope);
    const positionsStore = this._getPositionsStore(scope, options.positionsStore);
    const { balance, equity } = accountInfo;
    const now = new Date();
    const projection = await riskAccountingService.projectAccount({ scope, accountInfo, now }).catch(() => null);
    let observed = isAccountProjection(projection, scope, state.accountKey, state.currency, now) ? projection : null;
    let todayLossSource = observed ? 'BROKER_RISK_JOURNAL' : null;
    const entryMode = resolveEntryMode();
    if ((!observed || observed.internallyConsistent !== true) && entryMode === ENTRY_MODE_LOCAL_LEDGER) {
      const ledgerStore = this._getTradesStore(scope, options.tradesStore);
      const local = ledgerStore ? await projectFromLocalLedger({ store: ledgerStore, accountKey: state.accountKey, scope,
        currency: state.currency, now, policy: settings?.strategyDailyStop || null }).catch(() => null) : null;
      if (isAccountProjection(local, scope, state.accountKey, state.currency, now)) {
        observed = local;
        todayLossSource = 'LOCAL_CLOSED_TRADE_LEDGER';
      }
    }
    const todayLoss = observed?.finalizedLifecycleLossUtcDay ?? null;
    const currentDrawdown = this._getCurrentDrawdown(state.peakEquity, equity);
    const openPositions = await positionsStore.count({});

    return {
      balance,
      equity,
      accountKey: state.accountKey,
      accountStateIdentityVerified: true,
      riskStateCoverageVerified: observed?.sourceCoverageVerified === true,
      riskAccountingProjection: observed,
      todayLossSource,
      riskAccountingEntryMode: entryMode,
      legacyStatePresent: state.legacyStatePresent,
      peakBalance: state.peakBalance,
      peakEquity: state.peakEquity,
      todayLoss,
      dailyLossLimit: balance * settings.maxDailyLoss,
      dailyLossPercent: todayLoss != null && balance > 0 ? (todayLoss / balance) * 100 : null,
      currentDrawdown: currentDrawdown * 100,
      maxDrawdownLimit: settings.maxDrawdown * 100,
      openPositions,
      maxPositions: settings.maxConcurrentPositions,
      maxPositionsPerSymbol: settings.maxPositionsPerSymbol,
      tradingEnabled: this._isTradingEnabled(scope, options.tradingEnabled),
      dailyLossReached: todayLoss == null ? null : todayLoss >= balance * settings.maxDailyLoss,
      drawdownReached: currentDrawdown >= settings.maxDrawdown,
      activeRiskProfileName: settings.profile?.name || null,
      allowAggressiveMinLot: settings.allowAggressiveMinLot,
      maxRiskPerTradePct: settings.profile?.maxRiskPerTradePct || 0,
      maxDailyLossPct: settings.profile?.maxDailyLossPct || 0,
      maxDrawdownPct: settings.profile?.maxDrawdownPct || 0,
    };
  }
}

const riskManager = new RiskManager();

module.exports = riskManager;
