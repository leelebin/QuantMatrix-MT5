"""Four-PDF source boundary mocks only. Never issues HTTP or parses a PDF."""
import hashlib
import http.client
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import urllib.error


PROJECT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("dol_four_pdf_probe_test", PROJECT / "scripts" / "capture-dol-claims-firstprint-pdf-probe-20261021.py")
C = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(C)
SOURCES = {"captureScript": {"path": "synthetic", "sha256": "a" * 64}}
PREREG = {"path": str(C.PREREG), "sha256": C.PREREG_SHA}
PDF = b"%PDF-1.7\nsynthetic source bytes only\n%%EOF\n"


class Response:
    def __init__(self, url=C.TARGETS[0], body=PDF, status=200, headers=None):
        self.url, self.status = url, status
        self.stream = io.BytesIO(body)
        self.headers = {"Content-Type": "application/pdf", "Content-Length": str(len(body)), **(headers or {})}
    def read(self, size):
        return self.stream.read(size)
    def geturl(self):
        return self.url
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False


class Opener:
    def __init__(self, values=None):
        self.values = list(values if values is not None else [Response(url) for url in C.TARGETS])
        self.calls = []
    def open(self, request, **kwargs):
        self.calls.append((request, kwargs))
        value = self.values.pop(0)
        if isinstance(value, Exception):
            raise value
        return value


class ProbeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "new_probe"
        self.intent = C.make_intent(PREREG, SOURCES)

    def writer(self):
        writer = C.Writer(self.root)
        writer.save_json("intent.json", self.intent)
        return writer

    def run_probe(self, values=None, source_reader=None):
        writer, opener = self.writer(), Opener(values)
        receipt = C.capture_batch(self.intent, writer, opener, source_reader or (lambda: SOURCES))
        return opener, writer, receipt

    def test_exact_four_gets_in_order_anonymous_and_unchanged_bytes(self):
        opener, writer, result = self.run_probe()
        self.assertTrue(result["accepted"])
        self.assertEqual(result["requestCount"], 4)
        for url, (request, kwargs), item in zip(C.TARGETS, opener.calls, result["files"]):
            self.assertEqual(request.full_url, url)
            self.assertEqual(request.get_method(), "GET")
            self.assertIsNone(request.data)
            self.assertEqual(kwargs, {"timeout": 20})
            self.assertEqual(request.get_header("Accept"), "application/pdf")
            self.assertEqual(request.get_header("Accept-encoding"), "identity")
            for key in ("Authorization", "Cookie", "Proxy-authorization"):
                self.assertIsNone(request.get_header(key))
            self.assertEqual((writer.root / item["bodyName"]).read_bytes(), PDF)
            self.assertEqual(item["body"]["sha256"], hashlib.sha256(PDF).hexdigest())
        self.assertEqual(result["pdfBodiesParsed"], 0)
        self.assertEqual(result["pdfActionsExecuted"], 0)
        self.assertFalse(result["firstPrintVintageCertified"])

    def test_anomalous_2019_filename_is_preserved_not_repaired(self):
        _, _, result = self.run_probe()
        item = result["files"][1]
        self.assertEqual(item["url"], "https://oui.doleta.gov/press/2019/010318.pdf")
        self.assertEqual(item["bodyName"], "02-press-2019-010318.pdf")
        self.assertFalse(item["filenameSuffixMatchesDirectoryYear"])
        self.assertFalse(item["releaseHeaderVerified"])

    def test_first_redirect_preserves_location_and_remaining_not_attempted(self):
        opener, writer, result = self.run_probe([Response(body=b"", status=302, headers={"Location": "/replacement.pdf"})])
        self.assertEqual(len(opener.calls), 1)
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual(result["files"][0]["location"], "/replacement.pdf")
        self.assertEqual(result["files"][0]["body"]["bytes"], 0)
        self.assertFalse(result["accepted"])
        self.assertTrue(all(item["status"] == "NOT_ATTEMPTED" and item["requestAttempted"] is False for item in result["files"][1:]))
        self.assertEqual(len(list(writer.root.glob("*.pdf"))), 1)

    def test_second_file_http_failure_preserves_first_and_no_replacement(self):
        error = urllib.error.HTTPError(C.TARGETS[1], 404, "missing", {"Content-Type": "text/html"}, io.BytesIO(b"missing literal"))
        opener, writer, result = self.run_probe([Response(), error])
        self.assertEqual(len(opener.calls), 2)
        self.assertTrue(result["files"][0]["accepted"])
        self.assertEqual(result["stoppedAtOrdinal"], 2)
        self.assertEqual((writer.root / result["files"][1]["bodyName"]).read_bytes(), b"missing literal")
        self.assertTrue(all(item["status"] == "NOT_ATTEMPTED" for item in result["files"][2:]))

    def test_mime_magic_encoding_and_changed_response_url_reject(self):
        values = [Response(headers={"Content-Type": "text/html"}), Response(body=b"html wrong magic"),
                  Response(headers={"Content-Encoding": "gzip"}), Response(url="https://oui.doleta.gov/press/2018/010518.pdf")]
        for value in values:
            with self.subTest(headers=value.headers):
                opener, _, result = self.run_probe([value])
                self.assertFalse(result["accepted"])
                self.assertEqual(len(opener.calls), 1)
            self.root = Path(self.tmp.name) / ("case" + str(len(list(Path(self.tmp.name).iterdir()))))

    def test_cap_probe_preserves_only_bounded_prefix(self):
        with patch.object(C, "BODY_LIMIT", 64), patch.object(C.H, "BODY_LIMIT", 64):
            opener, writer, result = self.run_probe([Response(body=b"%PDF-" + b"x" * 60, headers={"Content-Length": None})])
            self.assertFalse(result["accepted"])
            self.assertTrue(result["files"][0]["transfer"]["overflow"])
            self.assertEqual((writer.root / result["files"][0]["bodyName"]).stat().st_size, 64)
            self.assertEqual(len(opener.calls), 1)

    def test_incomplete_read_and_declared_length_do_not_accept_prefix(self):
        class Broken(Response):
            def read(self, size):
                raise http.client.IncompleteRead(b"%PDF-partial", 100)
        for response in (Broken(), Response(headers={"Content-Length": "1000"})):
            _, _, result = self.run_probe([response])
            self.assertFalse(result["accepted"])
            self.assertTrue(result["files"][0]["transfer"]["incomplete"])
            self.root = Path(self.tmp.name) / ("case" + str(len(list(Path(self.tmp.name).iterdir()))))

    def test_transport_error_consumes_one_attempt_with_empty_body(self):
        opener, _, result = self.run_probe([TimeoutError("do not serialize transport detail")])
        self.assertEqual(len(opener.calls), 1)
        self.assertEqual(result["files"][0]["body"]["bytes"], 0)
        self.assertEqual(result["files"][0]["error"], "SOURCE_TRANSPORT_EXCEPTION")

    def test_source_drift_before_and_after_request(self):
        opener, _, result = self.run_probe(source_reader=lambda: {})
        self.assertEqual(opener.calls, [])
        self.assertEqual(result["requestCount"], 0)
        self.root = Path(self.tmp.name) / "second"
        versions = iter([SOURCES, {}])
        opener, _, result = self.run_probe(source_reader=lambda: next(versions))
        self.assertEqual(len(opener.calls), 1)
        self.assertEqual(result["files"][0]["error"], "SOURCE_DRIFT_DURING_REQUEST")

    def test_exact_intent_url_order_required(self):
        self.intent["requests"][1]["url"] = "https://oui.doleta.gov/press/2019/010319.pdf"
        with self.assertRaisesRegex(C.ContractError, "INTENT_REQUEST_SPEC_MISMATCH"):
            self.run_probe()

    def test_existing_root_file_and_metadata_limits(self):
        writer = self.writer()
        with self.assertRaises(FileExistsError):
            C.Writer(self.root)
        with self.assertRaises(FileExistsError):
            writer.save_json("intent.json", {})
        with self.assertRaisesRegex(C.ContractError, "OUTPUT_NAME"):
            writer.save_json("../other.json", {})
        with self.assertRaisesRegex(C.ContractError, "OUTPUT_METADATA_CAP"):
            writer.save_json("receipt.json", {"large": "x" * C.RECEIPT_LIMIT})
        self.assertEqual(C.TOTAL_LIMIT, 5_242_880)
        self.assertEqual(C.REMAINING, 1_576_899_426)

    def test_supervisor_timeout_keeps_prefix_and_unknown_counts(self):
        writer = self.writer()
        (writer.root / C.request_specs()[0]["bodyName"]).write_bytes(b"%PDF-prefix")
        def runner(command, **kwargs):
            self.assertEqual(kwargs["timeout"], 120)
            raise subprocess.TimeoutExpired(command, 120)
        receipt = C.supervise(self.intent, writer, runner)
        self.assertEqual(receipt["status"], "STOP_WORKER_TIMEOUT")
        self.assertIsNone(receipt["requestCount"])
        self.assertEqual(receipt["requestCountUpperBound"], 4)
        self.assertFalse(receipt["workerCompletionConfirmed"])
        self.assertFalse(receipt["files"][0]["body"]["complete"])

    def test_supervisor_accepts_complete_hash_bound_mock_and_writes_receipt(self):
        writer = self.writer()
        worker = C.capture_batch(self.intent, writer, Opener(), lambda: SOURCES)
        result = SimpleNamespace(returncode=0, stdout=json.dumps(worker))
        with patch.object(C, "sources", return_value=SOURCES):
            receipt = C.supervise(self.intent, writer, runner=lambda *args, **kwargs: result)
        self.assertTrue(receipt["accepted"])
        self.assertEqual(receipt["requestCount"], 4)
        self.assertEqual(json.loads((writer.root / "receipt.json").read_bytes())["status"], "PASS_FOUR_LITERAL_PDF_SOURCES_ONLY")

    def test_worker_requires_parent_and_cannot_override_approved_sources(self):
        self.intent["supervisorPid"] = os.getppid()
        with patch.object(C, "sources", return_value=SOURCES):
            C.validate_worker_intent(self.intent, PREREG)
            self.intent["requests"][1]["url"] = C.TARGETS[0]
            with self.assertRaisesRegex(C.ContractError, "SUPERVISOR_REQUIRED"):
                C.validate_worker_intent(self.intent, PREREG)

    def test_wrong_prereg_fails_without_capture(self):
        with self.assertRaisesRegex(C.ContractError, "PREREG_ARGUMENT"):
            C.verify_prereg("0" * 64)

    def parent_fixture(self, missing_anomaly=False):
        parent = Path(self.tmp.name) / "annual"
        parent.mkdir()
        records = []
        for year in range(2018, 2026):
            record = {"year": year, "accepted": True, "captureComplete": True}
            if year in (2018, 2019, 2025):
                raw_path, inspection_path = parent / f"{year}.response.raw", parent / f"{year}.inspection.json"
                literals = [url.replace("https://oui.doleta.gov", "") for url in C.TARGETS if f"/press/{year}/" in url]
                if missing_anomaly and year == 2019:
                    literals = ["/press/2019/010319.pdf"]
                raw = ("<html>" + "".join(f'<a href="{value}">literal</a>' for value in literals) + "</html>").encode()
                raw_path.write_bytes(raw)
                inspection = {"requestedYear": year, "rawSha256": C.digest(raw), "parserSha256": C.H.PINS["parser"],
                              "literalTargetsInSourceOrder": [{"literal": value, "event": None} for value in literals]}
                encoded = json.dumps(inspection).encode()
                inspection_path.write_bytes(encoded)
                record.update(body={"path": str(raw_path), "sha256": C.digest(raw), "bytes": len(raw), "complete": True},
                              inspection={"path": str(inspection_path), "sha256": C.digest(encoded)})
            records.append(record)
        receipt = {"identity": C.H.IDENTITY, "accepted": True, "status": "PASS_EIGHT_ANNUAL_LITERAL_LINK_SOURCES_ONLY",
                   "requestCount": 8, "pdfRequests": 0, "years": records,
                   "sourceFiles": {"captureScript": {"sha256": C.HELPER_SHA}, "syntheticTests": {"sha256": C.HELPER_TEST_SHA}}}
        encoded = json.dumps(receipt).encode()
        (parent / "receipt.json").write_bytes(encoded)
        return parent, C.digest(encoded)

    def test_parent_sources_accept_literal_anomaly_even_when_event_invalid(self):
        parent, sha = self.parent_fixture()
        with patch.object(C, "ANNUAL_ROOT", parent), patch.object(C, "ANNUAL_RECEIPT_SHA", sha):
            manifest = C.sources()
        self.assertEqual(len(manifest), 11)
        self.assertIn("annual2019Inspection", manifest)

    def test_parent_sources_reject_guessed_replacement_and_hash_drift(self):
        parent, sha = self.parent_fixture(missing_anomaly=True)
        with patch.object(C, "ANNUAL_ROOT", parent), patch.object(C, "ANNUAL_RECEIPT_SHA", sha):
            with self.assertRaisesRegex(C.ContractError, "FROZEN_PDF_NOT_IN_LITERAL_ANNUAL_SOURCE"):
                C.sources()
        with patch.object(C, "ANNUAL_ROOT", parent), patch.object(C, "ANNUAL_RECEIPT_SHA", "0" * 64):
            with self.assertRaisesRegex(C.ContractError, "ANNUAL_RECEIPT_HASH_MISMATCH"):
                C.sources()


if __name__ == "__main__":
    unittest.main()
