const qualityService = require('../src/services/backtestDataQualityService');

function candle(time, close = 100) {
  return { time, open: close, high: close + 1, low: close - 1, close, volume: 10 };
}

function weekdayCandles(start, weeks, timeframeMinutes = 60) {
  const rows = [];
  const step = timeframeMinutes * 60 * 1000;
  const startMs = new Date(start).getTime();
  const endMs = startMs + (weeks * 7 * 24 * 60 * 60 * 1000);
  for (let time = startMs; time < endMs; time += step) {
    const day = new Date(time).getUTCDay();
    if (day === 0 || day === 6) continue;
    rows.push(candle(new Date(time).toISOString(), 100 + (rows.length / 1000)));
  }
  return rows;
}

function sessionCandles(start, weeks, { earlyCloseDay = null } = {}) {
  const rows = weekdayCandles(start, weeks);
  return rows.filter((row) => {
    const date = new Date(row.time);
    if (date.getUTCHours() === 0) return false;
    if (earlyCloseDay && row.time.slice(0, 10) === earlyCloseDay && date.getUTCHours() >= 20) return false;
    return true;
  });
}

function shiftedSessionCandles(start, weeks, shiftDate) {
  return weekdayCandles(start, weeks).filter((row) => {
    const date = new Date(row.time);
    const closedHour = row.time.slice(0, 10) < shiftDate ? 22 : 23;
    return date.getUTCHours() !== closedHour;
  });
}

