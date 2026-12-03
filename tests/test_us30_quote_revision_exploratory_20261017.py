"""Synthetic contract checks only; never loads market files or opens a network."""
import importlib.util
from contextlib import redirect_stdout
from datetime import datetime, timezone
from decimal import Decimal
from fractions import Fraction
from pathlib import Path
import unittest
from unittest.mock import patch
from io import StringIO


MODULE = Path(__file__).resolve().parents[1] / "scripts" / "backtest-us30-quote-revision-exploratory-20261017.py"
SPEC = importlib.util.spec_from_file_location("us30_quote_revision_exploratory_test_target", MODULE)
engine = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(engine)
D = Decimal
F = Fraction
CORE = int(datetime(2024, 1, 2, 14, 30, tzinfo=timezone.utc).timestamp() * 1000)
DECISION = CORE + 75 * 60000
DAY = "2024-01-02"


def q(timestamp, ask="102", bid="100"):
    return (timestamp, D(ask), D(bid))


def closed_bars(count=15, high=102, low=98):
    return [{"start": CORE + i * 300000, "end": CORE + (i + 1) * 300000,
             "op": F(100), "high": F(high), "low": F(low), "close": F(100)}
            for i in range(count)]


def signal_rows(up=20, down=0):
    """Single-sided exact-price revisions plus unchanged quotes to cover the minute."""
    start = DECISION - 60000
    rows = [q(start - 1000)]
    ask, bid = D(102), D(100)
    steps = [1] * up + [-1] * down
    for i in range(59):
        if i < len(steps):
            if steps[i] == 1:
                bid += D("0.01")
            else:
                ask -= D("0.01")
        rows.append((start + (i + 1) * 1000, ask, bid))
    return rows


def signal(rows, bars=None):
    return engine.signal_at(rows, [v[0] for v in rows],
                            closed_bars() if bars is None else bars, DECISION)


def replay(rows, side=1, risk=10, delay_ms=1000):
    return engine.replay_trade(rows, [v[0] for v in rows],
                               {"decisionTime": DECISION, "risk": F(risk), "day": DAY},
                               side, delay_ms=delay_ms)


class QuoteInputTests(unittest.TestCase):
    def test_timestamp_ties_keep_only_last_original_quote(self):
        rows = [q(0), q(0, "103", "101"), q(1, "104", "102")]
        self.assertEqual(engine.collapse_quotes(rows), rows[1:])

    def test_unordered_timestamps_fail_closed(self):
        with self.assertRaises(ValueError):
            engine.collapse_quotes([q(1), q(0)])

    def test_invalid_quotes_fail_closed(self):
        for ask, bid in [("99", "100"), ("102", "0"), ("NaN", "100"), ("Infinity", "100")]:
            with self.subTest(ask=ask, bid=bid), self.assertRaises(ValueError):
                engine.collapse_quotes([q(0, ask, bid)])

    def test_m5_uses_bid_and_exact_half_open_boundaries(self):
        rows = [q(CORE + i * 60000, str(102 + i), str(100 + i)) for i in range(10)]
        bars = engine.m5_bars(rows, CORE)
        self.assertEqual(len(bars), 2)
        self.assertEqual({k: bars[0][k] for k in ("start", "end", "op", "high", "low", "close")},
                         {"start": CORE, "end": CORE + 300000, "op": F(100),
                          "high": F(104), "low": F(100), "close": F(104)})
        self.assertEqual(bars[1]["op"], F(105))

    def test_missing_m5_minute_fails_without_filling(self):
        rows = [q(CORE + i * 60000) for i in (0, 1, 3, 4)]
        with self.assertRaises(ValueError):
            engine.m5_bars(rows, CORE)


