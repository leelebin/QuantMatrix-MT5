'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const CFTC_CODE = '088691';
const HOLDOUT_FROM = '2025-01-01T00:00:00.000Z';
// The final holdout is defined by availableAt >= 2025-01-01. A 2024-12-31
// snapshot cannot be published before that boundary, so it must not be fetched.
const MAX_REPORT_DATE = '2024-12-24';
const NORMALIZED_FILE = 'cftc-gold-088691-weekly-point-in-time.json';
const MANIFEST_FILE = 'manifest.json';
const RAW_ARCHIVE_FILE = 'cftc-official-weekly-pages.ndjson.gz';
const RESEARCH_ID = 'XAUUSD_CFTC_MM_LONG_CROWDING_UNWIND_V1';
const NEW_YORK_TIME_ZONE = 'America/New_York';
const REPORT_DATE_INDEX_ENDPOINT = 'https://publicreporting.cftc.gov/resource/72hh-3qpy.json';

const MONTHS = Object.freeze({
  January: 1,
  February: 2,
  March: 3,
  April: 4,
  May: 5,
  June: 6,
  July: 7,
  August: 8,
  September: 9,
  October: 10,
  November: 11,
  December: 12,
});

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function assertIsoDate(value, label = 'date') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
    throw new Error(`${label} must be a canonical YYYY-MM-DD string`);
  }
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) {
    throw new Error(`${label} is not a valid calendar date: ${value}`);
  }
  return value;
}

function formatIsoDate(year, month, day) {
  return [
    String(year).padStart(4, '0'),
    String(month).padStart(2, '0'),
    String(day).padStart(2, '0'),
  ].join('-');
}

function parseEnglishDate(monthName, dayText, yearText, label) {
  const month = MONTHS[monthName];
  const day = Number(dayText);
  const year = Number(yearText);
  if (!month || !Number.isInteger(day) || !Number.isInteger(year)) {
    throw new Error(`${label} is malformed`);
  }
  return assertIsoDate(formatIsoDate(year, month, day), label);
}

function decodeHtmlEntities(value) {
  return String(value)
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)));
}

function visibleTextFromHtml(html) {
  return decodeHtmlEntities(
    String(html)
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<script\b[\s\S]*?<\/script\s*>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style\s*>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  ).replace(/\s+/g, ' ').trim();
}

function extractPreformattedLines(html) {
  const blocks = [...String(html).matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi)];
  if (blocks.length !== 1) {
    throw new Error(`CFTC archive page must contain exactly one PRE report block; found ${blocks.length}`);
  }
  const text = decodeHtmlEntities(
    blocks[0][1]
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<[^>]+>/g, ''),
  );
  return text
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function extractUniqueUpdatedDate(html) {
  const text = visibleTextFromHtml(html);
  const updatedTokens = text.match(/\bUpdated\b/gi) || [];
  if (updatedTokens.length !== 1) {
    throw new Error(`CFTC archive page must contain exactly one visible Updated token; found ${updatedTokens.length}`);
  }
  const monthNames = Object.keys(MONTHS).join('|');
  const matches = [...text.matchAll(
    new RegExp(`\\bUpdated\\s+(${monthNames})\\s+(\\d{1,2}),\\s*(\\d{4})\\b`, 'gi'),
  )];
  if (matches.length !== 1) {
    throw new Error(`CFTC archive page must contain exactly one valid Updated date; found ${matches.length}`);
  }
  const canonicalMonthName = Object.keys(MONTHS)
    .find((monthName) => monthName.toLowerCase() === matches[0][1].toLowerCase());
  return parseEnglishDate(canonicalMonthName, matches[0][2], matches[0][3], 'Updated date');
}

function extractUniqueReportDate(lines) {
  const monthNames = Object.keys(MONTHS).join('|');
  const expression = new RegExp(
    `Disaggregated\\s+Commitments\\s+of\\s+Traders[\\s\\S]*?Positions\\s+as\\s+of\\s+(${monthNames})\\s+(\\d{1,2}),\\s*(\\d{4})`,
    'i',
  );
  const reportDates = [];
  for (const line of lines) {
    const match = line.match(expression);
    if (!match) continue;
    const canonicalMonthName = Object.keys(MONTHS)
      .find((monthName) => monthName.toLowerCase() === match[1].toLowerCase());
    reportDates.push(parseEnglishDate(canonicalMonthName, match[2], match[3], 'report date'));
  }
  const unique = [...new Set(reportDates)];
  if (unique.length !== 1) {
    throw new Error(`CFTC archive page must expose one unambiguous report date; found ${unique.length}`);
  }
  return unique[0];
}

