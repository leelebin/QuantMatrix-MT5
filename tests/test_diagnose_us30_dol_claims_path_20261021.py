"""Synthetic-only double-sided fills and frozen diagnostic gates; no raw reads."""
import copy
from datetime import date, timedelta
from decimal import Decimal
import importlib.util
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("dol_path", ROOT / "scripts/diagnose-us30-dol-claims-path-20261021.py")
K = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(K)


class Poison(dict):
    def __getitem__(self, key):
        if key != "sourceEpoch":
            raise AssertionError("AFTER_EXIT_OR_UNUSED_FIELD_" + key)
        return super().__getitem__(key)


class NoCloseOrSpread(dict):
    def __getitem__(self, key):
        if key in ("close", "spread"):
            raise AssertionError("CLOSE_OR_FUTURE_SPREAD_READ")
        return super().__getitem__(key)


def event(direction="BUY", trend="CASH"):
    return {"event_id": "synthetic-1", "release_date": "2018-01-04", "year": 2018,
            "phase": "2018-2020", "entry_epoch": 1515074400, "exit_epoch": 1515092400,
            "path_epochs": [1515074400 + 3600 * i for i in range(5)],
            "direction": direction, "trend_direction": trend, "bid_open": "1000",
            "buy_bid_stop": "900", "sell_ask_stop": "1100", "volume": "0.01",
            "roundtrip_fee_per_lot": "7", "loss_per_price_unit_per_lot": "10",
            "cases": {"base": {"spread": "3", "slippage": "1", "buy_entry": "1004", "sell_entry": "999",
                               "buy_planned_loss": "10.57", "sell_planned_loss": "10.27"},
                      "stress": {"spread": "6", "slippage": "2", "buy_entry": "1008", "sell_entry": "998",
                                 "buy_planned_loss": "11.07", "sell_planned_loss": "10.47"}}}


def bars_for(e):
    return [NoCloseOrSpread(sourceEpoch=e["entry_epoch"] + i * 3600,
                            open=str(1000 + i * 5), high=str(1006 + i * 5), low=str(999 if i == 0 else 995 + i * 5))
            for i in range(5)]


def abstract_result(day, index, *, q_net="4", q_stopped=False, upper="2", mae="0.2"):
    phase = K.phase_for(day.year)
    result = {"identity": K.IDENTITY, "event_id": f"synthetic-{day.isoformat()}",
              "release_date": day.isoformat(), "year": day.year, "phase": phase, "cases": {}}
    for scenario in K.CASES:
        result["cases"][scenario] = {}
        for control in K.CONTROLS:
            net = (q_net if control == "Q" else "1" if index % 2 == 0 else "-1")
            if control == "TREND":
                net = "0.5" if index % 2 == 0 else "-1"
            result["cases"][scenario][control] = {
                "event_id": result["event_id"], "scenario": scenario, "side": "BUY",
                "net_pnl": net, "stopped": q_stopped if control == "Q" else False,
                "gap_fill": False, "realized_loss_exceeds_planned": False,
                "planned_loss": "10",
                "mfe_lower_r": "0", "mfe_upper_r": upper, "mae_r": mae,
                "stop_bar_order_ambiguous": q_stopped}
    return result


def successful_abstract_results():
    result = []
    for year in (2018, 2021, 2024):
        for i in range(20):
            result.append(abstract_result(date(year, 1, 1) + timedelta(days=i), i,
                                          q_net="4" if i < 17 else "-1"))
    return result