class CausalSignalTests(unittest.TestCase):
    def test_twenty_up_revisions_accept_buy(self):
        result = signal(signal_rows())
        self.assertEqual((result["status"], result["side"], result["U"], result["D"]),
                         ("ACCEPTED", 1, 20, 0))
        self.assertEqual(result["risk"], F(18))

    def test_twenty_down_revisions_accept_sell(self):
        result = signal(signal_rows(0, 20))
        self.assertEqual((result["status"], result["side"], result["U"], result["D"]),
                         ("ACCEPTED", -1, 0, 20))

    def test_minimum_twenty_revisions_is_not_nineteen(self):
        self.assertNotEqual(signal(signal_rows(19, 0))["status"], "ACCEPTED")

    def test_imbalance_exact_positive_boundary_accepts(self):
        self.assertEqual(signal(signal_rows(16, 4))["side"], 1)

    def test_imbalance_exact_negative_boundary_accepts(self):
        self.assertEqual(signal(signal_rows(4, 16))["side"], -1)

    def test_imbalance_below_boundary_rejects(self):
        self.assertNotEqual(signal(signal_rows(15, 5))["status"], "ACCEPTED")

    def test_simultaneous_two_sided_repricing_adds_neither_up_nor_down(self):
        rows = signal_rows()
        rows = [(t, ask + D(1), bid + D(1)) if t >= DECISION - 30000 else (t, ask, bid)
                for t, ask, bid in rows]
        result = signal(rows)
        self.assertEqual((result["U"], result["D"]), (20, 0))

    def test_decision_quote_and_future_quotes_are_not_signal_information(self):
        rows = signal_rows()
        before = signal(rows)
        future = rows + [q(DECISION, "1000", "998"), q(DECISION + 1, "1.1", "1")]
        self.assertEqual(signal(future), before)

    def test_preceding_minute_does_not_count_older_revisions(self):
        rows = signal_rows(19, 0)
        older = [q(DECISION - 62000, "102", "99")]
        self.assertNotEqual(signal(older + rows)["status"], "ACCEPTED")

    def test_no_quote_at_or_before_window_start_rejects(self):
        self.assertNotEqual(signal(signal_rows()[1:])["status"], "ACCEPTED")

    def test_exact_start_quote_without_strict_predecessor_rejects(self):
        # Preregistration clarification #2 requires an observed boundary transition.
        rows = [q(DECISION - 60000)] + signal_rows()[1:]
        result = signal(rows)
        self.assertNotEqual(result["status"], "ACCEPTED")

    def test_gap_above_five_seconds_rejects(self):
        rows = signal_rows()
        rows = [row for row in rows if not DECISION - 31000 <= row[0] <= DECISION - 27000]
        self.assertNotEqual(signal(rows)["status"], "ACCEPTED")

    def test_stale_last_observation_rejects(self):
        rows = [row for row in signal_rows() if row[0] <= DECISION - 6000]
        self.assertNotEqual(signal(rows)["status"], "ACCEPTED")

    def test_spread_larger_than_three_rejects(self):
        rows = signal_rows()
        rows[-1] = (rows[-1][0], rows[-1][2] + D("3.001"), rows[-1][2])
        self.assertNotEqual(signal(rows)["status"], "ACCEPTED")

    def test_spread_exactly_three_accepts(self):
        rows = signal_rows()
        rows[-1] = (rows[-1][0], rows[-1][2] + D(3), rows[-1][2])
        self.assertEqual(signal(rows)["status"], "ACCEPTED")

    def test_zero_spread_rejects(self):
        rows = signal_rows()
        rows[-1] = (rows[-1][0], rows[-1][2], rows[-1][2])
        self.assertNotEqual(signal(rows)["status"], "ACCEPTED")

    def test_fourteen_bars_are_insufficient_for_fourteen_true_ranges(self):
        self.assertNotEqual(signal(signal_rows(), closed_bars()[1:])["status"], "ACCEPTED")

    def test_atr_dominates_spread_floor_when_larger(self):
        self.assertEqual(signal(signal_rows(), closed_bars(high=130, low=70))["risk"], F(120))

    def test_atr_uses_previous_close_gap_not_only_high_minus_low(self):
        bars = closed_bars()
        bars[-1].update(op=F(120), high=F(122), low=F(118), close=F(120))
        # Last TR22 vs thirteen TR4 -> ATR74/14; spread floor18 still dominates.
        # Preserve event counts with original sequence and use a lower-spread anchor.
        rows = [(t, ask - D("1.5"), bid) for t, ask, bid in signal_rows()]
        result = signal(rows, bars)
        self.assertEqual(result["status"], "ACCEPTED")
        self.assertEqual(result["risk"], F(74, 7))

    def test_unclosed_future_bar_cannot_change_atr_or_trend(self):
        bars = closed_bars()
        future = {"start": DECISION, "end": DECISION + 300000,
                  "op": F(1), "high": F(1000000), "low": F(1), "close": F(1000000)}
        self.assertEqual(signal(signal_rows(), bars + [future]), signal(signal_rows(), bars))

    def test_previous_closed_m5_direction_and_tie_are_explicit(self):
        bars = closed_bars()
        self.assertEqual(signal(signal_rows(), bars)["trendSide"], 0)
        bars[-1]["close"] = F(101)
        self.assertEqual(signal(signal_rows(), bars)["trendSide"], 1)
        bars[-1]["close"] = F(99)
        self.assertEqual(signal(signal_rows(), bars)["trendSide"], -1)