function addCalendarDays(dateIso, days) {
  assertIsoDate(dateIso);
  const [year, month, day] = dateIso.split('-').map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + days));
  return formatIsoDate(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
}

function zonedParts(epochMs, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const values = {};
  for (const part of formatter.formatToParts(new Date(epochMs))) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  return values;
}

function localMidnightToUtc(dateIso, timeZone = NEW_YORK_TIME_ZONE) {
  assertIsoDate(dateIso, 'local date');
  const [year, month, day] = dateIso.split('-').map(Number);
  const targetWallClock = Date.UTC(year, month - 1, day, 0, 0, 0);
  let candidate = targetWallClock;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = zonedParts(candidate, timeZone);
    const observedWallClock = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const correction = targetWallClock - observedWallClock;
    candidate += correction;
    if (correction === 0) break;
  }
  const finalParts = zonedParts(candidate, timeZone);
  if (
    finalParts.year !== year
    || finalParts.month !== month
    || finalParts.day !== day
    || finalParts.hour !== 0
    || finalParts.minute !== 0
    || finalParts.second !== 0
  ) {
    throw new Error(`Could not resolve ${dateIso} 00:00 in ${timeZone}`);
  }
  return new Date(candidate).toISOString();
}

function updatedDateToAvailableAt(updatedDate) {
  return localMidnightToUtc(addCalendarDays(updatedDate, 1), NEW_YORK_TIME_ZONE);
}

function parsePositionsLine(line) {
  const match = String(line).match(/^:\s*([\d,\s]+?)\s*:\s*$/);
  if (!match) throw new Error('Gold Positions row is malformed');
  const values = match[1]
    .trim()
    .split(/\s+/)
    .map((value) => {
      if (!/^\d{1,3}(?:,\d{3})*$|^\d+$/.test(value)) {
        throw new Error(`Gold Positions value is malformed: ${value}`);
      }
      return Number(value.replace(/,/g, ''));
    });
  if (values.length !== 11 || values.some((value) => !Number.isSafeInteger(value) || value < 0)) {
    throw new Error(`Gold Positions row must contain exactly 11 non-negative integers; found ${values.length}`);
  }
  return values;
}

function parseGoldShortArchive(html, options = {}) {
  const { expectedReportDate, sourceUrl } = options;
  assertIsoDate(expectedReportDate, 'expected report date');
  if (sourceUrl && !isOfficialArchiveUrl(sourceUrl, expectedReportDate)) {
    throw new Error(`Source URL is not the frozen official CFTC archive URL for ${expectedReportDate}`);
  }

  const lines = extractPreformattedLines(html);
  const reportDate = extractUniqueReportDate(lines);
  if (reportDate !== expectedReportDate) {
    throw new Error(`CFTC archive report-date mismatch: expected ${expectedReportDate}, found ${reportDate}`);
  }

  const updatedDate = extractUniqueUpdatedDate(html);
  if (updatedDate < reportDate) {
    throw new Error(`CFTC archive Updated date ${updatedDate} predates report date ${reportDate}`);
  }

  const goldHeadings = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => /^GOLD\s*-\s*COMMODITY EXCHANGE INC\.(?:\s|$)/i.test(line));
  if (goldHeadings.length !== 1) {
    throw new Error(`CFTC archive page must contain exactly one Gold market block; found ${goldHeadings.length}`);
  }

  const codeLines = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => new RegExp(`\\bCFTC\\s+Code\\s+#${CFTC_CODE}\\b`, 'i').test(line));
  if (codeLines.length !== 1) {
    throw new Error(`CFTC archive page must contain exactly one CFTC Code #${CFTC_CODE}; found ${codeLines.length}`);
  }
  const headingIndex = goldHeadings[0].index;
  const codeIndex = codeLines[0].index;
  if (codeIndex <= headingIndex || codeIndex - headingIndex > 3) {
    throw new Error(`CFTC Code #${CFTC_CODE} is not attached to the unique Gold market block`);
  }

  const openInterestMatch = codeLines[0].line.match(/\bOpen\s+Interest\s+is\s+([\d,]+)\b/i);
  if (!openInterestMatch) throw new Error('Gold Open Interest is missing or malformed');
  const openInterest = Number(openInterestMatch[1].replace(/,/g, ''));
  if (!Number.isSafeInteger(openInterest) || openInterest <= 0) {
    throw new Error(`Gold Open Interest must be a positive integer; found ${openInterestMatch[1]}`);
  }

  const positionsMarker = lines[codeIndex + 1];
  if (!/^:\s*Positions\b/i.test(positionsMarker || '')) {
    throw new Error('Gold Positions marker is missing immediately after the code row');
  }
  const positions = parsePositionsLine(lines[codeIndex + 2]);
  const managedMoneyLong = positions[5];
  const managedMoneyShort = positions[6];
  if (managedMoneyLong > openInterest || managedMoneyShort > openInterest) {
    throw new Error('Gold Managed Money positions exceed Open Interest');
  }

  return {
    reportDate,
    updatedDate,
    availableAt: updatedDateToAvailableAt(updatedDate),
    cftcCode: CFTC_CODE,
    market: 'GOLD - COMMODITY EXCHANGE INC.',
    openInterest,
    managedMoneyLong,
    managedMoneyShort,
    sourceUrl: sourceUrl || null,
    sourceSha256: sha256(Buffer.from(String(html), 'utf8')),
  };
}

