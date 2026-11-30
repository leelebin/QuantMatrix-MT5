"""Synthetic single-history-source boundary tests. No NY Fed requests."""
import hashlib
import http.client
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
import urllib.error
from unittest.mock import patch

PROJECT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("nyfed_january_shape_capture", PROJECT / "scripts/capture-nyfed-rrp-january2018-20261022.py")
C = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(C)
DATA = b'{"repo":{"operations":[{"synthetic":true}]}}'
SOURCES = {"captureScript": {"path": "synthetic", "sha256": "a" * 64}}
PREREG = {"path": str(C.PREREG), "sha256": C.PREREG_SHA}


class Response:
    def __init__(self, body=DATA, url=C.URL, status=200, headers=None):
        self.stream, self.url, self.status = io.BytesIO(body), url, status
        self.headers = {"Content-Type": "application/json", "Content-Length": str(len(body)), **(headers or {})}
    def read(self, size):
        return self.stream.read(size)
    def geturl(self):
        return self.url
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False


class Opener:
    def __init__(self, response=None):
        self.response, self.calls = response, []
    def open(self, request, **kwargs):
        self.calls.append((request, kwargs))
        if isinstance(self.response, Exception):
            raise self.response
        return self.response or Response()


class HistoricalJsonCaptureTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "exclusive"
        self.intent = C.make_intent(PREREG, SOURCES)

    def writer(self):
        writer = C.Writer(self.root)
        writer.save_json("intent.json", self.intent)
        return writer

    def capture(self, response=None, source_reader=None):
        writer, opener = self.writer(), Opener(response)
        return C.capture_once(self.intent, writer, opener, source_reader or (lambda: SOURCES)), opener, writer

    def next_root(self):
        self.root = Path(self.tmp.name) / f"case-{len(list(Path(self.tmp.name).iterdir()))}"

    def test_exact_historical_url_once_anonymous_no_default_or_current_fallback(self):
        result, opener, writer = self.capture()
        self.assertTrue(result["accepted"])
        self.assertEqual(result["status"], "PASS_COMPLETE_HISTORICAL_JSON_BYTES_ONLY")
        request, kwargs = opener.calls[0]
        self.assertEqual(request.full_url, "https://markets.newyorkfed.org/api/rp/results/search.json?startDate=2018-01-02&endDate=2018-01-31&operationTypes=Reverse%20Repo")
        self.assertEqual(request.get_method(), "GET")
        self.assertIsNone(request.data)
        self.assertEqual(kwargs, {"timeout": 20})
        self.assertEqual(request.get_header("Accept"), "application/json")
        self.assertEqual(request.get_header("Accept-encoding"), "identity")
        for key in ("Authorization", "Cookie", "Proxy-authorization"):
            self.assertIsNone(request.get_header(key))
        self.assertEqual(len(opener.calls), 1)
        self.assertEqual(result["operationResultRequests"], 1)
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), DATA)

    def test_array_object_nulls_duplicates_and_links_are_preserved_not_filtered_or_followed(self):
        bodies = [b'[{"operationType":"Repo"},null,{"x":1},{"x":1}]',
                  b'{"repo":{"operations":[]},"next":"https://example.invalid/current"}',
                  b'{"unexpectedDate":"2020-01-01","unexpectedRoot":true}']
        for body in bodies:
            result, opener, writer = self.capture(Response(body=body))
            self.assertTrue(result["accepted"])
            self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), body)
            self.assertFalse(result["sourceRecordsInterpreted"])
            self.assertFalse(result["historicalDateTypeCoverageCertified"])
            self.assertFalse(result["historicalFirstAvailabilityCertified"])
            self.assertEqual(result["linkedSourceRequests"], 0)
            self.assertEqual(len(opener.calls), 1)
            self.next_root()

    def test_malformed_primitive_nan_html_utf8_fail_as_json_source(self):
        cases = [b"", b" \r\n", b'{"bad":', b'{"x":NaN}', b'{"x":Infinity}', b'null', b'12',
                 b'"text"', b'<html>{"x":1}</html>', b'{"x":"\xff"}']
        for body in cases:
            with self.subTest(body=body):
                result, opener, _ = self.capture(Response(body=body))
                self.assertFalse(result["accepted"])
                self.assertEqual(len(opener.calls), 1)
                self.next_root()

    def test_mime_recorded_and_html_encoding_changed_url_rejected(self):
        result, _, _ = self.capture(Response(headers={"Content-Type": "application/octet-stream"}))
        self.assertTrue(result["accepted"])
        self.assertEqual(result["contentType"], "application/octet-stream")
        self.next_root()
        for response in (Response(headers={"Content-Type": "text/html"}), Response(headers={"Content-Encoding": "gzip"}),
                         Response(url=C.URL.replace("2018-01-31", "2018-02-01"))):
            result, _, _ = self.capture(response)
            self.assertFalse(result["accepted"])
            self.next_root()

    def test_http_error_redirect_location_preserved_no_retry(self):
        error = urllib.error.HTTPError(C.URL, 403, "synthetic", {"Location": "/latest", "Content-Type": "text/html"},
                                       io.BytesIO(b"denied"))
        result, opener, writer = self.capture(error)
        self.assertFalse(result["accepted"])
        self.assertEqual((result["requestCount"], result["operationResultRequests"], result["httpStatus"]), (1, 1, 403))
        self.assertEqual(result["location"], "/latest")
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), b"denied")
        self.assertEqual(len(opener.calls), 1)
        self.assertIsNone(C.NoRedirect().redirect_request(None, None, 302, "", {}, "https://example.invalid"))
        self.next_root()
        result, _, _ = self.capture(Response(body=b"", status=302, headers={"Location": "/current"}))
        self.assertFalse(result["accepted"])

    def test_body_limit_is_independent_2mib_and_prefix_is_never_json_repaired(self):
        big = json.dumps({"padding": "x" * 1_048_600}).encode()
        result, _, _ = self.capture(Response(body=big))
        self.assertTrue(result["accepted"])
        self.next_root()
        with patch.object(C, "BODY_LIMIT", 96):
            result, _, writer = self.capture(Response(body=big))
            self.assertFalse(result["accepted"])
            self.assertTrue(result["transfer"]["overflow"])
            self.assertEqual((writer.root / C.BODY_NAME).stat().st_size, 96)
            self.assertFalse(result["body"]["complete"])
            self.next_root()
            exact = DATA + b" " * (96 - len(DATA))
            result, _, _ = self.capture(Response(body=exact))
            self.assertTrue(result["accepted"])

    def test_partial_read_keeps_hash_and_never_accepts(self):
        class Broken(Response):
            def read(self, size):
                raise http.client.IncompleteRead(DATA[:18], 500)
        result, _, writer = self.capture(Broken())
        self.assertFalse(result["accepted"])
        self.assertTrue(result["transfer"]["incomplete"])
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), DATA[:18])
        self.assertEqual(result["body"]["sha256"], hashlib.sha256(DATA[:18]).hexdigest())

    def test_transport_timeout_after_prefix_known_attempt_is_one(self):
        class Slow(Response):
            count = 0
            def read(self, size):
                self.count += 1
                if self.count == 1:
                    return DATA[:17]
                raise TimeoutError("do not serialize private network detail")
        result, opener, writer = self.capture(Slow())
        self.assertFalse(result["accepted"])
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual(result["operationResultRequests"], 1)
        self.assertEqual(result["error"], "SOURCE_TRANSPORT_EXCEPTION")
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), DATA[:17])
        self.assertEqual(len(opener.calls), 1)

    def test_declared_length_or_large_header_failure_keeps_source_failure(self):
        for headers in ({"Content-Length": "1000"}, {"Content-Length": "bogus"},
                        {"Location": "x" * 2049}, {"Content-Type": "x" * 1025}):
            result, _, _ = self.capture(Response(headers=headers))
            self.assertFalse(result["accepted"])
            self.next_root()

    def test_source_drift_stops_acceptance_before_or_after_get(self):
        result, opener, _ = self.capture(source_reader=lambda: {})
        self.assertEqual(result["requestCount"], 0)
        self.assertEqual(len(opener.calls), 0)
        self.next_root()
        states = iter([SOURCES, {}])
        result, opener, _ = self.capture(source_reader=lambda: next(states))
        self.assertFalse(result["accepted"])
        self.assertEqual(len(opener.calls), 1)

    def test_exclusive_root_and_metadata_limit(self):
        writer = self.writer()
        before = (self.root / "intent.json").read_bytes()
        with self.assertRaises(FileExistsError):
            C.Writer(self.root)
        with self.assertRaises(FileExistsError):
            writer.save_json("intent.json", {})
        self.assertEqual((self.root / "intent.json").read_bytes(), before)
        with self.assertRaises(C.ContractError):
            writer.save_json("receipt.json", {"huge": "x" * 40_000})

    def test_supervisor_timeout_retains_unknown_counts_not_zero(self):
        writer = self.writer()
        (self.root / C.BODY_NAME).write_bytes(DATA[:11])
        def timeout(*args, **kwargs):
            self.assertEqual(kwargs["timeout"], 60)
            raise subprocess.TimeoutExpired("synthetic", 60)
        result = C.supervise(self.intent, writer, timeout, source_reader=lambda: SOURCES)
        self.assertIsNone(result["requestCount"])
        self.assertIsNone(result["operationResultRequests"])
        self.assertFalse(result["workerCompletionConfirmed"])
        self.assertFalse(result["body"]["complete"])
        self.assertEqual(result["body"]["sha256"], C.digest(DATA[:11]))

    def test_supervisor_success_and_forged_boundary_or_hash_or_bad_json(self):
        writer = self.writer()
        receipt = C.capture_once(self.intent, writer, Opener(), lambda: SOURCES)
        result = C.supervise(self.intent, writer, lambda *a, **k: SimpleNamespace(returncode=0, stdout=json.dumps(receipt)),
                             source_reader=lambda: SOURCES)
        self.assertTrue(result["accepted"])
        self.next_root()
        for mutation in (lambda r: r["body"].update(sha256="0" * 64), lambda r: r.update(operationResultRequests=2),
                         lambda r: r.update(qComputed=True), lambda r: r.update(marketPriceDataRead=True)):
            writer = self.writer()
            receipt = C.capture_once(self.intent, writer, Opener(), lambda: SOURCES)
            mutation(receipt)
            result = C.supervise(self.intent, writer, lambda *a, **k: SimpleNamespace(returncode=0, stdout=json.dumps(receipt)),
                                 source_reader=lambda: SOURCES)
            self.assertFalse(result["accepted"])
            self.assertIsNone(result["requestCount"])
            self.next_root()
        writer = self.writer()
        result = C.supervise(self.intent, writer, lambda *a, **k: SimpleNamespace(returncode=0, stdout="{bad-json"),
                             source_reader=lambda: SOURCES)
        self.assertIsNone(result["requestCount"])

    def test_source_budget_and_parent_schema_identity_fixed(self):
        self.assertEqual(C.TOTAL_LIMIT, 2_162_688)
        self.assertEqual(C.REMAINING, 1_143_706_466)
        self.assertFalse(self.intent["budget"]["refundOnFailure"])
        self.assertEqual(self.intent["parentSchemaEvidence"]["sha256"], "5dbb331d86b91bfc115be9b5fe9c46735833a4f7280d33e4327e8acf7ad30d2b")
        self.assertFalse(self.intent["automaticPaginationAllowed"])
        self.assertFalse(self.intent["sourceRecordSelectionAllowed"])
        self.assertFalse(self.intent["unitsScalingAllowed"])


if __name__ == "__main__":
    unittest.main()