class FillAndCostTests(unittest.TestCase):
    def test_buy_pays_ask_entry_and_bid_time_exit_with_both_slips_and_fee(self):
        trade = replay([q(DECISION + 1000), q(DECISION + 301000, "106", "104")])
        self.assertEqual((trade["status"], trade["side"], trade["reason"]), ("CLOSED", 1, "TIME"))
        self.assertEqual(trade["netPoints"], F(4, 5))
        self.assertEqual(trade["netR"], F(2, 25))

    def test_sell_pays_bid_entry_and_ask_time_exit_with_both_slips_and_fee(self):
        trade = replay([q(DECISION + 1000), q(DECISION + 301000, "98", "96")], side=-1)
        self.assertEqual((trade["status"], trade["side"], trade["reason"]), ("CLOSED", -1, "TIME"))
        self.assertEqual(trade["netPoints"], F(4, 5))

    def test_entry_does_not_use_early_quote(self):
        rows = [q(DECISION + 999, "1002", "1000"), q(DECISION + 1000),
                q(DECISION + 301000, "106", "104")]
        trade = replay(rows)
        self.assertEqual(trade["entryTime"], DECISION + 1000)
        self.assertEqual(trade["netPoints"], F(4, 5))

    def test_entry_accepts_exact_upper_bound(self):
        trade = replay([q(DECISION + 5000), q(DECISION + 305000, "106", "104")])
        self.assertEqual(trade["status"], "CLOSED")
        self.assertEqual(trade["entryTime"], DECISION + 5000)

    def test_entry_after_upper_bound_is_not_filled(self):
        self.assertEqual(replay([q(DECISION + 5001)])["status"], "NO_ENTRY")

    def test_entry_spread_filter_is_rechecked(self):
        self.assertEqual(replay([q(DECISION + 1000, "104", "100")])["status"], "NO_ENTRY")

    def test_five_second_delay_has_same_four_second_search_width(self):
        rows = [q(DECISION + 4999, "1002", "1000"), q(DECISION + 9000),
                q(DECISION + 309000, "106", "104")]
        trade = replay(rows, delay_ms=5000)
        self.assertEqual(trade["entryTime"], DECISION + 9000)
        self.assertEqual(trade["netPoints"], F(4, 5))
        self.assertEqual(replay([q(DECISION + 9001)], delay_ms=5000)["status"], "NO_ENTRY")

    def test_buy_stop_uses_adverse_gap_not_ideal_stop(self):
        trade = replay([q(DECISION + 1000), q(DECISION + 2000, "92", "90")])
        self.assertEqual(trade["reason"], "STOP")
        self.assertEqual(trade["netPoints"], F(-66, 5))

    def test_sell_stop_uses_adverse_gap_not_ideal_stop(self):
        trade = replay([q(DECISION + 1000), q(DECISION + 2000, "112", "110")], side=-1)
        self.assertEqual(trade["reason"], "STOP")
        self.assertEqual(trade["netPoints"], F(-66, 5))

    def test_buy_target_caps_favorable_gap_at_target_before_exit_slip(self):
        trade = replay([q(DECISION + 1000), q(DECISION + 2000, "115", "113")])
        self.assertEqual(trade["reason"], "TARGET")
        self.assertEqual(trade["netPoints"], F(89, 10))

    def test_sell_target_caps_favorable_gap_at_target_before_exit_slip(self):
        trade = replay([q(DECISION + 1000), q(DECISION + 2000, "88", "86")], side=-1)
        self.assertEqual(trade["reason"], "TARGET")
        self.assertEqual(trade["netPoints"], F(89, 10))

    def test_buy_target_does_not_trigger_from_ask(self):
        rows = [q(DECISION + 1000), q(DECISION + 2000, "114", "111"),
                q(DECISION + 301000, "106", "104")]
        self.assertEqual(replay(rows)["reason"], "TIME")

    def test_sell_target_does_not_trigger_from_bid(self):
        rows = [q(DECISION + 1000), q(DECISION + 2000, "91", "88"),
                q(DECISION + 301000, "98", "96")]
        self.assertEqual(replay(rows, side=-1)["reason"], "TIME")

    def test_missing_timed_exit_is_preserved_unresolved(self):
        trade = replay([q(DECISION + 1000), q(DECISION + 300999)])
        self.assertEqual(trade["status"], "UNRESOLVED_EXIT")
        self.assertTrue("netPoints" not in trade or trade["netPoints"] is None)

    def test_timed_exit_at_exact_five_second_deadline_is_allowed(self):
        trade = replay([q(DECISION + 1000), q(DECISION + 306000, "106", "104")])
        self.assertEqual(trade["status"], "CLOSED")
        self.assertEqual(trade["exitTime"], DECISION + 306000)

    def test_after_timed_exit_deadline_cannot_be_used_as_a_fill(self):
        trade = replay([q(DECISION + 1000), q(DECISION + 306001, "106", "104")])
        self.assertEqual(trade["status"], "UNRESOLVED_EXIT")

    def test_post_deadline_stop_or_target_quote_cannot_rescue_missing_time_exit(self):
        for ask, bid in [("92", "90"), ("115", "113")]:
            with self.subTest(ask=ask, bid=bid):
                trade = replay([q(DECISION + 1000), q(DECISION + 306001, ask, bid)])
                self.assertEqual(trade["status"], "UNRESOLVED_EXIT")

    def test_stress_reprices_same_path_and_does_not_mutate_base(self):
        trade = replay([q(DECISION + 1000), q(DECISION + 2000, "115", "113")])
        original = dict(trade)
        stress = engine.reprice(trade, slippage=F(1, 2), fee=F(2))
        self.assertEqual(trade, original)
        for field in ("entryTime", "exitTime", "side", "reason"):
            self.assertEqual(stress[field], trade[field])
        self.assertEqual(stress["netPoints"], trade["netPoints"] - F(9, 5))
        self.assertEqual(stress["netR"], trade["netR"] - F(9, 50))

    def test_default_reprice_is_idempotent(self):
        trade = replay([q(DECISION + 1000), q(DECISION + 301000, "106", "104")])
        self.assertEqual(engine.reprice(trade)["netPoints"], trade["netPoints"])


