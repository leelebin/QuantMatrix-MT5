const Strategy = require('../models/Strategy');
const StrategyInstance = require('../models/StrategyInstance');
const { getAllSymbols } = require('../config/instruments');

function normalizeScope(scope) {
  return String(scope || 'paper').toLowerCase() === 'live' ? 'live' : 'paper';
}

function buildBadRequest(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function buildInstanceKey(strategyName, symbol) {
  return `${strategyName}:${symbol}`;
}

function normalizeStrategyList(strategies = []) {
  return strategies.map((strategy) => ({
    id: strategy._id,
    name: strategy.name,
    displayName: strategy.displayName || strategy.name,
    enabled: strategy.enabled,
  }));
}

function isEnabledForScope(instance, scope) {
  if (!instance) {
    return false;
  }

  if (scope === 'live') {
    return instance.liveEnabled === true;
  }

  if (instance.paperEnabled !== undefined) {
    return instance.paperEnabled !== false;
  }

  return instance.enabled !== false;
}

function buildEmptyEnabledBySymbol(symbols = []) {
  return Object.fromEntries(symbols.map((symbol) => [symbol, []]));
}

function buildEnabledByStrategy(strategies = [], enabledBySymbol = {}) {
  const enabledByStrategy = Object.fromEntries(strategies.map((strategy) => [strategy.name, []]));

  for (const [symbol, strategyNames] of Object.entries(enabledBySymbol || {})) {
    for (const strategyName of strategyNames || []) {
      if (!enabledByStrategy[strategyName]) {
        continue;
      }
      enabledByStrategy[strategyName].push(symbol);
    }
  }

  return enabledByStrategy;
}

function buildInstanceMap(instances = []) {
  return new Map(
    instances
      .filter((instance) => instance && instance.strategyName && instance.symbol)
      .map((instance) => [buildInstanceKey(instance.strategyName, instance.symbol), instance])
  );
}

function buildConfiguredSymbolSets(strategies = []) {
  return new Map(
    strategies.map((strategy) => [
      strategy.name,
      new Set(Array.isArray(strategy.symbols) ? strategy.symbols : []),
    ])
  );
}

function buildRuntimeUnionSymbolSets({ strategies = [], instances = [], symbols = [] } = {}) {
  const validSymbolSet = new Set(symbols);
  const validStrategySet = new Set(strategies.map((strategy) => strategy.name));
  const unionByStrategy = new Map(strategies.map((strategy) => [strategy.name, new Set()]));

  for (const instance of instances || []) {
    if (!instance || !validStrategySet.has(instance.strategyName) || !validSymbolSet.has(instance.symbol)) {
      continue;
    }
    if (isEnabledForScope(instance, 'paper') || isEnabledForScope(instance, 'live')) {
      unionByStrategy.get(instance.strategyName).add(instance.symbol);
    }
  }

  return unionByStrategy;
}

function buildRuntimeMatrixPayload({
  scope,
  symbols,
  strategies,
  instanceMap,
  changes = [],
  summary = null,
}) {
  const enabledBySymbol = buildEmptyEnabledBySymbol(symbols);
  const paperEnabledBySymbol = buildEmptyEnabledBySymbol(symbols);
  const liveEnabledBySymbol = buildEmptyEnabledBySymbol(symbols);
  const validSymbolSet = new Set(symbols);

  for (const strategy of strategies) {
    for (const symbol of symbols) {
      const instance = instanceMap.get(buildInstanceKey(strategy.name, symbol));
      if (!validSymbolSet.has(symbol)) {
        continue;
      }

      if (isEnabledForScope(instance, 'paper')) {
        paperEnabledBySymbol[symbol].push(strategy.name);
      }
      if (isEnabledForScope(instance, 'live')) {
        liveEnabledBySymbol[symbol].push(strategy.name);
      }
      if (!isEnabledForScope(instance, scope)) {
        continue;
      }
      enabledBySymbol[symbol].push(strategy.name);
    }
  }

  return {
    scope,
    symbols,
    strategies: normalizeStrategyList(strategies),
    enabledBySymbol,
    scopeEnabledBySymbol: {
      paper: paperEnabledBySymbol,
      live: liveEnabledBySymbol,
    },
    enabledByStrategy: buildEnabledByStrategy(strategies, enabledBySymbol),
    changes,
    summary: summary || {
      scope,
      changedCount: changes.length,
      enabledCount: changes.filter((change) => change.after === true).length,
      disabledCount: changes.filter((change) => change.after === false).length,
      createdConfigurationCount: changes.filter((change) => change.createdConfiguration === true).length,
    },
  };
}

function normalizeEnabledBySymbol(enabledBySymbol, { symbols, strategies }) {
  if (!enabledBySymbol || typeof enabledBySymbol !== 'object' || Array.isArray(enabledBySymbol)) {
    throw buildBadRequest('enabledBySymbol must be an object keyed by symbol');
  }

  const validSymbolSet = new Set(symbols);
  const validStrategySet = new Set(strategies.map((strategy) => strategy.name));
  const normalized = buildEmptyEnabledBySymbol(symbols);

  for (const [symbol, strategyNames] of Object.entries(enabledBySymbol)) {
    if (!validSymbolSet.has(symbol)) {
      throw buildBadRequest(`Invalid symbol: ${symbol}`);
    }
    if (!Array.isArray(strategyNames)) {
      throw buildBadRequest(`Runtime matrix entries for ${symbol} must be an array`);
    }

    normalized[symbol] = [...new Set(strategyNames)].map((strategyName) => {
      if (!validStrategySet.has(strategyName)) {
        throw buildBadRequest(`Invalid strategy: ${strategyName}`);
      }
      return strategyName;
    });
  }

  return normalized;
}

function buildEnabledSet(enabledBySymbol = {}) {
  const enabledSet = new Set();
  for (const [symbol, strategyNames] of Object.entries(enabledBySymbol)) {
    for (const strategyName of strategyNames || []) {
      enabledSet.add(buildInstanceKey(strategyName, symbol));
    }
  }
  return enabledSet;
}

function buildChanges({ scope, strategies, symbols, beforeSet, afterSet, configuredSymbolSets }) {
  const changes = [];

  for (const strategy of strategies) {
    const configuredSymbols = configuredSymbolSets.get(strategy.name) || new Set();
    for (const symbol of symbols) {
      const key = buildInstanceKey(strategy.name, symbol);
      const before = beforeSet.has(key);
      const after = afterSet.has(key);
      if (before === after) {
        continue;
      }

      changes.push({
        scope,
        symbol,
        strategyName: strategy.name,
        strategyDisplayName: strategy.displayName || strategy.name,
        before,
        after,
        action: after ? 'enabled' : 'disabled',
        createdConfiguration: after && !configuredSymbols.has(symbol),
      });
    }
  }

  return changes;
}

function sortSymbolsByInstrumentOrder(symbols = [], instrumentSymbols = []) {
  const symbolOrder = new Map(symbols.map((symbol, index) => [symbol, index]));
  return [...new Set(instrumentSymbols)].sort((left, right) => (
    (symbolOrder.get(left) ?? Number.MAX_SAFE_INTEGER)
    - (symbolOrder.get(right) ?? Number.MAX_SAFE_INTEGER)
  ));
}

async function syncConfiguredSymbolsToRuntimeUnion({ strategies, instances, symbols }) {
  const unionByStrategy = buildRuntimeUnionSymbolSets({ strategies, instances, symbols });
  const syncChanges = [];
  for (const strategy of strategies) {
    const currentSymbols = [...new Set(Array.isArray(strategy.symbols) ? strategy.symbols : [])];
    const nextSymbols = sortSymbolsByInstrumentOrder(symbols, [...(unionByStrategy.get(strategy.name) || new Set())]);
    if (JSON.stringify(currentSymbols) === JSON.stringify(nextSymbols)) {
      continue;
    }

    await Strategy.update(strategy._id, { symbols: nextSymbols });
    syncChanges.push({
      strategyName: strategy.name,
      before: currentSymbols,
      after: nextSymbols,
    });
  }

  return syncChanges;
}

async function getRuntimeMatrix({ scope = 'paper' } = {}) {
  const normalizedScope = normalizeScope(scope);
  const [strategies, instances] = await Promise.all([
    Strategy.findAll(),
    StrategyInstance.findAll(),
  ]);
  const symbols = getAllSymbols();
  const instanceMap = buildInstanceMap(instances);

  return buildRuntimeMatrixPayload({
    scope: normalizedScope,
    symbols,
    strategies,
    instanceMap,
  });
}

async function updateRuntimeMatrix({ scope = 'paper', enabledBySymbol } = {}) {
  const normalizedScope = normalizeScope(scope);
  const [strategies, instances] = await Promise.all([
    Strategy.findAll(),
    StrategyInstance.findAll(),
  ]);
  const symbols = getAllSymbols();
  const instanceMap = buildInstanceMap(instances);
  const configuredSymbolSets = buildConfiguredSymbolSets(strategies);
  const beforePayload = buildRuntimeMatrixPayload({
    scope: normalizedScope,
    symbols,
    strategies,
    instanceMap,
  });
  const normalizedEnabledBySymbol = normalizeEnabledBySymbol(enabledBySymbol, {
    symbols,
    strategies,
  });
  const beforeSet = buildEnabledSet(beforePayload.enabledBySymbol);
  const afterSet = buildEnabledSet(normalizedEnabledBySymbol);
  const changes = buildChanges({
    scope: normalizedScope,
    strategies,
    symbols,
    beforeSet,
    afterSet,
    configuredSymbolSets,
  });

  for (const change of changes) {
    const patch = normalizedScope === 'live'
      ? { liveEnabled: change.after }
      : { paperEnabled: change.after };
    await StrategyInstance.upsert(change.strategyName, change.symbol, patch);
  }

  const updatedInstances = await StrategyInstance.findAll();
  const assignmentSyncChanges = await syncConfiguredSymbolsToRuntimeUnion({
    strategies,
    instances: updatedInstances,
    symbols,
  });
  const updatedStrategies = await Strategy.findAll();
  const updatedInstanceMap = buildInstanceMap(updatedInstances);
  const summary = {
    scope: normalizedScope,
    changedCount: changes.length,
    enabledCount: changes.filter((change) => change.after === true).length,
    disabledCount: changes.filter((change) => change.after === false).length,
    createdConfigurationCount: changes.filter((change) => change.createdConfiguration === true).length,
    assignmentSyncCount: assignmentSyncChanges.length,
  };

  return buildRuntimeMatrixPayload({
    scope: normalizedScope,
    symbols,
    strategies: updatedStrategies,
    instanceMap: updatedInstanceMap,
    changes,
    summary,
  });
}

module.exports = {
  buildRuntimeUnionSymbolSets,
  getRuntimeMatrix,
  normalizeScope,
  syncConfiguredSymbolsToRuntimeUnion,
  updateRuntimeMatrix,
};
