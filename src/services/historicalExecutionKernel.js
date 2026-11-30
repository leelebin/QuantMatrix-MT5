const SIMULATION_CONTRACT_VERSION = 'v2_next_bar_open';
const SLIPPAGE_CONTRACT_VERSION = 'adverse_market_stop_v1_limit_target_v1';
const HISTORICAL_PRICE_BASIS_BID = 'bid';
const HISTORICAL_PRICE_BASIS_MID = 'mid';

const EXIT_REASONS = Object.freeze({
  INITIAL_SL_HIT: 'INITIAL_SL_HIT',
  BREAKEVEN_SL_HIT: 'BREAKEVEN_SL_HIT',
  TRAILING_SL_HIT: 'TRAILING_SL_HIT',
  PROTECTIVE_SL_HIT: 'PROTECTIVE_SL_HIT',
  TP_HIT: 'TP_HIT',
  MANUAL_CLOSE: 'MANUAL_CLOSE',
  BROKER_EXTERNAL: 'BROKER_EXTERNAL',
  END_OF_DATA: 'END_OF_DATA',
});

function finite(value, fallback = null) {
  if (value == null || value === '') return fallback;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function classifyStopExitReason(position = {}) {
  if (position.trailingActivated) return EXIT_REASONS.TRAILING_SL_HIT;
  if (position.breakevenActivated) return EXIT_REASONS.BREAKEVEN_SL_HIT;
  const currentSl = finite(position.currentSl ?? position.sl);
  const originalSl = finite(position.originalSl ?? position.initialSl ?? position.sl);
  if (currentSl != null && originalSl != null) {
    const side = String(position.side || position.type || '').toUpperCase();
    const movedProtectively = side === 'SELL' ? currentSl < originalSl : currentSl > originalSl;
    if (movedProtectively) return EXIT_REASONS.PROTECTIVE_SL_HIT;
  }
  return EXIT_REASONS.INITIAL_SL_HIT;
}

function resolvePoint(instrument = {}) {
  const explicit = finite(instrument.point, finite(instrument.tickSize));
  if (explicit != null && explicit > 0) return explicit;
  const pipSize = finite(instrument.pipSize, 0);
  return pipSize > 0 ? pipSize / 10 : 0;
}

function resolveHistoricalPriceBasis(instrument = {}) {
  const requested = String(
    instrument.historicalPriceBasis
      || instrument.candlePriceBasis
      || HISTORICAL_PRICE_BASIS_MID
  ).trim().toLowerCase();
  return requested === HISTORICAL_PRICE_BASIS_BID
    ? HISTORICAL_PRICE_BASIS_BID
    : HISTORICAL_PRICE_BASIS_MID;
}

function resolveSpreadPrice({ candle = {}, costModel = {}, instrument = {}, multiplier = 1 } = {}) {
  const historicalPrice = finite(candle.spreadPrice);
  if (historicalPrice != null && historicalPrice >= 0) {
    return { price: historicalPrice * multiplier, source: 'historical_spread_price' };
  }
  const historicalPoints = finite(candle.spread);
  const brokerPoint = resolvePoint(instrument);
  if (historicalPoints != null && historicalPoints >= 0 && brokerPoint > 0) {
    return { price: historicalPoints * brokerPoint * multiplier, source: 'historical_spread_points' };
  }
  const explicitPrice = finite(costModel.spreadPrice, finite(costModel.spread));
  if (explicitPrice != null && explicitPrice >= 0) {
    return { price: explicitPrice * multiplier, source: 'request_spread_price' };
  }
  const explicitPips = finite(costModel.spreadPips);
  if (explicitPips != null && explicitPips >= 0) {
    return { price: explicitPips * finite(instrument.pipSize, brokerPoint) * multiplier, source: 'request_spread_pips' };
  }
  const fallbackPips = finite(instrument.spread, 0);
  return {
    price: Math.max(0, fallbackPips * finite(instrument.pipSize, brokerPoint) * multiplier),
    source: 'instrument_average_spread',
  };
}

function resolveSlippagePrice({ costModel = {}, instrument = {}, multiplier = 1 } = {}) {
  const explicitPrice = finite(costModel.slippagePrice, finite(costModel.slippage));
  if (explicitPrice != null) return Math.abs(explicitPrice) * multiplier;
  const pips = finite(costModel.slippagePips, 0.5);
  return Math.abs(pips * finite(instrument.pipSize, resolvePoint(instrument))) * multiplier;
}

function getEntryFill({ side, candle = {}, costModel = {}, instrument = {}, spreadMultiplier = 1, slippageMultiplier = 1 } = {}) {
  const open = finite(candle.open);
  if (open == null) return null;
  const spread = resolveSpreadPrice({ candle, costModel, instrument, multiplier: spreadMultiplier });
  const slippagePrice = resolveSlippagePrice({ costModel, instrument, multiplier: slippageMultiplier });
  const direction = String(side || '').toUpperCase();
  const historicalPriceBasis = resolveHistoricalPriceBasis(instrument);
  const spreadAdjustment = historicalPriceBasis === HISTORICAL_PRICE_BASIS_BID
    ? (direction === 'BUY' ? spread.price : 0)
    : spread.price / 2;
  const adjustment = spreadAdjustment + slippagePrice;
  return {
    price: direction === 'SELL' ? open - adjustment : open + adjustment,
    rawOpen: open,
    spreadPrice: spread.price,
    slippagePrice,
    spreadSource: spread.source,
    historicalPriceBasis,
    quoteSide: direction === 'SELL' ? 'BID' : 'ASK',
    executionTime: candle.time || candle.timestamp || candle.date || null,
  };
}

function resolveExitQuoteCandle(position = {}, candle = {}, options = {}) {
  const side = String(position.side || position.type || '').toUpperCase();
  const instrument = options.instrument || {};
  const historicalPriceBasis = resolveHistoricalPriceBasis(instrument);
  const spread = resolveSpreadPrice({
    candle,
    costModel: options.costModel || {},
    instrument,
    multiplier: options.spreadMultiplier ?? 1,
  });
  const askAdjustment = historicalPriceBasis === HISTORICAL_PRICE_BASIS_BID
    && side === 'SELL'
    ? spread.price
    : 0;
  return {
    open: finite(candle.open) == null ? null : finite(candle.open) + askAdjustment,
    high: finite(candle.high) == null ? null : finite(candle.high) + askAdjustment,
    low: finite(candle.low) == null ? null : finite(candle.low) + askAdjustment,
    close: finite(candle.close) == null ? null : finite(candle.close) + askAdjustment,
    spreadPrice: spread.price,
    spreadSource: spread.source,
    historicalPriceBasis,
    quoteSide: side === 'SELL' && historicalPriceBasis === HISTORICAL_PRICE_BASIS_BID
      ? 'ASK'
      : (side === 'BUY' && historicalPriceBasis === HISTORICAL_PRICE_BASIS_BID ? 'BID' : 'MID'),
  };
}

function getMarketExitFill({
  position = {},
  candle = {},
  priceField = 'open',
  costModel = {},
  instrument = {},
  spreadMultiplier = 1,
  slippageMultiplier = 1,
} = {}) {
  const quote = resolveExitQuoteCandle(position, candle, {
    costModel,
    instrument,
    spreadMultiplier,
  });
  const price = finite(quote[priceField]);
  if (price == null) return null;
  const slippagePrice = resolveSlippagePrice({ costModel, instrument, multiplier: slippageMultiplier });
  const direction = String(position.side || position.type || '').toUpperCase();
  return {
    price: direction === 'SELL' ? price + slippagePrice : price - slippagePrice,
    quotePrice: price,
    rawPrice: finite(candle[priceField]),
    slippagePrice,
    slippageContractVersion: SLIPPAGE_CONTRACT_VERSION,
    spreadPrice: quote.spreadPrice,
    spreadSource: quote.spreadSource,
    historicalPriceBasis: quote.historicalPriceBasis,
    quoteSide: quote.quoteSide,
    executionTime: candle.time || candle.timestamp || candle.date || null,
  };
}

function evaluateBarriers(position = {}, candle = {}, options = {}) {
  const side = String(position.side || position.type || '').toUpperCase();
  const quote = resolveExitQuoteCandle(position, candle, options);
  const { open, high, low } = quote;
  const sl = finite(position.currentSl ?? position.sl);
  const tp = finite(position.currentTp ?? position.tp);
  if (![open, high, low].every((value) => value != null)) return null;

  const receipt = {
    spreadPrice: quote.spreadPrice,
    spreadSource: quote.spreadSource,
    historicalPriceBasis: quote.historicalPriceBasis,
    quoteSide: quote.quoteSide,
    slippageContractVersion: SLIPPAGE_CONTRACT_VERSION,
  };
  // Trigger on the executable quote; only market/stop fills pay adverse slippage.
  // A limit target remains at its requested price, including favorable gaps.
  const fill = (quotePrice, barrier, details) => {
    const slippagePrice = barrier === 'sl' ? resolveSlippagePrice({
      costModel: options.costModel || {},
      instrument: options.instrument || {},
      multiplier: options.slippageMultiplier ?? 1,
    }) : 0;
    return {
      exitPrice: quotePrice + (side === 'SELL' ? slippagePrice : -slippagePrice),
      rawPrice: quotePrice,
      quotePrice,
      slippagePrice,
      reason: barrier === 'sl' ? classifyStopExitReason(position) : EXIT_REASONS.TP_HIT,
      barrier,
      ...details,
      ...receipt,
    };
  };

  if (side === 'SELL') {
    if (sl != null && open >= sl) return fill(open, 'sl', { gap: true });
    if (tp != null && open <= tp) return fill(tp, 'tp', { gap: true });
    const hitSl = sl != null && high >= sl;
    const hitTp = tp != null && low <= tp;
    if (hitSl) return fill(sl, 'sl', { gap: false, ambiguous: hitTp });
    if (hitTp) return fill(tp, 'tp', { gap: false });
    return null;
  }

  if (sl != null && open <= sl) return fill(open, 'sl', { gap: true });
  if (tp != null && open >= tp) return fill(tp, 'tp', { gap: true });
  const hitSl = sl != null && low <= sl;
  const hitTp = tp != null && high >= tp;
  if (hitSl) return fill(sl, 'sl', { gap: false, ambiguous: hitTp });
  if (hitTp) return fill(tp, 'tp', { gap: false });
  return null;
}

function findFirstCandleAtOrAfter(candles = [], targetTimeMs, startIndex = 0, delayBars = 0) {
  let low = Math.max(0, startIndex);
  let high = candles.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const timeMs = new Date(candles[middle]?.time).getTime();
    if (!Number.isFinite(timeMs) || timeMs < targetTimeMs) low = middle + 1;
    else high = middle;
  }
  const index = low + Math.max(0, Math.floor(delayBars));
  return index < candles.length ? { candle: candles[index], index } : null;
}

