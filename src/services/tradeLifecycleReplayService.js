const snapshotService = require('./backtestSnapshotService');
const { getTimeframeMs } = require('./backtestDataQualityService');
const { validateBatch } = require('./riskAccountingJournal');

const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const positive = value => Number.isFinite(value) && value > 0;

function invalid(code) {
  throw Object.assign(new Error(code), { code, statusCode: 422 });
}

function utcMs(value) {
  return typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
}

function sortFills(left, right) {
  return left.timeMs - right.timeMs || left.price - right.price || left.volume - right.volume;
}

function simulatedFills(replay) {
  const { trade, model } = replay;
  if (!trade) invalid('TRADE_REPLAY_RESULT_REQUIRED');
  let partials;
  let remaining;
  if (model === 'core' && Array.isArray(trade.partialFills)) {
    partials = trade.partialFills.map(fill => ({ timeMs: utcMs(fill?.time), price: fill?.exitPrice, volume: fill?.lotSize }));
    remaining = trade.remainingLotSize;
  } else if (model === 'symbol-custom' && trade.positionSizingMode === 'BROKER_LOT_RISK_BASED'
    && Array.isArray(trade.managementEvents)) {
    partials = trade.managementEvents.filter(event => event?.type === 'PARTIAL_TP' && event.status !== 'SKIPPED')
      .map(fill => ({ timeMs: utcMs(fill.time), price: fill.price, volume: fill.quantityClosed }));
    remaining = trade.remainingQuantityAtExit;
  } else {
    invalid('TRADE_REPLAY_FILL_MODEL_UNVERIFIED');
  }

  const entry = [{ timeMs: utcMs(trade.entryTime), price: trade.entryPrice, volume: trade.lotSize }];
  const exit = [...partials.sort(sortFills), { timeMs: utcMs(trade.exitTime), price: trade.exitPrice, volume: remaining }];
  const net = trade.profitLoss ?? trade.pnl;
  if (![...entry, ...exit].every(fill => Number.isSafeInteger(fill.timeMs) && positive(fill.price) && positive(fill.volume))
    || exit.some((fill, i) => fill.timeMs < (i === 0 ? entry[0].timeMs : exit[i - 1].timeMs))
    || Math.abs(exit.reduce((total, fill) => total + fill.volume, 0) - entry[0].volume) > 1e-8
    || !Number.isFinite(net)) invalid('TRADE_REPLAY_RESULT_LIFECYCLE_INVALID');
  return { entry, exit: exit.sort(sortFills), net };
}

function coversTime(candles, step, time, exact = false) {
  let lo = 0;
  let hi = candles.length;
  while (lo < hi) {
    const middle = Math.floor((lo + hi) / 2);
    if (Date.parse(candles[middle].time) <= time) lo = middle + 1;
    else hi = middle;
  }
  if (lo === 0) return false;
  const offset = time - Date.parse(candles[lo - 1].time);
  return exact ? offset === 0 : offset >= 0 && offset < step;
}

async function compareTradeLifecycle({ snapshotId, observed, replay } = {}, { readSnapshot = snapshotService.readExecutableSnapshot } = {}) {
  if (!hash(snapshotId) || observed?.snapshotId !== snapshotId || replay?.snapshotId !== snapshotId
    || !hash(observed.parametersSha256) || observed.parametersSha256 !== replay.parametersSha256) {
    invalid('TRADE_REPLAY_INPUT_IDENTITY_MISMATCH');
  }
  let batch;
  try { batch = validateBatch(observed.batch); } catch (_) { invalid('TRADE_REPLAY_BROKER_RECEIPT_INVALID'); }
  if (!batch.closed || batch.deals.some(deal => !deal.clock)) invalid('TRADE_REPLAY_BROKER_LIFECYCLE_UNVERIFIED');

  const symbol = batch.attribution.symbol;
  if (!symbol || replay.symbol !== symbol || replay.currency !== batch.currency
    || (replay.trade?.symbol && replay.trade.symbol !== symbol)) invalid('TRADE_REPLAY_SYMBOL_OR_CURRENCY_MISMATCH');
  const observedSide = batch.deals.find(deal => deal.entryName === 'IN')?.typeName;
  const replaySide = replay.trade?.type ?? replay.trade?.side;
  if (!['BUY', 'SELL'].includes(replaySide)) invalid('TRADE_REPLAY_RESULT_SIDE_INVALID');

  const dealFills = name => batch.deals.filter(deal => deal.entryName === name)
    .map(deal => ({ timeMs: deal.clock.utcMs, price: deal.price, volume: deal.volume })).sort(sortFills);
  const actual = { entry: dealFills('IN'), exit: dealFills('OUT'), net: batch.deals.reduce((total, deal) =>
    total + deal.profit + deal.commission + deal.swap + deal.fee, 0) };
  if (actual.exit[0].timeMs < actual.entry.at(-1).timeMs) invalid('TRADE_REPLAY_BROKER_CLOCK_ORDER_INVALID');
  const simulated = simulatedFills(replay);
  const observedSignal = utcMs(observed.signalCandleTime);
  const replaySignal = utcMs(replay.trade.entryCandleTime ?? replay.trade.signalTime);
  const { verification, datasets } = await readSnapshot(snapshotId);
  if (verification?.valid !== true || verification.snapshotId !== snapshotId) invalid('TRADE_REPLAY_SNAPSHOT_UNVERIFIED');
  const series = (verification.marketSeries || []).filter(item => item.symbol === symbol);
  const executionSeries = series.find(item => item.role === 'entry') || series.find(item => item.role === 'primary');
  const candles = datasets[executionSeries?.role];
  const step = executionSeries && getTimeframeMs(executionSeries.timeframe);
  if (!candles?.length || !step
    || ![observedSignal, replaySignal].every(time => coversTime(candles, step, time, true))
    || ![...actual.entry, ...actual.exit, ...simulated.entry, ...simulated.exit]
      .every(fill => coversTime(candles, step, fill.timeMs))) invalid('TRADE_REPLAY_SNAPSHOT_RANGE_UNVERIFIED');

  const differences = [];
  const compare = (stage, field, broker, backtest, tolerance = 0) => {
    const equal = typeof broker === 'number' && typeof backtest === 'number'
      ? Math.abs(broker - backtest) <= tolerance : broker === backtest;
    if (!equal) differences.push({ stage, field, broker, backtest });
  };
  compare('signal', 'candleTimeMs', observedSignal, replaySignal);
  compare('signal', 'side', observedSide, replaySide);
  compare('entry', 'totalLots', batch.entryVolume, simulated.entry[0].volume, 1e-8);
  for (const stage of ['entry', 'exit']) {
    compare(stage, 'fillCount', actual[stage].length, simulated[stage].length);
    for (let i = 0; i < Math.min(actual[stage].length, simulated[stage].length); i++) {
      compare(stage, 'fills.' + i + '.timeMs', actual[stage][i].timeMs, simulated[stage][i].timeMs);
      compare(stage, 'fills.' + i + '.volume', actual[stage][i].volume, simulated[stage][i].volume, 1e-8);
      compare(stage, 'fills.' + i + '.price', actual[stage][i].price, simulated[stage][i].price, 1e-8);
    }
  }
  compare('settlement', 'netProfitLoss', actual.net, simulated.net, 0.005000001);
  return { status: differences.length ? 'MISMATCH' : 'MATCHED', snapshotId, symbol, currency: batch.currency,
    brokerBatchId: batch.batchId, firstDifference: differences[0] || null, differences,
    broker: actual, backtest: simulated };
}

module.exports = { compareTradeLifecycle };