function buildArchiveUrl(reportDate) {
  assertIsoDate(reportDate, 'report date');
  const [year, month, day] = reportDate.split('-');
  const shortYear = year.slice(2);
  return `https://www.cftc.gov/files/dea/cotarchives/${year}/futures/other_sf${month}${day}${shortYear}.htm`;
}

function isOfficialArchiveUrl(url, reportDate) {
  try {
    return new URL(url).toString() === buildArchiveUrl(reportDate);
  } catch (_error) {
    return false;
  }
}

function isOfficialArchiveResponseUrl(url, reportDate) {
  try {
    const response = new URL(url);
    const requested = new URL(buildArchiveUrl(reportDate));
    const canonicalRedirectPath = `/sites/default/files${requested.pathname}`;
    return response.protocol === 'https:'
      && response.hostname === 'www.cftc.gov'
      && response.search === ''
      && response.hash === ''
      && (response.pathname === requested.pathname || response.pathname === canonicalRedirectPath);
  } catch (_error) {
    return false;
  }
}

function parseReportDateListJson(text) {
  let parsed;
  try {
    parsed = JSON.parse(String(text).replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`Report-date JSON is invalid: ${error.message}`);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('Report-date JSON must be a non-empty top-level array');
  }

  const seen = new Set();
  const reportDates = parsed.map((value, index) => {
    if (typeof value !== 'string') {
      throw new Error(`Report date at index ${index} must be a string`);
    }
    assertIsoDate(value, `report date at index ${index}`);
    const weekday = new Date(`${value}T00:00:00.000Z`).getUTCDay();
    if (weekday !== 1 && weekday !== 2) {
      throw new Error(`CFTC report date must be an official Monday-or-Tuesday snapshot: ${value}`);
    }
    if (value > MAX_REPORT_DATE) {
      throw new Error(`Report date ${value} is outside the pre-holdout ceiling ${MAX_REPORT_DATE}`);
    }
    if (seen.has(value)) throw new Error(`Duplicate report date: ${value}`);
    seen.add(value);
    return value;
  });
  return reportDates.sort();
}

function buildReportDateIndexUrl(fromDate, toDate) {
  assertIsoDate(fromDate, 'index from date');
  assertIsoDate(toDate, 'index to date');
  if (fromDate > toDate) throw new Error('Index from date must not be after to date');
  if (toDate > MAX_REPORT_DATE) {
    throw new Error(`Index to date ${toDate} is outside the pre-holdout ceiling ${MAX_REPORT_DATE}`);
  }
  const url = new URL(REPORT_DATE_INDEX_ENDPOINT);
  url.searchParams.set('$select', 'report_date_as_yyyy_mm_dd,cftc_contract_market_code');
  url.searchParams.set(
    '$where',
    `cftc_contract_market_code='${CFTC_CODE}' AND report_date_as_yyyy_mm_dd between '${fromDate}T00:00:00.000' and '${toDate}T23:59:59.999'`,
  );
  url.searchParams.set('$order', 'report_date_as_yyyy_mm_dd asc');
  url.searchParams.set('$limit', '5000');
  return url.toString();
}

