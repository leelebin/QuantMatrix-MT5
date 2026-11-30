"""Synthetic offline canonical-manifest provenance and failure boundaries."""
import ast
import copy
from datetime import date, timedelta
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
PATH = ROOT / "scripts" / "build-dol-claims-firstprint-manifest-20261021.py"
SPEC = importlib.util.spec_from_file_location("dol_manifest_test", PATH)
B = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(B)


def fixture():
    annuals = []
    for year in B.YEARS:
        count = B.EXPECTED_OUI_BY_YEAR[year] - (year == 2019)
        days = []
        day = date(year, 1, 1)
        while len(days) < count:
            if not (year == 2019 and day == date(2019, 1, 3)):
                days.append(day)
            day += timedelta(days=1)
        if year == 2025:
            days[-2:] = [date(2025, 11, 20), date(2025, 12, 31)]
        urls = [f'/press/{year}/{day.strftime("%m%d%y")}.pdf' for day in days]
        if year == 2019:
            urls.insert(2, "/press/2019/010318.pdf")
        urls += [urls[0], "https://www.dol.gov/ui/data.pdf"]
        targets = [{"ordinal": index, "literal": literal, "classification": "UNMATCHED_OR_INVALID_LITERAL"
                    if literal == "/press/2019/010318.pdf" else "REQUESTED_YEAR_LITERAL_PDF"}
                   for index, literal in enumerate(urls)]
        annuals.append({"year": year, "inspection": {"literalTargetsInSourceOrder": targets},
                        "rawEvidence": {"path": f"/synthetic/{year}.raw", "sha256": "a" * 64},
                        "inspectionEvidence": {"path": f"/synthetic/{year}.json", "sha256": "b" * 64}})
    existing = {url: {"path": f"/synthetic/probe-{index}.pdf", "bytes": 10, "sha256": "c" * 64,
                      "receiptPath": "/synthetic/receipt.json", "receiptSha256": B.PROBE_RECEIPT_SHA}
                for index, url in enumerate(B.PROBE_URLS)}
    sources = {"originalSourcePlan": {"path": "/synthetic/plan.md", "bytes": 1, "sha256": B.PLAN_SHA}}
    return annuals, existing, sources


