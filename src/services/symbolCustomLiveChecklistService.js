// Pre-trade checklist: one list that says, for each SymbolCustom config, which
// condition (if any) is stopping it from opening a live order right now.
// Read-only: it never changes state and never talks to the broker beyond
// asking whether the live MT5 terminal is connected.

const SymbolCustom = require('../models/SymbolCustom');
const symbolCustomRunMode = require('./symbolCustomRunMode');
const { getSymbolCustomLogic } = require('../symbolCustom/registry');

const RECENT_BLOCK_WINDOW_MS = 6 * 60 * 60 * 1000;
const BLOCK_STAGES = Object.freeze(['RISK_REJECTED', 'PREFLIGHT_REJECTED', 'ORDER_FAILED']);

function item(key, label, ok, detail = '') {
  return { key, label, ok: Boolean(ok), detail: String(detail || '') };
}

function getLogicName(record = {}) {
  return String(record.logicName || record.registryLogicName || record.symbolCustomName || '').trim();
}

function safeLogicRegistered(record) {
  try {
    return Boolean(getSymbolCustomLogic(getLogicName(record)));
  } catch (_) {
    return false;
  }
}

function defaultDeps() {
  return {
    listSymbolCustoms: () => SymbolCustom.findAll({}),
    getLiveRuntimeStatus: () => require('./symbolCustomLiveRuntimeService').getStatus(),
    isMt5LiveConnected: () => {
      const mt5Service = require('./mt5Service');
      return typeof mt5Service.isConnected === 'function' ? mt5Service.isConnected() : false;
    },
    findRecentLiveBlocks: async (sinceDate) => {
      const DecisionAudit = require('../models/DecisionAudit');
      return DecisionAudit.find(
        { scope: 'live', stage: { $in: [...BLOCK_STAGES] }, createdAt: { $gte: sinceDate } },
        { limit: 200 }
      );
    },
    env: process.env,
    now: () => new Date(),
  };
}

function buildSystemChecks({ env, liveRuntimeStatus, mt5Connected }) {
  const tradingEnabled = env.TRADING_ENABLED === 'true';
  const allowLive = String(env.ALLOW_LIVE_TRADING || '').toLowerCase() === 'true';
  return [
    item('startTrading', '已按"开始交易"', tradingEnabled, tradingEnabled ? '' : '在首页按"开始交易"并用密码登录'),
    item('allowLiveTrading', '真实账户已核对 (ALLOW_LIVE_TRADING)', allowLive, allowLive ? '' : '.env 里 ALLOW_LIVE_TRADING=true 才能对真实账户下单'),
    item('liveRuntime', '实盘扫描在运行', liveRuntimeStatus && liveRuntimeStatus.running === true,
      liveRuntimeStatus && liveRuntimeStatus.lastError ? `最近错误: ${liveRuntimeStatus.lastError}` : ''),
    item('mt5Live', 'MT5 实盘已连接', mt5Connected, mt5Connected ? '' : '实盘 MT5 终端没有连上'),
  ];
}

function buildConfigChecks(record, { allRecords, recentBlocks }) {
  const runMode = symbolCustomRunMode.getRunMode(record);
  const status = String(record.status || 'draft');
  const statusReady = symbolCustomRunMode.LIVE_READY_STATUSES.includes(status);
  const otherLive = allRecords.filter((other) => other._id !== record._id
    && other.symbol === record.symbol
    && symbolCustomRunMode.runsLive(other));
  const block = recentBlocks.find((entry) => entry.symbol === record.symbol
    && (!entry.strategy || entry.strategy === record.symbolCustomName || entry.strategy === getLogicName(record)
      || entry.strategy === 'SymbolCustom'));

  return [
    item('runMode', '运行状态是"实盘"', runMode === symbolCustomRunMode.RUN_MODE_LIVE, `当前: ${runMode}`),
    item('status', '研究状态已验证 (validated / live_ready)', statusReady, `当前: ${status}`),
    item('singleLive', '同品种只有这一个实盘配置', otherLive.length === 0,
      otherLive.length ? `同品种还有: ${otherLive.map((other) => other.symbolCustomName).join(', ')}` : ''),
    item('logic', '策略逻辑已注册', safeLogicRegistered(record), getLogicName(record)),
    item('recentBlock', '最近 6 小时没有被风控/下单拦截', !block,
      block ? `${block.stage} ${block.reasonCode || ''} ${block.reasonText || ''}`.trim() : ''),
  ];
}

async function buildChecklist(overrides = {}) {
  const deps = { ...defaultDeps(), ...overrides };
  const records = await deps.listSymbolCustoms();
  let liveRuntimeStatus = null;
  try { liveRuntimeStatus = deps.getLiveRuntimeStatus(); } catch (_) { liveRuntimeStatus = null; }
  let mt5Connected = false;
  try { mt5Connected = Boolean(deps.isMt5LiveConnected()); } catch (_) { mt5Connected = false; }
  let recentBlocks = [];
  try {
    const since = new Date(deps.now().getTime() - RECENT_BLOCK_WINDOW_MS);
    recentBlocks = (await deps.findRecentLiveBlocks(since)) || [];
  } catch (_) {
    recentBlocks = [];
  }

  const system = buildSystemChecks({ env: deps.env || {}, liveRuntimeStatus, mt5Connected });
  const systemReady = system.every((check) => check.ok);
  const configs = records
    .filter((record) => symbolCustomRunMode.getRunMode(record) !== symbolCustomRunMode.RUN_MODE_OFF)
    .map((record) => {
      const checks = buildConfigChecks(record, { allRecords: records, recentBlocks });
      const firstFail = [...checks, ...system].find((check) => !check.ok) || null;
      return {
        _id: record._id,
        symbol: record.symbol,
        symbolCustomName: record.symbolCustomName,
        runMode: symbolCustomRunMode.getRunMode(record),
        status: record.status || 'draft',
        canTradeLive: !firstFail,
        blockedBy: firstFail ? firstFail.label : null,
        checks,
      };
    });

  return {
    generatedAt: deps.now().toISOString(),
    systemReady,
    system,
    configs,
  };
}

module.exports = {
  buildChecklist,
  _internals: { buildSystemChecks, buildConfigChecks },
};
