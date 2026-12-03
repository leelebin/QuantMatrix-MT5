/*
 * Backtest candle chart drawn with TradingView Lightweight Charts (canvas).
 *
 * The previous Plotly chart drew every candle as an SVG element, capped the view at
 * 1800 candles and rebuilt the whole figure after every pan or zoom, which made
 * dragging stutter. Lightweight Charts draws on canvas and handles the full raw
 * candle history, so the chart is built once per backtest and pan/zoom stay local.
 *
 * Display only: nothing here affects backtest calculations or stored results.
 */
(function (root) {
  'use strict';

  const COLORS = {
    background: '#0a0e17',
    text: '#94a3b8',
    grid: '#1f2937',
    up: '#10b981',
    down: '#ef4444',
    exit: '#e2e8f0',
    selected: '#facc15',
    path: 'rgba(226,232,240,0.55)',
  };

  let state = null;

  function toSeconds(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return null;
      return Math.floor(value > 1e11 ? value / 1000 : value);
    }
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  }

  function toIso(seconds) {
    return Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null;
  }

  function toFiniteNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function normalizeBars(candles) {
    const bars = [];
    (Array.isArray(candles) ? candles : []).forEach((candle) => {
      const time = toSeconds(candle && candle.time);
      const open = toFiniteNumber(candle && candle.open);
      const high = toFiniteNumber(candle && candle.high);
      const low = toFiniteNumber(candle && candle.low);
      const close = toFiniteNumber(candle && candle.close);
      if (time === null || open === null || high === null || low === null || close === null) return;
      bars.push({ time, open, high, low, close });
    });
    bars.sort((a, b) => a.time - b.time);
    // Lightweight Charts requires strictly increasing, unique times.
    const unique = [];
    bars.forEach((bar) => {
      if (unique.length && unique[unique.length - 1].time === bar.time) {
        unique[unique.length - 1] = bar;
      } else {
        unique.push(bar);
      }
    });
    return unique;
  }

  function inferPrecision(bars) {
    let decimals = 0;
    const sample = bars.length > 400 ? bars.slice(-400) : bars;
    sample.forEach((bar) => {
      [bar.open, bar.high, bar.low, bar.close].forEach((value) => {
        const text = String(value);
        const dot = text.indexOf('.');
        if (dot >= 0 && text.indexOf('e') < 0) decimals = Math.max(decimals, text.length - dot - 1);
      });
    });
    return Math.min(5, decimals);
  }

  // Index of the last bar whose time is <= seconds (the bar a fill belongs to).
  function floorBarIndex(times, seconds) {
    if (!times.length || seconds === null || seconds < times[0]) return -1;
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (times[mid] <= seconds) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  function tradeIdOf(trade, index) {
    const id = trade && (trade.tradeId !== undefined && trade.tradeId !== null ? trade.tradeId : trade.id);
    return String(id !== undefined && id !== null ? id : index + 1);
  }

  function buildTradeGeometry(trades, times) {
    const items = [];
    (Array.isArray(trades) ? trades : []).forEach((trade, index) => {
      const entryIndex = floorBarIndex(times, toSeconds(trade && trade.entryTime));
      if (entryIndex < 0) return;
      const exitIndex = floorBarIndex(times, toSeconds(trade && trade.exitTime));
      items.push({
        trade,
        tradeId: tradeIdOf(trade, index),
        direction: String((trade && (trade.direction || trade.side || trade.type)) || '').toUpperCase(),
        entryIndex,
        exitIndex: exitIndex >= entryIndex ? exitIndex : -1,
        entryPrice: toFiniteNumber(trade && trade.entryPrice),
        exitPrice: toFiniteNumber(trade && trade.exitPrice),
      });
    });
    items.sort((a, b) => a.entryIndex - b.entryIndex);
    return items;
  }

  function buildMarkers(items, times, selectedTradeId) {
    const markers = [];
    items.forEach((item) => {
      const selected = selectedTradeId !== null && item.tradeId === selectedTradeId;
      const isSell = item.direction === 'SELL' || item.direction === 'SHORT';
      if (item.entryPrice !== null) {
        markers.push({
          time: times[item.entryIndex],
          position: 'atPriceMiddle',
          price: item.entryPrice,
          shape: isSell ? 'arrowDown' : 'arrowUp',
          color: selected ? COLORS.selected : (isSell ? COLORS.down : COLORS.up),
          size: selected ? 1.4 : 1.1,
          id: 'entry:' + item.tradeId,
          text: selected ? '#' + item.tradeId : undefined,
        });
      }
      if (item.exitIndex >= 0 && item.exitPrice !== null) {
        markers.push({
          time: times[item.exitIndex],
          position: 'atPriceMiddle',
          price: item.exitPrice,
          shape: 'circle',
          color: selected ? COLORS.selected : COLORS.exit,
          size: selected ? 1.1 : 0.8,
          id: 'exit:' + item.tradeId,
        });
      }
    });
    markers.sort((a, b) => a.time - b.time);
    return markers;
  }

  // Entry -> exit dotted lines, drawn by a small series primitive straight onto the
  // chart canvas (a line series would join consecutive trades together).
  function buildPathSegments(items) {
    return items
      .filter((item) => item.exitIndex > item.entryIndex && item.entryPrice !== null && item.exitPrice !== null)
      .map((item) => ({
        tradeId: item.tradeId,
        from: item.entryIndex,
        to: item.exitIndex,
        fromPrice: item.entryPrice,
        toPrice: item.exitPrice,
      }));
  }

  function createTradePathPrimitive() {
    let attached = null;
    let segments = [];
    let selectedTradeId = null;
    const renderer = {
      draw(target) {
        if (!attached || !segments.length) return;
        const timeScale = attached.chart.timeScale();
        const visible = timeScale.getVisibleLogicalRange();
        if (!visible) return;
        target.useMediaCoordinateSpace((scope) => {
          const ctx = scope.context;
          ctx.save();
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          segments.forEach((segment) => {
            if (segment.to < visible.from - 1 || segment.from > visible.to + 1) return;
            const x1 = timeScale.logicalToCoordinate(segment.from);
            const x2 = timeScale.logicalToCoordinate(segment.to);
            const y1 = attached.series.priceToCoordinate(segment.fromPrice);
            const y2 = attached.series.priceToCoordinate(segment.toPrice);
            if (x1 === null || x2 === null || y1 === null || y2 === null) return;
            const selected = selectedTradeId !== null && segment.tradeId === selectedTradeId;
            ctx.strokeStyle = selected ? COLORS.selected : COLORS.path;
            ctx.lineWidth = selected ? 1.6 : 1;
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
          });
          ctx.restore();
        });
      },
    };
    const paneView = { zOrder: () => 'normal', renderer: () => renderer };
    return {
      attached(param) { attached = param; },
      detached() { attached = null; },
      updateAllViews() {},
      paneViews() { return [paneView]; },
      setSegments(nextSegments, nextSelectedTradeId) {
        segments = Array.isArray(nextSegments) ? nextSegments : [];
        selectedTradeId = nextSelectedTradeId === undefined ? null : nextSelectedTradeId;
        if (attached) attached.requestUpdate();
      },
      setSelectedTradeId(nextSelectedTradeId) {
        selectedTradeId = nextSelectedTradeId === undefined ? null : nextSelectedTradeId;
        if (attached) attached.requestUpdate();
      },
    };
  }

  function buildIndexByTime(items, times) {
    const byTime = new Map();
    items.forEach((item) => {
      [item.entryIndex, item.exitIndex].forEach((index) => {
        if (index < 0) return;
        const time = times[index];
        if (!byTime.has(time)) byTime.set(time, []);
        const list = byTime.get(time);
        if (!list.includes(item)) list.push(item);
      });
    });
    return byTime;
  }

  function formatPrice(value, precision) {
    return Number.isFinite(value) ? value.toFixed(precision) : '--';
  }

  function formatUtc(seconds) {
    const iso = toIso(seconds);
    return iso ? iso.slice(0, 16).replace('T', ' ') : '--';
  }

  function updateLegend(time) {
    if (!state || !state.legendEl) return;
    const index = time === undefined || time === null
      ? state.bars.length - 1
      : floorBarIndex(state.times, time);
    const bar = state.bars[index];
    if (!bar) {
      state.legendEl.textContent = '';
      return;
    }
    const p = state.precision;
    const change = bar.close - bar.open;
    const color = change >= 0 ? COLORS.up : COLORS.down;
    let html = '<span>' + formatUtc(bar.time) + '</span>'
      + '<span>O <b style="color:' + color + '">' + formatPrice(bar.open, p) + '</b></span>'
      + '<span>H <b style="color:' + color + '">' + formatPrice(bar.high, p) + '</b></span>'
      + '<span>L <b style="color:' + color + '">' + formatPrice(bar.low, p) + '</b></span>'
      + '<span>C <b style="color:' + color + '">' + formatPrice(bar.close, p) + '</b></span>';
    const tradesHere = state.tradesByTime.get(bar.time) || [];
    tradesHere.slice(0, 3).forEach((item) => {
      const isEntry = item.entryIndex === index;
      const price = isEntry ? item.entryPrice : item.exitPrice;
      html += '<span class="bt-lw-legend-trade">#' + escapeText(item.tradeId) + ' '
        + (isEntry ? escapeText(item.direction || 'ENTRY') + ' entry' : 'exit')
        + ' @ ' + formatPrice(price, p) + '</span>';
    });
    state.legendEl.innerHTML = html;
  }

  function escapeText(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function destroy() {
    if (!state) return;
    try { state.chart.remove(); } catch (error) { /* already detached */ }
    if (state.hostEl && state.hostEl.parentNode) state.hostEl.parentNode.removeChild(state.hostEl);
    state = null;
  }

  function createChart(containerEl) {
    const LW = root.LightweightCharts;
    containerEl.innerHTML = '';
    const hostEl = document.createElement('div');
    hostEl.className = 'bt-lw-host';
    hostEl.style.cssText = 'position:relative;width:100%;height:100%;min-height:360px;';
    const legendEl = document.createElement('div');
    legendEl.className = 'bt-lw-legend';
    legendEl.style.cssText = 'position:absolute;left:8px;top:6px;z-index:3;display:flex;flex-wrap:wrap;gap:10px;'
      + 'font:12px/1.4 ui-monospace,Consolas,monospace;color:#cbd5e1;pointer-events:none;';
    hostEl.appendChild(legendEl);
    containerEl.appendChild(hostEl);

    const chart = LW.createChart(hostEl, {
      autoSize: true,
      layout: {
        background: { type: 'solid', color: COLORS.background },
        textColor: COLORS.text,
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: COLORS.grid },
        horzLines: { color: COLORS.grid },
      },
      crosshair: { mode: LW.CrosshairMode.Normal },
      rightPriceScale: { borderColor: COLORS.grid },
      timeScale: {
        borderColor: COLORS.grid,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 4,
      },
    });

    const candleSeries = chart.addSeries(LW.CandlestickSeries, {
      upColor: COLORS.up,
      downColor: COLORS.down,
      borderUpColor: COLORS.up,
      borderDownColor: COLORS.down,
      wickUpColor: COLORS.up,
      wickDownColor: COLORS.down,
      priceLineVisible: false,
    });
    const pathPrimitive = createTradePathPrimitive();
    candleSeries.attachPrimitive(pathPrimitive);
    const markersApi = LW.createSeriesMarkers(candleSeries, []);

    return {
      chart,
      containerEl,
      hostEl,
      legendEl,
      candleSeries,
      pathPrimitive,
      markersApi,
      overlaySeries: [],
      key: null,
      dataSignature: null,
      bars: [],
      times: [],
      items: [],
      tradesByTime: new Map(),
      precision: 2,
      selectedTradeId: null,
      onTradeClick: null,
      onViewportChange: null,
    };
  }

  function bindEvents(current) {
    current.chart.subscribeCrosshairMove((param) => {
      if (state !== current) return;
      updateLegend(param && param.time !== undefined ? param.time : null);
    });
    current.chart.subscribeClick((param) => {
      if (state !== current || !param || param.time === undefined || !current.onTradeClick) return;
      const tradesHere = current.tradesByTime.get(param.time) || [];
      if (tradesHere.length) current.onTradeClick(tradesHere[0].tradeId);
    });
    let viewportTimer = null;
    current.chart.timeScale().subscribeVisibleTimeRangeChange(() => {
      if (state !== current || !current.onViewportChange) return;
      if (viewportTimer) clearTimeout(viewportTimer);
      viewportTimer = setTimeout(() => {
        viewportTimer = null;
        if (state === current && current.onViewportChange) current.onViewportChange(getVisibleRange());
      }, 200);
    });
  }

  function clearOverlays(current) {
    current.overlaySeries.forEach((series) => {
      try { current.chart.removeSeries(series); } catch (error) { /* ignore */ }
    });
    current.overlaySeries = [];
  }

  // Optional indicator series from chartData.panels: panel 0 overlays the price
  // pane, later panels get their own pane. SymbolCustom backtests send none today.
  function renderPanels(current, panels) {
    const LW = root.LightweightCharts;
    clearOverlays(current);
    (Array.isArray(panels) ? panels : []).forEach((panel, panelIndex) => {
      const paneIndex = panelIndex;
      let firstSeries = panelIndex === 0 ? current.candleSeries : null;
      (panel && Array.isArray(panel.series) ? panel.series : []).forEach((series) => {
        const values = (Array.isArray(series.values) ? series.values : [])
          .map((point) => ({ time: toSeconds(point && point.time), value: toFiniteNumber(point && point.value), color: point && point.color }))
          .filter((point) => point.time !== null && point.value !== null)
          .sort((a, b) => a.time - b.time)
          .filter((point, index, list) => index === 0 || list[index - 1].time !== point.time);
        if (!values.length) return;
        const isHistogram = series.type === 'histogram';
        const created = current.chart.addSeries(isHistogram ? LW.HistogramSeries : LW.LineSeries, isHistogram
          ? { color: series.color || '#64748b', priceLineVisible: false, lastValueVisible: false, title: series.title || series.id || '' }
          : {
            color: series.color || '#3b82f6',
            lineWidth: panel.kind === 'price' ? 2 : 1,
            lineStyle: series.dash && series.dash !== 'solid' ? LW.LineStyle.Dashed : LW.LineStyle.Solid,
            priceLineVisible: false,
            lastValueVisible: false,
            title: series.title || series.id || '',
          }, paneIndex);
        created.setData(isHistogram
          ? values.map((point) => (point.color ? point : { time: point.time, value: point.value }))
          : values.map((point) => ({ time: point.time, value: point.value })));
        current.overlaySeries.push(created);
        if (!firstSeries) firstSeries = created;
      });
      if (firstSeries && panelIndex > 0) {
        (panel.referenceLines || []).forEach((value) => {
          const price = toFiniteNumber(value);
          if (price !== null) {
            firstSeries.createPriceLine({ price, color: 'rgba(148,163,184,0.45)', lineWidth: 1, lineStyle: LW.LineStyle.Dotted, axisLabelVisible: true });
          }
        });
      }
    });
  }

  function getVisibleRange() {
    if (!state) return null;
    const range = state.chart.timeScale().getVisibleRange();
    if (!range) return null;
    return { from: toIso(Number(range.from)), to: toIso(Number(range.to)) };
  }

  function setVisibleRange(range) {
    if (!state || !range || !state.times.length) return false;
    let from = toSeconds(range.from);
    let to = toSeconds(range.to);
    if (from === null || to === null) return false;
    if (from > to) { const swap = from; from = to; to = swap; }
    const first = state.times[0];
    const last = state.times[state.times.length - 1];
    from = Math.max(first, Math.min(from, last));
    to = Math.max(first, Math.min(to, last));
    if (from === to) {
      const index = floorBarIndex(state.times, from);
      from = state.times[Math.max(0, index - 12)];
      to = state.times[Math.min(state.times.length - 1, index + 12)];
    }
    try {
      state.chart.timeScale().setVisibleRange({ from, to });
      return true;
    } catch (error) {
      return false;
    }
  }

  function setSelectedTrade(tradeId) {
    if (!state) return;
    state.selectedTradeId = tradeId === undefined || tradeId === null ? null : String(tradeId);
    state.markersApi.setMarkers(buildMarkers(state.items, state.times, state.selectedTradeId));
    state.pathPrimitive.setSelectedTradeId(state.selectedTradeId);
  }

  /**
   * Draw or update the chart.
   * options: { key, candles, trades, panels, visibleRange, selectedTradeId, onTradeClick, onViewportChange }
   * A new key builds a fresh chart and applies visibleRange. The same key keeps the
   * user's current view while data is refreshed (for example after the full raw
   * history finishes loading).
   */
  function render(containerEl, options = {}) {
    if (!containerEl) throw new Error('Chart container not found');
    if (!root.LightweightCharts) throw new Error('Lightweight Charts failed to load');

    const bars = normalizeBars(options.candles);
    if (!bars.length) throw new Error('No candles to draw');
    const key = String(options.key || 'backtest-chart');
    const reuse = Boolean(state && state.key === key && state.containerEl === containerEl
      && state.hostEl && state.hostEl.isConnected);
    const previousRange = reuse ? getVisibleRange() : null;

    if (!reuse) {
      destroy();
      state = createChart(containerEl);
      state.key = key;
      bindEvents(state);
    }
    const current = state;
    current.onTradeClick = typeof options.onTradeClick === 'function' ? options.onTradeClick : null;
    current.onViewportChange = typeof options.onViewportChange === 'function' ? options.onViewportChange : null;

    const signature = [bars.length, bars[0].time, bars[bars.length - 1].time].join('|');
    if (signature !== current.dataSignature) {
      current.precision = inferPrecision(bars);
      current.candleSeries.applyOptions({
        priceFormat: { type: 'price', precision: current.precision, minMove: Math.pow(10, -current.precision) },
      });
      current.candleSeries.setData(bars);
      current.bars = bars;
      current.times = bars.map((bar) => bar.time);
      current.dataSignature = signature;
    }

    current.items = buildTradeGeometry(options.trades, current.times);
    current.tradesByTime = buildIndexByTime(current.items, current.times);
    current.selectedTradeId = options.selectedTradeId === undefined || options.selectedTradeId === null
      ? null
      : String(options.selectedTradeId);
    current.markersApi.setMarkers(buildMarkers(current.items, current.times, current.selectedTradeId));
    current.pathPrimitive.setSegments(buildPathSegments(current.items), current.selectedTradeId);
    renderPanels(current, options.panels);

    const targetRange = reuse ? previousRange : options.visibleRange;
    if (!targetRange || !setVisibleRange(targetRange)) {
      const count = current.times.length;
      current.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, count - 300), to: count + 4 });
    }
    updateLegend(null);
    return current.chart;
  }

  root.BacktestLwChart = {
    render,
    destroy,
    getVisibleRange,
    setVisibleRange,
    setSelectedTrade,
    isReady: () => Boolean(state && state.hostEl && state.hostEl.isConnected),
    _internals: { normalizeBars, floorBarIndex, buildTradeGeometry, buildMarkers, buildPathSegments, toSeconds },
  };
})(typeof window !== 'undefined' ? window : globalThis);
