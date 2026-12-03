const brokerTime = require('../src/utils/brokerTime');

const ZONE = 'Europe/Athens';
const toUtc = (label) => brokerTime.brokerLabelToUtcIso(label, ZONE);

describe('brokerTime (MT5 server label <-> true UTC)', () => {
  test('defaults to Europe/Athens and honours MT5_BROKER_TIMEZONE', () => {
    expect(brokerTime.getConfiguredBrokerTimezone({})).toBe('Europe/Athens');
    expect(brokerTime.getConfiguredBrokerTimezone({ MT5_BROKER_TIMEZONE: ' Asia/Nicosia ' })).toBe('Asia/Nicosia');
    expect(brokerTime.isBrokerTimezoneConfigured({})).toBe(false);
    expect(brokerTime.isBrokerTimezoneConfigured({ MT5_BROKER_TIMEZONE: 'Europe/Athens' })).toBe(true);
  });

  test('matches recorded live evidence (summer +3, winter +2)', () => {
    // Live US30 trade: entry candle label 18:00, broker tick 18:05:03, openedAt 15:05:03Z.
    expect(toUtc('2026-08-10T18:00:00+00:00')).toBe('2026-08-10T15:00:00.000Z');
    // Tick read at 03:35:12Z was labelled 05:35:08.
    expect(toUtc('2026-11-30T05:35:08.000Z')).toBe('2026-11-30T03:35:08.000Z');
  });

  test('follows EU (not US) DST during the autumn mismatch week 2026-10-25..11-01', () => {
    // US cash open 13:30Z (US still on DST) was labelled 15:30 on 2026-10-28.
    expect(toUtc('2026-10-28T15:30:00.000Z')).toBe('2026-10-28T13:30:00.000Z');
    expect(brokerTime.getBrokerOffsetMsAtLabel('2026-10-28T15:30:00.000Z', ZONE)).toBe(2 * 3600 * 1000);
    // Before EU change (+3) and after US change (+2, open 14:30Z labelled 16:30).
    expect(toUtc('2026-10-23T16:30:00.000Z')).toBe('2026-10-23T13:30:00.000Z');
    expect(toUtc('2026-11-04T16:30:00.000Z')).toBe('2026-11-04T14:30:00.000Z');
  });

  test('follows EU DST during the spring mismatch week 2026-03-08..29', () => {
    // US DST started 2026-03-08: cash open 13:30Z, broker still on +2 -> label 15:30.
    expect(toUtc('2026-03-18T15:30:00.000Z')).toBe('2026-03-18T13:30:00.000Z');
    expect(toUtc('2026-03-06T16:30:00.000Z')).toBe('2026-03-06T14:30:00.000Z');
    // After EU change on 2026-03-29: +3.
    expect(toUtc('2026-03-30T16:30:00.000Z')).toBe('2026-03-30T13:30:00.000Z');
  });

  test('resolves the autumn repeated hour to the earlier instant and the spring gap forward', () => {
    // EU DST ends 2026-10-25T01:00Z: label 03:30 happens at 00:30Z (+3) and 01:30Z (+2).
    expect(toUtc('2026-10-25T03:30:00.000Z')).toBe('2026-10-25T00:30:00.000Z');
    // EU DST starts 2026-03-29T01:00Z: label 03:30 never exists; mapped with the pre-transition +2.
    expect(toUtc('2026-03-29T03:30:00.000Z')).toBe('2026-03-29T01:30:00.000Z');
  });

  test('round-trips true UTC -> label -> UTC across a full year', () => {
    const start = Date.parse('2026-01-01T00:00:00.000Z');
    for (let ms = start; ms < start + (366 * 86400000); ms += 37 * 60 * 1000 + 13000) {
      const label = brokerTime.utcToBrokerLabelMs(ms, ZONE);
      const back = brokerTime.brokerLabelToUtcMs(label, ZONE);
      // Only the autumn repeated hour maps back to the earlier instant.
      if (back !== ms) {
        expect(ms - back).toBe(3600 * 1000);
        expect(new Date(ms).toISOString().slice(0, 13)).toBe('2026-10-25T01');
      }
    }
  });

  test('annotateCandleTime adds basis and UTC without mutating the candle', () => {
    const candle = { time: '2026-08-10T18:00:00.000Z', open: 1, high: 2, low: 0.5, close: 1.5 };
    const annotated = brokerTime.annotateCandleTime(candle, ZONE);
    expect(annotated).toEqual({
      ...candle,
      timeBasis: 'mt5_server',
      brokerTimezone: ZONE,
      utcTime: '2026-08-10T15:00:00.000Z',
    });
    expect(candle).not.toHaveProperty('utcTime');
    expect(brokerTime.annotateCandleTime({ time: null }, ZONE).utcTime).toBeNull();
  });

  test('returns null for invalid input', () => {
    expect(brokerTime.brokerLabelToUtcMs('not-a-date', ZONE)).toBeNull();
    expect(brokerTime.utcToBrokerLabelMs(undefined, ZONE)).toBeNull();
  });
});
