const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(process.cwd(), '.env') });
const jwt = require('jsonwebtoken');

const API = 'http://localhost:5000/api';
const USER_ID = '5skddyYWoTNypHCD';
const START = new Date(process.env.NAS100_FETCH_START || '2024-01-01T00:00:00.000Z');
const END = new Date(process.env.NAS100_FETCH_END || '2026-06-24T00:00:00.000Z');
const CHUNK_DAYS = Math.max(1, Number(process.env.NAS100_FETCH_CHUNK_DAYS) || 180);
const TIMEFRAMES = String(process.env.NAS100_FETCH_TIMEFRAMES || '5m,15m,1h')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
const OUT_DIR = path.resolve(process.cwd(), 'reports', '_nas100-candle-cache');

function dateOnly(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

function normalizeCandle(candle) {
  return {
    time: new Date(candle.time).toISOString(),
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: Number(candle.volume || 0),
  };
}

async function requestJson(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok || data.success === false) {
    throw new Error(`${response.status} ${data.message || response.statusText}`);
  }
  return data;
}

async function fetchTimeframe(timeframe, headers) {
  const candles = new Map();
  const outputPath = path.join(OUT_DIR, `nas100-${timeframe}-2022-2026.json`);
  if (fs.existsSync(outputPath)) {
    for (const candle of JSON.parse(fs.readFileSync(outputPath, 'utf8'))) {
      const normalized = normalizeCandle(candle);
      candles.set(normalized.time, normalized);
    }
  }
  console.log(`[Fetch NAS100] ${timeframe} existing=${candles.size}`);
  let cursor = new Date(START);
  let chunkIndex = 0;
  while (cursor < END) {
    const chunkEnd = new Date(Math.min(addDays(cursor, CHUNK_DAYS).getTime(), END.getTime()));
    chunkIndex += 1;
    const startDate = dateOnly(cursor);
    const endDate = dateOnly(new Date(chunkEnd.getTime() - 86400000));
    process.stdout.write(`[Fetch NAS100] ${timeframe} chunk ${chunkIndex} ${startDate}..${endDate} `);
    let backtestId = null;
    try {
      const payload = await requestJson(`${API}/backtest/run`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          symbol: 'NAS100',
          strategyType: 'MeanReversion',
          timeframe,
          startDate,
          endDate,
          initialBalance: 10000,
        }),
      });
      backtestId = payload.data && payload.data.backtestId;
      const rows = payload.data && payload.data.chartData && payload.data.chartData.candles;
      for (const candle of Array.isArray(rows) ? rows : []) {
        const normalized = normalizeCandle(candle);
        candles.set(normalized.time, normalized);
      }
      console.log(`received=${Array.isArray(rows) ? rows.length : 0} merged=${candles.size}`);
    } catch (error) {
      if (/Insufficient historical data/i.test(error.message)) console.log('no data');
      else throw error;
    } finally {
      if (backtestId) {
        try {
          await requestJson(`${API}/backtest/results/${backtestId}`, { method: 'DELETE', headers });
        } catch (error) {
          console.warn(`[Fetch NAS100] cleanup warning ${backtestId}: ${error.message}`);
        }
      }
    }
    cursor = chunkEnd;
  }

  const sorted = [...candles.values()].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(sorted));
  console.log(`[Fetch NAS100] wrote ${sorted.length} ${timeframe} candles to ${outputPath}`);
  return { timeframe, outputPath, count: sorted.length, first: sorted[0]?.time, last: sorted.at(-1)?.time };
}

(async () => {
  const token = jwt.sign({ id: USER_ID }, process.env.JWT_SECRET, { expiresIn: '2h' });
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const results = [];
  for (const timeframe of TIMEFRAMES) {
    results.push(await fetchTimeframe(timeframe, headers));
  }
  console.log(JSON.stringify(results, null, 2));
})().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});