function normalizeReportDateIndexRows(rows, fromDate, toDate) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('CFTC report-date index returned no rows');
  }
  const dates = rows.map((row, index) => {
    if (String(row?.cftc_contract_market_code || '') !== CFTC_CODE) {
      throw new Error(`CFTC report-date index market mismatch at row ${index}`);
    }
    const timestamp = String(row?.report_date_as_yyyy_mm_dd || '');
    const match = timestamp.match(/^(\d{4}-\d{2}-\d{2})(?:T00:00:00(?:\.000)?)?$/);
    if (!match) throw new Error(`CFTC report-date index timestamp is invalid at row ${index}`);
    if (match[1] < fromDate || match[1] > toDate) {
      throw new Error(`CFTC report-date index row is outside the requested range: ${match[1]}`);
    }
    return match[1];
  });
  return parseReportDateListJson(JSON.stringify(dates));
}

async function fetchReportDateIndex(fromDate, toDate, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') throw new Error('A Fetch-compatible implementation is required');
  const url = buildReportDateIndexUrl(fromDate, toDate);
  const response = await fetchImpl(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(60_000),
    headers: {
      Accept: 'application/json',
      'User-Agent': 'QuantMatrix-CFTC-Point-In-Time-Research/1.0',
    },
  });
  if (!response.ok) throw new Error(`CFTC report-date index request failed: HTTP ${response.status}`);
  const responseUrl = new URL(response.url || url);
  if (responseUrl.protocol !== 'https:' || responseUrl.hostname !== 'publicreporting.cftc.gov') {
    throw new Error('CFTC report-date index redirected outside publicreporting.cftc.gov');
  }
  const rows = await response.json();
  return {
    url,
    reportDates: normalizeReportDateIndexRows(rows, fromDate, toDate),
  };
}

async function fetchOfficialArchive(reportDate, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') throw new Error('A Fetch-compatible implementation is required');
  const url = buildArchiveUrl(reportDate);
  const response = await fetchImpl(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(60_000),
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'User-Agent': 'QuantMatrix-CFTC-Point-In-Time-Research/1.0',
    },
  });
  if (!response.ok) throw new Error(`CFTC archive request failed for ${reportDate}: HTTP ${response.status}`);
  if (!isOfficialArchiveResponseUrl(response.url || url, reportDate)) {
    throw new Error(`CFTC archive request redirected outside the frozen official URL for ${reportDate}`);
  }
  const contentType = response.headers.get('content-type') || '';
  if (!/^text\/html\b/i.test(contentType)) {
    throw new Error(`CFTC archive response is not HTML for ${reportDate}: ${contentType || 'missing content-type'}`);
  }
  const html = await response.text();
  if (Buffer.byteLength(html, 'utf8') > 16 * 1024 * 1024) {
    throw new Error(`CFTC archive response exceeds 16 MiB for ${reportDate}`);
  }
  return { url, html };
}

async function fetchWithRetry(reportDate, fetchImpl = globalThis.fetch) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await fetchOfficialArchive(reportDate, fetchImpl);
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 250));
      }
    }
  }
  throw new Error(`CFTC archive failed closed after 3 attempts for ${reportDate}: ${lastError.message}`);
}

async function mapWithConcurrency(values, concurrency, worker) {
  const results = new Array(values.length);
  let nextIndex = 0;
  async function run() {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(values[index], index);
    }
  }
  await Promise.all(Array.from(
    { length: Math.min(concurrency, values.length) },
    () => run(),
  ));
  return results;
}

