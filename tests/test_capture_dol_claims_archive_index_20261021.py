"""Synthetic bounded-stream/identity tests; never makes a network request."""
import hashlib
import http.client
import importlib.util
import io
import json
from pathlib import Path
import stat
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import urllib.error

MODULE = Path(__file__).resolve().parents[1] / "scripts" / "capture-dol-claims-archive-index-20261021.py"
SPEC = importlib.util.spec_from_file_location("dol_index_capture_test_target", MODULE)
capture = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(capture)
PREREG = {"path": str(capture.PREREG), "sha256": capture.PREREG_SHA}
SOURCES = {"captureScript": {"path": "synthetic", "sha256": "a" * 64}}
HTML = b'<html><form name="old_reports" method="post" action="claims_arch.asp">' \
       b'<select name="year"><option value="2018">2018</option><option value="2025">2025</option></select>' \
       b'<select name="report"><option value="/press/2024/070324.pdf">July 3</option></select></form></html>'


class FakeResponse:
    def __init__(self, body=HTML, status=200, headers=None, url=None):
        self.stream = io.BytesIO(body)
        self.status = status
        self.headers = {"Content-Type": "text/html; charset=utf-8", "Content-Length": str(len(body)), **(headers or {})}
        self.url = url or capture.URL
        self.closed = False

    def read(self, size):
        return self.stream.read(size)

    def geturl(self):
        return self.url

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.closed = True


class FakeOpener:
    def __init__(self, response=None, error=None):
        self.response = response or FakeResponse()
        self.error = error
        self.calls = []

    def open(self, request, **kwargs):
        self.calls.append((request, kwargs))
        if self.error is not None:
            raise self.error
        return self.response


class CaptureTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "new_source"
        self.addCleanup(self.temp.cleanup)
        self.intent = capture.make_intent(PREREG, SOURCES)

    def writer(self):
        writer = capture.Writer(self.root)
        writer.save_json("intent.json", self.intent)
        return writer

    def run_capture(self, response=None, error=None, source_reader=None):
        opener = FakeOpener(response, error)
        writer = self.writer()
        receipt = capture.capture_once(self.intent, writer, opener, source_reader or (lambda: SOURCES))
        return opener, writer, receipt

    def test_exact_single_anonymous_get_and_frozen_deadline(self):
        opener, writer, receipt = self.run_capture()
        self.assertTrue(receipt["accepted"])
        self.assertEqual(len(opener.calls), 1)
        request, kwargs = opener.calls[0]
        self.assertEqual(request.full_url, capture.URL)
        self.assertEqual(request.get_method(), "GET")
        self.assertEqual(kwargs, {"timeout": 20})
        self.assertEqual(request.get_header("Accept-encoding"), "identity")
        for field in ("Authorization", "Cookie", "Proxy-authorization"):
            self.assertIsNone(request.get_header(field))
        raw = (writer.root / capture.BODY_NAME).read_bytes()
        self.assertEqual(raw, HTML)
        self.assertEqual(receipt["body"]["sha256"], hashlib.sha256(raw).hexdigest())
        self.assertEqual(receipt["requestCount"], 1)
        self.assertEqual(receipt["pdfRequests"], 0)

    def test_redirect_handler_never_returns_followup_request(self):
        handler = capture.NoRedirect()
        self.assertIsNone(handler.redirect_request(None, None, 302, "redirect", {}, "https://example.test"))

    def test_302_or404_body_preserved_complete_but_never_accepted(self):
        for status in (302, 404):
            with self.subTest(status=status):
                response = FakeResponse(status=status)
                opener, writer, receipt = self.run_capture(response)
                self.assertFalse(receipt["accepted"])
                self.assertTrue(receipt["body"]["complete"])
                self.assertEqual(receipt["httpStatus"], status)
                self.assertEqual(len(opener.calls), 1)
                self.assertEqual((writer.root / capture.BODY_NAME).read_bytes(), HTML)
                self.root = Path(self.temp.name) / ("case" + str(status))

    def test_http_error_body_retained_without_retry(self):
        error = urllib.error.HTTPError(capture.URL, 503, "unavailable", {"Content-Type": "text/html"}, io.BytesIO(b"failure"))
        opener, writer, receipt = self.run_capture(error=error)
        self.assertFalse(receipt["accepted"])
        self.assertEqual(receipt["httpStatus"], 503)
        self.assertEqual(len(opener.calls), 1)
        self.assertEqual((writer.root / capture.BODY_NAME).read_bytes(), b"failure")

    def test_transport_error_consumes_one_attempt_and_keeps_empty_raw(self):
        opener, writer, receipt = self.run_capture(error=TimeoutError("external detail"))
        self.assertEqual(len(opener.calls), 1)
        self.assertFalse(receipt["accepted"])
        self.assertEqual(receipt["error"], "SOURCE_TRANSPORT_EXCEPTION")
        self.assertEqual((writer.root / capture.BODY_NAME).stat().st_size, 0)

    def test_extra_probe_byte_detects_overflow_without_saving_it(self):
        with patch.object(capture, "BODY_LIMIT", 64):
            opener, writer, receipt = self.run_capture(FakeResponse(body=b"x" * 65, headers={"Content-Length": None}))
        self.assertFalse(receipt["accepted"])
        self.assertTrue(receipt["transfer"]["overflow"])
        self.assertEqual((writer.root / capture.BODY_NAME).stat().st_size, 64)
        self.assertEqual(len(opener.calls), 1)

    def test_declared_oversize_preserves_only_bounded_prefix(self):
        with patch.object(capture, "BODY_LIMIT", 64):
            _, writer, receipt = self.run_capture(FakeResponse(body=b"x" * 100))
        self.assertFalse(receipt["accepted"])
        self.assertEqual((writer.root / capture.BODY_NAME).stat().st_size, 64)

    def test_shorter_body_than_content_length_rejects(self):
        _, writer, receipt = self.run_capture(FakeResponse(body=b"short", headers={"Content-Length": "100"}))
        self.assertFalse(receipt["accepted"])
        self.assertTrue(receipt["transfer"]["incomplete"])
        self.assertEqual((writer.root / capture.BODY_NAME).read_bytes(), b"short")

    def test_incomplete_read_partial_bytes_preserved(self):
        class Broken(FakeResponse):
            def read(self, size):
                raise http.client.IncompleteRead(b"partial", 100)
        _, writer, receipt = self.run_capture(Broken())
        self.assertFalse(receipt["accepted"])
        self.assertTrue(receipt["transfer"]["incomplete"])
        self.assertEqual((writer.root / capture.BODY_NAME).read_bytes(), b"partial")

    def test_non_html_and_encoded_bodies_never_parse_or_pass(self):
        for header in ({"Content-Type": "application/pdf"}, {"Content-Encoding": "gzip"}):
            with self.subTest(header=header):
                _, _, receipt = self.run_capture(FakeResponse(headers=header))
                self.assertFalse(receipt["accepted"])
                self.root = Path(self.temp.name) / ("case" + str(len(list(Path(self.temp.name).iterdir()))))

    def test_source_drift_prevents_request_or_invalidates_return(self):
        opener, _, receipt = self.run_capture(source_reader=lambda: {})
        self.assertEqual(opener.calls, [])
        self.assertEqual(receipt["requestCount"], 0)
        self.assertFalse(receipt["accepted"])

    def test_post_request_source_drift_retains_body_without_accepting(self):
        versions = iter([SOURCES, {}])
        _, writer, receipt = self.run_capture(source_reader=lambda: next(versions))
        self.assertFalse(receipt["accepted"])
        self.assertEqual((writer.root / capture.BODY_NAME).read_bytes(), HTML)

    def test_successful_body_uses_frozen_pure_parser_and_actual_options(self):
        _, writer, receipt = self.run_capture()
        result = capture.inspect_complete_source(receipt, writer)
        self.assertEqual(result["forms"][0]["method"], "post")
        self.assertEqual(result["forms"][0]["name"], "old_reports")
        self.assertEqual(result["selectorValues"][0]["inScopeLiteralOptions"],
                         [{"value": "2018", "label": "2018"}, {"value": "2025", "label": "2025"}])
        self.assertEqual(result["explicitPdfLinks"][0]["candidateReleaseDate"], "2024-07-03")
        self.assertFalse(result["allReleasesEnumeratedAndCertified"])
        self.assertEqual(result["automaticallySubmittedForms"], 0)

    def test_invalid_body_or_hash_drift_cannot_reach_parser(self):
        _, writer, receipt = self.run_capture()
        receipt["body"]["sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "RAW_SOURCE_HASH_DRIFT"):
            capture.inspect_complete_source(receipt, writer)
        receipt["accepted"] = False
        with self.assertRaisesRegex(ValueError, "COMPLETE_HTML_REQUIRED"):
            capture.inspect_complete_source(receipt, writer)

    def test_supervisor_timeout_keeps_partial_raw_no_retry_and_marks_unknown(self):
        writer = self.writer()
        (writer.root / capture.BODY_NAME).write_bytes(b"partial")
        def timeout(command, **kwargs):
            self.assertEqual(kwargs["timeout"], 20)
            self.assertEqual(command[0], capture.sys.executable)
            raise subprocess.TimeoutExpired(command, 20)
        receipt = capture.supervise(self.intent, writer, runner=timeout)
        self.assertFalse(receipt["accepted"])
        self.assertEqual(receipt["status"], "STOP_WORKER_TIMEOUT")
        self.assertIsNone(receipt["requestCount"])
        self.assertEqual(receipt["requestCountUpperBound"], 1)
        self.assertFalse(receipt["body"]["complete"])
        self.assertEqual((writer.root / capture.BODY_NAME).read_bytes(), b"partial")

    def test_existing_root_and_output_files_never_overwritten(self):
        writer = self.writer()
        with self.assertRaises(FileExistsError):
            capture.Writer(self.root)
        with self.assertRaises(FileExistsError):
            writer.save_json("intent.json", {})
        with self.assertRaisesRegex(ValueError, "OUTPUT_NAME"):
            writer.save_json("../other.json", {})

    def test_metadata_cap_is_separate_from_body_limit(self):
        writer = self.writer()
        with self.assertRaisesRegex(ValueError, "OUTPUT_METADATA_CAP"):
            writer.save_json("receipt.json", {"synthetic": "x" * capture.METADATA_LIMIT})
        self.assertFalse((writer.root / "receipt.json").exists())
        self.assertEqual(capture.TOTAL_LIMIT, 1_114_112)
        self.assertEqual(capture.REMAINING, 1_591_972_706)

    def test_reparse_ancestor_rejected(self):
        fake = SimpleNamespace(st_mode=stat.S_IFDIR | 0o755, st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
        with patch.object(Path, "lstat", return_value=fake):
            with self.assertRaisesRegex(ValueError, "DIRECTORY_REPARSE_OR_TYPE"):
                capture.Writer(self.root)

    def test_prereg_sha_is_checked_before_source_fetch(self):
        with self.assertRaisesRegex(ValueError, "PREREG_ARGUMENT"):
            capture.verify_prereg("0" * 64)
        file = Path(self.temp.name) / "prereg.md"
        body = b"synthetic prereg"
        file.write_bytes(body)
        digest = hashlib.sha256(body).hexdigest()
        with patch.object(capture, "PREREG", file), patch.object(capture, "PREREG_SHA", digest):
            self.assertEqual(capture.verify_prereg(digest)["sha256"], digest)
            file.write_bytes(body + b"drift")
            with self.assertRaisesRegex(ValueError, "PREREG_SOURCE_DRIFT"):
                capture.verify_prereg(digest)


if __name__ == "__main__":
    unittest.main()