describe('backtestDataQualityService', () => {
  test('classifies repeated weekend closures as expected after eight feed weeks', () => {
    const candles = weekdayCandles('2026-01-04T00:00:00.000Z', 8);
    const report = qualityService.inspectCandles({ candles, timeframe: '1h' });

    expect(report.calendar.verified).toBe(true);
    expect(report.status).toBe('valid');
    expect(report.abnormalGaps).toEqual([]);
    expect(report.expectedClosureGaps.length).toBeGreaterThan(0);
  });

  test('blocks a gap inside a verified feed-open bucket', () => {
    const candles = weekdayCandles('2026-01-04T00:00:00.000Z', 8);
    const missingTime = '2026-02-10T10:00:00.000Z';
    const report = qualityService.inspectCandles({
      candles: candles.filter((item) => item.time !== missingTime),
      symbol: 'US30',
      timeframe: '1h',
    });

    expect(report.valid).toBe(false);
    expect(report.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'abnormal_internal_gap' }),
    ]));
  });

  test('does not let the clipped final week turn recurring closure buckets into errors', () => {
    const candles = sessionCandles('2026-01-04T00:00:00.000Z', 10);
    const report = qualityService.inspectCandles({ candles, timeframe: '1h' });

    expect(report.calendar.verified).toBe(true);
    expect(report.calendar.boundaryWeeksExcluded).toBe(2);
    expect(report.valid).toBe(true);
    expect(report.abnormalGaps).toEqual([]);
    expect(report.expectedClosureGaps.length).toBeGreaterThan(0);
  });

  test('treats one observation in an eight-week recurring closure bucket as a discrete exception', () => {
    const candles = sessionCandles('2026-01-04T00:00:00.000Z', 10);
    candles.push(candle('2026-02-13T00:00:00.000Z'));
    candles.sort((left, right) => new Date(left.time) - new Date(right.time));

    const calendar = qualityService.inferFeedCalendar(candles, '1h');

    expect(calendar.sampleWeekCount).toBe(8);
    expect(calendar.buckets['5:0']).toEqual(expect.objectContaining({
      observedWeeks: 1,
      state: 'expected_closed',
    }));
  });

  test('allows a one-off shortened session only as non-promotion diagnostic data', () => {
    const candles = sessionCandles('2026-01-04T00:00:00.000Z', 10, { earlyCloseDay: '2026-02-13' });
    const report = qualityService.inspectCandles({ candles, timeframe: '1h' });

    expect(report.valid).toBe(true);
    expect(report.status).toBe('calendar_unverified');
    expect(report.promotionEligible).toBe(false);
    expect(report.calendarExceptionGaps.length).toBeGreaterThan(0);
    expect(report.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'calendar_exception_gap' }),
    ]));
  });

  test('allows a repeated pre-DST session closure outside the latest calendar window', () => {
    const candles = shiftedSessionCandles('2026-01-04T00:00:00.000Z', 14, '2026-01-25');
    const report = qualityService.inspectCandles({ candles, timeframe: '1h' });

    expect(report.valid).toBe(true);
    expect(report.status).toBe('calendar_unverified');
    expect(report.promotionEligible).toBe(false);
    expect(report.abnormalGaps).toEqual([]);
    expect(report.scheduleRegimeGaps.length).toBeGreaterThan(0);
    expect(report.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'feed_schedule_regime_gap' }),
    ]));
  });

  test('allows a full-session holiday bounded by a recurring feed closure', () => {
    const holiday = '2026-02-13';
    const candles = sessionCandles('2026-01-04T00:00:00.000Z', 10)
      .filter((row) => row.time.slice(0, 10) !== holiday);
    const report = qualityService.inspectCandles({ candles, timeframe: '1h' });

    expect(report.valid).toBe(true);
    expect(report.status).toBe('calendar_unverified');
    expect(report.promotionEligible).toBe(false);
    expect(report.abnormalGaps).toEqual([]);
    expect(report.calendarExceptionGaps).toEqual(expect.arrayContaining([
      expect.objectContaining({
        from: `${holiday}T00:00:00.000Z`,
      }),
    ]));
  });

  test('treats US index Thanksgiving and Christmas schedules as diagnostic calendar exceptions', () => {
    const candles = sessionCandles('2025-10-05T00:00:00.000Z', 24).filter((row) => {
      const date = row.time.slice(0, 10);
      const hour = new Date(row.time).getUTCHours();
      if (date === '2025-11-27' && hour >= 20) return false;
      if (date === '2025-11-28' && hour >= 5) return false;
      if (date === '2025-12-24' && hour >= 20) return false;
      if (date === '2025-12-25') return false;
      return true;
    });

    const report = qualityService.inspectCandles({ candles, symbol: 'US30', timeframe: '1h' });

    expect(report.valid).toBe(true);
    expect(report.status).toBe('calendar_unverified');
    expect(report.promotionEligible).toBe(false);
    expect(report.abnormalGaps).toEqual([]);
    expect(report.calendar.marketCalendar).toEqual({
      profile: 'us_index_cfd',
      version: 'us_index_cfd_exceptions_v2',
    });
    expect(report.calendarExceptionGaps.filter((gap) => gap.marketCalendarException).length).toBeGreaterThanOrEqual(3);
  });

  test('recognizes common US index holiday and shortened-session gaps', () => {
    const candles = sessionCandles('2025-07-06T00:00:00.000Z', 44).filter((row) => {
      const date = row.time.slice(0, 10);
      const hour = new Date(row.time).getUTCHours();
      if (date === '2025-09-01' && hour >= 20) return false;
      if (date === '2025-12-31' && hour >= 22) return false;
      if (date === '2026-01-01') return false;
      if (date === '2026-01-19' && hour >= 20) return false;
      if (date === '2026-04-03' && hour >= 16) return false;
      return true;
    });

    const report = qualityService.inspectCandles({ candles, symbol: 'US30', timeframe: '1h' });

    expect(report.valid).toBe(true);
    expect(report.status).toBe('calendar_unverified');
    expect(report.abnormalGaps).toEqual([]);
    expect(report.calendarExceptionGaps.length).toBeGreaterThanOrEqual(4);
    expect(report.calendarExceptionGaps.filter((gap) => gap.marketCalendarException).length)
      .toBeGreaterThanOrEqual(3);
  });

  test('treats a US index July 3 early close as a calendar exception only when July 4 is Tue-Fri', () => {
    const earlyClose = (start, day) => sessionCandles(start, 20).filter((row) => !(
      row.time.slice(0, 10) === day && new Date(row.time).getUTCHours() >= 18
    ));
    // 2025-07-04 is a Friday: Thursday July 3 closes early.
    const report = qualityService.inspectCandles({
      candles: earlyClose('2025-06-15T00:00:00.000Z', '2025-07-03'),
      symbol: 'US30',
      timeframe: '1h',
    });
    expect(report.abnormalGaps).toEqual([]);
    expect(report.calendarExceptionGaps).toEqual(expect.arrayContaining([
      expect.objectContaining({
        from: '2025-07-03T18:00:00.000Z',
        marketCalendarException: expect.objectContaining({ matchedDates: expect.arrayContaining(['2025-07-03']) }),
      }),
    ]));

    // 2027-07-04 is a Sunday: July 3 is a Saturday and Monday July 5 is the observed holiday,
    // so an early close on Thursday July 1 is not excused.
    const ordinary = qualityService.inspectCandles({
      candles: earlyClose('2027-06-13T00:00:00.000Z', '2027-07-01'),
      symbol: 'US30',
      timeframe: '1h',
    });
    expect(ordinary.abnormalGaps).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: '2027-07-01T18:00:00.000Z' }),
    ]));
  });

  test('allows clustered intraday gaps from a fragmented US index Black Friday session', () => {
    const missingRanges = [
      ['2025-11-28T04:45:00.000Z', '2025-11-28T06:00:00.000Z'],
      ['2025-11-28T06:05:00.000Z', '2025-11-28T06:10:00.000Z'],
      ['2025-11-28T06:25:00.000Z', '2025-11-28T11:35:00.000Z'],
      ['2025-11-28T11:50:00.000Z', '2025-11-28T13:55:00.000Z'],
      ['2025-11-28T14:10:00.000Z', '2025-11-28T15:35:00.000Z'],
    ].map(([from, to]) => [new Date(from).getTime(), new Date(to).getTime()]);
    const candles = weekdayCandles('2025-10-05T00:00:00.000Z', 10, 5).filter((row) => {
      const time = new Date(row.time).getTime();
      return !missingRanges.some(([from, to]) => time >= from && time < to);
    });

    const report = qualityService.inspectCandles({ candles, symbol: 'US30', timeframe: '5m' });

    expect(report.valid).toBe(true);
    expect(report.status).toBe('calendar_unverified');
    expect(report.promotionEligible).toBe(false);
    expect(report.abnormalGaps).toEqual([]);
    expect(report.calendarExceptionGaps).toEqual(expect.arrayContaining([
      expect.objectContaining({
        marketCalendarException: expect.objectContaining({
          mode: 'fragmented_special_session',
          matchedDates: expect.arrayContaining(['2025-11-28']),
        }),
      }),
    ]));
  });

  test('does not excuse an isolated Black Friday candle loss without clustered session evidence', () => {
    const missingTime = '2025-11-28T10:00:00.000Z';
    const candles = weekdayCandles('2025-10-05T00:00:00.000Z', 10, 5)
      .filter((row) => row.time !== missingTime);

    const report = qualityService.inspectCandles({ candles, symbol: 'US30', timeframe: '5m' });

    expect(report.valid).toBe(false);
    expect(report.abnormalGaps).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: missingTime }),
    ]));
  });

  test('treats precious-metal Thanksgiving and Christmas hours as diagnostic exceptions', () => {
    const candles = weekdayCandles('2025-10-05T00:00:00.000Z', 14, 5).filter((row) => {
      const time = new Date(row.time);
      const date = row.time.slice(0, 10);
      const minute = (time.getUTCHours() * 60) + time.getUTCMinutes();
      if (date === '2025-11-27' && minute >= (21 * 60) + 35) return false;
      if (date === '2025-12-24' && minute >= (20 * 60) + 45) return false;
      if (date === '2025-12-25') return false;
      return true;
    });

    const report = qualityService.inspectCandles({ candles, symbol: 'XAUUSD', timeframe: '5m' });

    expect(report.valid).toBe(true);
    expect(report.status).toBe('calendar_unverified');
    expect(report.abnormalGaps).toEqual([]);
    expect(report.calendar.marketCalendar).toEqual({
      profile: 'precious_metals_cfd',
      version: 'precious_metals_cfd_exceptions_v1',
    });
    expect(report.calendarExceptionGaps).toEqual(expect.arrayContaining([
      expect.objectContaining({
        marketCalendarException: expect.objectContaining({ profile: 'precious_metals_cfd' }),
      }),
    ]));
  });

  test('treats a bounded energy-CFD Black Friday shutdown as diagnostic data', () => {
    const candles = weekdayCandles('2025-10-05T00:00:00.000Z', 10, 5).filter((row) => {
      const time = new Date(row.time);
      const date = row.time.slice(0, 10);
      const minute = (time.getUTCHours() * 60) + time.getUTCMinutes();
      return !(date === '2025-11-28' && minute >= 290 && minute < 420);
    });

    const report = qualityService.inspectCandles({ candles, symbol: 'XTIUSD', timeframe: '5m' });

    expect(report.valid).toBe(true);
    expect(report.status).toBe('calendar_unverified');
    expect(report.abnormalGaps).toEqual([]);
    expect(report.calendar.marketCalendar).toEqual({
      profile: 'energy_cfd',
      version: 'energy_cfd_exceptions_v1',
    });
  });

  test('does not excuse an isolated energy-CFD holiday candle loss', () => {
    const missingTime = '2025-11-28T10:00:00.000Z';
    const candles = weekdayCandles('2025-10-05T00:00:00.000Z', 10, 5)
      .filter((row) => row.time !== missingTime);

    const report = qualityService.inspectCandles({ candles, symbol: 'XTIUSD', timeframe: '5m' });

    expect(report.valid).toBe(false);
    expect(report.abnormalGaps).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: missingTime }),
    ]));
  });

  test('allows only an MT5-confirmed unrecoverable gap of at most three candles', () => {
    const missing = new Set([
      '2026-02-10T10:00:00.000Z',
      '2026-02-10T10:05:00.000Z',
      '2026-02-10T10:10:00.000Z',
    ]);
    const candles = weekdayCandles('2026-01-04T00:00:00.000Z', 10, 5)
      .filter((row) => !missing.has(row.time));
    const diagnostics = {
      internalGapRepairs: [{
        from: '2026-02-10T10:00:00.000Z',
        to: '2026-02-10T10:15:00.000Z',
        status: 'empty',
      }],
    };

    const report = qualityService.inspectCandles({
      candles,
      symbol: 'XBRUSD',
      timeframe: '5m',
      diagnostics,
    });

    expect(report.valid).toBe(true);
    expect(report.status).toBe('calendar_unverified');
    expect(report.promotionEligible).toBe(false);
    expect(report.abnormalGaps).toEqual([]);
    expect(report.unrecoverableTinyFeedGaps).toHaveLength(1);
    expect(report.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'unrecoverable_tiny_feed_gap', count: 1 }),
    ]));
  });

  test('keeps a larger MT5-confirmed feed gap invalid', () => {
    const missing = new Set([
      '2026-02-10T10:00:00.000Z',
      '2026-02-10T10:05:00.000Z',
      '2026-02-10T10:10:00.000Z',
      '2026-02-10T10:15:00.000Z',
    ]);
    const candles = weekdayCandles('2026-01-04T00:00:00.000Z', 10, 5)
      .filter((row) => !missing.has(row.time));
    const report = qualityService.inspectCandles({
      candles,
      symbol: 'XBRUSD',
      timeframe: '5m',
      diagnostics: {
        internalGapRepairs: [{
          from: '2026-02-10T10:00:00.000Z',
          to: '2026-02-10T10:20:00.000Z',
          status: 'empty',
        }],
      },
    });

    expect(report.valid).toBe(false);
    expect(report.abnormalGaps).toHaveLength(1);
  });

  test('allows at most a tiny boundary drift around an otherwise recurring closure', () => {
    const candles = sessionCandles('2026-01-04T00:00:00.000Z', 10)
      .filter((row) => row.time !== '2026-02-10T01:00:00.000Z');

    const report = qualityService.inspectCandles({ candles, symbol: 'XAGUSD', timeframe: '1h' });

    expect(report.valid).toBe(true);
    expect(report.status).toBe('calendar_unverified');
    expect(report.abnormalGaps).toEqual([]);
  });

  test('allows two one-minute boundary buckets around a recurring one-hour maintenance window', () => {
    const candles = weekdayCandles('2026-01-04T00:00:00.000Z', 10, 1)
      .filter((row) => new Date(row.time).getUTCHours() !== 0)
      .filter((row) => ![
        '2026-02-10T23:59:00.000Z',
        '2026-02-11T01:00:00.000Z',
      ].includes(row.time));

    const report = qualityService.inspectCandles({ candles, symbol: 'XAUUSD', timeframe: '1m' });

    expect(report.valid).toBe(true);
    expect(report.status).toBe('calendar_unverified');
    expect(report.abnormalGaps).toEqual([]);
    expect(report.calendarExceptionGaps).toEqual(expect.arrayContaining([
      expect.objectContaining({
        from: '2026-02-10T23:59:00.000Z',
        to: '2026-02-11T01:01:00.000Z',
      }),
    ]));
  });

  test('allows only a negligible feed-boundary drift around a verified weekend closure', () => {
    expect(qualityService.isBoundaryAlignedClosure({
      expectedClosed: 2940,
      expectedOpen: 3,
      variable: 5,
      sampled: 2948,
      truncated: false,
    })).toBe(true);
    expect(qualityService.isBoundaryAlignedClosure({
      expectedClosed: 2940,
      expectedOpen: 60,
      variable: 0,
      sampled: 3000,
      truncated: false,
    })).toBe(false);
    expect(qualityService.isBoundaryAlignedClosure({
      expectedClosed: 0,
      expectedOpen: 3,
      variable: 0,
      sampled: 3,
      truncated: false,
    })).toBe(false);
  });

  test('does not excuse a multi-week US index data loss merely because it crosses Thanksgiving', () => {
    const candles = sessionCandles('2025-10-05T00:00:00.000Z', 24).filter((row) => {
      const date = row.time.slice(0, 10);
      return date < '2025-11-17' || date >= '2025-12-08';
    });

    const report = qualityService.inspectCandles({ candles, symbol: 'US30', timeframe: '1h' });

    expect(report.valid).toBe(false);
    expect(report.abnormalGaps.length).toBeGreaterThan(0);
    expect(report.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'abnormal_internal_gap' }),
    ]));
  });

  test('ignores only the not-yet-occurred tail of an active end date', () => {
    const candles = weekdayCandles('2026-01-04T00:00:00.000Z', 10);
    const report = qualityService.inspectCandles({
      candles: candles.filter((item) => item.time < '2026-03-13T16:00:00.000Z'),
      timeframe: '1h',
      diagnostics: {
        missingRanges: [{ from: '2026-03-13T16:00:00.000Z', to: '2026-03-14T00:00:00.000Z' }],
      },
      now: '2026-03-13T15:30:00.000Z',
    });

    expect(report.valid).toBe(true);
    expect(report.abnormalExternalGaps).toEqual([]);
    expect(report.futureRangeTails).toEqual([
      { from: '2026-03-13T16:00:00.000Z', to: '2026-03-14T00:00:00.000Z' },
    ]);
    expect(report.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'active_range_tail_ignored' }),
    ]));
  });

  test('allows a variable feed-close bucket at the requested range tail', () => {
    const candles = weekdayCandles('2026-01-04T00:00:00.000Z', 10, 5)
      .filter((row) => {
        const date = new Date(row.time);
        if (date.getUTCDay() !== 5 || date.getUTCHours() !== 23 || date.getUTCMinutes() !== 55) {
          return true;
        }
        return Number(row.time.slice(8, 10)) % 2 === 0;
      });
    const requestedRange = {
      from: candles[0].time,
      to: '2026-03-14T00:00:00.000Z',
    };
    const report = qualityService.inspectCandles({
      candles,
      symbol: 'XAUUSD',
      timeframe: '5m',
      requestedRange,
      now: '2026-03-15T00:00:00.000Z',
    });

    expect(report.valid).toBe(true);
    expect(report.abnormalExternalGaps).toEqual([]);
    expect(report.calendarExceptionExternalGaps).toEqual(expect.arrayContaining([
      expect.objectContaining({
        from: '2026-03-13T23:55:00.000Z',
        to: requestedRange.to,
      }),
    ]));
  });

  test('does not let stale provider missing metadata override observed candle coverage', () => {
    const candles = weekdayCandles('2026-01-04T00:00:00.000Z', 10);
    const requestedRange = {
      from: candles[0].time,
      to: new Date(new Date(candles[candles.length - 1].time).getTime() + 60 * 60 * 1000).toISOString(),
    };
    const report = qualityService.inspectCandles({
      candles,
      symbol: 'US30',
      timeframe: '1h',
      requestedRange,
      diagnostics: { missingRanges: [requestedRange] },
    });

    expect(report.valid).toBe(true);
    expect(report.abnormalExternalGaps).toEqual([]);
  });

  test('detects duplicate, out-of-order, NaN, and invalid OHLC candles', () => {
    const rows = [
      candle('2026-01-01T01:00:00.000Z'),
      candle('2026-01-01T00:00:00.000Z'),
      candle('2026-01-01T00:00:00.000Z'),
      { time: '2026-01-01T02:00:00.000Z', open: 10, high: 8, low: 9, close: Number.NaN },
    ];
    const report = qualityService.inspectCandles({ candles: rows, timeframe: '1h' });
    const codes = report.errors.map((error) => error.code);

    expect(codes).toEqual(expect.arrayContaining(['invalid_ohlc', 'duplicate_time', 'out_of_order']));
    expect(report.valid).toBe(false);
  });

  describe('US index DST-week daily-break shift and holiday tail (2026-11-30 fix)', () => {
    const DST_SHIFT_DATES = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29'];

    // 5m weekday feed with a recurring 00:00-01:00 UTC daily break. During the
    // EU/US DST mismatch week the break moves one hour earlier (23:00-24:00 of
    // the previous day) and the usual 00:00 slot trades.
    function dailyBreakCandles(start, weeks, { shiftDates = [] } = {}) {
      const shiftedNextDays = new Set(shiftDates.map((dateKey) => (
        new Date(new Date(`${dateKey}T00:00:00.000Z`).getTime() + 86_400_000).toISOString().slice(0, 10)
      )));
      return weekdayCandles(start, weeks, 5).filter((row) => {
        const hour = new Date(row.time).getUTCHours();
        const dateKey = row.time.slice(0, 10);
        if (hour === 0) return shiftedNextDays.has(dateKey);
        if (hour === 23) return !shiftDates.includes(dateKey);
        return true;
      });
    }

    test('treats a one-hour DST-week daily-break shift as a diagnostic calendar exception', () => {
      const candles = dailyBreakCandles('2026-09-06T00:00:00.000Z', 10, { shiftDates: DST_SHIFT_DATES });
      const report = qualityService.inspectCandles({ candles, symbol: 'US30', timeframe: '5m' });

      expect(report.calendar.verified).toBe(true);
      expect(report.abnormalGaps).toEqual([]);
      expect(report.valid).toBe(true);
      expect(report.promotionEligible).toBe(false);
      const shifted = report.calendarExceptionGaps.filter((gap) => gap.dstShiftedSessionGap);
      expect(shifted.map((gap) => gap.from)).toEqual(
        DST_SHIFT_DATES.map((dateKey) => `${dateKey}T23:00:00.000Z`),
      );
      expect(shifted[0].dstShiftedSessionGap).toEqual(expect.objectContaining({ shiftMinutes: -60 }));
    });

    test('still fails an ordinary missing hour inside a normally-open weekday session', () => {
      const candles = dailyBreakCandles('2026-09-06T00:00:00.000Z', 10, { shiftDates: DST_SHIFT_DATES })
        .filter((row) => !(row.time.slice(0, 13) === '2026-10-14T15'));
      const report = qualityService.inspectCandles({ candles, symbol: 'US30', timeframe: '5m' });

      expect(report.valid).toBe(false);
      expect(report.abnormalGaps).toEqual([
        expect.objectContaining({ from: '2026-10-14T15:00:00.000Z', to: '2026-10-14T16:00:00.000Z' }),
      ]);
      expect(report.errors).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'abnormal_internal_gap', count: 1 }),
      ]));
    });

    test('does not treat a missing hour beside a break that did not move as a DST shift', () => {
      const candles = dailyBreakCandles('2026-09-06T00:00:00.000Z', 10)
        .filter((row) => !(row.time.slice(0, 13) === '2026-10-14T22'));
      const report = qualityService.inspectCandles({ candles, symbol: 'US30', timeframe: '5m' });

      expect(report.valid).toBe(false);
      expect(report.abnormalGaps).toEqual([
        expect.objectContaining({ from: '2026-10-14T22:00:00.000Z' }),
      ]);
    });

    test('accepts a US index Black Friday early close plus weekend as a diagnostic external range', () => {
      const candles = dailyBreakCandles('2026-10-04T00:00:00.000Z', 8)
        .filter((row) => row.time < '2026-11-27T18:15:00.000Z');
      const report = qualityService.inspectCandles({
        candles,
        symbol: 'US30',
        timeframe: '5m',
        requestedRange: { from: candles[0].time, to: '2026-11-30T00:00:00.000Z' },
        now: '2026-12-15T00:00:00.000Z',
      });

      expect(report.calendar.verified).toBe(true);
      expect(report.abnormalExternalGaps).toEqual([]);
      expect(report.valid).toBe(true);
      expect(report.promotionEligible).toBe(false);
      expect(report.calendarExceptionExternalGaps).toEqual(expect.arrayContaining([
        expect.objectContaining({
          from: '2026-11-27T18:15:00.000Z',
          to: '2026-11-30T00:00:00.000Z',
          marketCalendarException: expect.objectContaining({
            mode: 'known_holiday_external_range',
            matchedDates: ['2026-11-27'],
          }),
        }),
      ]));
    });

    test('accepts a US index Black Friday early close when the requested end is that day', () => {
      const candles = dailyBreakCandles('2026-10-04T00:00:00.000Z', 8)
        .filter((row) => row.time < '2026-11-27T18:15:00.000Z');
      const report = qualityService.inspectCandles({
        candles,
        symbol: 'US30',
        timeframe: '5m',
        requestedRange: { from: candles[0].time, to: '2026-11-28T00:00:00.000Z' },
        now: '2026-12-15T00:00:00.000Z',
      });

      expect(report.calendar.verified).toBe(true);
      expect(report.abnormalExternalGaps).toEqual([]);
      expect(report.valid).toBe(true);
      expect(report.calendarExceptionExternalGaps).toEqual([
        expect.objectContaining({
          from: '2026-11-27T18:15:00.000Z',
          to: '2026-11-28T00:00:00.000Z',
          marketCalendarException: expect.objectContaining({ matchedDates: ['2026-11-27'] }),
        }),
      ]);
    });

    test('accepts a precious-metal Black Friday early close at the requested end', () => {
      const candles = weekdayCandles('2026-09-06T00:00:00.000Z', 12, 30)
        .filter((row) => row.time < '2026-11-27T22:00:00.000Z');
      const report = qualityService.inspectCandles({
        candles,
        symbol: 'XAUUSD',
        timeframe: '30m',
        requestedRange: { from: candles[0].time, to: '2026-11-28T00:00:00.000Z' },
        now: '2026-12-15T00:00:00.000Z',
      });

      expect(report.calendar.verified).toBe(true);
      expect(report.abnormalExternalGaps).toEqual([]);
      expect(report.valid).toBe(true);
    });

    test('keeps an uncovered ordinary Friday afternoon plus weekend failing', () => {
      const candles = dailyBreakCandles('2026-09-06T00:00:00.000Z', 11)
        .filter((row) => row.time < '2026-11-20T18:15:00.000Z');
      const report = qualityService.inspectCandles({
        candles,
        symbol: 'US30',
        timeframe: '5m',
        requestedRange: { from: candles[0].time, to: '2026-11-23T00:00:00.000Z' },
        now: '2026-12-15T00:00:00.000Z',
      });

      expect(report.calendar.verified).toBe(true);
      expect(report.valid).toBe(false);
      expect(report.errors).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'range_not_covered' }),
      ]));
    });

    test('does not apply the US index holiday external rule to non-index symbols', () => {
      const candles = dailyBreakCandles('2026-10-04T00:00:00.000Z', 8)
        .filter((row) => row.time < '2026-11-27T18:15:00.000Z');
      const report = qualityService.inspectCandles({
        candles,
        symbol: 'EURUSD',
        timeframe: '5m',
        requestedRange: { from: candles[0].time, to: '2026-11-30T00:00:00.000Z' },
        now: '2026-12-15T00:00:00.000Z',
      });

      expect(report.calendar.verified).toBe(true);
      expect(report.valid).toBe(false);
      expect(report.errors).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'range_not_covered' }),
      ]));
    });
  });

  test('short samples are usable but not promotion evidence', () => {
    const report = qualityService.inspectCandles({
      candles: weekdayCandles('2026-01-04T00:00:00.000Z', 2),
      timeframe: '1h',
    });

    expect(report.valid).toBe(true);
    expect(report.status).toBe('calendar_unverified');
    expect(report.promotionEligible).toBe(false);
  });
});