function writeSnapshotOnce(outputDir, snapshot) {
  const absoluteOutputDir = path.resolve(outputDir);
  if (fs.existsSync(absoluteOutputDir)) {
    throw new Error(`Write-once output directory already exists: ${absoluteOutputDir}`);
  }

  const rows = [...snapshot.rows].sort((left, right) => left.reportDate.localeCompare(right.reportDate));
  if (rows.some((row) => row.reportDate > MAX_REPORT_DATE)) {
    throw new Error(`Snapshot contains a report date after the pre-holdout ceiling ${MAX_REPORT_DATE}`);
  }
  if (rows.some((row) => !Number.isFinite(Date.parse(row.availableAt))
    || Date.parse(row.availableAt) >= Date.parse(HOLDOUT_FROM))) {
    throw new Error(`Snapshot contains a row available in or after the final holdout ${HOLDOUT_FROM}`);
  }
  const normalizedPayload = Buffer.from(`${JSON.stringify(rows, null, 2)}\n`, 'utf8');
  const sourcePages = [...snapshot.sourcePages]
    .sort((left, right) => left.reportDate.localeCompare(right.reportDate));
  const rawPages = [...(snapshot.rawPages || [])]
    .sort((left, right) => left.reportDate.localeCompare(right.reportDate));
  if (rawPages.length !== rows.length
    || rawPages.some((page, index) => page.reportDate !== rows[index].reportDate
      || sha256(Buffer.from(page.html, 'utf8')) !== rows[index].sourceSha256)) {
    throw new Error('Raw CFTC page archive must exactly reproduce every normalized source row');
  }
  const rawNdjson = Buffer.from(
    `${rawPages.map((page) => JSON.stringify(page)).join('\n')}\n`,
    'utf8',
  );
  const rawArchivePayload = zlib.gzipSync(rawNdjson, { level: 9 });
  const exclusions = [...(snapshot.exclusions || [])]
    .sort((left, right) => left.reportDate.localeCompare(right.reportDate));
  const manifest = {
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    sealed: true,
    readOnly: true,
    complete: exclusions.length === 0,
    holdoutPolicy: `No report date after ${MAX_REPORT_DATE} and no availableAt at/after ${HOLDOUT_FROM} is accepted.`,
    pointInTimeContract: {
      source: 'CFTC official static Disaggregated Futures Only short-format weekly archive only',
      code: CFTC_CODE,
      updatedDate: 'The rendered page must contain exactly one valid visible Updated date.',
      availableAt: `00:00 ${NEW_YORK_TIME_ZONE} on the calendar day after the page Updated date, converted to UTC.`,
      prohibitedMetadata: ['HTTP Last-Modified', 'PRE created_at', 'current/revised bulk API values'],
    },
    input: {
      name: snapshot.inputName,
      reportDateIndexUrl: snapshot.indexUrl || null,
      reportDateIndexUse: snapshot.indexUrl
        ? 'Date enumeration only; no position value from the current/revised dataset enters the snapshot.'
        : 'Explicit caller-supplied report-date list.',
      bytesSha256: snapshot.inputSha256,
      canonicalReportDatesSha256: sha256(Buffer.from(`${snapshot.reportDates.join('\n')}\n`, 'utf8')),
      count: snapshot.reportDates.length,
      first: snapshot.reportDates[0],
      last: snapshot.reportDates.at(-1),
    },
    normalized: {
      name: NORMALIZED_FILE,
      count: rows.length,
      firstReportDate: rows[0].reportDate,
      lastReportDate: rows.at(-1).reportDate,
      sha256: sha256(normalizedPayload),
      bytes: normalizedPayload.length,
    },
    rawArchive: {
      name: RAW_ARCHIVE_FILE,
      format: 'gzip-compressed NDJSON containing exact official HTML response bodies',
      count: rawPages.length,
      sha256: sha256(rawArchivePayload),
      uncompressedSha256: sha256(rawNdjson),
      bytes: rawArchivePayload.length,
    },
    exclusions,
    sourcePages,
  };
  const manifestPayload = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  fs.mkdirSync(path.dirname(absoluteOutputDir), { recursive: true });
  fs.mkdirSync(absoluteOutputDir);
  fs.writeFileSync(path.join(absoluteOutputDir, NORMALIZED_FILE), normalizedPayload, { flag: 'wx' });
  fs.writeFileSync(path.join(absoluteOutputDir, RAW_ARCHIVE_FILE), rawArchivePayload, { flag: 'wx' });
  fs.writeFileSync(path.join(absoluteOutputDir, MANIFEST_FILE), manifestPayload, { flag: 'wx' });

  return {
    outputDir: absoluteOutputDir,
    normalizedPath: path.join(absoluteOutputDir, NORMALIZED_FILE),
    manifestPath: path.join(absoluteOutputDir, MANIFEST_FILE),
    normalizedSha256: manifest.normalized.sha256,
    manifestSha256: sha256(manifestPayload),
    count: rows.length,
    excludedCount: exclusions.length,
    complete: exclusions.length === 0,
  };
}

