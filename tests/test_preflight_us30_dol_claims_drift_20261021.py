"""Synthetic contracts only: no source PDF, market file, HTTP or MT5 access."""
import copy
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
import hashlib
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

PROJECT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("dol_e0_test", PROJECT / "scripts/preflight-us30-dol-claims-drift-20261021.py")
G = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(G)
D = Decimal


def source(day, amount=100000):
    day = date.fromisoformat(day) if isinstance(day, str) else day
    embargo = datetime.combine(day, time(8, 30), G.NY).astimezone(G.UTC)
    reference = day - timedelta(days=(day.weekday() - 5) % 7)
    identifier = hashlib.sha256(("synthetic-document-" + day.isoformat()).encode()).hexdigest()
    metadata = {"status": "VALID_EXPLICIT_OFFSET", "timezone_known": True,
                "later_than_scheduled_embargo": False, "utc": (embargo - timedelta(days=2)).isoformat()}
    return {"capture_accepted": True, "schema_valid": True, "text_schema_valid": True,
            "source_contract_valid": True, "source_identity_conflict": False,
            "raw_sha256_verified": True, "document_id": identifier, "pdf_sha256": identifier,
            "release_date": day.isoformat(), "release_weekday": day.strftime("%A"),
            "release_time_local": "08:30", "canonical_timezone": "America/New_York",
            "scheduled_embargo_utc": embargo.isoformat(), "observation_week_ending": reference.isoformat(),
            "initial_claims_advance_sa": amount, "pdf_metadata": {"creation": dict(metadata), "modification": dict(metadata)}}


def weekly(first="2020-01-02", count=12, amounts=None):
    start = date.fromisoformat(first)
    return [source(start + timedelta(days=7 * index), amounts[index] if amounts is not None else 100000 + 100 * index)
            for index in range(count)]