class FillTests(unittest.TestCase):
    def test_base_and_stress_bid_ask_and_fee_once(self):
        e = event()
        results = K.diagnose_event(e, bars_for(e), {"sourceEpoch": e["exit_epoch"], "open": "1025"})
        base, stress = results["cases"]["base"], results["cases"]["stress"]
        self.assertEqual(Decimal(base["BUY"]["net_pnl"]), Decimal("1.93"))
        self.assertEqual(Decimal(base["SELL"]["net_pnl"]), Decimal("-3.07"))
        self.assertEqual(Decimal(stress["BUY"]["net_pnl"]), Decimal("1.43"))
        self.assertEqual(Decimal(stress["SELL"]["net_pnl"]), Decimal("-3.57"))
        self.assertEqual(base["Q"], base["BUY"])
        self.assertEqual(base["TREND"]["side"], "CASH")
        self.assertEqual(Decimal(base["TREND"]["net_pnl"]), 0)
        self.assertEqual(Decimal(base["BUY"]["fee"]), Decimal("0.07"))

    def test_short_ask_hits_protection_while_bid_does_not(self):
        e = event(direction="SELL")
        bars = bars_for(e)
        bars[0]["high"] = "1097"  # BID<1100; frozen base ASK reaches1100.
        trade = K.simulate_trade(e, bars, "1025", "base", "SELL")
        self.assertTrue(trade["stopped"])
        self.assertEqual(trade["stop_quote_side"], "SYNTHETIC_ASK")
        self.assertEqual(Decimal(trade["exit_fill"]), Decimal("1101"))
        self.assertEqual(Decimal(trade["net_pnl"]), -Decimal("10.27"))
        self.assertEqual(Decimal(trade["mae_r"]), 1)

    def test_both_cost_cases_keep_same_stop_but_short_trigger_differs(self):
        e = event(direction="SELL")
        bars = bars_for(e)
        bars[0]["high"] = "1094"
        base = K.simulate_trade(e, bars, "1025", "base", "SELL")
        stress = K.simulate_trade(e, bars, "1025", "stress", "SELL")
        self.assertFalse(base["stopped"])
        self.assertTrue(stress["stopped"])
        self.assertEqual(base["protective_price"], stress["protective_price"])

    def test_long_gap_fill_uses_worse_open_and_can_exceed_budget(self):
        e = event()
        bars = bars_for(e)
        bars[1] = {"sourceEpoch": e["entry_epoch"] + 3600, "open": "600"}
        bars[2:] = [Poison(sourceEpoch=e["entry_epoch"] + i * 3600) for i in range(2, 5)]
        trade = K.simulate_trade(e, bars, object(), "base", "BUY")
        self.assertEqual(Decimal(trade["exit_fill"]), Decimal("599"))
        self.assertEqual(Decimal(trade["net_pnl"]), Decimal("-40.57"))
        self.assertTrue(trade["gap_fill"])
        self.assertTrue(trade["realized_loss_exceeds_planned"])
        self.assertGreater(Decimal(trade["mae_r"]), 1)

    def test_short_gap_cover_uses_ask_plus_slippage(self):
        e = event(direction="SELL")
        bars = bars_for(e)
        bars[1] = {"sourceEpoch": e["entry_epoch"] + 3600, "open": "1150"}
        bars[2:] = [Poison(sourceEpoch=e["entry_epoch"] + i * 3600) for i in range(2, 5)]
        trade = K.simulate_trade(e, bars, object(), "stress", "SELL")
        self.assertEqual(Decimal(trade["exit_fill"]), Decimal("1158"))
        self.assertEqual(Decimal(trade["net_pnl"]), Decimal("-16.07"))
        self.assertTrue(trade["gap_fill"])

    def test_intrabar_stop_does_not_assume_favourable_high_came_first(self):
        e = event()
        bars = bars_for(e)
        bars[0]["high"], bars[0]["low"] = "1300", "850"
        bars[1:] = [Poison(sourceEpoch=e["entry_epoch"] + i * 3600) for i in range(1, 5)]
        trade = K.simulate_trade(e, bars, object(), "base", "BUY")
        self.assertEqual(Decimal(trade["net_pnl"]), Decimal("-10.57"))
        self.assertEqual(Decimal(trade["mfe_lower_r"]), 0)
        self.assertGreater(Decimal(trade["mfe_upper_r"]), 2)
        self.assertEqual(Decimal(trade["mae_r"]), 1)
        self.assertTrue(trade["stop_bar_order_ambiguous"])
        self.assertIsNone(trade["exit_epoch"])
        self.assertEqual(trade["exit_interval_start_epoch"], e["entry_epoch"])
        self.assertEqual(trade["exit_interval_end_epoch"], e["entry_epoch"] + 3600)
        self.assertIsNone(trade["first_reach_lower_bar"]["1.00"])
        self.assertEqual(trade["first_reach_upper_bar"]["1.00"], 0)

    def test_sell_stop_bar_mae_does_not_follow_later_extreme(self):
        e = event(direction="SELL")
        bars = bars_for(e)
        bars[0]["high"], bars[0]["low"] = "2000", "700"
        trade = K.simulate_trade(e, bars, object(), "stress", "SELL")
        self.assertEqual(Decimal(trade["mae_r"]), 1)
        self.assertGreater(Decimal(trade["mfe_upper_r"]), 2)
        self.assertEqual(Decimal(trade["mfe_lower_r"]), 0)

    def test_zero_trend_cash_does_not_read_prices_or_charge_fee(self):
        e = event()
        bars = [Poison(sourceEpoch=e["entry_epoch"] + i * 3600) for i in range(5)]
        trade = K.simulate_trade(e, bars, object(), "base", "CASH")
        self.assertEqual(trade["fee"], "0")
        self.assertIsNone(trade["mae_r"])

    def test_timed_exit_beyond_stop_is_worse_exit_open_not_capped_loss(self):
        e = event()
        trade = K.simulate_trade(e, bars_for(e), "600", "base", "BUY")
        self.assertFalse(trade["stopped"])
        self.assertEqual(trade["exit_reason"], "TIME_EXIT")
        self.assertEqual(Decimal(trade["net_pnl"]), Decimal("-40.57"))
        self.assertTrue(trade["exit_beyond_protection"])

    def test_invalid_future_epoch_rejected_without_price_read(self):
        e = event()
        bars = [Poison(sourceEpoch=e["entry_epoch"] + i * 3600) for i in range(5)]
        bars[-1]["sourceEpoch"] += 1
        with self.assertRaisesRegex(K.PathError, "EXACT_ORDERED_PATH_EPOCHS"):
            K.simulate_trade(e, bars, object(), "base", "BUY")

    def test_entry_or_risk_changed_from_A_is_rejected(self):
        e = event()
        cases = [lambda x: x["cases"]["base"].update(buy_entry="1005"),
                 lambda x: x["cases"]["base"].update(buy_planned_loss="10.56"),
                 lambda x: x.update(volume="0.02"), lambda x: x.update(roundtrip_fee_per_lot="14")]
        for change in cases:
            altered = copy.deepcopy(e)
            change(altered)
            with self.assertRaises(K.PathError):
                K.simulate_trade(altered, bars_for(altered), "1025", "base", "BUY")

    def test_finite_positive_numeric_boundaries(self):
        for bad in (True, "NaN", "Infinity", None, ""):
            e = event()
            e["volume"] = bad
            with self.assertRaises(K.PathError):
                K.simulate_trade(e, bars_for(e), "1025", "base", "BUY")

    def test_optional_native_slope_must_match(self):
        e = event()
        with self.assertRaisesRegex(K.PathError, "MODEL_SLOPE_CONFLICT"):
            K.diagnose_event(e, bars_for(e), "1025", {"lossPerPriceUnitPerLot": "100"})

    def test_DST_clock_is_release_NY09_not_fixed_UTC_offset(self):
        e = event()
        e["release_date"], e["year"], e["phase"] = "2018-07-05", 2018, "2018-2020"
        # July09:00 New York is13:00UTC. A winter-style14:00 entry fails.
        from datetime import datetime, timezone
        e["entry_epoch"] = int(datetime(2018, 7, 5, 14, tzinfo=timezone.utc).timestamp())
        e["exit_epoch"] = e["entry_epoch"] + 5 * 3600
        e["path_epochs"] = [e["entry_epoch"] + i * 3600 for i in range(5)]
        with self.assertRaisesRegex(K.PathError, "ENTRY_NOT_EXACT_RELEASE_NY09"):
            K.simulate_trade(e, bars_for(e), "1025", "base", "BUY")
        e["entry_epoch"] -= 3600
        e["exit_epoch"] -= 3600
        e["path_epochs"] = [e["entry_epoch"] + i * 3600 for i in range(5)]
        self.assertEqual(K.simulate_trade(e, bars_for(e), "1025", "base", "BUY")["exit_reason"], "TIME_EXIT")


