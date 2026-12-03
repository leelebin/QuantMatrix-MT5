import importlib.util
import json
import sys
import unittest
from datetime import date
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "us30-monthly-calendar-20261020.py"
SPEC = importlib.util.spec_from_file_location("us30_monthly_calendar_20261020", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)


class CalendarContractTests(unittest.TestCase):
    def test_official_annual_totals_include_special_closures(self):
        actual = MODULE.build_calendar()["annualTradingDays"]
        self.assertEqual(actual, {"2018": 251, "2019": 252, "2020": 253, "2021": 252,
                                  "2022": 251, "2023": 250, "2024": 252, "2025": 250})
        for value in ["2018-12-05", "2025-01-09"]:
            self.assertFalse(MODULE.session(date.fromisoformat(value))["tradingDay"])

    def test_juneteenth_and_no_federal_new_year_inference(self):
        self.assertTrue(MODULE.session(date(2021, 6, 18))["tradingDay"])
        self.assertFalse(MODULE.session(date(2022, 6, 20))["tradingDay"])
        self.assertFalse(MODULE.session(date(2023, 6, 19))["tradingDay"])
        self.assertTrue(MODULE.session(date(2021, 12, 31))["eligible10To15"])
        self.assertTrue(MODULE.session(date(2020, 7, 2))["eligible10To15"])

    def test_real_dst_conversion_at_march_and_november_boundaries(self):
        for value, entry, exit_time in [
            ("2024-03-08", "15:00:00Z", "20:00:00Z"),
            ("2024-03-11", "14:00:00Z", "19:00:00Z"),
            ("2024-11-01", "14:00:00Z", "19:00:00Z"),
            ("2024-11-04", "15:00:00Z", "20:00:00Z"),
        ]:
            item = MODULE.session(date.fromisoformat(value))
            self.assertEqual(item["entryUtc"], f"{value}T{entry}")
            self.assertEqual(item["exitUtc"], f"{value}T{exit_time}")

    def test_early_close_keeps_original_tom_ordinal_without_substitution(self):
        cycle = MODULE.canonical_cycle(2019, 6)
        self.assertEqual(cycle["canonicalDates"], ["2019-06-28", "2019-07-01", "2019-07-02", "2019-07-03"])
        last = cycle["events"][-1]
        self.assertEqual(last["tomOrdinal"], 3)
        self.assertTrue(last["earlyClose"])
        self.assertFalse(last["eligible10To15"])
        self.assertIsNone(last["exitUtc"])
        self.assertEqual(last["sessionCloseUtc"], "2019-07-03T17:00:00Z")
        self.assertNotIn("2019-07-05", [item["date"] for item in cycle["eligibleEvents"]])

    def test_december_2018_special_holiday_moves_following_ordinal(self):
        cycle = MODULE.canonical_cycle(2018, 11)
        self.assertEqual(cycle["canonicalDates"], ["2018-11-30", "2018-12-03", "2018-12-04", "2018-12-06"])

    def test_known_early_close_month_end_is_retained_but_not_executed(self):
        cycle = MODULE.canonical_cycle(2025, 11)
        self.assertEqual(cycle["events"][0]["date"], "2025-11-28")
        self.assertEqual(cycle["events"][0]["tomOrdinal"], -1)
        self.assertFalse(cycle["events"][0]["eligible10To15"])
        self.assertEqual([event["date"] for event in cycle["eligibleEvents"]], ["2025-12-01", "2025-12-02", "2025-12-03"])

    def test_boundary_does_not_request_2026_or_relabel_january_2018_controls(self):
        report = MODULE.build_calendar()
        self.assertEqual(report["potentialCycles"], 96)
        self.assertEqual(report["completeCalendarCycles"], 95)
        self.assertFalse(report["cycles"][-1]["completeCalendarCycle"])
        self.assertEqual(report["cycles"][-1]["exclusionReasons"], ["FOLLOWING_MONTH_OUTSIDE_FROZEN_RANGE_NO_2026"])
        first = report["tradingDays"][0]
        self.assertTrue(first["isTomCalendarDate"])
        self.assertEqual(first["tomCycleId"], "2017-12")
        self.assertFalse(first["inFrozenCompleteTomCycle"])
        with self.assertRaises(ValueError):
            MODULE.session(date(2026, 1, 1))

    def test_support_reports_partial_cycle_and_four_day_sensitivity_honestly(self):
        report = MODULE.build_calendar()
        self.assertEqual(report["canonicalTomEvents"], 380)
        self.assertEqual(report["eligibleTomEventsCalendarOnly"], 372)
        self.assertEqual(len(report["earlyCloseTomExclusions"]), 8)
        self.assertEqual(report["support"]["phaseCycles"], {"2018-2020": 36, "2021-2023": 36, "2024-2025": 23})
        self.assertTrue(report["support"]["pass"])
        strict = report["strictFourFullSessionSensitivity"]
        self.assertEqual(strict["executableCycles"], 87)
        self.assertEqual(strict["phaseCycles"], {"2018-2020": 33, "2021-2023": 35, "2024-2025": 19})
        self.assertFalse(strict["pass"])
        self.assertFalse(report["promotionEligible"])

    def test_canonical_cycle_requires_three_full_sessions_not_just_one(self):
        cycle = MODULE.canonical_cycle(2025, 11)
        self.assertEqual(len(cycle["eligibleEvents"]), 3)
        self.assertTrue(cycle["executableRetainedCycle"])
        self.assertEqual(MODULE.support_gate([cycle])["minimumFullSessionsPerCycle"], 3)
        cycle["eligibleEvents"] = cycle["eligibleEvents"][:2]
        self.assertEqual(MODULE.support_gate([cycle])["executableCycles"], 0)

    def test_no_closure_is_imported_from_a_future_announcement(self):
        report = MODULE.build_calendar()
        for item in report["closedHolidays"]:
            self.assertLess(item["sourcePublished"], item["date"])
        for year, source_id in MODULE.YEAR_SOURCE.items():
            self.assertLess(MODULE.SOURCE_PUBLISHED[source_id], f"{year}-01-01")
        bush = next(item for item in report["closedHolidays"] if item["date"] == "2018-12-05")
        carter = next(item for item in report["closedHolidays"] if item["date"] == "2025-01-09")
        self.assertEqual(bush["sourcePublished"], "2018-12-01")
        self.assertEqual(carter["sourcePublished"], "2024-12-30")

    def test_regime_switch_is_metadata_only(self):
        self.assertEqual(MODULE.session(date(2024, 5, 24))["settlementRegime"], "T_PLUS_2")
        self.assertEqual(MODULE.session(date(2024, 5, 28))["settlementRegime"], "T_PLUS_1")
        self.assertEqual(MODULE.session(date(2024, 5, 24))["direction"], "BUY")
        self.assertEqual(MODULE.session(date(2024, 5, 28))["direction"], "BUY")

    def test_source_registry_covers_every_applied_year_and_special_date(self):
        source = json.loads(MODULE.SOURCE_FILE.read_text(encoding="utf-8"))
        ids = {item["id"] for item in source["references"]}
        self.assertTrue(set(MODULE.YEAR_SOURCE.values()) <= ids)
        self.assertTrue({item["sourceId"] for item in MODULE.SPECIAL_CLOSURES.values()} <= ids)
        self.assertEqual(sum(len(values.split()) for values in MODULE.EARLY_CLOSE_MONTH_DAYS.values()), 18)


if __name__ == "__main__":
    unittest.main()