class AggregateTests(unittest.TestCase):
    def test_empty_run_preserves_all_zero_trade_days(self):
        days = [DAY, "2024-01-03"]
        result = engine.summarize([], days)
        self.assertEqual(result["count"], 0)
        self.assertEqual(result["netPoints"], F(0))
        self.assertEqual(result["netR"], F(0))
        self.assertIsNone(result["profitFactorR"])
        self.assertEqual(result["maxDrawdownR"], F(0))
        self.assertEqual(set(result["daily"]), set(days))
        for day in days:
            self.assertEqual(result["daily"][day]["count"], 0)
            self.assertEqual(result["daily"][day]["netPoints"], F(0))
            self.assertEqual(result["daily"][day]["netR"], F(0))

    def test_exact_totals_profit_factor_and_closed_drawdown(self):
        winner = replay([q(DECISION + 1000), q(DECISION + 2000, "115", "113")])
        next_decision = DECISION + 86400000
        rows = [q(next_decision + 1000), q(next_decision + 2000, "92", "90")]
        loser = engine.replay_trade(rows, [v[0] for v in rows],
                                    {"decisionTime": next_decision, "risk": F(10), "day": "2024-01-03"}, 1)
        result = engine.summarize([winner, loser], [DAY, "2024-01-03", "2024-01-04"])
        self.assertEqual(result["count"], 2)
        self.assertEqual(result["netPoints"], F(-43, 10))
        self.assertEqual(result["netR"], F(-43, 100))
        self.assertEqual(result["profitFactorR"], F(89, 132))
        self.assertEqual(result["closedDrawdownR"], F(33, 25))
        self.assertGreaterEqual(result["maxDrawdownR"], result["closedDrawdownR"])
        self.assertEqual(result["daily"][DAY]["netR"], F(89, 100))
        self.assertEqual(result["daily"]["2024-01-03"]["netR"], F(-33, 25))
        self.assertEqual(result["daily"]["2024-01-04"]["count"], 0)
        self.assertTrue(result["aggregateValid"])

    def test_no_losses_has_undefined_not_fabricated_profit_factor(self):
        trade = replay([q(DECISION + 1000), q(DECISION + 2000, "115", "113")])
        self.assertIsNone(engine.summarize([trade], [DAY])["profitFactorR"])

    def test_unresolved_position_invalidates_aggregate_instead_of_disappearing(self):
        trade = replay([q(DECISION + 1000), q(DECISION + 300999)])
        result = engine.summarize([trade], [DAY])
        self.assertEqual(result["unresolved"], 1)
        self.assertFalse(result["aggregateValid"])