class SummaryTests(unittest.TestCase):
    def test_defined_pf_profit_loss_and_cash_denominators(self):
        values = []
        for side, net in (("BUY", "6"), ("SELL", "-2"), ("CASH", "0")):
            values.append({"side": side, "net_pnl": net, "stopped": False, "gap_fill": False,
                           "realized_loss_exceeds_planned": False, "mae_r": "0.2", "planned_loss": "10"})
        summary = K.performance(values)
        self.assertEqual(summary["pf"], {"status": "FINITE", "value": "3"})
        self.assertEqual(summary["net"], "4")
        self.assertEqual(summary["win_rate"], "0.5")
        self.assertEqual(summary["trade_count"], 2)
        self.assertEqual(summary["event_count"], 3)

    def test_perfect_or_empty_pf_never_silently_finite(self):
        trades = [{"side": "BUY", "net_pnl": "1", "stopped": False, "gap_fill": False,
                   "realized_loss_exceeds_planned": False, "mae_r": "0", "planned_loss": "10"}]
        self.assertEqual(K.performance(trades)["pf"]["status"], "INFINITE")
        self.assertEqual(K.performance([])["pf"]["status"], "UNDEFINED")

    def test_positive_B_only_still_leaves_C_and_edge_closed(self):
        result = K.summarize_events(successful_abstract_results())
        self.assertTrue(result["stage_b_passed"])
        self.assertEqual(result["stage_c"], "NOT_RUN")
        self.assertFalse(result["accepted_edge"])
        self.assertFalse(result["trading_authorized"])
        self.assertEqual(result["top_five_percent_trim"]["removed_count"], 3)
        self.assertEqual(Decimal(result["top_five_percent_trim"]["remaining_stress_q_net"]), 183)

    def test_single_nonpositive_chronological_phase_stops(self):
        results = successful_abstract_results()
        for item in results:
            if item["phase"] == "2021-2023":
                item["cases"]["stress"]["Q"]["net_pnl"] = "-1"
        verdict = K.summarize_events(results)
        self.assertIn("STRESS_PHASE_NET_NONPOSITIVE_2021-2023", verdict["stopping_conditions"])

    def test_strongest_fixed_direction_prevents_false_edge(self):
        results = successful_abstract_results()
        for item in results:
            item["cases"]["stress"]["BUY"]["net_pnl"] = item["cases"]["stress"]["Q"]["net_pnl"]
        verdict = K.summarize_events(results)
        self.assertIn("STRESS_PF_BASELINE_ADVANTAGE_BELOW_0_05", verdict["stopping_conditions"])
        self.assertIn("STRESS_MEAN_NET_ADVANTAGE_BELOW_0_02_BUDGET_R", verdict["stopping_conditions"])

    def test_undefined_cash_baseline_comparison_fails_closed(self):
        results = successful_abstract_results()
        for item in results:
            item["cases"]["stress"]["TREND"].update(side="CASH", net_pnl="0")
        verdict = K.summarize_events(results)
        self.assertIn("BASELINE_PF_COMPARISON_NOT_FINITE", verdict["stopping_conditions"])

    def test_top_five_percent_ceiling_and_trim_gate(self):
        results = successful_abstract_results()[:21]
        for item in results:
            item["cases"]["stress"]["Q"]["net_pnl"] = "-1"
        results[0]["cases"]["stress"]["Q"]["net_pnl"] = "100"
        verdict = K.summarize_events(results)
        self.assertEqual(verdict["top_five_percent_trim"]["removed_count"], 2)
        self.assertIn("TOP_FIVE_PERCENT_TRIM_NET_NONPOSITIVE", verdict["stopping_conditions"])

    def test_nominal_ruin_keeps_fixed_risk_arithmetic_explicit(self):
        trades = [{"side": "BUY", "net_pnl": x, "stopped": True, "gap_fill": True,
                   "realized_loss_exceeds_planned": True, "planned_loss": "25", "mae_r": str(max(0, -Decimal(x)) / 25)}
                  for x in ("-300", "-250", "100")]
        stats = K.performance(trades)
        self.assertTrue(stats["nominal_ruin"])
        self.assertEqual(stats["nominal_ruin_event_index"], 1)
        self.assertEqual(stats["model_final_equity"], "50")
        self.assertEqual(stats["max_model_drawdown"], "550")
        self.assertTrue(stats["fixed_risk_arithmetic_after_ruin_is_not_feasible_capital"])

    def test_positive_exit_balances_do_not_hide_intratrade_nominal_ruin(self):
        trades = [{"side": "BUY", "net_pnl": net, "stopped": False, "gap_fill": False,
                   "realized_loss_exceeds_planned": False, "planned_loss": "25", "mae_r": mae}
                  for net, mae in (("-480", "19.2"), ("5", "0.9"))]
        stats = K.performance(trades)
        self.assertEqual(stats["model_final_equity"], "25")
        self.assertFalse(stats["closing_balance_ruin"])
        self.assertTrue(stats["intratrade_ruin"])
        self.assertTrue(stats["nominal_ruin"])
        self.assertEqual(stats["intratrade_ruin_event_index"], 1)
        self.assertEqual(Decimal(stats["minimum_model_liquidation_equity"]), Decimal("-2.5"))

    def test_upper_MFE_bound_required_for_conclusive_entry_invalid(self):
        results = successful_abstract_results()
        for item in results:
            item["cases"]["stress"]["Q"].update(stopped=True, mfe_lower_r="0", mfe_upper_r="2", mae_r="1")
        report = K.summarize_events(results)
        self.assertNotIn("STRESS_CONCLUSIVE_ENTRY_INVALID", report["stopping_conditions"])
        for item in results:
            item["cases"]["stress"]["Q"]["mfe_upper_r"] = "0.20"
        report = K.summarize_events(results)
        self.assertIn("STRESS_CONCLUSIVE_ENTRY_INVALID", report["stopping_conditions"])

    def test_intratrade_ruin_reaches_same_frozen_B_ruin_gate(self):
        results = successful_abstract_results()
        first = results[0]["cases"]["stress"]["Q"]
        first.update(net_pnl="-480", planned_loss="25", mae_r="19.2")
        second = results[1]["cases"]["stress"]["Q"]
        second.update(net_pnl="5", planned_loss="25", mae_r="0.9")
        report = K.summarize_events(results)
        self.assertIn("STRESS_NOMINAL_MODEL_RUIN", report["stopping_conditions"])
        self.assertFalse(report["cases"]["stress"]["Q"]["closing_balance_ruin"])

    def test_duplicate_or_reordered_events_never_masquerade_as_independent(self):
        results = successful_abstract_results()
        with self.assertRaisesRegex(K.PathError, "DUPLICATE_EVENT"):
            K.summarize_events(results + [results[-1]])
        with self.assertRaisesRegex(K.PathError, "CHRONOLOGICAL"):
            K.summarize_events(list(reversed(results)))


if __name__ == "__main__":
    unittest.main()
