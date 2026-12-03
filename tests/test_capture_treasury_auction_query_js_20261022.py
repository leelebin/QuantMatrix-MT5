"""Synthetic HTTP/worker boundaries only; no real network or auction data."""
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
SPEC = importlib.util.spec_from_file_location("treasury_js_capture_test", PROJECT / "scripts/capture-treasury-auction-query-js-20261022.py")
C = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(C)
JS = b'const sourceOnly = "<html>template</html>"; function inert(){ return sourceOnly; }'
SOURCES = {"captureScript": {"path": "synthetic", "sha256": "a" * 64}}
PREREG = {"path": str(C.PREREG), "sha256": C.PREREG_SHA}


class Response:
    def __init__(self, body=JS, status=200, headers=None, url=C.URL):
        self.stream, self.status, self.url = io.BytesIO(body), status, url
        self.headers = {"Content-Type": "application/javascript; charset=utf-8", "Content-Length": str(len(body)), **(headers or {})}
    def read(self, size):
        return self.stream.read(size)
    def geturl(self):
        return self.url
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False


class Opener:
    def __init__(self, value=None):
        self.value, self.calls = value or Response(), []
    def open(self, request, **kwargs):
        self.calls.append((request, kwargs))
        if isinstance(self.value, Exception):
            raise self.value
        return self.value


class CaptureTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "exclusive"
        self.intent = C.make_intent(PREREG, SOURCES)

    def writer(self):
        writer = C.Writer(self.root)
        writer.save_json("intent.json", self.intent)
        return writer

    def run_capture(self, value=None, source_reader=None):
        writer, opener = self.writer(), Opener(value)
        result = C.capture_once(self.intent, writer, opener, source_reader or (lambda: SOURCES))
        return writer, opener, result

    def fresh(self, suffix):
        self.root = Path(self.temp.name) / str(suffix)

    def test_exact_one_anonymous_GET_and_inert_source_without_guessed_API_fields(self):
        writer, opener, result = self.run_capture()
        self.assertTrue(result["accepted"])
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual(len(opener.calls), 1)
        request, kwargs = opener.calls[0]
        self.assertEqual(request.full_url, "https://www.treasurydirect.gov/scripts/auctions-section/auctionQuery.js")
        self.assertEqual(request.get_method(), "GET")
        self.assertIsNone(request.data)
        self.assertEqual(kwargs, {"timeout": 20})
        self.assertEqual(request.get_header("Accept-encoding"), "identity")
        for field in ("Authorization", "Cookie", "Proxy-authorization"):
            self.assertIsNone(request.get_header(field))
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), JS)
        self.assertEqual(result["body"]["sha256"], hashlib.sha256(JS).hexdigest())
        self.assertTrue(result["byteValidation"]["strictUtf8"])
        self.assertFalse(result["byteValidation"]["auctionRequestSchemaCertified"])
        self.assertEqual(result["automaticLinkedRequests"], 0)
        self.assertEqual(result["formSubmissions"], 0)
        self.assertFalse(result["javascriptExecuted"])
        self.assertFalse(result["historicalInventoryCertified"])

    def test_redirect_handler_does_not_follow_and_proxy_or_cookie_handlers_absent(self):
        self.assertIsNone(C.NoRedirect().redirect_request(None, None, 302, "moved", {}, "https://example.test/"))
        handlers = C.make_opener().handlers
        self.assertFalse(any("Auth" in type(handler).__name__ or "Cookie" in type(handler).__name__ for handler in handlers))

    def test_redirect_or_error_body_status_location_preserved_without_retry(self):
        for status in (302, 404, 503):
            self.fresh(status)
            writer, opener, result = self.run_capture(Response(body=b"bounded failure", status=status,
                                                              headers={"Location": "/replacement"}))
            self.assertFalse(result["accepted"])
            self.assertEqual(result["httpStatus"], status)
            self.assertEqual(result["location"], "/replacement")
            self.assertEqual(len(opener.calls), 1)
            self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), b"bounded failure")

    def test_HTTPError_retains_body_and_location(self):
        error = urllib.error.HTTPError(C.URL, 301, "moved", {"Location": "/other"}, io.BytesIO(b"move"))
        writer, opener, result = self.run_capture(error)
        self.assertFalse(result["accepted"])
        self.assertEqual(result["location"], "/other")
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), b"move")

    def test_transport_failure_consumes_attempt_without_leaking_exception_details(self):
        writer, opener, result = self.run_capture(TimeoutError("external confidential detail"))
        self.assertEqual(len(opener.calls), 1)
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual(result["error"], "SOURCE_TRANSPORT_EXCEPTION")
        self.assertNotIn("confidential", json.dumps(result))
        self.assertEqual((writer.root / C.BODY_NAME).stat().st_size, 0)

    def test_invalid_utf8_or_HTML_document_rejected_with_original_bytes(self):
        for index, body in enumerate((b"const x='\xff';", b"<!doctype html><html>error</html>",
                                      b"<html>error</html>", b"<head>error</head>", b"", b" \n\t")):
            self.fresh(index)
            writer, _, result = self.run_capture(Response(body=body))
            self.assertFalse(result["accepted"])
            self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), body)

    def test_utf8_BOM_and_JS_HTML_template_are_preserved_without_execution(self):
        body = b'\xef\xbb\xbfconst template="<html><body>source</body></html>";'
        writer, _, result = self.run_capture(Response(body=body))
        self.assertTrue(result["accepted"])
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), body)

    def test_mime_encoding_url_and_invalid_length_contract(self):
        samples = [Response(headers={"Content-Type": "application/json"}),
                   Response(headers={"Content-Encoding": "gzip"}), Response(url=C.URL + "?unexpected"),
                   Response(headers={"Content-Length": "not-a-length"})]
        for index, response in enumerate(samples):
            self.fresh(index)
            _, opener, result = self.run_capture(response)
            self.assertFalse(result["accepted"])
            self.assertEqual(len(opener.calls), 1)

    def test_oversize_body_keeps_bounded_prefix_and_does_not_save_probe_byte(self):
        with patch.object(C, "BODY_LIMIT", 64):
            writer, _, result = self.run_capture(Response(body=b"<html>" + b"x" * 60,
                                                         headers={"Content-Length": None}))
            self.assertFalse(result["accepted"])
            self.assertTrue(result["transfer"]["overflow"])
            self.assertEqual((writer.root / C.BODY_NAME).stat().st_size, 64)

    def test_shorter_declared_body_or_IncompleteRead_keeps_rejected_prefix(self):
        class Broken(Response):
            def read(self, size):
                raise http.client.IncompleteRead(b"<html>partial", 200)
        for index, response in enumerate((Response(headers={"Content-Length": "999"}), Broken())):
            self.fresh(index)
            writer, _, result = self.run_capture(response)
            self.assertFalse(result["accepted"])
            self.assertTrue(result["transfer"]["incomplete"])
            self.assertFalse(result["body"]["complete"])
            self.assertGreater((writer.root / C.BODY_NAME).stat().st_size, 0)

    def test_location_bound_is_recorded_and_does_not_discard_error_body(self):
        body = b"source error"
        writer, _, result = self.run_capture(Response(body=body, status=302, headers={"Location": "x" * 3000}))
        self.assertFalse(result["accepted"])
        self.assertTrue(result["locationTruncated"])
        self.assertEqual(len(result["location"]), 2048)
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), body)

    def test_source_drift_prevents_request_or_rejects_received_bytes(self):
        _, opener, result = self.run_capture(source_reader=lambda: {})
        self.assertEqual(opener.calls, [])
        self.assertEqual(result["requestCount"], 0)
        self.assertIsNone(result["body"])
        self.fresh("post")
        versions = iter([SOURCES, {}])
        writer, _, result = self.run_capture(source_reader=lambda: next(versions))
        self.assertFalse(result["accepted"])
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), JS)

    def test_supervisor_uses_60second_bound_and_rechecks_successful_JS_source_bytes(self):
        writer = self.writer()
        def complete(command, **kwargs):
            self.assertEqual(kwargs["timeout"], 60)
            self.assertEqual(command[0], C.sys.executable)
            receipt = C.capture_once(self.intent, writer, Opener(), lambda: SOURCES)
            return SimpleNamespace(returncode=0, stdout=json.dumps(receipt))
        result = C.supervise(self.intent, writer, complete, lambda: SOURCES)
        self.assertTrue(result["accepted"])
        self.assertTrue(result["workerCompletionConfirmed"])
        self.assertEqual(json.loads((self.root / "receipt.json").read_bytes()), result)

    def test_supervisor_timeout_retains_uncertain_prefix_and_unknown_count(self):
        writer = self.writer()
        (self.root / C.BODY_NAME).write_bytes(b"<html>interrupted")
        def timeout(command, **kwargs):
            raise subprocess.TimeoutExpired(command, 60)
        result = C.supervise(self.intent, writer, timeout, lambda: SOURCES)
        self.assertEqual(result["status"], "STOP_WORKER_TIMEOUT")
        self.assertIsNone(result["requestCount"])
        self.assertEqual(result["requestCountUpperBound"], 1)
        self.assertFalse(result["workerCompletionConfirmed"])
        self.assertFalse(result["body"]["complete"])
        self.assertEqual(result["body"]["sha256"], hashlib.sha256(b"<html>interrupted").hexdigest())

    def test_invalid_worker_json_or_success_tampered_raw_cannot_pass(self):
        for index, tamper in enumerate((False, True)):
            self.fresh(index)
            writer = self.writer()
            def invalid(command, **kwargs):
                if not tamper:
                    (self.root / C.BODY_NAME).write_bytes(b"<html>partial")
                    return SimpleNamespace(returncode=0, stdout="{truncated")
                receipt = C.capture_once(self.intent, writer, Opener(), lambda: SOURCES)
                (self.root / C.BODY_NAME).write_bytes(b"changed")
                return SimpleNamespace(returncode=0, stdout=json.dumps(receipt))
            result = C.supervise(self.intent, writer, invalid, lambda: SOURCES)
            self.assertEqual(result["status"], "STOP_WORKER_RESULT_INVALID")
            self.assertIsNone(result["requestCount"])
            self.assertFalse(result["body"]["complete"])

    def test_exclusive_names_and_metadata_cap_preserve_existing_intent(self):
        writer = self.writer()
        original = (self.root / "intent.json").read_bytes()
        with self.assertRaises(FileExistsError):
            C.Writer(self.root)
        with self.assertRaises(FileExistsError):
            writer.save_json("intent.json", {})
        with self.assertRaisesRegex(C.ContractError, "OUTPUT_NAME"):
            writer.save_json("../escape.json", {})
        with self.assertRaisesRegex(C.ContractError, "OUTPUT_METADATA_CAP"):
            writer.save_json("receipt.json", {"large": "x" * C.METADATA_LIMIT})
        self.assertEqual((self.root / "intent.json").read_bytes(), original)

    def test_reparse_ancestor_is_rejected(self):
        fake = SimpleNamespace(st_mode=stat.S_IFDIR | 0o755, st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
        with patch.object(Path, "lstat", return_value=fake):
            with self.assertRaisesRegex(C.ContractError, "DIRECTORY_REPARSE_OR_TYPE"):
                C.Writer(self.root)

    def test_worker_requires_parent_identity_exact_budgets_and_no_follow_flags(self):
        with patch.object(C.os, "getppid", return_value=self.intent["supervisorPid"]):
            C.validate_worker_intent(self.intent, PREREG, SOURCES)
            for key, value in (("requestBudget", 2), ("javascriptExecutionAllowed", True),
                               ("supervisorDeadlineSeconds", 20), ("url", "https://example.test/")):
                altered = dict(self.intent)
                altered[key] = value
                with self.assertRaisesRegex(C.ContractError, "SUPERVISOR_REQUIRED"):
                    C.validate_worker_intent(altered, PREREG, SOURCES)

    def test_prereg_and_discovery_report_pins_before_any_fetch(self):
        with self.assertRaisesRegex(C.ContractError, "PREREG_ARGUMENT"):
            C.verify_prereg("0" * 64)
        source = Path(self.temp.name) / "prereg.md"
        source.write_bytes(b"synthetic plan")
        digest = hashlib.sha256(b"synthetic plan").hexdigest()
        with patch.object(C, "PREREG", source), patch.object(C, "PREREG_SHA", digest):
            self.assertEqual(C.verify_prereg(digest)["sha256"], digest)
            source.write_bytes(b"changed plan")
            with self.assertRaisesRegex(C.ContractError, "PREREG_SOURCE_DRIFT"):
                C.verify_prereg(digest)
        with patch.object(C, "DISCOVERY", source), patch.object(C, "DISCOVERY_SHA", "0" * 64):
            with self.assertRaisesRegex(C.ContractError, "DISCOVERY_SOURCE_DRIFT"):
                C.sources()

    def test_shared_conservative_budget_has_no_refund(self):
        self.assertEqual(C.TOTAL_LIMIT, 327_680)
        self.assertEqual(C.REMAINING, 1_142_264_674)
        self.assertFalse(self.intent["budget"]["refundOnFailure"])

    def test_allowed_JS_MIME_variants_are_exact_and_do_not_allow_HTML_MIME(self):
        for index, mime in enumerate(("application/javascript", "text/javascript", "application/x-javascript", "text/html")):
            self.fresh("mime" + str(index))
            _, _, result = self.run_capture(Response(headers={"Content-Type": mime}))
            self.assertEqual(result["accepted"], mime != "text/html")

    def test_exact_literal_script_source_required_not_anchor_comment_or_spoof(self):
        C.verify_literal_script(b'<html><script src="/scripts/auctions-section/auctionQuery.js"></script></html>')
        for raw in (b'<html><a href="/scripts/auctions-section/auctionQuery.js">not a script</a></html>',
                    b'<html><!--<script src="/scripts/auctions-section/auctionQuery.js"></script>--></html>',
                    b'<html><script src="https://www.treasurydirect.gov.evil/scripts/auctions-section/auctionQuery.js"></script></html>',
                    b'<html><base href="https://other.example/"><script src="/scripts/auctions-section/auctionQuery.js"></script></html>'):
            with self.assertRaisesRegex(C.ContractError, "EXACT_JS_LITERAL_NOT_IN_FROZEN_HTML"):
                C.verify_literal_script(raw)

    def test_parent_HTML_closure_has_raw_receipt_intent_code_tests_plan_and_discovery_pins(self):
        self.assertEqual(set(C.PARENT_PINS), {"parentHtmlCollector", "parentHtmlTests", "parentHtmlPrereg",
                                            "parentHtmlDiscovery", "parentHtmlRaw", "parentHtmlReceipt", "parentHtmlIntent"})
        self.assertTrue(all(len(expected) == 64 for _, expected in C.PARENT_PINS.values()))


if __name__ == "__main__":
    unittest.main()
