"""Synthetic extraction boundaries. Never opens the actual 406-source library."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

PROJECT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("dol_source_census_extractor_test", PROJECT / "scripts/extract-dol-claims-firstprint-history-20261022.py")
E = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(E)
PDF = b"%PDF-1.7\nsynthetic, not a real source\n"


class FakeParseError(ValueError):
    pass


def synthetic_pair():
    entries, files = [], []
    reuse = {1, 53, 405, 410}
    for ordinal in range(1, 412):
        accepted = ordinal not in E.FAILED_ORDINALS
        body = {"path": str(E.CAPTURE_ROOT / f"{ordinal:03d}-original.pdf"), "sha256": "a" * 64,
                "bytes": 17, "complete": accepted}
        url = f"https://oui.doleta.gov/press/2020/synthetic-{ordinal}.pdf"
        entry = {"ordinal": ordinal, "url": url, "candidateYear": 2020,
                 "existingBody": dict(body) if ordinal in reuse else None}
        captured = {"ordinal": ordinal, "url": url, "candidateYear": 2020, "body": body, "accepted": accepted,
                    "status": "REUSED_EXACT_PROBE_SOURCE" if ordinal in reuse else "SYNTHETIC_CAPTURE_STATUS",
                    "captureComplete": accepted, "requestAttempted": ordinal not in reuse,
                    "error": None if accepted else "INCOMPLETE_OR_OVERSIZED_PDF"}
        entries.append(entry)
        files.append(captured)
    return ({"identity": "DOL_FIRSTPRINT_CANONICAL_MANIFEST_20261021_V1", "entries": entries},
            {"identity": "DOL_FIRSTPRINT_HISTORY_ACQUISITION_20261021_V1", "workerCompletionConfirmed": True,
             "requestCount": 407, "completedRecords": 407, "acceptedSourceCount": 406, "accepted": False,
             "status": "COMPLETE_CENSUS_WITH_SOURCE_FAILURES", "files": files})


def small_source(ordinal, accepted=True):
    return {"ordinal": ordinal, "url": f"https://oui.doleta.gov/press/2020/synthetic-{ordinal}.pdf",
            "candidate_year": 2020, "capture_accepted": accepted, "capture_status": "synthetic", "capture_error": None,
            "body": {"path": f"source-{ordinal}.pdf", "bytes": len(PDF), "sha256": E.sha(PDF)}}


class CensusExtractionTests(unittest.TestCase):
    def test_exact_411_alignment_keeps_all_five_failed_prefixes(self):
        manifest, receipt = synthetic_pair()
        aligned = E.align_capture(manifest, receipt)
        self.assertEqual(len(aligned), 411)
        self.assertEqual(sum(x["capture_accepted"] for x in aligned), 406)
        self.assertEqual({x["ordinal"] for x in aligned if not x["capture_accepted"]}, E.FAILED_ORDINALS)

    def test_incomplete_supervisor_or_forged_all_success_or_alignment_rejects(self):
        mutations = [lambda m, r: r.update(workerCompletionConfirmed=False),
                     lambda m, r: r.update(accepted=True),
                     lambda m, r: r["files"][10].update(url="https://unapproved.example/replacement.pdf"),
                     lambda m, r: r["files"][130].update(accepted=True),
                     lambda m, r: r["files"][1]["body"].update(complete=False)]
        for mutate in mutations:
            manifest, receipt = synthetic_pair()
            mutate(manifest, receipt)
            with self.assertRaises(E.ExtractionError):
                E.align_capture(manifest, receipt)

    def test_reused_source_body_or_new_path_cannot_be_substituted(self):
        manifest, receipt = synthetic_pair()
        receipt["files"][0]["body"]["sha256"] = "b" * 64
        with self.assertRaisesRegex(E.ExtractionError, "EXISTING_PROBE_IDENTITY"):
            E.align_capture(manifest, receipt)
        manifest, receipt = synthetic_pair()
        receipt["files"][1]["body"]["path"] = "outside-raw-directory.pdf"
        with self.assertRaisesRegex(E.ExtractionError, "CAPTURE_RAW_PATH"):
            E.align_capture(manifest, receipt)

    def test_only_accepted_bodies_parse_and_failed_prefix_never_read(self):
        calls, reads = [], []
        def parse(raw, url, **kwargs):
            calls.append((raw, url, kwargs))
            return {"status": "PASS_CURRENT_FIRST_PAGE_SCHEMA_ONLY", "schema_valid": True,
                    "pdf_read_performed": True, "original_first_page_text": "synthetic raw text"}
        parser = SimpleNamespace(ParseError=FakeParseError, parse_pdf_bytes=parse)
        def reader(path, cap):
            reads.append(path)
            if "source-2" in str(path):
                raise AssertionError("failed prefix must never be parsed/read by extraction loop")
            return PDF
        rows = E.extract_documents([small_source(1), small_source(2, False), small_source(3)], parser, reader)
        self.assertEqual(len(calls), 2)
        self.assertEqual(len(reads), 2)
        self.assertTrue(all(x[2]["retain_schema_error"] is True for x in calls))
        self.assertEqual(rows[1]["status"], "STOP_CAPTURE_NOT_ACCEPTED_PREFIX_NOT_PARSED")
        self.assertFalse(rows[1]["pdf_read_performed"])

    def test_failed_pdf_preserves_record_and_later_source_still_attempts(self):
        def parse(raw, url, **kwargs):
            if "-1.pdf" in url:
                raise FakeParseError("PDF_STRICT_EXTRACTION_FAILED")
            return {"status": "PASS_CURRENT_FIRST_PAGE_SCHEMA_ONLY", "schema_valid": True, "pdf_read_performed": True}
        parser = SimpleNamespace(ParseError=FakeParseError, parse_pdf_bytes=parse)
        rows = E.extract_documents([small_source(1), small_source(2)], parser, lambda path, cap: PDF)
        self.assertEqual(rows[0]["schema_error"], "PDF_STRICT_EXTRACTION_FAILED")
        self.assertFalse(rows[0]["schema_valid"])
        self.assertTrue(rows[1]["schema_valid"])
        self.assertFalse(rows[0]["firstPrintVintageCertified"])

    def test_raw_hash_or_size_drift_stops_before_pdf_reader(self):
        parser = SimpleNamespace(ParseError=FakeParseError, parse_pdf_bytes=lambda *a, **k: self.fail("must not parse drift"))
        source = small_source(1)
        source["body"]["sha256"] = "0" * 64
        with self.assertRaisesRegex(E.ExtractionError, "RAW_BODY_DRIFT_BEFORE_PARSE"):
            E.extract_documents([source], parser, lambda path, cap: PDF)

    def test_local_reads_are_bounded_and_exclusive_outputs_preserve_original(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "original.txt"
            path.write_bytes(b"abc")
            self.assertEqual(E.read_bounded(path, 3), b"abc")
            with self.assertRaises(E.ExtractionError):
                E.read_bounded(path, 2)
            output = Path(tmp) / "locked.json"
            record = E.save_exclusive(output, {"frozen": True})
            saved = output.read_bytes()
            self.assertEqual(record["sha256"], hashlib.sha256(saved).hexdigest())
            with self.assertRaises(FileExistsError):
                E.save_exclusive(output, {"frozen": False})
            self.assertEqual(output.read_bytes(), saved)

    def test_intent_is_written_before_first_pdf_or_field_read(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "exclusive"
            aligned = [small_source(i, i not in E.FAILED_ORDINALS) for i in range(1, 412)]
            def extract(received, parser):
                intent = json.loads((root / "intent.json").read_bytes())
                self.assertEqual(intent["identity"], E.IDENTITY)
                self.assertEqual(len(intent["rawSources"]), 411)
                self.assertFalse(intent["qComputed"])
                self.assertFalse(intent["marketDataRead"])
                return [{"status": "synthetic", "schema_valid": True, "pdf_read_performed": True} for _ in received]
            with patch.object(E, "OUTPUT", root), patch.object(E, "prepare_inputs", return_value=({}, aligned)), patch.object(
                    E, "load_parser", return_value=object()), patch.object(E, "extract_documents", side_effect=extract):
                counts = E.run_once()
                self.assertEqual(counts["totalDocuments"], 411)
                self.assertTrue((root / "documents.json").is_file())
                with self.assertRaises(FileExistsError):
                    E.run_once()


if __name__ == "__main__":
    unittest.main()
