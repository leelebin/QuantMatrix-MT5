"""Synthetic boundaries plus four existing local documents; no HTTP/library scan."""
from datetime import date, timedelta
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import patch


SOURCE = Path(__file__).resolve().parents[1] / "scripts" / "parse-dol-claims-firstprint-20261021.py"
SPEC = importlib.util.spec_from_file_location("dol_firstprint_parser_under_test", SOURCE)
P = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(P)
URL = "https://oui.doleta.gov/press/2018/010418.pdf"
CURRENT = ("In the week ending December 30, the advance figure for seasonally adjusted initial claims was "
           "250,000, an increase of 3,000 from the previous week's revised level. ")
REVISION = "The previous week's level was revised up by 2,000 from 245,000 to 247,000. "
AVERAGE = "The 4-week moving average was 241,750, an increase of 3,500 from the previous week's revised average. "
CONTINUING = ("The advance seasonally adjusted insured unemployment rate was 1.4 percent for the week ending December 23. "
              "The advance number for seasonally adjusted insured unemployment was 1,914,000. "
              "The previous week's level was revised up 8,000 from 1,943,000 to 1,951,000.")


def text(release="Thursday, January 4, 2018", current=CURRENT, revision=REVISION, time="8:30 A.M.", zone="Eastern"):
    return (f"News Release\n{P.MARKER}\n{time} ({zone}) {release}\n"
            "UNEMPLOYMENT INSURANCE WEEKLY CLAIMS\nSEASONALLY ADJUSTED DATA\n"
            + current + revision + AVERAGE + CONTINUING + "\n")


