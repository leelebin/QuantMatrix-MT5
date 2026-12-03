"""Synthetic metadata ordering/access boundaries; no real auctions or markets."""
from collections.abc import Mapping
from datetime import date, timedelta
import importlib.util
from pathlib import Path
import unittest


PROJECT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("treasury_metadata_synthetic", PROJECT / "scripts/diagnose-treasury-nominal-metadata-support-20261023.py")
C = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(C)


def record(day, suffix="a", **changes):
    return {"cusip": day[:10] + suffix, "competitiveAuctionCloseDate": day,
            "competitiveAuctionCloseTime": "01:00 PM", "securityType": "Note", "type": "Note",
            "originalSecurityTerm": "2-Year", "reopening": "No", "floatingRate": "No", "inflationProtected": "No", **changes}


def history(days=None, **changes):
    days = days or ["2018-01-02", "2018-01-03", "2018-01-04", "2018-01-05"]
    return [record(day, **changes) for day in days]


class Calendar:
    def __init__(self, closed=(), early=()):
        self.closed, self.EARLY_CLOSES, self.calls = set(closed), set(early), []
    def closure(self, day):
        self.calls.append(day)
        return {"reason": "synthetic"} if day in self.closed else None
    def __getattr__(self, key):
        raise AssertionError("Forbidden TOM/calendar field: " + key)


class Guarded(Mapping):
    def __init__(self, values):
        self.values, self.reads = values, []
    def __iter__(self): return iter(self.values)
    def __len__(self): return len(self.values)
    def __getitem__(self, key):
        if key not in C.FIELDS:
            raise AssertionError("Non-core/amount field value read: " + key)
        self.reads.append(key)
        return self.values[key]


