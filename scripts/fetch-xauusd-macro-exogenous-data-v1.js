const crypto = require('crypto');
const childProcess = require('child_process');
const fs = require('fs');
const path = require('path');

const START_YEAR = 2018;
const END_YEAR = 2026;
const START_DATE = '2018-01-01';
const END_DATE = '2026-07-18';
const OUTPUT_DIR = path.resolve(__dirname, '..', 'reports', '_xauusd-macro-exogenous-data-v1-iteration2');
const MANIFEST_PATH = path.join(OUTPUT_DIR, 'manifest.json');
const DOLLAR_URL = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=DTWEXBGS&cosd=${START_DATE}&coed=${END_DATE}`;

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function parseCsvLine(line) {
  const result = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      result.push(value);
      value = '';
    } else {
      value += char;
    }
  }
  result.push(value);
  return result;
}

function parseCsv(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) return [];
  const headers = parseCsvLine(lines[0]).map((item) => item.trim());
  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    return headers.reduce((row, header, index) => {
      row[header] = values[index] == null ? '' : values[index].trim();
      return row;
    }, {});
  });
}

function request(url) {
  return childProcess.execFileSync('curl.exe', [
    '-L',
    '--fail',
    '--silent',
    '--show-error',
    '--max-time',
    '60',
    url,
  ], { encoding: null, maxBuffer: 10 * 1024 * 1024 });
}

async function fetchWithRetry(url) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return request(url);
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 500));
    }
  }
  throw lastError;
}

function normalizeDollar(text) {
  return parseCsv(text)
    .map((row) => ({
      date: row.observation_date,
      value: row.DTWEXBGS == null || row.DTWEXBGS === '' ? null : Number(row.DTWEXBGS),
    }))
    .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && Number.isFinite(row.value))
    .sort((left, right) => left.date.localeCompare(right.date));
}

function normalizeTreasury(text) {
  return parseCsv(text)
    .map((row) => {
      const match = String(row.Date || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      const parsed = match
        ? new Date(Date.UTC(Number(match[3]), Number(match[1]) - 1, Number(match[2])))
        : new Date(Number.NaN);
      const value = Number(row['10 YR']);
      return { date: Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null, value };
    })
    .filter((row) => row.date && Number.isFinite(row.value));
}

function stableRowsHash(rows) {
  return sha256(rows.map((row) => `${row.date}|${row.value}\n`).join(''));
}

function verifyExisting(manifest) {
  if (!manifest || manifest.sealed !== true || manifest.readOnly !== true) return false;
  for (const file of manifest.files || []) {
    const filePath = path.join(OUTPUT_DIR, file.name);
    if (!fs.existsSync(filePath) || sha256(fs.readFileSync(filePath)) !== file.sha256) return false;
  }
  return true;
}

async function main() {
  if (fs.existsSync(MANIFEST_PATH)) {
    const existing = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    if (!verifyExisting(existing)) throw new Error('Existing sealed macro snapshot failed hash verification');
    console.log(JSON.stringify({ status: 'already_sealed', manifestPath: MANIFEST_PATH, series: existing.series }, null, 2));
    return;
  }

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const files = [];
  const dollarRawName = 'fred-dtwexbgs-2018-2026.csv';
  const dollarRawPath = path.join(OUTPUT_DIR, dollarRawName);
  const dollarRaw = fs.existsSync(dollarRawPath) ? fs.readFileSync(dollarRawPath) : await fetchWithRetry(DOLLAR_URL);
  if (!fs.existsSync(dollarRawPath)) fs.writeFileSync(dollarRawPath, dollarRaw);
  files.push({ name: dollarRawName, sha256: sha256(dollarRaw), bytes: dollarRaw.length, url: DOLLAR_URL });

  const treasuryRows = [];
  for (let year = START_YEAR; year <= END_YEAR; year += 1) {
    const url = `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${year}/all?type=daily_treasury_real_yield_curve&field_tdr_date_value=${year}&page&_format=csv`;
    const name = `treasury-real-yield-${year}.csv`;
    const rawPath = path.join(OUTPUT_DIR, name);
    const raw = fs.existsSync(rawPath) ? fs.readFileSync(rawPath) : await fetchWithRetry(url);
    if (!fs.existsSync(rawPath)) fs.writeFileSync(rawPath, raw);
    files.push({ name, sha256: sha256(raw), bytes: raw.length, url });
    treasuryRows.push(...normalizeTreasury(raw.toString('utf8')));
  }

  const dollarRows = normalizeDollar(dollarRaw.toString('utf8'));
  const uniqueTreasury = [...new Map(treasuryRows.map((row) => [row.date, row])).values()]
    .sort((left, right) => left.date.localeCompare(right.date));
  if (dollarRows.length < 1500 || uniqueTreasury.length < 1500) {
    throw new Error(`Official macro series coverage is insufficient: dollar=${dollarRows.length}, realYield=${uniqueTreasury.length}`);
  }

  const normalized = [
    { name: 'broad-dollar-daily.json', rows: dollarRows },
    { name: 'treasury-real-yield-10y-daily.json', rows: uniqueTreasury },
  ];
  for (const item of normalized) {
    const payload = Buffer.from(`${JSON.stringify(item.rows, null, 2)}\n`, 'utf8');
    fs.writeFileSync(path.join(OUTPUT_DIR, item.name), payload);
    files.push({ name: item.name, sha256: sha256(payload), bytes: payload.length, normalizedRowsSha256: stableRowsHash(item.rows) });
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    readOnly: true,
    sealed: true,
    researchId: 'xauusd-macro-shock-pullback-v1-20260721',
    range: { from: START_DATE, to: END_DATE },
    pointInTimeRules: {
      broadDollar: 'observation usable at 22:00 UTC on the next Monday-Friday date',
      realYield: 'observation usable at 00:00 UTC on the next calendar date',
    },
    series: {
      broadDollar: { id: 'DTWEXBGS', count: dollarRows.length, first: dollarRows[0], last: dollarRows.at(-1), rowsSha256: stableRowsHash(dollarRows) },
      realYield10y: { id: 'TREASURY_REAL_YIELD_10Y', count: uniqueTreasury.length, first: uniqueTreasury[0], last: uniqueTreasury.at(-1), rowsSha256: stableRowsHash(uniqueTreasury) },
    },
    files,
  };
  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
  console.log(JSON.stringify({ status: 'sealed', manifestPath: MANIFEST_PATH, series: manifest.series }, null, 2));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  normalizeDollar,
  normalizeTreasury,
  parseCsv,
  parseCsvLine,
  stableRowsHash,
};