function buildScenarioCostModel(base = {}, scenario = 'baseline') {
  const model = { ...(base || {}) };
  const config = {
    baseline: { spreadMultiplier: 1, slippageMultiplier: 1, commissionMultiplier: 1, entryDelayBars: 0 },
    stress: { spreadMultiplier: 1.5, slippageMultiplier: 2, commissionMultiplier: 1, entryDelayBars: 0 },
    severe: { spreadMultiplier: 2, slippageMultiplier: 3, commissionMultiplier: 1.25, entryDelayBars: 1 },
  }[scenario] || { spreadMultiplier: 1, slippageMultiplier: 1, commissionMultiplier: 1, entryDelayBars: 0 };

  for (const key of ['commissionPerLot', 'commissionPerTrade', 'fixedFeePerTrade']) {
    if (Number.isFinite(Number(model[key]))) model[key] = Number(model[key]) * config.commissionMultiplier;
  }
  return { scenario, costModel: model, ...config };
}

module.exports = {
  EXIT_REASONS,
  HISTORICAL_PRICE_BASIS_BID,
  HISTORICAL_PRICE_BASIS_MID,
  SIMULATION_CONTRACT_VERSION,
  SLIPPAGE_CONTRACT_VERSION,
  buildScenarioCostModel,
  classifyStopExitReason,
  evaluateBarriers,
  findFirstCandleAtOrAfter,
  getEntryFill,
  getMarketExitFill,
  resolveExitQuoteCandle,
  resolveHistoricalPriceBasis,
  resolveSlippagePrice,
  resolveSpreadPrice,
};