class ViewAndSchedulerTests(unittest.TestCase):
    def test_unresolved_view_blocks_later_entries_without_cache_access(self):
        unresolved = replay([q(DECISION + 1000), q(DECISION + 300999)])
        intents = [{"intentId": 0, "day": DAY}, {"intentId": 1, "day": DAY}]
        view, records = engine.assemble_view(intents, [1, 1], {"0:1": unresolved}, [DAY])
        self.assertEqual([t["status"] for t in records], ["UNRESOLVED_EXIT", "BLOCKED_UNRESOLVED"])
        self.assertEqual(view["references"], ["0:1", "BLOCKED_UNRESOLVED"])
        self.assertFalse(view["summary"]["aggregateValid"])
        self.assertFalse(view["stressSummary"]["aggregateValid"])
        self.assertEqual(view["summary"]["unresolved"], 1)

    def test_trend_tie_has_no_direction_and_does_not_access_a_trade(self):
        view, records = engine.assemble_view([{"intentId": 0, "day": DAY}], [0], {}, [DAY])
        self.assertEqual(records[0]["status"], "NO_DIRECTION")
        self.assertEqual(view["summary"]["count"], 0)
        self.assertEqual(view["summary"]["statusCounts"], {"NO_DIRECTION": 1})

    def test_thirty_minute_cooldown_applies_even_when_every_entry_fails(self):
        # Full session coverage is synthetic; patched strategy/fills isolate scheduling.
        days = [f"2024-01-{day:02d}" for day in (2, 3, 4, 5, 8, 9, 10, 11, 12, 16, 17,
                                                     18, 19, 22, 23, 24, 25, 26, 29, 30, 31)]
        by_day = {}
        for day in days:
            core = int(datetime.fromisoformat(day + "T14:30:00+00:00").timestamp() * 1000)
            by_day[day] = [q(core + i * 60000) for i in range(390)]

        def accepted(rows, times, bars, decision):
            return {"decisionTime": decision, "status": "ACCEPTED", "side": 1,
                    "risk": F(10), "trendSide": 0}

        def no_entry(rows, times, intent, side, delay_ms=1000):
            return {"status": "NO_ENTRY", "day": intent["day"], "decisionTime": intent["decisionTime"],
                    "side": side, "risk": intent["risk"], "delayMs": delay_ms}

        with patch.object(engine, "signal_at", side_effect=accepted) as signal_mock, \
                patch.object(engine, "replay_trade", side_effect=no_entry) as replay_mock, \
                redirect_stdout(StringIO()):
            result = engine.experiment(by_day, [])
        self.assertEqual(len(result["decisions"]), 6405)
        self.assertEqual(len(result["intents"]), 231)
        self.assertEqual(signal_mock.call_count, 231)
        self.assertEqual(replay_mock.call_count, 693)
        self.assertEqual(result["rejectionCounts"]["COOLDOWN"], 6174)
        self.assertEqual(result["candidate"]["summary"]["statusCounts"], {"NO_ENTRY": 231})
        self.assertEqual(result["candidate"]["summary"]["count"], 0)
        for day in days:
            accepted_times = [s["decisionTime"] for s in result["intents"] if s["day"] == day]
            self.assertEqual(len(accepted_times), 11)
            self.assertTrue(all(b - a == 1800000 for a, b in zip(accepted_times, accepted_times[1:])))


if __name__ == "__main__":
    unittest.main(verbosity=2)
