const candleStore = require('../services/historicalCandleStore');
const snapshotService = require('../services/backtestSnapshotService');
const dataQualityService = require('../services/backtestDataQualityService');

function parseRange(query = {}) {
  const from = query.from || query.start || query.startDate;
  const to = query.to || query.end || query.endDate;
  return from && to ? { from, to } : null;
}

function summarizeItems(items = []) {
  return items.reduce((summary, item) => {
    summary.totalSeries += 1;
    summary.totalCandles += Number(item.candleCount || 0);
    summary.totalChunks += Number(item.chunkCount || 0);
    if (item.status === 'empty') summary.emptySeries += 1;
    if (item.status === 'has_failures') summary.seriesWithFailures += 1;
    if (Array.isArray(item.failedRanges)) summary.failedRanges += item.failedRanges.length;
    if (Array.isArray(item.missingRanges)) summary.missingRanges += item.missingRanges.length;
    if (item.updatedAt && (!summary.lastUpdatedAt || new Date(item.updatedAt) > new Date(summary.lastUpdatedAt))) {
      summary.lastUpdatedAt = item.updatedAt;
    }
    return summary;
  }, {
    totalSeries: 0,
    totalCandles: 0,
    totalChunks: 0,
    emptySeries: 0,
    seriesWithFailures: 0,
    failedRanges: 0,
    missingRanges: 0,
    lastUpdatedAt: null,
  });
}

exports.getHealth = async (req, res) => {
  try {
    const { symbol, timeframe } = req.query || {};
    if (symbol && timeframe) {
      const range = parseRange(req.query);
      const item = await candleStore.getSeriesHealth({
        symbol,
        timeframe,
        from: range && range.from,
        to: range && range.to,
      });
      let integrity = null;
      if (range) {
        const window = await candleStore.getWindow({ symbol, timeframe, from: range.from, to: range.to });
        integrity = dataQualityService.inspectCandles({
          candles: window.candles,
          symbol,
          timeframe,
          requestedRange: range,
          dataPolicy: 'strict',
        });
      }
      return res.json({
        success: true,
        data: {
          items: [item],
          summary: summarizeItems([item]),
          snapshots: await snapshotService.getStoreHealth(),
          snapshotReferences: await snapshotService.findSnapshotReferences({ symbol, timeframe }),
          integrity,
          timeContract: dataQualityService.TIME_CONTRACT,
          filters: { symbol, timeframe, range },
        },
      });
    }

    const items = await candleStore.listSeriesHealth();
    return res.json({
      success: true,
      data: {
        items,
        summary: summarizeItems(items),
        snapshots: await snapshotService.getStoreHealth(),
        timeContract: dataQualityService.TIME_CONTRACT,
        filters: {},
      },
    });
  } catch (error) {
    console.error('[CandleCache] getHealth error:', error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.getCoverage = async (req, res) => {
  try {
    const symbol = req.params.symbol || req.query.symbol;
    const timeframe = req.params.timeframe || req.query.timeframe;
    const range = parseRange(req.query);
    if (!symbol || !timeframe) {
      return res.status(400).json({ success: false, message: 'symbol and timeframe are required' });
    }
    const data = range
      ? await candleStore.getCoverage({ symbol, timeframe, from: range.from, to: range.to })
      : await candleStore.getSeriesHealth({ symbol, timeframe });
    return res.json({ success: true, data, filters: { symbol, timeframe, range } });
  } catch (error) {
    console.error('[CandleCache] getCoverage error:', error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
};