class SyntheticTests(unittest.TestCase):
    def parse(self, value=None, metadata=None, url=URL):
        return P.parse_first_page(text() if value is None else value, url, metadata)

    def test_first_print_separate_from_prior_revision_average_and_continuing(self):
        result = self.parse()
        self.assertEqual(result["initial_claims_advance_sa"], 250000)
        self.assertEqual(result["observation_week_ending"], "2017-12-30")
        self.assertEqual(result["prior_week_level_explicitly_reported_this_release"], 247000)
        self.assertEqual(result["prior_week_revision_details"]["original_as_quoted_in_this_later_release"], 245000)
        self.assertFalse(result["older_firstprints_backfilled"])
        self.assertFalse(result["immutable_first_available_certified"])

    def test_tuesday_holiday_release_uses_previous_saturday(self):
        value = text(release="Tuesday, December 24, 2019", current=CURRENT.replace("December 30", "December 21"))
        result = self.parse(value, url="https://oui.doleta.gov/press/2019/122419.pdf")
        self.assertEqual(result["observation_week_ending"], "2019-12-21")
        self.assertEqual(result["release_weekday"], "Tuesday")

    def test_single_official_supplement_uses_header_not_opaque_basename(self):
        value = text(release="Thursday, October 17, 2019", current=CURRENT.replace("December 30", "October 12"))
        row = self.parse(value, url=P.OFFICIAL_SUPPLEMENT)
        self.assertEqual(row["release_date"], "2019-10-17")
        self.assertEqual(row["observation_week_ending"], "2019-10-12")
        self.assertIsNone(row["source"]["filename_date_candidate"])
        self.assertIsNone(row["source"]["filename_suffix_matches_directory_year"])
        self.assertIsNone(row["source"]["filename_date_matches_header"])
        self.assertFalse(row["source_identity_conflict"])
        for url in (P.OFFICIAL_SUPPLEMENT + "?replacement=1", P.OFFICIAL_SUPPLEMENT + "#page=1",
                    P.OFFICIAL_SUPPLEMENT.replace("20191832", "20191833"),
                    P.OFFICIAL_SUPPLEMENT.replace("www.dol.gov", "www.dol.gov.evil")):
            with self.subTest(url=url), self.assertRaises(P.ParseError):
                self.parse(value, url=url)

    def test_wednesday_summer_release_uses_historical_eastern_dst(self):
        value = text(release="Wednesday, July 3, 2024", current=CURRENT.replace("December 30", "June 29"))
        result = self.parse(value, url="https://oui.doleta.gov/press/2024/070324.pdf")
        self.assertEqual(result["scheduled_embargo_utc"], "2024-07-03T12:30:00+00:00")
        self.assertEqual(self.parse()["scheduled_embargo_utc"], "2018-01-04T13:30:00+00:00")

    def test_previous_saturday_accepts_all_one_to_six_day_lags(self):
        saturday = date(2019, 12, 21)
        for lag in range(1, 7):
            with self.subTest(lag=lag):
                release = saturday + timedelta(days=lag)
                self.assertEqual(P.reference_saturday(release.isoformat(), "December", 21), saturday.isoformat())

    def test_same_day_saturday_or_stale_or_future_or_non_saturday_reference_rejects(self):
        for release, month, day in (("2019-12-28", "December", 21), ("2018-01-04", "December", 23),
                                    ("2018-01-04", "January", 6), ("2018-01-04", "December", 29)):
            with self.subTest(release=release, month=month, day=day):
                with self.assertRaises(P.ParseError):
                    P.reference_saturday(release, month, day)

    def test_cross_year_explicit_reference_year_must_match(self):
        result = self.parse(text(current=CURRENT.replace("December 30,", "December 30, 2017,")))
        self.assertEqual(result["observation_week_ending"], "2017-12-30")
        with self.assertRaisesRegex(P.ParseError, "REFERENCE_WEEK_NOT_PREVIOUS_SATURDAY"):
            self.parse(text(current=CURRENT.replace("December 30,", "December 30, 2018,")))

    def test_header_after_2025_or_before_scope_rejects_without_using_filename(self):
        for release in ("Thursday, January 1, 2026", "Thursday, January 5, 2017"):
            with self.subTest(release=release):
                with self.assertRaisesRegex(P.ParseError, "HEADER_YEAR_OUT_OF_SCOPE"):
                    self.parse(text(release=release))

    def test_header_wrong_weekday_and_impossible_date_reject(self):
        for release in ("Wednesday, January 4, 2018", "Thursday, February 30, 2018"):
            with self.subTest(release=release):
                with self.assertRaises(P.ParseError):
                    self.parse(text(release=release))

    def test_only_eastern_0830_am_accepted(self):
        for time, zone in (("8:31 A.M.", "Eastern"), ("8:30 P.M.", "Eastern"), ("8:30 A.M.", "EST"),
                           ("8:30 A.M.", "UTC")):
            with self.subTest(time=time, zone=zone):
                with self.assertRaises(P.ParseError):
                    self.parse(text(time=time, zone=zone))

    def test_missing_duplicated_or_disconnected_embargo_rejects(self):
        for value in (text().replace(P.MARKER, ""), text() + text(),
                      text().replace("8:30 A.M.", "Unrelated header 8:30 A.M."),
                      text() + "8:30 A.M. (Eastern) Thursday, January 4, 2018"):
            with self.subTest(value=value[:35]):
                with self.assertRaises(P.ParseError):
                    self.parse(value)

    def test_duplicate_current_paragraph_even_if_equal_rejects(self):
        with self.assertRaisesRegex(P.ParseError, "ONE_CURRENT_ADVANCE_SA_PARAGRAPH_REQUIRED"):
            self.parse(text() + CURRENT)

    def test_missing_reordered_or_nsa_only_section_rejects(self):
        for value in (text().replace("SEASONALLY ADJUSTED DATA", "UNADJUSTED DATA"),
                      text().replace("for seasonally adjusted initial claims", "for not seasonally adjusted initial claims"),
                      text().replace("UNEMPLOYMENT INSURANCE WEEKLY CLAIMS", "OTHER RELEASE")):
            with self.subTest(value=value[:35]):
                with self.assertRaises(P.ParseError):
                    self.parse(value)

    def test_nsa_other_quantities_do_not_become_current_sa_value(self):
        nsa = ("\nUNADJUSTED DATA\nIn the week ending December 30, the advance figure for not seasonally adjusted "
               "initial claims was 999,999, an increase of 1,000 from the previous week's level.\n")
        self.assertEqual(self.parse(text() + nsa)["initial_claims_advance_sa"], 250000)

    def test_invalid_integer_grouping_decimal_or_negative_rejects(self):
        for token in ("250,00", "2,50,000", "250000.5", "-250000", "0250000"):
            with self.subTest(token=token):
                with self.assertRaises(P.ParseError):
                    self.parse(text().replace("was 250,000,", f"was {token},", 1))

    def test_no_explicit_prior_level_stays_null_not_backfilled(self):
        result = self.parse(text(current=CURRENT.replace("revised level", "level"), revision=""))
        self.assertIsNone(result["prior_week_level_explicitly_reported_this_release"])
        self.assertEqual(result["prior_week_revision_status"], "unspecified")
        self.assertIsNone(result["prior_week_revision_details"])

    def test_unrevised_explicit_prior_and_unchanged_supported(self):
        current = CURRENT.replace("250,000, an increase of 3,000", "247,000, unchanged")
        current = current.replace("revised level", "unrevised level of 247,000")
        result = self.parse(text(current=current, revision=""))
        self.assertEqual(result["initial_claims_advance_sa"], 247000)
        self.assertEqual(result["reported_change_from_previous_week"], 0)
        self.assertEqual(result["prior_week_revision_status"], "unrevised")

    def test_revision_duplicates_arithmetic_and_status_conflicts_reject(self):
        cases = (text(revision=REVISION + REVISION), text().replace("up by 2,000", "up by 1,000"),
                 text(current=CURRENT.replace("revised level", "unrevised level")),
                 text().replace("an increase of 3,000", "an increase of 4,000"))
        for value in cases:
            with self.subTest(value=value[250:280]):
                with self.assertRaises(P.ParseError):
                    self.parse(value)

    def test_continuing_revision_does_not_fill_initial_prior_missing(self):
        result = self.parse(text(revision=""))
        self.assertIsNone(result["prior_week_revision_details"])
        self.assertIsNone(result["prior_week_level_explicitly_reported_this_release"])

    def test_literal_url_anomaly_is_preserved_without_repair(self):
        url = "https://oui.doleta.gov/press/2019/010318.pdf"
        value = text(release="Thursday, January 3, 2019", current=CURRENT.replace("December 30", "December 29"))
        result = self.parse(value, url=url)
        self.assertEqual(result["release_date"], "2019-01-03")
        self.assertEqual(result["source"]["literal_url"], url)
        self.assertFalse(result["source"]["source_url_changed"])
        self.assertFalse(result["source"]["filename_suffix_matches_directory_year"])
        self.assertFalse(result["source"]["filename_date_matches_header"])

    def test_source_url_cannot_be_nonofficial_or_rewritten_host(self):
        for url in ("https://example.test/press/2018/010418.pdf", URL + "?changed=1", URL.replace("https:", "http:")):
            with self.subTest(url=url):
                with self.assertRaises(P.ParseError):
                    self.parse(url=url)

    def test_metadata_later_than_embargo_is_warning_not_immutability_proof(self):
        result = self.parse(metadata={"/CreationDate": "D:20180103120000-05'00'", "/ModDate": "D:20180105100000Z"})
        self.assertFalse(result["pdf_metadata"]["creation"]["later_than_scheduled_embargo"])
        self.assertTrue(result["pdf_metadata"]["modification"]["later_than_scheduled_embargo"])
        self.assertFalse(result["pdf_metadata"]["immutable_first_available_certified"])

    def test_missing_metadata_timezone_is_unknown_never_assumed_eastern(self):
        result = self.parse(metadata={"/ModDate": "D:20180105100000"})
        field = result["pdf_metadata"]["modification"]
        self.assertEqual(field["status"], "VALID_OFFSET_UNKNOWN")
        self.assertFalse(field["timezone_known"])
        self.assertIsNone(field["utc"])
        self.assertIsNone(field["later_than_scheduled_embargo"])

    def test_partial_invalid_and_missing_metadata_are_reported_separately(self):
        for raw, status in (("D:201801", "VALID_PARTIAL_PRECISION"), ("D:20180230120000Z", "INVALID_PDF_DATE_OR_OFFSET"),
                            ("D:20180105100000+25'00'", "INVALID_PDF_DATE_OR_OFFSET"), (None, "MISSING"),
                            (123, "INVALID_TYPE")):
            with self.subTest(raw=raw):
                value = self.parse(metadata={"/ModDate": raw})["pdf_metadata"]["modification"]
                self.assertEqual(value["status"], status)
                self.assertIsNone(value["utc"])

    def test_metadata_modification_before_creation_is_flagged(self):
        result = self.parse(metadata={"/CreationDate": "D:20180103120000Z", "/ModDate": "D:20180102120000Z"})
        self.assertTrue(result["pdf_metadata"]["modification_precedes_creation"])

    def test_original_text_and_utf8_hash_retained_including_newlines(self):
        original = text().replace("\n", "\r\n")
        result = self.parse(original)
        self.assertEqual(result["original_first_page_text"], original)
        self.assertEqual(result["text_utf8_sha256"], hashlib.sha256(original.encode()).hexdigest())

    def test_bounded_text_reader_and_hash_pins_fail_closed(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "oversized.txt"
            path.write_bytes(b"abc")
            with self.assertRaisesRegex(P.ParseError, "LOCAL_INPUT_FILE_BOUNDARY"):
                P.read_bounded(path, 2)
        with patch.object(P, "EXTRACTION_SHA", "0" * 64):
            with self.assertRaisesRegex(P.ParseError, "EXTRACTION_SOURCE_HASH_DRIFT"):
                P.parse_probe()

    def test_corrupt_or_replacement_text_rejected(self):
        for value in (text() + "\x00", text() + "\ufffd", "x" * (P.TEXT_CAP + 1)):
            with self.assertRaises(P.ParseError):
                self.parse(value)

    def pdf_module(self, metadata=None, failure=False):
        module = ModuleType("pypdf")
        module.__version__ = "synthetic"
        def reader(stream, strict):
            self.assertTrue(strict)
            self.assertEqual(stream.read(), b"%PDF-1.7\nsynthetic")
            if failure:
                raise ValueError("untrusted parser detail")
            page = SimpleNamespace(extract_text=lambda: text())
            return SimpleNamespace(is_encrypted=False, pages=[page], metadata=metadata or {})
        module.PdfReader = reader
        return module

    def pdf(self, **kwargs):
        raw = b"%PDF-1.7\nsynthetic"
        options = {"expected_pdf_sha256": hashlib.sha256(raw).hexdigest(), "capture_accepted": True}
        options.update(kwargs)
        return P.parse_pdf_bytes(raw, URL, **options)

    def test_pdf_function_requires_capture_and_raw_sha_before_reader(self):
        with self.assertRaisesRegex(P.ParseError, "CAPTURE_ACCEPTED_REQUIRED"):
            self.pdf(capture_accepted=False)
        with self.assertRaisesRegex(P.ParseError, "PDF_RAW_SHA256_MISMATCH"):
            self.pdf(expected_pdf_sha256="0" * 64)
        with self.assertRaisesRegex(P.ParseError, "SOURCE_DIRECTORY_YEAR_OUT_OF_SCOPE"):
            P.parse_pdf_bytes(b"%PDF-x", "https://oui.doleta.gov/press/2026/010126.pdf",
                             expected_pdf_sha256="0" * 64, capture_accepted=True)

    def test_pdf_function_uses_strict_reader_hash_and_source_provenance(self):
        import sys
        with patch.dict(sys.modules, {"pypdf": self.pdf_module()}):
            row = self.pdf(source_path="original.pdf")
        self.assertEqual(row["document_id"], hashlib.sha256(b"%PDF-1.7\nsynthetic").hexdigest())
        self.assertEqual(row["source_path"], "original.pdf")
        self.assertTrue(row["raw_sha256_verified"])
        self.assertTrue(row["schema_valid"])
        self.assertTrue(row["source_contract_valid"])
        self.assertFalse(row["firstPrintVintageCertified"])
        self.assertFalse(row["strict_historical_pit_eligible"])
        self.assertFalse(row["extractor"]["pdf_actions_executed"])

    def test_pdf_metadata_late_unknown_and_directory_conflict_are_separate_flags(self):
        import sys
        with patch.dict(sys.modules, {"pypdf": self.pdf_module({"/ModDate": "D:20180105100000Z"})}):
            row = self.pdf()
            conflict = P.parse_pdf_bytes(b"%PDF-1.7\nsynthetic", "https://oui.doleta.gov/press/2019/010319.pdf",
                                        expected_pdf_sha256=row["pdf_sha256"], capture_accepted=True)
        self.assertIn("PDF_MODIFICATION_AFTER_SCHEDULED_EMBARGO", row["retrospective_metadata_flags"])
        self.assertIn("PDF_CREATION_TIMING_UNKNOWN", row["retrospective_metadata_flags"])
        self.assertTrue(conflict["text_schema_valid"])
        self.assertTrue(conflict["source_identity_conflict"])
        self.assertFalse(conflict["source_contract_valid"])

    def test_pdf_extraction_failure_retains_only_fixed_code(self):
        import sys
        with patch.dict(sys.modules, {"pypdf": self.pdf_module(failure=True)}):
            with self.assertRaisesRegex(P.ParseError, "^PDF_STRICT_EXTRACTION_FAILED$"):
                self.pdf()

    def test_explicit_batch_mode_keeps_schema_failure_text_without_admitting_fields(self):
        import sys
        with patch.dict(sys.modules, {"pypdf": self.pdf_module()}), patch.object(
                P, "parse_first_page", side_effect=P.ParseError("CURRENT_ADVANCE_SA_SENTENCE_INVALID")):
            row = self.pdf(retain_schema_error=True)
            with self.assertRaisesRegex(P.ParseError, "CURRENT_ADVANCE_SA_SENTENCE_INVALID"):
                self.pdf()
        self.assertFalse(row["schema_valid"])
        self.assertFalse(row["source_contract_valid"])
        self.assertEqual(row["original_first_page_text"], text())
        self.assertEqual(row["schema_error"], "CURRENT_ADVANCE_SA_SENTENCE_INVALID")
        self.assertNotIn("initial_claims_advance_sa", row)
        self.assertTrue(row["raw_sha256_verified"])

    def test_pdf_magic_and_size_contract_before_extraction(self):
        for raw in (b"not a PDF", b"%PDF-" + b"x" * P.JSON_CAP):
            with self.subTest(size=len(raw)):
                with self.assertRaisesRegex(P.ParseError, "PDF_BYTES_BOUNDARY_OR_MAGIC"):
                    P.parse_pdf_bytes(raw, URL, expected_pdf_sha256=hashlib.sha256(raw).hexdigest(), capture_accepted=True)


class ExistingLocalFixtureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Actual four local first pages provided by the root's strict=True PDF
        # extraction and visual check; this test never opens a PDF or a URL.
        cls.result = P.parse_probe()

    def check(self, ordinal, release, reference, value):
        row = self.result["documents"][ordinal - 1]
        self.assertEqual((row["release_date"], row["observation_week_ending"], row["initial_claims_advance_sa"]),
                         (release, reference, value))
        self.assertEqual(row["original_text_bytes_sha256"], P.FIXTURES[ordinal - 1][3])
        self.assertFalse(row["immutable_first_available_certified"])

    def test_2018_january_cross_year_original_fixture(self):
        self.check(1, "2018-01-04", "2017-12-30", 250000)

    def test_2019_january_anomalous_literal_url_original_fixture(self):
        self.check(2, "2019-01-03", "2018-12-29", 231000)
        source = self.result["documents"][1]["source"]
        self.assertFalse(source["filename_date_matches_header"])
        self.assertEqual(source["literal_url"], "https://oui.doleta.gov/press/2019/010318.pdf")

    def test_2025_november_notice_and_unspecified_prior_original_fixture(self):
        self.check(3, "2025-11-20", "2025-11-15", 220000)
        self.assertIsNone(self.result["documents"][2]["prior_week_level_explicitly_reported_this_release"])

    def test_2025_december_wednesday_original_fixture(self):
        self.check(4, "2025-12-31", "2025-12-27", 199000)
        self.assertEqual(self.result["documents"][3]["release_weekday"], "Wednesday")

    def test_only_four_original_pdf_byte_fixtures_match_saved_text_schemas(self):
        # Explicit four-fixture integration only; never glob or inspect the
        # separate bulk download. Uses bundled Python's already installed pypdf.
        root = P.PROBE_RECEIPT.parent
        for expected, (name, url, pdf_hash, _) in zip(self.result["documents"], P.FIXTURES):
            with self.subTest(name=name):
                raw = P.read_bounded(root / name, P.JSON_CAP)
                actual = P.parse_pdf_bytes(raw, url, expected_pdf_sha256=pdf_hash,
                                           source_path=str(root / name), capture_accepted=True)
                for key in ("release_date", "scheduled_embargo_utc", "observation_week_ending", "initial_claims_advance_sa"):
                    self.assertEqual(actual[key], expected[key])
                self.assertEqual(actual["original_first_page_text"], expected["original_first_page_text"].replace("\r\n", "\n"))


if __name__ == "__main__":
    unittest.main()