function parseCliArgs(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!['--report-dates', '--from', '--to', '--output-dir'].includes(argument)) {
      throw new Error(`Unknown argument: ${argument}`);
    }
    if (values[argument] != null || argv[index + 1] == null) {
      throw new Error(`Argument ${argument} must appear exactly once with a value`);
    }
    values[argument] = argv[index + 1];
    index += 1;
  }
  const hasFile = Boolean(values['--report-dates']);
  const hasRange = Boolean(values['--from'] || values['--to']);
  if (!values['--output-dir']
    || hasFile === hasRange
    || (hasRange && (!values['--from'] || !values['--to']))) {
    throw new Error('Usage: node fetch-xauusd-cftc-mm-long-crowding-unwind-v1-data.js (--report-dates <dates.json> | --from <YYYY-MM-DD> --to <YYYY-MM-DD>) --output-dir <new-directory>');
  }
  return {
    reportDatesPath: hasFile ? path.resolve(values['--report-dates']) : null,
    fromDate: hasRange ? assertIsoDate(values['--from'], 'from date') : null,
    toDate: hasRange ? assertIsoDate(values['--to'], 'to date') : null,
    outputDir: path.resolve(values['--output-dir']),
  };
}

async function main(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  if (fs.existsSync(args.outputDir)) {
    throw new Error(`Write-once output directory already exists: ${args.outputDir}`);
  }
  let input;
  let inputName;
  let reportDates;
  let indexUrl = null;
  if (args.reportDatesPath) {
    input = fs.readFileSync(args.reportDatesPath);
    inputName = path.basename(args.reportDatesPath);
    reportDates = parseReportDateListJson(input.toString('utf8'));
  } else {
    const index = await fetchReportDateIndex(args.fromDate, args.toDate);
    reportDates = index.reportDates;
    indexUrl = index.url;
    input = Buffer.from(`${JSON.stringify(reportDates, null, 2)}\n`, 'utf8');
    inputName = `cftc-72hh-3qpy-report-dates-${args.fromDate}-${args.toDate}.json`;
  }
  const fetched = await mapWithConcurrency(reportDates, 6, async (reportDate) => {
    const url = buildArchiveUrl(reportDate);
    try {
      const source = await fetchWithRetry(reportDate);
      const row = parseGoldShortArchive(source.html, {
        expectedReportDate: reportDate,
        sourceUrl: source.url,
      });
      return {
        ok: true,
        row,
        rawPage: {
          reportDate,
          fetchedAt: new Date().toISOString(),
          url: source.url,
          html: source.html,
        },
        sourcePage: {
          reportDate,
          updatedDate: row.updatedDate,
          url: source.url,
          bytes: Buffer.byteLength(source.html, 'utf8'),
          sha256: row.sourceSha256,
        },
      };
    } catch (error) {
      return {
        ok: false,
        exclusion: {
          reportDate,
          url,
          reason: error.message,
        },
      };
    }
  });
  const successful = fetched.filter((item) => item.ok);
  const exclusions = fetched.filter((item) => !item.ok).map((item) => item.exclusion);
  if (successful.length === 0) {
    throw new Error('Every requested CFTC archive row failed validation; no snapshot was written');
  }

  const result = writeSnapshotOnce(args.outputDir, {
    rows: successful.map((item) => item.row),
    sourcePages: successful.map((item) => item.sourcePage),
    rawPages: successful.map((item) => item.rawPage),
    exclusions,
    inputName,
    inputSha256: sha256(input),
    reportDates,
    indexUrl,
  });
  console.log(JSON.stringify({
    status: result.complete ? 'sealed_complete' : 'sealed_with_exclusions',
    ...result,
    exclusions,
  }, null, 2));
  if (!result.complete) process.exitCode = 2;
  return result;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  CFTC_CODE,
  HOLDOUT_FROM,
  MANIFEST_FILE,
  MAX_REPORT_DATE,
  NORMALIZED_FILE,
  RAW_ARCHIVE_FILE,
  addCalendarDays,
  buildArchiveUrl,
  buildReportDateIndexUrl,
  extractUniqueUpdatedDate,
  isOfficialArchiveUrl,
  isOfficialArchiveResponseUrl,
  localMidnightToUtc,
  main,
  fetchReportDateIndex,
  normalizeReportDateIndexRows,
  parseGoldShortArchive,
  parseReportDateListJson,
  sha256,
  updatedDateToAvailableAt,
  writeSnapshotOnce,
};
