"""Synthetic bounded source/worker checks. Never calls NY Fed or an API result."""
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
from unittest.mock import patch
import urllib.error
import urllib.request

PROJECT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("nyfed_schema_capture_test", PROJECT / "scripts/capture-nyfed-api-schema-20261022.py")
C = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(C)
SCHEMA = b"openapi: 3.0.0\ninfo:\n  title: Synthetic document\npaths: {}\n"
SOURCE_FILES = {"synthetic": {"path": "synthetic", "sha256": "a" * 64}}
PREREG = {"path": str(C.PREREG), "sha256": C.PREREG_SHA}


class Response:
    def __init__(self, body=SCHEMA, url=C.URL, status=200, headers=None):
        self.stream, self.url, self.status = io.BytesIO(body), url, status
        self.headers = {"Content-Type": "text/yaml", "Content-Length": str(len(body)), **(headers or {})}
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
        return self.response if self.response is not None else Response()


class SchemaSourceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "exclusive"
        self.intent = C.make_intent(PREREG, SOURCE_FILES)

    def writer(self):
        writer = C.Writer(self.root)
        writer.save_json("intent.json", self.intent)
        return writer

    def capture(self, response=None, source_reader=None):
        writer, opener = self.writer(), Opener(response)
        result = C.capture_once(self.intent, writer, opener, source_reader or (lambda: SOURCE_FILES))
        return result, opener, writer

    def next_root(self):
        self.root = Path(self.tmp.name) / f"case-{len(list(Path(self.tmp.name).iterdir()))}"

    def test_single_exact_anonymous_get_and_unchanged_schema_bytes(self):
        result, opener, writer = self.capture()
        self.assertTrue(result["accepted"])
        self.assertEqual(len(opener.calls), 1)
        request, kwargs = opener.calls[0]
        self.assertEqual(request.full_url, "https://markets.newyorkfed.org/static/docs/markets-api.yml")
        self.assertEqual(request.get_method(), "GET")
        self.assertIsNone(request.data)
        self.assertEqual(kwargs, {"timeout": 20})
        self.assertEqual(request.get_header("Accept-encoding"), "identity")
        for key in ("Authorization", "Cookie", "Proxy-authorization"):
            self.assertIsNone(request.get_header(key))
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), SCHEMA)
        self.assertEqual(result["body"]["sha256"], hashlib.sha256(SCHEMA).hexdigest())
        self.assertEqual(result["operationResultRequests"], 0)
        self.assertFalse(result["yamlObjectConstructed"])

    def test_yaml_tags_and_document_links_are_never_constructed_or_followed(self):
        body = SCHEMA + b"x-example: !!python/object/apply:synthetic []\nexternalDocs:\n  url: https://example.invalid/result\n"
        result, opener, _ = self.capture(Response(body=body))
        self.assertTrue(result["accepted"])
        self.assertEqual(len(opener.calls), 1)
        self.assertFalse(result["yamlObjectConstructed"])
        self.assertEqual(result["linkedSourceRequests"], 0)

    def test_html_empty_null_non_utf8_and_non_schema_refuse_without_value_parsing(self):
        cases = [(b"", "text/plain"), (b" \r\n", "text/plain"),
                 (b"<html>openapi: 3.0.0</html>", "text/plain"), (SCHEMA, "text/html"),
                 (b"openapi: 3.0.0\n\x00", "application/yaml"), (b"openapi: 3.0.0\n\xff", "text/plain"),
                 (b"operationDate: 2020-01-02\nacceptedAmount: 123\n", "text/plain")]
        for body, mime in cases:
            with self.subTest(body=body, mime=mime):
                result, opener, _ = self.capture(Response(body=body, headers={"Content-Type": mime}))
                self.assertFalse(result["accepted"])
                self.assertEqual(len(opener.calls), 1)
                self.next_root()

    def test_utf8_bom_kept_unchanged_and_mime_recorded_not_used_to_execute(self):
        body = b"\xef\xbb\xbf" + SCHEMA
        result, _, writer = self.capture(Response(body=body, headers={"Content-Type": "application/octet-stream"}))
        self.assertTrue(result["accepted"])
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), body)
        self.assertEqual(result["contentType"], "application/octet-stream")

    def test_http_error_body_and_location_preserved_without_retry(self):
        error = urllib.error.HTTPError(C.URL, 503, "synthetic", {"Content-Type": "text/html", "Location": "/fallback"},
                                       io.BytesIO(b"source unavailable"))
        result, opener, writer = self.capture(error)
        self.assertFalse(result["accepted"])
        self.assertEqual((result["requestCount"], result["httpStatus"]), (1, 503))
        self.assertEqual(result["location"], "/fallback")
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), b"source unavailable")
        self.assertEqual(len(opener.calls), 1)

    def test_redirect_or_changed_response_url_rejects_and_no_redirect_handler_follows(self):
        result, opener, _ = self.capture(Response(body=b"", status=302, headers={"Location": "/schema-v2.yml"}))
        self.assertFalse(result["accepted"])
        self.assertEqual(result["location"], "/schema-v2.yml")
        self.assertEqual(len(opener.calls), 1)
        self.assertIsNone(C.NoRedirect().redirect_request(None, None, 302, "", {}, "https://example.invalid"))
        self.next_root()
        result, _, _ = self.capture(Response(url=C.URL + "?alternate=1"))
        self.assertFalse(result["accepted"])

    def test_no_environment_proxy_or_cookie_or_auth_handlers(self):
        opener = C.make_opener()
        for handler in opener.handlers:
            if isinstance(handler, urllib.request.ProxyHandler):
                self.assertEqual(handler.proxies, {})
            self.assertNotIsInstance(handler, (urllib.request.HTTPCookieProcessor, urllib.request.HTTPBasicAuthHandler))
        self.assertTrue(any(isinstance(x, C.NoRedirect) for x in opener.handlers))

    def test_2mib_own_body_limit_does_not_inherit_old_1mib_limit(self):
        large = SCHEMA + b"#" * (1_048_576 + 64)
        result, _, writer = self.capture(Response(body=large))
        self.assertTrue(result["accepted"])
        self.assertGreater((writer.root / C.BODY_NAME).stat().st_size, 1_048_576)
        self.assertEqual(C.BODY_LIMIT, 2_097_152)

    def test_cap_retains_failed_prefix_and_exact_limit_can_complete(self):
        with patch.object(C, "BODY_LIMIT", 64):
            body = SCHEMA + b"x" * 100
            result, _, writer = self.capture(Response(body=body))
            self.assertFalse(result["accepted"])
            self.assertTrue(result["transfer"]["overflow"])
            self.assertEqual((writer.root / C.BODY_NAME).stat().st_size, 64)
            self.next_root()
            exact = SCHEMA + b"#" * (64 - len(SCHEMA))
            result, _, _ = self.capture(Response(body=exact))
            self.assertTrue(result["accepted"])

    def test_incomplete_read_preserves_partial_but_not_success(self):
        class Broken(Response):
            def read(self, size):
                raise http.client.IncompleteRead(b"openapi: 3.0.0\npartial", 100)
        result, _, writer = self.capture(Broken())
        self.assertFalse(result["accepted"])
        self.assertTrue(result["transfer"]["incomplete"])
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), b"openapi: 3.0.0\npartial")

    def test_timeout_after_partial_keeps_bounded_prefix_and_known_single_attempt(self):
        class Slow(Response):
            count = 0
            def read(self, size):
                self.count += 1
                if self.count == 1:
                    return SCHEMA[:10]
                raise TimeoutError("do not serialize private transport detail")
        result, opener, writer = self.capture(Slow())
        self.assertFalse(result["accepted"])
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual(result["error"], "SOURCE_TRANSPORT_EXCEPTION")
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), SCHEMA[:10])
        self.assertFalse(result["body"]["complete"])
        self.assertEqual(len(opener.calls), 1)

    def test_declared_length_mismatch_bad_length_encoding_and_oversized_headers_reject(self):
        for headers in ({"Content-Length": "500"}, {"Content-Length": "not-an-int"}, {"Content-Encoding": "gzip"},
                        {"Location": "x" * 2049}, {"Content-Type": "x" * 1025}):
            with self.subTest(headers=headers):
                result, _, _ = self.capture(Response(headers=headers))
                self.assertFalse(result["accepted"])
                self.next_root()

    def test_source_drift_before_request_has_no_get_and_during_request_cannot_pass(self):
        result, opener, _ = self.capture(source_reader=lambda: {})
        self.assertFalse(result["accepted"])
        self.assertEqual(result["requestCount"], 0)
        self.assertEqual(len(opener.calls), 0)
        self.next_root()
        states = iter([SOURCE_FILES, {}])
        result, opener, _ = self.capture(source_reader=lambda: next(states))
        self.assertFalse(result["accepted"])
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual(len(opener.calls), 1)

    def test_exclusive_root_body_metadata_and_cap(self):
        writer = self.writer()
        before = (self.root / "intent.json").read_bytes()
        with self.assertRaises(FileExistsError):
            C.Writer(self.root)
        with self.assertRaises(FileExistsError):
            writer.save_json("intent.json", {"overwrite": True})
        self.assertEqual((self.root / "intent.json").read_bytes(), before)
        with self.assertRaises(C.ContractError):
            writer.save_json("receipt.json", {"tooBig": "x" * 40_000})

    def test_supervisor_timeout_unknown_request_count_and_raw_prefix_hash(self):
        writer = self.writer()
        (writer.root / C.BODY_NAME).write_bytes(SCHEMA[:17])
        def timeout(*args, **kwargs):
            self.assertEqual(kwargs["timeout"], 60)
            raise subprocess.TimeoutExpired("synthetic worker", 60)
        result = C.supervise(self.intent, writer, timeout, source_reader=lambda: SOURCE_FILES)
        self.assertIsNone(result["requestCount"])
        self.assertFalse(result["workerCompletionConfirmed"])
        self.assertFalse(result["body"]["complete"])
        self.assertEqual(result["body"]["sha256"], C.digest(SCHEMA[:17]))
        self.assertEqual(result["status"], "STOP_WORKER_TIMEOUT")

    def test_supervisor_bad_json_and_fake_result_calls_are_unknown_not_zero(self):
        for output in ("{bad-json", json.dumps({"identity": "wrong"})):
            writer = self.writer()
            result = C.supervise(self.intent, writer, lambda *a, **k: SimpleNamespace(returncode=0, stdout=output),
                                 source_reader=lambda: SOURCE_FILES)
            self.assertIsNone(result["requestCount"])
            self.assertFalse(result["accepted"])
            self.next_root()

    def test_supervisor_success_requires_exact_saved_raw_hash_and_boundaries(self):
        writer = self.writer()
        receipt = C.capture_once(self.intent, writer, Opener(), lambda: SOURCE_FILES)
        self.assertTrue(receipt["accepted"])
        result = C.supervise(self.intent, writer, lambda *a, **k: SimpleNamespace(returncode=0, stdout=json.dumps(receipt)),
                             source_reader=lambda: SOURCE_FILES)
        self.assertTrue(result["accepted"])
        self.assertEqual(json.loads((writer.root / "receipt.json").read_bytes()), result)

    def test_supervisor_wrong_raw_hash_or_result_call_rejects(self):
        for mutation in (lambda r: r["body"].update(sha256="0" * 64), lambda r: r.update(operationResultRequests=1),
                         lambda r: r.update(pnlComputed=True)):
            writer = self.writer()
            receipt = C.capture_once(self.intent, writer, Opener(), lambda: SOURCE_FILES)
            mutation(receipt)
            result = C.supervise(self.intent, writer, lambda *a, **k: SimpleNamespace(returncode=0, stdout=json.dumps(receipt)),
                                 source_reader=lambda: SOURCE_FILES)
            self.assertFalse(result["accepted"])
            self.assertIsNone(result["requestCount"])
            self.next_root()

    def test_shared_budget_and_old_timeout_debt_preserved(self):
        self.assertEqual(C.TOTAL_LIMIT, 2_162_688)
        self.assertEqual(C.REMAINING, 1_145_869_154)
        self.assertFalse(self.intent["budget"]["refundOnFailure"])
        self.assertIn("TIMEOUT", self.intent["previousExploratoryObservation"]["status"])
        self.assertIsNone(self.intent["previousExploratoryObservation"]["rawSha256"])


if __name__ == "__main__":
    unittest.main()
