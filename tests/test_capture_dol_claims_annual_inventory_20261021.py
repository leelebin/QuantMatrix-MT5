"""Pure mocks for one finite DOL annual-source batch; no real HTTP or market IO."""
import copy
import hashlib
import http.client
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import urllib.error


PROJECT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("annual_dol_capture_test", PROJECT / "scripts" / "capture-dol-claims-annual-inventory-20261021.py")
C = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(C)
PARSER = C.frozen_parser()
SOURCES = {"captureScript": {"path": "synthetic", "sha256": "a" * 64}}
PREREG = {"path": str(C.PREREG), "sha256": C.PREREG_SHA}


def html(year):
    return f'<html><a href="/press/{year}/0104{year % 100:02}.pdf">release</a></html>'.encode()


class Response:
    def __init__(self, body=None, status=200, headers=None, url=C.URL):
        self.body = body if body is not None else html(2018)
        self.stream = io.BytesIO(self.body)
        self.status = status
        self.headers = {"Content-Type": "text/html; charset=utf-8", "Content-Length": str(len(self.body)), **(headers or {})}
        self.url = url
        self.closed = False

    def read(self, size):
        return self.stream.read(size)

    def geturl(self):
        return self.url

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.closed = True


class Opener:
    def __init__(self, responses=None):
        self.responses = list(responses if responses is not None else [Response(html(year)) for year in C.YEARS])
        self.calls = []

    def open(self, request, **kwargs):
        self.calls.append((request, kwargs))
        value = self.responses.pop(0)
        if isinstance(value, Exception):
            raise value
        return value


class AnnualTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "new_batch"
        self.intent = C.make_intent(PREREG, SOURCES)

    def writer(self):
        writer = C.Writer(self.root)
        writer.save_json("intent.json", self.intent)
        return writer

    def run_batch(self, responses=None, source_reader=None):
        writer = self.writer()
        opener = Opener(responses)
        result = C.capture_batch(self.intent, writer, opener, PARSER, source_reader or (lambda: SOURCES))
        return opener, writer, result

    def test_eight_exact_post_bodies_ascending_anonymous_once(self):
        opener, writer, result = self.run_batch()
        self.assertTrue(result["accepted"])
        self.assertEqual(result["requestCount"], 8)
        for year, (request, kwargs), item in zip(C.YEARS, opener.calls, result["years"]):
            body = f"report=press&year={year}&submit=Submit".encode("ascii")
            self.assertEqual(request.full_url, C.URL)
            self.assertEqual(request.get_method(), "POST")
            self.assertEqual(request.data, body)
            self.assertEqual(kwargs, {"timeout": 20})
            self.assertEqual(request.get_header("Content-type"), "application/x-www-form-urlencoded")
            self.assertEqual(request.get_header("Accept-encoding"), "identity")
            for key in ("Authorization", "Cookie", "Proxy-authorization"):
                self.assertIsNone(request.get_header(key))
            self.assertEqual(item["bodySha256"], hashlib.sha256(body).hexdigest())
            self.assertEqual(item["body"]["sha256"], hashlib.sha256(html(year)).hexdigest())
            self.assertEqual(item["requestedYearLiteralPdfOccurrences"], 1)
        self.assertEqual(result["pdfRequests"], 0)
        self.assertFalse(result["allReleasesEnumeratedAndCertified"])
        self.assertLessEqual(sum(writer.usage()), C.TOTAL_LIMIT)

    def test_first_redirect_stops_all_remaining_and_keeps_location(self):
        opener, writer, result = self.run_batch([Response(b"", status=302, headers={"Location": "/elsewhere"})])
        self.assertFalse(result["accepted"])
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual(result["stoppedAtYear"], 2018)
        self.assertEqual(result["years"][0]["location"], "/elsewhere")
        self.assertEqual(result["years"][0]["body"]["bytes"], 0)
        self.assertEqual(len(opener.calls), 1)
        self.assertTrue(all(item["status"] == "NOT_ATTEMPTED" and item["requestAttempted"] is False for item in result["years"][1:]))
        self.assertEqual(list(writer.root.glob("*.response.raw")), [writer.root / "2018.response.raw"])

    def test_second_year_failure_preserves_first_and_no_third_request(self):
        opener, _, result = self.run_batch([Response(html(2018)), Response(b"error", status=503)])
        self.assertEqual(result["requestCount"], 2)
        self.assertTrue(result["years"][0]["accepted"])
        self.assertEqual(result["stoppedAtYear"], 2019)
        self.assertEqual(len(opener.calls), 2)
        self.assertTrue(all(item["status"] == "NOT_ATTEMPTED" for item in result["years"][2:]))

    def test_missing_requested_year_links_stops_not_substitute_other_year(self):
        opener, writer, result = self.run_batch([Response(html(2019))])
        self.assertEqual(result["years"][0]["error"], "NO_REQUESTED_YEAR_LITERAL_PDF_LINKS")
        inspection = json.loads((writer.root / "2018.inspection.json").read_bytes())
        self.assertEqual(inspection["literalTargetsInSourceOrder"][0]["classification"], "OTHER_YEAR_LITERAL_PDF")
        self.assertEqual(len(opener.calls), 1)

    def test_dropdown_or_script_literal_pdf_does_not_count_as_anchor(self):
        body = b'<select name="year"><option value="2018">2018</option></select><script>var x="/press/2018/010418.pdf";</script>'
        _, _, result = self.run_batch([Response(body)])
        self.assertEqual(result["years"][0]["error"], "NO_REQUESTED_YEAR_LITERAL_PDF_LINKS")

    def test_source_order_duplicates_invalid_links_options_and_comments_preserved(self):
        body = b'<!-- 2025 unprinted notice needs verification --><a href="/press/2018/010418.pdf">a</a><a href="/press/2018/010418.pdf">dup</a><a href="https://evil.test/a.pdf">invalid</a><select><option value="/press/2018/070318.pdf">holiday</option></select>'
        result = C.inspect_literal_html(body, 2018, PARSER)
        records = result["literalTargetsInSourceOrder"]
        self.assertEqual([v["ordinal"] for v in records], [0, 1, 2, 3])
        self.assertEqual(records[0]["literal"], records[1]["literal"])
        self.assertEqual(result["requestedYearLiteralPdfOccurrences"], 3)
        self.assertEqual(result["uniqueRequestedYearLiteralPdfUrls"], 2)
        self.assertEqual(records[2]["classification"], "UNMATCHED_OR_INVALID_LITERAL")
        self.assertEqual(result["sourceComments"], [" 2025 unprinted notice needs verification "])

    def test_same_filename_year_must_match_directory_year(self):
        result = C.inspect_literal_html(b'<a href="/press/2018/010419.pdf">wrong</a>', 2018, PARSER)
        self.assertEqual(result["requestedYearLiteralPdfOccurrences"], 0)

    def test_http_error_body_no_retry(self):
        error = urllib.error.HTTPError(C.URL, 307, "redirect", {"Location": "https://elsewhere.test/", "Content-Type": "text/html"}, io.BytesIO(b"redirect body"))
        opener, writer, result = self.run_batch([error])
        self.assertEqual(len(opener.calls), 1)
        self.assertEqual(result["years"][0]["location"], "https://elsewhere.test/")
        self.assertEqual((writer.root / "2018.response.raw").read_bytes(), b"redirect body")

    def test_redirect_handler_denies_all_method_rewriting_followups(self):
        handler = C.NoRedirect()
        for code in (301, 302, 303, 307, 308):
            self.assertIsNone(handler.redirect_request(None, None, code, "redirect", {}, "https://example.test"))

    def test_oversized_location_retains_prefix_and_stops(self):
        _, _, result = self.run_batch([Response(status=302, headers={"Location": "x" * 2049})])
        item = result["years"][0]
        self.assertEqual(len(item["location"]), 2048)
        self.assertTrue(item["locationTruncated"])
        self.assertEqual(item["error"], "LOCATION_HEADER_SIZE")

    def test_transport_failure_consumes_attempt_and_preserves_zero_raw(self):
        opener, writer, result = self.run_batch([TimeoutError("must not serialize detail")])
        self.assertEqual(len(opener.calls), 1)
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual(result["years"][0]["error"], "SOURCE_TRANSPORT_OR_PARSE_EXCEPTION")
        self.assertEqual((writer.root / "2018.response.raw").stat().st_size, 0)

    def test_body_cap_probe_and_declared_size(self):
        for headers in ({"Content-Length": None}, {"Content-Length": "100"}):
            with self.subTest(headers=headers), patch.object(C, "BODY_LIMIT", 64):
                opener, writer, result = self.run_batch([Response(b"x" * 65, headers=headers)])
                self.assertFalse(result["accepted"])
                self.assertTrue(result["years"][0]["transfer"]["overflow"])
                self.assertEqual((writer.root / "2018.response.raw").stat().st_size, 64)
                self.assertEqual(len(opener.calls), 1)
            self.root = Path(self.tmp.name) / ("case" + str(len(list(Path(self.tmp.name).iterdir()))))

    def test_incomplete_read_partial_preserved(self):
        class Broken(Response):
            def read(self, size):
                raise http.client.IncompleteRead(b"prefix", 100)
        _, writer, result = self.run_batch([Broken()])
        self.assertEqual((writer.root / "2018.response.raw").read_bytes(), b"prefix")
        self.assertTrue(result["years"][0]["transfer"]["incomplete"])
        self.assertFalse(result["accepted"])

    def test_truncated_declared_length_and_bad_mime_encoding_or_utf8_stop(self):
        cases = [Response(b"short", headers={"Content-Length": "100"}),
                 Response(headers={"Content-Type": "application/pdf"}),
                 Response(headers={"Content-Encoding": "gzip"}), Response(b"\xff\xfe")]
        for response in cases:
            with self.subTest(headers=response.headers):
                opener, _, result = self.run_batch([response])
                self.assertFalse(result["accepted"])
                self.assertEqual(len(opener.calls), 1)
            self.root = Path(self.tmp.name) / ("case" + str(len(list(Path(self.tmp.name).iterdir()))))

    def test_source_drift_before_request_is_zero_and_during_request_stops_batch(self):
        opener, _, result = self.run_batch(source_reader=lambda: {})
        self.assertEqual(result["requestCount"], 0)
        self.assertEqual(opener.calls, [])
        self.root = Path(self.tmp.name) / "second"
        versions = iter([SOURCES, {}])
        opener, _, result = self.run_batch(source_reader=lambda: next(versions))
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual(result["years"][0]["error"], "SOURCE_DRIFT_DURING_REQUEST")

    def test_request_year_or_body_mutation_rejected_before_request(self):
        self.intent["requests"][0]["bodyAscii"] = "report=trigger&year=2018&submit=Submit"
        with self.assertRaisesRegex(C.ContractError, "INTENT_REQUEST_SPEC_MISMATCH"):
            self.run_batch()
        for value in (2017, 2026, "2018", True):
            with self.assertRaisesRegex(C.ContractError, "YEAR_NOT_ALLOWLISTED"):
                C.request_spec(value)

    def test_metadata_and_inspection_caps_leave_receipt_room(self):
        writer = self.writer()
        with self.assertRaisesRegex(C.ContractError, "INSPECTION_METADATA_CAP"):
            writer.save_json("2018.inspection.json", {"large": "x" * C.INSPECTION_LIMIT})
        with self.assertRaisesRegex(C.ContractError, "OUTPUT_METADATA_CAP"):
            writer.save_json("2018.inspection.json", {"large": "x" * C.METADATA_LIMIT})
        self.assertFalse((writer.root / "2018.inspection.json").exists())
        writer.save_json("receipt.json", {"failure": True})
        self.assertEqual(C.TOTAL_LIMIT, 9_437_184)
        self.assertEqual(C.REMAINING, 1_582_142_306)

    def test_exclusive_root_files_and_unlisted_name_rejected(self):
        writer = self.writer()
        with self.assertRaises(FileExistsError):
            C.Writer(self.root)
        with self.assertRaises(FileExistsError):
            writer.save_json("intent.json", {})
        with self.assertRaisesRegex(C.ContractError, "OUTPUT_NAME"):
            writer.save_json("../outside.json", {})

    def test_reparse_directory_rejected(self):
        fake = SimpleNamespace(st_mode=stat.S_IFDIR | 0o755, st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
        with patch.object(Path, "lstat", return_value=fake):
            with self.assertRaisesRegex(C.ContractError, "DIRECTORY_REPARSE_OR_TYPE"):
                C.Writer(self.root)

    def test_bounded_read_rejects_oversize_and_changed_identity(self):
        path = Path(self.tmp.name) / "source"
        path.write_bytes(b"12345")
        self.assertEqual(C.bounded_read(path, 5), b"12345")
        with self.assertRaisesRegex(C.ContractError, "FILE_BOUNDARY"):
            C.bounded_read(path, 4)
        actual = path.stat()
        fake = SimpleNamespace(st_mode=actual.st_mode, st_ino=actual.st_ino + 1, st_dev=actual.st_dev)
        with patch.object(C.os, "fstat", return_value=fake):
            with self.assertRaisesRegex(C.ContractError, "FILE_IDENTITY_CHANGED"):
                C.bounded_read(path, 5)

    def test_bounded_read_probes_only_limit_plus_one_if_source_grows(self):
        path = Path(self.tmp.name) / "source"
        path.write_bytes(b"12345")
        original = path.stat()
        sizes = []
        class GrowingHandle:
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False
            def fileno(self):
                return 42
            def read(self, size):
                sizes.append(size)
                return b"123456"
        with patch.object(Path, "open", return_value=GrowingHandle()), patch.object(C.os, "fstat", return_value=original):
            with self.assertRaisesRegex(C.ContractError, "FILE_CHANGED_OR_GREW_DURING_READ"):
                C.bounded_read(path, 5)
        self.assertEqual(sizes, [6])

    def test_supervisor_accepts_complete_hash_bound_mock_batch_once(self):
        writer = self.writer()
        worker = C.capture_batch(self.intent, writer, Opener(), PARSER, lambda: SOURCES)
        result = SimpleNamespace(returncode=0, stdout=json.dumps(worker))
        with patch.object(C, "sources", return_value=SOURCES):
            receipt = C.supervise(self.intent, writer, runner=lambda *args, **kwargs: result)
        self.assertTrue(receipt["accepted"])
        self.assertEqual(receipt["requestCount"], 8)
        self.assertEqual(json.loads((writer.root / "receipt.json").read_bytes())["status"], "PASS_EIGHT_ANNUAL_LITERAL_LINK_SOURCES_ONLY")

    def test_supervisor_timeout_unknown_counts_preserves_prefix_without_retry(self):
        writer = self.writer()
        (writer.root / "2018.response.raw").write_bytes(b"prefix")
        calls = []
        def runner(command, **kwargs):
            calls.append(command)
            self.assertEqual(kwargs["timeout"], 180)
            raise subprocess.TimeoutExpired(command, 180)
        result = C.supervise(self.intent, writer, runner)
        self.assertEqual(len(calls), 1)
        self.assertEqual(result["status"], "STOP_WORKER_TIMEOUT")
        self.assertIsNone(result["requestCount"])
        self.assertEqual(result["requestCountUpperBound"], 8)
        self.assertFalse(result["workerCompletionConfirmed"])
        self.assertEqual(result["years"][0]["body"]["bytes"], 6)
        self.assertFalse(result["years"][0]["body"]["complete"])

    def test_worker_requires_parent_method_budget_and_full_source_identity(self):
        self.intent["supervisorPid"] = os.getppid()
        with patch.object(C, "sources", return_value=SOURCES):
            C.validate_worker_intent(self.intent, PREREG)
            self.intent["requests"][0]["method"] = "GET"
            with self.assertRaisesRegex(C.ContractError, "SUPERVISOR_REQUIRED"):
                C.validate_worker_intent(self.intent, PREREG)

    def test_prereg_wrong_hash_prevents_any_source_capture(self):
        with self.assertRaisesRegex(C.ContractError, "PREREG_ARGUMENT"):
            C.verify_prereg("0" * 64)


if __name__ == "__main__":
    unittest.main()