class ManifestTests(unittest.TestCase):
    def test_complete_counts_schema_and_four_saved_bodies(self):
        result = B.assemble(*fixture())
        self.assertEqual(result["counts"], {"ouiUrls": 410, "officialSupplements": 1, "totalUrls": 411,
                                            "existingBodies": 4, "notDownloaded": 407})
        self.assertEqual([entry["ordinal"] for entry in result["entries"]], list(range(1, 412)))
        self.assertEqual({entry["url"] for entry in result["entries"] if entry["existingBody"]}, set(B.PROBE_URLS))
        self.assertTrue(all(set(entry["existingBody"]) == {"path", "bytes", "sha256", "receiptPath", "receiptSha256"}
                            for entry in result["entries"] if entry["existingBody"]))
        self.assertFalse(result["publicationCalendarCertified"])
        self.assertFalse(result["firstPrintDatasetCertified"])
        self.assertEqual(result["httpRequestsMade"], 0)

    def test_first_source_order_duplicates_and_exclusions_retained(self):
        result = B.assemble(*fixture())
        self.assertEqual(result["entries"][0]["url"], "https://oui.doleta.gov/press/2018/010118.pdf")
        self.assertEqual(len(result["entries"][0]["occurrences"]), 2)
        self.assertEqual(result["entries"][0]["occurrences"][0]["sourceOrdinal"], 0)
        self.assertEqual(len(result["excludedLiteralTargets"]), 8)
        self.assertTrue(all(item["literal"] == "https://www.dol.gov/ui/data.pdf" for item in result["excludedLiteralTargets"]))
        self.assertEqual(result["entries"][-1]["url"], B.SUPPLEMENT_URL)
        self.assertEqual(result["entries"][-1]["occurrences"][0]["sourceKind"], "OFFICIAL_SUPPLEMENT_FROM_SOURCE_PLAN")

    def test_anomaly_never_repaired_and_no_release_date_inferred(self):
        result = B.assemble(*fixture())
        anomaly = next(item for item in result["entries"] if item["url"] == B.ANOMALY_URL)
        self.assertEqual(anomaly["candidateYear"], 2019)
        self.assertFalse(anomaly["filenameYearSuffixMatchesDirectory"])
        self.assertEqual(anomaly["occurrences"][0]["upstreamClassification"], "UNMATCHED_OR_INVALID_LITERAL")
        self.assertTrue(all(item["releaseDate"] is None and not item["releaseHeaderVerified"]
                            and item["referenceWeekEnding"] is None and item["firstPrintValue"] is None
                            for item in result["entries"]))
        self.assertNotIn("https://oui.doleta.gov/press/2019/010319.pdf", {item["url"] for item in result["entries"]})

    def test_removing_or_repairing_anomaly_fails_closed(self):
        annuals, existing, sources = fixture()
        target = next(item for item in annuals[1]["inspection"]["literalTargetsInSourceOrder"]
                      if item["literal"] == "/press/2019/010318.pdf")
        target["literal"] = "/press/2019/010319.pdf"
        with self.assertRaisesRegex(B.ManifestError, "UNEXPECTED_FILENAME_YEAR_ANOMALY"):
            B.assemble(annuals, existing, sources)

    def test_missing_extra_source_and_wrong_source_order_fail(self):
        for change in ("missing", "extra", "year_order", "literal_order"):
            annuals, existing, sources = fixture()
            targets = annuals[0]["inspection"]["literalTargetsInSourceOrder"]
            if change == "missing":
                targets[1]["literal"] = "missing-source"
            elif change == "extra":
                targets.append({"ordinal": len(targets), "literal": "/press/2018/123118.pdf"})
            elif change == "year_order":
                annuals.reverse()
            else:
                targets[0]["ordinal"] = 99
            with self.subTest(change=change), self.assertRaises(B.ManifestError):
                B.assemble(annuals, existing, sources)

    def test_only_exact_official_scope_no_url_guessing(self):
        for literal in ("010418", "https://evil.test/press/2018/010418.pdf",
                        "http://oui.doleta.gov/press/2018/010418.pdf", "/press/2026/010126.pdf",
                        "/press/2018/010418.pdf?revision=2", "/press/2018/010418.pdf#page=1", None):
            with self.subTest(literal=literal):
                self.assertIsNone(B.resolve_oui_literal(literal))
        self.assertEqual(B.resolve_oui_literal("/press/2019/010318.pdf")["url"], B.ANOMALY_URL)

    def test_existing_probe_missing_unknown_or_wrong_schema_fails(self):
        for change in ("missing", "unknown", "schema"):
            annuals, existing, sources = fixture()
            if change == "missing":
                del existing[B.PROBE_URLS[0]]
            elif change == "unknown":
                existing["https://evil.test/body.pdf"] = existing.pop(B.PROBE_URLS[0])
            else:
                existing[B.PROBE_URLS[0]]["extra"] = True
            with self.subTest(change=change), self.assertRaises(B.ManifestError):
                B.assemble(annuals, existing, sources)

    def test_exclusive_atomic_write_and_no_overwrite(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "manifest.json"
            saved = B.write_exclusive(path, {"counts": {"totalUrls": 411}})
            self.assertEqual(saved["sha256"], B.digest(path.read_bytes()))
            self.assertEqual(json.loads(path.read_bytes())["counts"]["totalUrls"], 411)
            self.assertFalse(path.with_name(path.name + ".pending").exists())
            with self.assertRaisesRegex(B.ManifestError, "OUTPUT_ALREADY_EXISTS"):
                B.write_exclusive(path, {})

    def test_pending_attempt_not_resumed_and_output_cap(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "manifest.json"
            path.with_name(path.name + ".pending").write_bytes(b"interrupted")
            with self.assertRaisesRegex(B.ManifestError, "OUTPUT_ALREADY_EXISTS"):
                B.write_exclusive(path, {})
            other = Path(folder) / "other.json"
            with patch.object(B, "OUTPUT_CAP", 5), self.assertRaisesRegex(B.ManifestError, "MANIFEST_OUTPUT_CAP"):
                B.write_exclusive(other, {"too": "large"})
            self.assertFalse(other.exists())

    def test_input_hash_rechecked_and_bounded_reads(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "source"
            path.write_bytes(b"original")
            sources = {"source": {"path": str(path), "bytes": 8, "sha256": B.digest(b"original")}}
            B.recheck_sources(sources)
            path.write_bytes(b"modified")
            with self.assertRaisesRegex(B.ManifestError, "SOURCE_DRIFT_BEFORE_PUBLICATION"):
                B.recheck_sources(sources)
            with self.assertRaisesRegex(B.ManifestError, "INPUT_FILE_BOUNDARY"):
                B.bounded_read(path, 7)

    def test_duplicate_or_nonfinite_json_rejected(self):
        with self.assertRaisesRegex(B.ManifestError, "DUPLICATE_JSON_KEY"):
            B.parse_json(b'{"a":1,"a":2}')
        with self.assertRaisesRegex(B.ManifestError, "NONFINITE_JSON_VALUE"):
            B.parse_json(b'{"a":NaN}')

    def test_no_network_process_or_pdf_reader_imports(self):
        tree = ast.parse(PATH.read_text(encoding="utf-8"))
        imports = []
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imports.extend(alias.name for alias in node.names)
            elif isinstance(node, ast.ImportFrom):
                imports.append(node.module)
        self.assertFalse(any(name in imports for name in ("urllib.request", "requests", "http.client", "socket", "subprocess", "MetaTrader5", "pypdf")))


if __name__ == "__main__":
    unittest.main()