def full_source():
    start, end = date(2018, 1, 4), date(2025, 12, 31)
    return [source(start + timedelta(days=7 * index), 100000 + 100 * index)
            for index in range((end - start).days // 7 + 1)]


def chain(rows):
    return G.build_four_week_events(G.adapt_source_rows(rows, unit="CLAIMS_COUNT"))


def calendar_event(day="2020-02-06"):
    items = chain(weekly("2020-01-02", 6))["events"]
    event = next(x for x in items if x["release_date"] == day)
    return G.calendar_preflight([event])["events"][0]


def model():
    return {"point": D("0.1"), "trade_tick_size": D("0.1"), "volume_min": D("0.01"),
            "volume_max": D("100"), "volume_step": D("0.01"), "lossPerPriceUnitPerLot": D("10"),
            "minimumStopDistance": D("0")}


class PricePoison(dict):
    def __getitem__(self, key):
        if key in ("open", "high", "low", "close", "spread"):
            raise AssertionError("UNPERMITTED_PRICE_" + key)
        return super().__getitem__(key)
    def get(self, key, default=None):
        if key in ("open", "high", "low", "close", "spread"):
            raise AssertionError("UNPERMITTED_PRICE_" + key)
        return super().get(key, default)


class EntryPoison(dict):
    def __getitem__(self, key):
        if key in ("high", "low", "close", "spread"):
            raise AssertionError("UNPERMITTED_ENTRY_" + key)
        return super().__getitem__(key)
    def get(self, key, default=None):
        if key in ("high", "low", "close", "spread"):
            raise AssertionError("UNPERMITTED_ENTRY_" + key)
        return super().get(key, default)


def prices(event=None, half_range=20, gap=False, center_change=False):
    event = event or calendar_event()
    entry = event["entry_epoch"]
    rows = []
    for index in range(24):
        stamp = entry - (24 - index) * 3600
        if gap and index < 12:
            stamp -= 48 * 3600
        center = 1050 if center_change and index >= 12 else 1000
        rows.append({"sourceEpoch": stamp, "time": stamp, "open": center,
                     "high": center + half_range, "low": center - half_range, "close": center, "spread": 0})
    rows.append(EntryPoison(sourceEpoch=entry, time=entry, open=1000, high=999999, low=1, close=333, spread=999999))
    for offset in range(1, 6):
        stamp = entry + offset * 3600
        rows.append(PricePoison(sourceEpoch=stamp, time=stamp))
    return rows


class SourceTests(unittest.TestCase):
    def test_exact_integer_q_positive_negative_tie(self):
        for amount, expected, direction in ((101000, 4000, "SELL"), (99000, -4000, "BUY"), (100000, 0, "CASH")):
            result = chain(weekly(count=5, amounts=[100000] * 4 + [amount]))
            event = (result["events"] + result["zero_q"])[0]
            self.assertEqual((event["q_numerator"], event["direction"]), (expected, direction))
            self.assertEqual(len(result["rejected"]), 4)

    def test_later_revision_and_four_week_average_cannot_change_q(self):
        rows = weekly(count=6)
        before = chain(rows)
        for row in rows:
            row["prior_week_revision_details"] = {"revised": 999999999}
            row["four_week_average"] = -123
        self.assertEqual(chain(rows), before)

    def test_one_missing_own_week_breaks_current_and_following_four(self):
        rows = weekly(count=12)
        removed_reference = rows[5]["observation_week_ending"]
        result = chain(rows[:5] + rows[6:])
        self.assertEqual(len(result["events"]), 3)
        broken = [x for x in result["rejected"] if removed_reference in x["missing_reference_weeks"]]
        self.assertEqual(len(broken), 4)
        self.assertTrue(all(x["reason"] == "BROKEN_OWN_FIRSTPRINT_CHAIN" for x in broken))

    def test_seven_unpublished_weeks_do_not_become_four_preceding_files(self):
        rows = weekly("2025-08-28", 18)
        kept = rows[:5] + rows[12:]
        result = chain(kept)
        resumed = rows[12]["release_date"]
        first_valid_after = rows[16]["release_date"]
        dates = {x["release_date"] for x in result["events"]}
        self.assertNotIn(resumed, dates)
        self.assertIn(first_valid_after, dates)
        self.assertEqual(sum(x["release_date"] >= resumed for x in result["rejected"]), 4)

    def test_late_or_unknown_metadata_inadmissible_without_repair(self):
        for label in ("creation", "modification"):
            for field, value in (("timezone_known", False), ("later_than_scheduled_embargo", True), ("status", "VALID_PARTIAL_PRECISION")):
                row = source("2020-01-02")
                row["pdf_metadata"][label][field] = value
                result = G.adapt_source_rows([row], unit="CLAIMS_COUNT")
                self.assertEqual(len(result["accepted"]), 0)
                self.assertEqual(len(result["rejected"]), 1)

    def test_duplicates_stop_even_when_second_source_is_inadmissible(self):
        first, second = source("2020-01-02"), source("2020-01-02")
        second["capture_accepted"] = False
        result = G.adapt_source_rows([first, second], unit="CLAIMS_COUNT")
        self.assertFalse(result["pass"])
        self.assertEqual(result["status"], "STOP_SOURCE_DUPLICATE_IDENTITY")
        self.assertEqual(len(result["duplicates"]), 2)

    def test_wrong_units_bool_claim_and_header_mismatch_rejected(self):
        rows = [source("2020-01-02") for _ in range(4)]
        rows[0]["unit"] = "THOUSANDS"
        rows[1]["initial_claims_advance_sa"] = True
        rows[2]["scheduled_embargo_utc"] = "2020-01-02T08:30:00+00:00"
        rows[3]["release_weekday"] = "Wednesday"
        for row in rows:
            result = G.adapt_source_rows([row], unit="CLAIMS_COUNT")
            self.assertEqual(len(result["accepted"]), 0)

    def test_previously_unavailable_own_source_does_not_enter_chain(self):
        result = G.adapt_source_rows(weekly(count=5), unit="CLAIMS_COUNT")
        result["accepted"][0]["release_date"] = "2020-12-31"
        built = G.build_four_week_events(result)
        self.assertEqual(len(built["events"]), 0)
        self.assertIn("PRIOR_OWN_FIRSTPRINT_NOT_YET_RELEASED", [x["reason"] for x in built["rejected"]])


class TimeTests(unittest.TestCase):
    def test_sample_total_and_all_phase_boundaries(self):
        def items(a, b, c):
            return ([{"release_date": "2019-01-03"}] * a + [{"release_date": "2022-01-06"}] * b
                    + [{"release_date": "2025-01-02"}] * c)
        self.assertTrue(G.sample_gate(items(100, 100, 100))["pass"])
        self.assertFalse(G.sample_gate(items(89, 111, 100))["pass"])
        self.assertFalse(G.sample_gate(items(101, 89, 110))["pass"])
        self.assertFalse(G.sample_gate(items(120, 121, 59))["pass"])
        self.assertFalse(G.sample_gate(items(100, 100, 99))["pass"])

    def test_winter_summer_and_wednesday_exact_entry_utc(self):
        for day, hour in (("2020-02-06", 14), ("2020-07-09", 13), ("2024-11-27", 14)):
            row = G.source_row(source(day), "CLAIMS_COUNT")
            row.update(direction="SELL", q_numerator=1, phase=G.phase_for(day), year=int(day[:4]))
            result = G.calendar_preflight([row])["events"][0]
            self.assertEqual(datetime.fromtimestamp(result["entry_epoch"], G.UTC).hour, hour)
            self.assertEqual(result["model_available_epoch"], result["entry_epoch"])
            self.assertEqual(result["exit_epoch"] - result["entry_epoch"], 18000)

    def test_full_closure_and_early_close_are_shared_calendar_exclusions(self):
        events = []
        for day in ("2025-01-09", "2019-12-24"):
            row = G.source_row(source(day), "CLAIMS_COUNT")
            row.update(direction="BUY", q_numerator=-1, phase=G.phase_for(day))
            events.append(row)
        result = G.calendar_preflight(events)
        self.assertEqual(len(result["events"]), 0)
        self.assertEqual([x["reason"] for x in result["rejected"]], ["NYSE_FULL_CLOSURE", "NYSE_CLOSE_BEFORE_14_ET"])

    def test_timestamp_missing_exact_exit_never_reads_prices(self):
        event = calendar_event()
        rows = [PricePoison(sourceEpoch=t, time=t) for t in event["path_epochs"]]
        result = G.timestamp_preflight([event], rows)
        self.assertEqual(len(result["events"]), 0)
        self.assertEqual(result["rejected"][0]["missing_epochs"], [event["exit_epoch"]])

    def test_duplicate_unordered_and_future_source_timestamps_fail(self):
        event = calendar_event()
        rows = [PricePoison(sourceEpoch=t, time=t) for t in event["path_epochs"]]
        for bad in (rows + [rows[-1]], list(reversed(rows)), [PricePoison(sourceEpoch=G.CUTOFF, time=G.CUTOFF)]):
            with self.assertRaises(G.GateError):
                G.TimestampView(bad)


class FeatureRiskTests(unittest.TestCase):
    def test_common_side_cost_volume_known_geometry_and_poisoned_future(self):
        event = calendar_event()
        result = G.feature_risk_event(G.TimestampView(prices(event)), event, G.validate_model(model()))
        self.assertEqual(result["atr14"], "40")
        self.assertEqual(result["volume"], "0.03")
        self.assertEqual(result["buy_bid_stop"], "940.0")
        self.assertEqual(result["sell_ask_stop"], "1060.0")
        self.assertEqual(D(result["cases"]["stress"]["buy_planned_loss"]), D("21.21"))
        self.assertEqual(D(result["cases"]["stress"]["sell_planned_loss"]), D("19.41"))
        self.assertEqual(result["trend_direction"], "CASH")
        self.assertEqual(result["spread_source_closed_epoch"], event["entry_epoch"])
        for case in result["cases"].values():
            self.assertLessEqual(D(case["buy_planned_loss"]), 25)
            self.assertLessEqual(D(case["sell_planned_loss"]), 25)

    def test_active_bar_gap_preserved_and_cross_gap_true_range_used(self):
        event = calendar_event()
        result = G.feature_risk_event(G.TimestampView(prices(event, gap=True, center_change=True)), event, G.validate_model(model()))
        self.assertEqual(D(result["atr14"]), D(590) / D(14))
        self.assertEqual(result["trend_direction"], "BUY")
        self.assertEqual(len(result["history_gaps"]), 1)
        self.assertEqual(result["history_gaps"][0]["unobserved_seconds"], 48 * 3600)
        self.assertGreater(result["history_oldest_age_seconds"], 24 * 3600)

    def test_stale_last_bar_rejected_before_entry_price(self):
        event = calendar_event()
        rows = prices(event)
        rows.pop(23)
        # Retain enough old observations: a stale last bar, not warmup failure.
        first = dict(rows[0])
        first.update(sourceEpoch=first["sourceEpoch"] - 3600, time=first["time"] - 3600)
        rows.insert(0, first)
        rows[24] = PricePoison(sourceEpoch=event["entry_epoch"], time=event["entry_epoch"])
        with self.assertRaisesRegex(G.GateError, "LATEST_CLOSED_BAR_NOT_EXACT_09"):
            G.feature_risk_event(G.TimestampView(rows), event, G.validate_model(model()))

    def test_strict_minimum_lot_boundary_never_rounds_up(self):
        event = calendar_event()
        permitted = G.feature_risk_event(G.TimestampView(prices(event, half_range=D("79.5"))), event, G.validate_model(model()))
        self.assertEqual(permitted["volume"], "0.01")
        with self.assertRaisesRegex(G.GateError, "STRICT_BUDGET_BELOW_MIN_VOLUME"):
            G.feature_risk_event(G.TimestampView(prices(event, half_range=80)), event, G.validate_model(model()))

    def test_outward_tick_rounding_and_broker_volume_maximum(self):
        event = calendar_event()
        limited = model()
        limited["volume_max"] = D("0.01")
        result = G.feature_risk_event(G.TimestampView(prices(event, half_range=D("20.031"))), event, G.validate_model(limited))
        self.assertEqual(result["buy_bid_stop"], "939.9")
        self.assertEqual(result["sell_ask_stop"], "1060.1")
        self.assertEqual(result["volume"], "0.01")

    def test_large_known_spread_rejects_short_geometry_in_both_directions(self):
        event = calendar_event()
        rows = prices(event)
        rows[23]["spread"] = 400
        with self.assertRaisesRegex(G.GateError, "SHORT_SYNTHETIC_ASK_NOT_BELOW_STOP"):
            G.feature_risk_event(G.TimestampView(rows), event, G.validate_model(model()))

    def test_invalid_closed_geometry_and_spread_rejected(self):
        event = calendar_event()
        for field, value in (("high", 999), ("spread", -1), ("spread", True)):
            rows = prices(event)
            rows[23][field] = value
            result = G.feature_risk_preflight(G.TimestampView(rows), [event], model())
            self.assertEqual(len(result["events"]), 0)
            self.assertEqual(len(result["rejected"]), 1)
            self.assertEqual(result["gate"]["feature_rejection_count"], 1)
            self.assertEqual(result["gate"]["risk_rejection_count"], 0)

    def test_more_than_half_risk_rejection_is_strict(self):
        # A combined timestamp view with two independent synthetic dates.
        good = calendar_event()
        bad = {**good, "event_id": "second-event", "entry_epoch": good["entry_epoch"] + 7 * 86400,
               "exit_epoch": good["exit_epoch"] + 7 * 86400}
        bad["path_epochs"] = [value + 7 * 86400 for value in good["path_epochs"]]
        view = G.TimestampView(prices(good) + prices(bad, half_range=80))
        at_half = G.feature_risk_preflight(view, [good, bad], model())["gate"]
        over_half = G.feature_risk_preflight(view, [good, bad, {**bad, "event_id": "third-event"}], model())["gate"]
        self.assertFalse(at_half["majority_risk_rejection"])
        self.assertTrue(over_half["majority_risk_rejection"])


class OrchestrationTests(unittest.TestCase):
    def test_valuation_adapter_rejects_alternative_source_before_old_fallback(self):
        class FrozenHelper:
            ADJUDICATED_RECEIPT_SHA = "a" * 64
            FROZEN_RECOVERY_RAW_SHA = "b" * 64
            RECOVERY_ID = "synthetic-recovery"
            def validate_receipt(self, receipt):
                raise AssertionError("OLD_HELPER_CALLED_BEFORE_IDENTITY_GATE")
        with patch.object(G, "import_frozen", return_value=FrozenHelper()):
            with self.assertRaisesRegex(G.GateError, "ONLY_FROZEN_MODE4"):
                G.validate_current_model({}, {}, receipt_sha="c" * 64)
            with self.assertRaisesRegex(G.GateError, "ONLY_FROZEN_RECOVERY"):
                G.validate_current_model({"identity": "old-source", "raw": {"sha256": "b" * 64}}, {}, receipt_sha="a" * 64)
            with self.assertRaisesRegex(G.GateError, "ONLY_FROZEN_RECOVERY"):
                G.validate_current_model({"identity": "synthetic-recovery", "raw": {"sha256": "d" * 64}}, {}, receipt_sha="a" * 64)

    def test_full_synthetic_pass_has_no_outcome_access_and_loads_in_order(self):
        sources = full_source()
        source_events = chain(sources)["events"]
        calendar_events = G.calendar_preflight(source_events)["events"]
        market = {}
        for event in calendar_events:
            for row in prices(event):
                market[row["sourceEpoch"]] = row
        calls = []
        def source_loader():
            calls.append("source")
            return sources
        def market_loader():
            calls.append("timestamps")
            return [market[stamp] for stamp in sorted(market)]
        def valuation_loader():
            calls.append("valuation")
            return model()
        result = G.run_preflight(source_loader, market_loader, valuation_loader)
        self.assertTrue(result["pass"])
        self.assertEqual(result["status"], "PASS_CONDITIONAL_E0_SUPPORT_RISK_ONLY")
        self.assertEqual(calls, ["source", "timestamps", "valuation"])
        self.assertGreaterEqual(len(result["events"]), 300)
        self.assertFalse(result["outcome_prices_read"])
        self.assertFalse(result["pnl_computed"])
        self.assertFalse(result["accepted_edge"])

    def test_source_support_stop_never_calls_market_or_valuation(self):
        def poison():
            raise AssertionError("LATER_LOADER_CALLED")
        result = G.run_preflight(lambda: weekly(count=8), poison, poison)
        self.assertEqual(result["status"], "STOP_SOURCE_SIGNAL_SUPPORT")
        self.assertFalse(result["market_data_read"])
        self.assertFalse(result["market_prices_read"])

    def test_duplicate_source_stop_never_calls_market(self):
        row = source("2020-01-02")
        def poison():
            raise AssertionError("LATER_LOADER_CALLED")
        result = G.run_preflight(lambda: [row, copy.deepcopy(row)], poison, poison)
        self.assertEqual(result["status"], "STOP_SOURCE_DUPLICATE_IDENTITY")

    def test_timestamp_support_stop_never_calls_valuation_or_price(self):
        def poison():
            raise AssertionError("MODEL_OR_PRICE_CALLED")
        result = G.run_preflight(full_source, lambda: [], poison)
        self.assertEqual(result["status"], "STOP_TIMESTAMP_SUPPORT")
        self.assertTrue(result["market_data_read"])
        self.assertFalse(result["market_prices_read"])
        self.assertFalse(result["valuation_loaded"])


if __name__ == "__main__":
    unittest.main()
