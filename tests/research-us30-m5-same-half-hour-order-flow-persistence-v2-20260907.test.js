'use strict';

const research = require('../scripts/research-us30-m5-same-half-hour-order-flow-persistence-v2-20260907');

function syntheticDays(count, incompleteIndex = -1) {
  const rows = [];
  const firstDate = Date.UTC(2025, 0, 1);
  for (let day = 0; day < count; day += 1) {
    const date = new Date(firstDate + day * 24 * 60 * 60 * 1000);
    for (let minute = 15 * 60; minute <= 17 * 60 + 30; minute += 5) {
      if (day === incompleteIndex && minute === 16 * 60 + 25) continue;
      const hour = Math.floor(minute / 60);
      const part = minute % 60;
      const time = new Date(Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate(),
        hour,
        part,
      )).toISOString();
      const etMinute = minute - 7 * 60;
      const sameSlotProgress = etMinute >= 10 * 60 && etMinute <= 10 * 60 + 25
        ? etMinute - 10 * 60
        : 0;
      const open = 40000 + sameSlotProgress;
      rows.push({
        time,
        open,
        high: open + 10,
        low: open - 10,
        close: open + (etMinute === 10 * 60 + 25 ? 5 : 0),
        spread: 290,
      });
    }
  }
  return rows;
}

describe('US30 M5 same-half-hour order-flow persistence V2 harness', () => {
  test('preserves the invalid V1 receipt and inherits trial debt', () => {
    expect(research.FROZEN_CONTRACT.parentFailureFamily).toContain('V1_20260907_INVALID_HARNESS');
    expect(research.FROZEN_CONTRACT.cumulativeFamilyTrialDebt).toBe(2);
    expect(research.FROZEN_CONTRACT.input.reserved.status).toBe('NOT_REQUESTED_NOT_READ');
  });

  test('uses forty prior complete same-slot observations without current-outcome leakage', () => {
    const events = research.generateEvents(syntheticDays(43, 5));
    const tenOClock = events.filter((event) => event.legId === 'ET_10_00');
    expect(tenOClock.length).toBeGreaterThan(0);
    expect(tenOClock[0]).toMatchObject({
      direction: 'LONG',
      lookbackTradingDays: 40,
    });
  });

  test('does not generate an event before forty complete observations exist', () => {
    const events = research.generateEvents(syntheticDays(40));
    expect(events.filter((event) => event.legId === 'ET_10_00')).toHaveLength(0);
  });
});