class MetadataTests(unittest.TestCase):
    def diagnose(self, rows, calendar=None):
        return C.diagnose_metadata(rows, Calendar() if calendar is None else calendar)

    def test_known_excluded_classes_need_no_term_reopen_or_clock(self):
        rows = [record("2018-01-02", "bill", securityType="Bill", type="unknown", originalSecurityTerm=None, reopening=None, competitiveAuctionCloseTime=None),
                record("2018-01-03", "cmb", type="CMB", securityType=None, floatingRate=None, inflationProtected=None),
                record("2018-01-04", "tips", type="TIPS", originalSecurityTerm=None, reopening=None, competitiveAuctionCloseTime=None),
                record("2018-01-05", "frn", type="FRN", originalSecurityTerm=None, reopening=None, competitiveAuctionCloseTime=None),
                record("2018-01-06", "infl", type="unknown", inflationProtected="Yes"),
                record("2018-01-07", "float", type="unknown", floatingRate="Yes"),
                record("2018-01-08", "20", type="Bond", securityType="Bond", originalSecurityTerm="20-Year", competitiveAuctionCloseTime=None)]
        result = self.diagnose(rows)
        self.assertTrue(result["metadataContractPass"])
        self.assertEqual(result["support"]["inScopeRecords"], 0)
        self.assertEqual(len(result["sourceDecisions"]), len(rows))
        self.assertTrue(all(not item["inScope"] and item["exclusionReason"] for item in result["sourceDecisions"]))
        self.assertFalse(result["upperBoundPass"])

    def test_unknown_potential_coupon_is_global_stop_not_deletion(self):
        mutations = [{"type": "note"}, {"type": "Bond"}, {"floatingRate": ""}, {"inflationProtected": None},
                     {"reopening": "Maybe"}, {"originalSecurityTerm": "29-Year 11-Month"}, {"originalSecurityTerm": []}]
        for mutation in mutations:
            result = self.diagnose(history() + [record("2018-01-08", **mutation)])
            self.assertFalse(result["metadataContractPass"])
            self.assertEqual(result["status"], "STOP_SOURCE_METADATA_UNCLASSIFIED")
            self.assertIsNone(result["support"])

    def test_date_and_CUSIP_validate_even_exclusions_and_normalized_duplicates(self):
        for mutation in ({"cusip": " "}, {"competitiveAuctionCloseDate": "2018-01-03junk"}, {"competitiveAuctionCloseDate": "2026-01-02"}):
            self.assertFalse(self.diagnose([record("2018-01-02", type="Bill", **mutation)])["metadataContractPass"])
        rows = [record("2018-01-02", cusip="SAME"), record("2018-01-02T12:00:00Z", cusip="SAME", issueDate="2018-02-01")]
        result = self.diagnose(rows)
        self.assertEqual(result["errorCode"], "DUPLICATE_CALENDAR_IDENTITY")

    def test_clock_convention_optional_zero_noon_midnight_and_unknown_global_stop(self):
        for value, expected in (("1:00 PM", 780), ("01:00 PM", 780), ("12:00 PM", 720), ("12:00 AM", 0)):
            self.assertEqual(C.clock_minutes(value), expected)
        for value in ("13:00", "01:00 pm", "1:00  PM", "00:30 AM", "01:60 PM", None):
            with self.assertRaises(C.MetadataError): C.clock_minutes(value)
            self.assertFalse(self.diagnose([record("2018-01-02", competitiveAuctionCloseTime=value)])["metadataContractPass"])

    def test_same_bucket_same_day_is_global_ambiguity_even_different_deadlines(self):
        rows = [record("2018-01-02", "a", competitiveAuctionCloseTime="11:30 AM"), record("2018-01-02", "b")]
        result = self.diagnose(rows)
        self.assertEqual(result["status"], "STOP_MULTI_SAME_BUCKET_DATE")
        self.assertIsNone(result["support"])

    def test_latest_cluster_selected_before_warmup_no_earlier_fallback(self):
        rows = history() + [record("2018-01-08", "early", competitiveAuctionCloseTime="11:30 AM"),
                            record("2018-01-08", "latest", originalSecurityTerm="3-Year")]
        result = self.diagnose(rows)
        final = result["decisions"][-1]
        self.assertEqual(final["clusterRecordIds"], [5])
        self.assertFalse(final["warmupPass"])
        self.assertEqual(result["support"]["eligibleUpperBoundDays"], 0)

    def test_four_immediately_prior_dates_exact_bucket_and_no_future_history(self):
        rows = history() + [record("2018-01-08"), record("2018-01-09", reopening="Yes"), record("2018-01-10")]
        result = self.diagnose(rows)
        self.assertEqual(result["decisions"][-1]["priorMetadataIds"][6], [1, 2, 3, 4])
        self.assertFalse(result["decisions"][-2]["warmupPass"])
        first = next(item for item in result["decisions"] if item["date"] == "2018-01-02")
        self.assertEqual(first["priorMetadataIds"][0], [])

    def test_closed_and_early_close_sources_stay_in_prior_history(self):
        rows = history() + [record("2018-01-08"), record("2018-01-09"), record("2018-01-10")]
        cal = Calendar(closed={date(2018, 1, 8)}, early={date(2018, 1, 9)})
        result = self.diagnose(rows, cal)
        self.assertEqual(result["support"]["eligibleUpperBoundDays"], 1)
        self.assertEqual(result["decisions"][-1]["priorMetadataIds"][6], [2, 3, 4, 5])
        self.assertEqual(cal.calls, [date(2018, 1, 8), date(2018, 1, 9), date(2018, 1, 10)])

    def test_late_deadline_sources_remain_priors_and_boundary_is_inclusive(self):
        rows = history(competitiveAuctionCloseTime="02:00 PM") + [record("2018-01-08", competitiveAuctionCloseTime="01:30 PM"),
                record("2018-01-09", competitiveAuctionCloseTime="01:31 PM"), record("2018-01-10")]
        result = self.diagnose(rows)
        self.assertTrue(result["decisions"][-3]["eligibleUpperBoundDay"])
        self.assertFalse(result["decisions"][-2]["deadlinePlus30By14Pass"])
        self.assertEqual(result["decisions"][-1]["priorMetadataIds"][6], [2, 3, 4, 5])

    def test_earlier_members_ignored_for_cluster_still_enter_history(self):
        rows = history() + [record("2018-01-08", "early", competitiveAuctionCloseTime="11:30 AM"),
                            record("2018-01-08", "later", originalSecurityTerm="3-Year"), record("2018-01-09")]
        result = self.diagnose(rows)
        self.assertFalse(result["decisions"][-2]["warmupPass"])
        self.assertEqual(result["decisions"][-1]["priorMetadataIds"][6], [1, 2, 3, 4])
        self.assertTrue(result["decisions"][-1]["eligibleUpperBoundDay"])

    def test_tied_complete_cluster_counts_as_one_independent_day(self):
        rows = history() + history(originalSecurityTerm="3-Year", cusip="other")
        # Distinct same-date buckets are allowed; CUSIP/date must remain unique.
        rows += [record("2018-01-08", "two"), record("2018-01-08", "three", originalSecurityTerm="3-Year")]
        result = self.diagnose(rows)
        self.assertTrue(result["metadataContractPass"])
        self.assertEqual(result["support"]["eligibleUpperBoundDays"], 1)
        self.assertEqual(len(result["decisions"][-1]["clusterRecordIds"]), 2)

    def test_source_input_order_does_not_choose_a_different_cluster(self):
        rows = history() + [record("2018-01-08", "early", competitiveAuctionCloseTime="11:30 AM"),
                            record("2018-01-08", "late", originalSecurityTerm="3-Year"), record("2018-01-09")]
        forward, reverse = self.diagnose(rows), self.diagnose(list(reversed(rows)))
        self.assertEqual(forward["support"], reverse["support"])
        self.assertEqual([(x["date"], x["warmupPass"]) for x in forward["decisions"]], [(x["date"], x["warmupPass"]) for x in reverse["decisions"]])

    def test_frozen_total_and_phase_floors_cannot_be_satisfied_by_one_phase(self):
        rows = [record((date(2018, 1, 1) + timedelta(days=n)).isoformat()) for n in range(310)]
        result = self.diagnose(rows)
        self.assertEqual(result["support"]["frozenFloors"], {"total": 300, "2018-2020": 90, "2021-2023": 90, "2024-2025": 60})
        self.assertTrue(result["support"]["gates"]["total"])
        self.assertFalse(result["upperBoundPass"])
        self.assertEqual(result["status"], "STOP_METADATA_CEILING_BELOW_FROZEN_FLOOR")

    def test_synthetic_pass_is_only_metadata_upper_bound(self):
        rows = [record((date(year, 1, 1) + timedelta(days=n)).isoformat()) for year in (2018, 2021, 2024) for n in range(105)]
        result = self.diagnose(rows)
        self.assertTrue(result["upperBoundPass"])
        self.assertEqual(result["support"]["eligibleUpperBoundDays"], 311)
        self.assertEqual(result["status"], "PASS_METADATA_CEILING_ONLY_NOT_EXECUTABLE_SUPPORT")
        for key in ("qComputed", "marketDataRead", "riskSupportChecked", "publicationTimeCertified", "amountFieldsAccessed"):
            self.assertFalse(result[key])

    def test_guarded_projection_allows_only_eighteen_names_and_nine_value_reads(self):
        self.assertEqual(len(C.ALLOWED_FIELDS), 18)
        guarded = Guarded({**record("2018-01-02"), "updatedTimestamp": object(), "treasuryAuctionResultsXmlFileName": object()})
        self.assertTrue(self.diagnose([guarded])["metadataContractPass"])
        self.assertTrue(set(guarded.reads) <= C.FIELDS)
        forbidden = Guarded({**record("2018-01-02"), "primaryDealersCompetitiveParAwarded": object()})
        result = self.diagnose([forbidden])
        self.assertFalse(result["metadataContractPass"])
        self.assertEqual(forbidden.reads, [])
        self.assertFalse(self.diagnose([{**record("2018-01-02"), "sourceRecordId": "not allowed"}])["metadataContractPass"])

    def test_frozen_calendar_special_closure_and_early_close_use_no_TOM_fields(self):
        rows = history(["2018-11-19", "2018-11-20", "2018-11-21", "2018-11-22"]) + [record("2018-11-23"), record("2018-12-05"), record("2018-12-06")]
        result = C.diagnose_metadata(rows)
        self.assertFalse(result["decisions"][-3]["fullNyse16Close"])
        self.assertFalse(result["decisions"][-2]["fullNyse16Close"])
        self.assertTrue(result["decisions"][-1]["eligibleUpperBoundDay"])
        self.assertEqual(result["decisions"][-1]["priorMetadataIds"][6], [2, 3, 4, 5])

    def test_contract_source_locks_and_invalid_projection_fail_closed(self):
        locks = C.verify_frozen_contract()
        self.assertEqual(locks["preregSha256"], "77c29f6e8ab427430b0abb5af3f4bd1cb577bf891fb88f953365a273932b82ec")
        self.assertEqual(locks["calendarSha256"], "531c069bbac924c58ecc61bc454fc93ed703dba1e07ea1b2923b599be12e42ab")
        for value in (None, {}, [None], [{}]):
            result = self.diagnose(value)
            self.assertFalse(result["metadataContractPass"])
            self.assertIsNone(result["support"])


if __name__ == "__main__":
    unittest.main()
