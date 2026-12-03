'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const fetcher = require('../scripts/fetch-xauusd-cftc-mm-long-crowding-unwind-v1-data');

function archiveHtml(options = {}) {
  const {
    reportDateText = 'December 31, 2024',
    updatedText = 'Updated January 06, 2025',
    codeLine = 'CFTC Code #088691 Open Interest is 458,584 :',
    positions = '9,983 83,344 31,829 229,764 18,587 182,128 15,959 47,970 100,779 19,669 19,951',
    extraPre = '',
    extraFooter = '',
  } = options;
  return [
    '<!doctype html>',
    '<html><head><title>CFTC archive</title></head><body>',
    '<pre>',
    `Disaggregated Commitments of Traders-All Futures Combined Positions as of ${reportDateText}`,
    'GOLD - COMMODITY EXCHANGE INC. (CONTRACTS OF 100 TROY OUNCES) :',
    codeLine,
    ': Positions :',
    `: ${positions} :`,
    extraPre,
    '</pre>',
    `<footer>${updatedText}</footer>`,
    extraFooter,
    '</body></html>',
  ].join('\n');
}

describe('XAUUSD CFTC Managed Money point-in-time fetcher', () => {
  test('parses the unique Gold 088691 short-format block and conservative availability time', () => {
    const reportDate = '2024-12-31';
    const sourceUrl = fetcher.buildArchiveUrl(reportDate);
    const row = fetcher.parseGoldShortArchive(archiveHtml(), {
      expectedReportDate: reportDate,
      sourceUrl,
    });

    expect(row).toMatchObject({
      reportDate,
      updatedDate: '2025-01-06',
      availableAt: '2025-01-07T05:00:00.000Z',
      cftcCode: '088691',
      market: 'GOLD - COMMODITY EXCHANGE INC.',
      openInterest: 458584,
      managedMoneyLong: 182128,
      managedMoneyShort: 15959,
      sourceUrl,
    });
    expect(row.sourceSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  test('converts the day after a summer Updated date using New York DST', () => {
    expect(fetcher.updatedDateToAvailableAt('2024-07-12')).toBe('2024-07-13T04:00:00.000Z');
    expect(fetcher.localMidnightToUtc('2024-01-07')).toBe('2024-01-07T05:00:00.000Z');
  });

  test.each([
    ['missing Updated date', archiveHtml({ updatedText: 'Published January 06, 2025' })],
    ['duplicated Updated token', archiveHtml({ extraFooter: '<p>Updated January 06, 2025</p>' })],
    ['invalid Updated date', archiveHtml({ updatedText: 'Updated February 31, 2025' })],
  ])('fails closed on %s', (_label, html) => {
    expect(() => fetcher.parseGoldShortArchive(html, {
      expectedReportDate: '2024-12-31',
      sourceUrl: fetcher.buildArchiveUrl('2024-12-31'),
    })).toThrow();
  });

  test('fails closed on duplicate Gold code blocks', () => {
    const duplicate = [
      'GOLD - COMMODITY EXCHANGE INC. (CONTRACTS OF 100 TROY OUNCES) :',
      'CFTC Code #088691 Open Interest is 100,000 :',
      ': Positions :',
      ': 1 2 3 4 5 6 7 8 9 10 11 :',
    ].join('\n');
    expect(() => fetcher.parseGoldShortArchive(archiveHtml({ extraPre: duplicate }), {
      expectedReportDate: '2024-12-31',
      sourceUrl: fetcher.buildArchiveUrl('2024-12-31'),
    })).toThrow(/exactly one Gold market block/);
  });

  test('fails closed on report mismatch, malformed position width, or unofficial source URL', () => {
    expect(() => fetcher.parseGoldShortArchive(archiveHtml(), {
      expectedReportDate: '2024-12-24',
      sourceUrl: fetcher.buildArchiveUrl('2024-12-24'),
    })).toThrow(/report-date mismatch/);
    expect(() => fetcher.parseGoldShortArchive(archiveHtml({ positions: '1 2 3 4 5 6 7 8 9 10' }), {
      expectedReportDate: '2024-12-31',
      sourceUrl: fetcher.buildArchiveUrl('2024-12-31'),
    })).toThrow(/exactly 11/);
    expect(() => fetcher.parseGoldShortArchive(archiveHtml(), {
      expectedReportDate: '2024-12-31',
      sourceUrl: 'https://example.com/other_sf123124.htm',
    })).toThrow(/not the frozen official CFTC archive URL/);
  });

  test('builds only the frozen official short-format archive URL', () => {
    const url = fetcher.buildArchiveUrl('2024-12-31');
    expect(url).toBe('https://www.cftc.gov/files/dea/cotarchives/2024/futures/other_sf123124.htm');
    expect(fetcher.isOfficialArchiveUrl(url, '2024-12-31')).toBe(true);
    expect(fetcher.isOfficialArchiveUrl(`${url}?cache=1`, '2024-12-31')).toBe(false);
    expect(fetcher.isOfficialArchiveResponseUrl(
      'https://www.cftc.gov/sites/default/files/files/dea/cotarchives/2024/futures/other_sf123124.htm',
      '2024-12-31',
    )).toBe(true);
    expect(fetcher.isOfficialArchiveResponseUrl(
      'https://example.com/sites/default/files/files/dea/cotarchives/2024/futures/other_sf123124.htm',
      '2024-12-31',
    )).toBe(false);
  });

  test('uses the official current dataset only to enumerate report dates', async () => {
    const from = '2018-12-18';
    const to = '2019-01-08';
    const url = fetcher.buildReportDateIndexUrl(from, to);
    expect(url).toContain('publicreporting.cftc.gov/resource/72hh-3qpy.json');
    const fakeFetch = jest.fn(async () => ({
      ok: true,
      url,
      json: async () => [
        {
          report_date_as_yyyy_mm_dd: '2018-12-18T00:00:00.000',
          cftc_contract_market_code: '088691',
        },
        {
          report_date_as_yyyy_mm_dd: '2018-12-24T00:00:00.000',
          cftc_contract_market_code: '088691',
        },
        {
          report_date_as_yyyy_mm_dd: '2018-12-31T00:00:00.000',
          cftc_contract_market_code: '088691',
        },
        {
          report_date_as_yyyy_mm_dd: '2019-01-08T00:00:00.000',
          cftc_contract_market_code: '088691',
        },
      ],
    }));
    const result = await fetcher.fetchReportDateIndex(from, to, fakeFetch);
    expect(result.reportDates).toEqual([
      '2018-12-18',
      '2018-12-24',
      '2018-12-31',
      '2019-01-08',
    ]);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
  });

  test('accepts official Monday-or-Tuesday snapshots, sorts them, and rejects duplicates and holdout dates', () => {
    expect(fetcher.parseReportDateListJson(JSON.stringify([
      '2024-12-17',
      '2024-12-24',
      '2018-12-31',
      '2018-12-24',
    ]))).toEqual([
      '2018-12-24',
      '2018-12-31',
      '2024-12-17',
      '2024-12-24',
    ]);
    expect(() => fetcher.parseReportDateListJson('["2024-12-24","2024-12-24"]'))
      .toThrow(/Duplicate report date/);
    expect(() => fetcher.parseReportDateListJson('["2024-12-31"]'))
      .toThrow(/pre-holdout ceiling/);
    expect(() => fetcher.parseReportDateListJson('["2024-12-29"]'))
      .toThrow(/Monday-or-Tuesday/);
    expect(() => fetcher.parseReportDateListJson('{"reportDates":["2024-12-31"]}'))
      .toThrow(/top-level array/);
  });

  test('writes a sealed snapshot once and refuses to overwrite its directory', () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-cftc-fetcher-'));
    const outputDir = path.join(tempRoot, 'sealed-output');
    const reportDate = '2024-12-24';
    const sourceUrl = fetcher.buildArchiveUrl(reportDate);
    const html = archiveHtml({
      reportDateText: 'December 24, 2024',
      updatedText: 'Updated December 30, 2024',
    });
    const row = fetcher.parseGoldShortArchive(html, {
      expectedReportDate: reportDate,
      sourceUrl,
    });
    try {
      const result = fetcher.writeSnapshotOnce(outputDir, {
        rows: [row],
        sourcePages: [{
          reportDate,
          updatedDate: row.updatedDate,
          url: sourceUrl,
          bytes: Buffer.byteLength(html),
          sha256: row.sourceSha256,
        }],
        rawPages: [{
          reportDate,
          fetchedAt: '2026-07-23T00:00:00.000Z',
          url: sourceUrl,
          html,
        }],
        inputName: 'dates.json',
        inputSha256: fetcher.sha256(Buffer.from(`["${reportDate}"]`)),
        reportDates: [reportDate],
        exclusions: [{
          reportDate: '2009-10-06',
          url: fetcher.buildArchiveUrl('2009-10-06'),
          reason: 'Updated date predates report date',
        }],
      });
      expect(fs.existsSync(result.normalizedPath)).toBe(true);
      expect(fs.existsSync(result.manifestPath)).toBe(true);
      const manifest = JSON.parse(fs.readFileSync(result.manifestPath, 'utf8'));
      expect(manifest).toMatchObject({
        researchId: 'XAUUSD_CFTC_MM_LONG_CROWDING_UNWIND_V1',
        sealed: true,
        readOnly: true,
        complete: false,
        normalized: {
          count: 1,
          sha256: result.normalizedSha256,
        },
      });
      expect(manifest.pointInTimeContract.prohibitedMetadata).toContain('HTTP Last-Modified');
      expect(manifest.exclusions).toHaveLength(1);
      const rawArchive = fs.readFileSync(path.join(outputDir, fetcher.RAW_ARCHIVE_FILE));
      expect(fetcher.sha256(rawArchive)).toBe(manifest.rawArchive.sha256);
      expect(zlib.gunzipSync(rawArchive).toString('utf8')).toContain('"html":"<!doctype html>');
      expect(() => fetcher.writeSnapshotOnce(outputDir, {
        rows: [row],
        sourcePages: [],
        inputName: 'dates.json',
        inputSha256: 'unused',
        reportDates: [reportDate],
      })).toThrow(/already exists/);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  test('refuses a normalized row whose availableAt enters the final holdout', () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-cftc-holdout-'));
    const outputDir = path.join(tempRoot, 'must-not-exist');
    const reportDate = '2024-12-24';
    const sourceUrl = fetcher.buildArchiveUrl(reportDate);
    const html = archiveHtml({
      reportDateText: 'December 24, 2024',
      updatedText: 'Updated January 02, 2025',
    });
    const row = fetcher.parseGoldShortArchive(html, {
      expectedReportDate: reportDate,
      sourceUrl,
    });
    try {
      expect(() => fetcher.writeSnapshotOnce(outputDir, {
        rows: [row],
        sourcePages: [],
        rawPages: [],
        exclusions: [],
        inputName: 'dates.json',
        inputSha256: 'unused',
        reportDates: [reportDate],
      })).toThrow(/available in or after the final holdout/);
      expect(fs.existsSync(outputDir)).toBe(false);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
