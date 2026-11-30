"""Synthetic fixed-plan HTTP and supervisor boundaries; never real HTTP or JS execution."""
import copy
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


PROJECT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "treasury_jqx_wire_capture_test", PROJECT / "scripts/capture-treasury-jqx-wire-source-20261022.py")
C = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(C)
JS = b'const inertTemplate = "<html>template</html>"; // source bytes only\n'
SOURCES = {"captureScript": {"path": "synthetic", "sha256": "a" * 64}}
PREREG = {"path": str(C.PREREG), "sha256": C.PREREG_SHA}
URLS = tuple("https://www.treasurydirect.gov/scripts/jqwidgets/" + name
             for name in ("jqxdata.js", "jqxgrid.js", "jqxgrid.filter.js"))


class Response:
    def __init__(self, body=JS, status=200, headers=None, url=None):
        self.stream, self.status, self.url = io.BytesIO(body), status, url
        self.headers = {"Content-Type": "application/javascript; charset=utf-8",
                        "Content-Length": str(len(body)), **(headers or {})}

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
        self.values = list(values) if values is not None else [Response() for _ in URLS]
        self.calls = []

    def open(self, request, **kwargs):
        self.calls.append((request, kwargs))
        if not self.values:
            raise AssertionError("Unexpected request outside the fixed synthetic plan")
        value = self.values.pop(0)
        if isinstance(value, Exception):
            raise value
        if value.url is None:
            value.url = request.full_url
        return value


class CaptureTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "exclusive"
        self.intent = C.make_intent(PREREG, SOURCES)

    def fresh(self, suffix):
        self.root = Path(self.temp.name) / str(suffix)

    def writer(self):
        writer = C.Writer(self.root)
        writer.save_json("intent.json", self.intent)
        return writer

    def run_capture(self, values=None, source_reader=None):
        writer, opener = self.writer(), Opener(values)
        result = C.capture_plan(self.intent, writer, opener, source_reader or (lambda: SOURCES))
        return writer, opener, result

    def test_exact_three_anonymous_GETs_fixed_order_with_no_body_or_link_follow(self):
        bodies = [JS + str(i).encode("ascii") for i in range(3)]
        writer, opener, result = self.run_capture([Response(body=body) for body in bodies])
        self.assertTrue(result["accepted"])
        self.assertEqual(result["requestCount"], 3)
        self.assertEqual(result["completedCount"], 3)
        self.assertIsNone(result["stoppedAtOrdinal"])
        self.assertEqual([request.full_url for request, _ in opener.calls], list(URLS))
        self.assertEqual([item["ordinal"] for item in C.PLAN], [1, 2, 3])
        for index, ((request, kwargs), item) in enumerate(zip(opener.calls, result["responses"])):
            self.assertEqual(request.get_method(), "GET")
            self.assertIsNone(request.data)
            self.assertEqual(kwargs, {"timeout": 20})
            self.assertEqual(request.get_header("Accept-encoding"), "identity")
            for field in ("Authorization", "Cookie", "Proxy-authorization"):
                self.assertIsNone(request.get_header(field))
            self.assertEqual(item["requestCount"], 1)
            self.assertEqual(item["ordinal"], index + 1)
            self.assertEqual(item["url"], URLS[index])
            self.assertEqual(item["body"]["sha256"], hashlib.sha256(bodies[index]).hexdigest())
            self.assertTrue(item["body"]["complete"])
            self.assertEqual((writer.root / C.PLAN[index]["name"]).read_bytes(), bodies[index])
        self.assertEqual(result["automaticLinkedRequests"], 0)
        self.assertFalse(result["javascriptExecuted"])

    def test_failure_at_each_ordinal_stops_without_attempting_later_sources(self):
        for ordinal in (1, 2, 3):
            self.fresh("status" + str(ordinal))
            values = [Response() for _ in range(ordinal - 1)]
            values.append(Response(body=b"bounded failure", status=503, headers={"Location": "/replacement"}))
            writer, opener, result = self.run_capture(values)
            self.assertFalse(result["accepted"])
            self.assertEqual(len(opener.calls), ordinal)
            self.assertEqual(result["requestCount"], ordinal)
            self.assertEqual(result["completedCount"], ordinal - 1)
            self.assertEqual(result["stoppedAtOrdinal"], ordinal)
            self.assertEqual(len(result["responses"]), ordinal)
            failed = result["responses"][-1]
            self.assertEqual(failed["httpStatus"], 503)
            self.assertEqual(failed["location"], "/replacement")
            self.assertEqual(failed["body"]["sha256"], hashlib.sha256(b"bounded failure").hexdigest())
            self.assertEqual((writer.root / C.PLAN[ordinal - 1]["name"]).read_bytes(), b"bounded failure")
            for later in C.PLAN[ordinal:]:
                self.assertFalse((writer.root / later["name"]).exists())

    def test_HTTPError_retains_redirect_body_and_bounded_location_without_retry(self):
        error = urllib.error.HTTPError(URLS[0], 302, "moved", {"Location": "x" * 3000}, io.BytesIO(b"move"))
        writer, opener, result = self.run_capture([error])
        self.assertFalse(result["accepted"])
        self.assertEqual(len(opener.calls), 1)
        item = result["responses"][0]
        self.assertEqual(item["httpStatus"], 302)
        self.assertTrue(item["locationTruncated"])
        self.assertEqual(len(item["location"]), 2048)
        self.assertEqual((writer.root / C.PLAN[0]["name"]).read_bytes(), b"move")

    def test_transport_exception_consumes_one_attempt_keeps_empty_prefix_and_redacts_message(self):
        writer, opener, result = self.run_capture([TimeoutError("confidential external detail")])
        self.assertFalse(result["accepted"])
        self.assertEqual(len(opener.calls), 1)
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual(result["stoppedAtOrdinal"], 1)
        self.assertNotIn("confidential", json.dumps(result))
        self.assertEqual((writer.root / C.PLAN[0]["name"]).read_bytes(), b"")
        self.assertEqual(result["responses"][0]["body"]["sha256"], hashlib.sha256(b"").hexdigest())

    def test_invalid_UTF8_HTML_empty_and_blank_sources_are_preserved_but_rejected(self):
        bodies = (b"const bad='\xff';", b"<!doctype html><html>error</html>",
                  b"<html>error</html>", b"<head>error</head>", b"", b" \n\t")
        for index, body in enumerate(bodies):
            self.fresh("invalid" + str(index))
            writer, opener, result = self.run_capture([Response(body=body)])
            self.assertFalse(result["accepted"])
            self.assertEqual(len(opener.calls), 1)
            self.assertEqual((writer.root / C.PLAN[0]["name"]).read_bytes(), body)

    def test_all_three_JS_MIMEs_allow_BOM_and_HTML_templates_without_execution(self):
        body = b'\xef\xbb\xbfconst template="<html><body>inert</body></html>";'
        mimes = ("application/javascript", "text/javascript", "application/x-javascript")
        writer, _, result = self.run_capture([Response(body=body, headers={"Content-Type": mime}) for mime in mimes])
        self.assertTrue(result["accepted"])
        self.assertFalse(result["javascriptExecuted"])
        for item in C.PLAN:
            self.assertEqual((writer.root / item["name"]).read_bytes(), body)

    def test_wrong_MIME_encoding_changed_URL_and_bad_length_stop_at_first_response(self):
        values = (Response(headers={"Content-Type": "text/html"}),
                  Response(headers={"Content-Encoding": "gzip"}),
                  Response(url=URLS[0] + "?unexpected"),
                  Response(headers={"Content-Length": "invalid"}))
        for index, value in enumerate(values):
            self.fresh("contract" + str(index))
            _, opener, result = self.run_capture([value])
            self.assertFalse(result["accepted"])
            self.assertEqual(len(opener.calls), 1)
            self.assertEqual(result["stoppedAtOrdinal"], 1)

    def test_overflow_retains_exact_one_MiB_prefix_and_hash_without_probe_byte(self):
        body = b"/" * (C.BODY_LIMIT + 1)
        writer, opener, result = self.run_capture([Response(body=body, headers={"Content-Length": None})])
        self.assertFalse(result["accepted"])
        self.assertEqual(len(opener.calls), 1)
        item = result["responses"][0]
        self.assertTrue(item["transfer"]["overflow"])
        self.assertFalse(item["body"]["complete"])
        self.assertEqual((writer.root / C.PLAN[0]["name"]).read_bytes(), body[:C.BODY_LIMIT])
        self.assertEqual(item["body"]["bytes"], C.BODY_LIMIT)
        self.assertEqual(item["body"]["sha256"], hashlib.sha256(body[:C.BODY_LIMIT]).hexdigest())

    def test_short_declared_and_IncompleteRead_keep_prefix_hash_and_stop_plan(self):
        class Broken(Response):
            def read(self, size):
                raise http.client.IncompleteRead(b"const partial=1;", 200)
        for index, response in enumerate((Response(headers={"Content-Length": "999"}), Broken())):
            self.fresh("partial" + str(index))
            writer, opener, result = self.run_capture([response])
            self.assertFalse(result["accepted"])
            self.assertEqual(len(opener.calls), 1)
            item = result["responses"][0]
            raw = (writer.root / C.PLAN[0]["name"]).read_bytes()
            self.assertTrue(item["transfer"]["incomplete"])
            self.assertFalse(item["body"]["complete"])
            self.assertGreater(len(raw), 0)
            self.assertEqual(item["body"]["sha256"], hashlib.sha256(raw).hexdigest())

    def test_initial_source_drift_prevents_all_requests_and_body_creation(self):
        writer, opener, result = self.run_capture(source_reader=lambda: {})
        self.assertFalse(result["accepted"])
        self.assertEqual(opener.calls, [])
        self.assertEqual(result["requestCount"], 0)
        self.assertEqual(result["completedCount"], 0)
        self.assertEqual(result["responses"], [])
        for item in C.PLAN:
            self.assertFalse((writer.root / item["name"]).exists())

    def test_frozen_HTML_requires_all_three_actual_script_literals_and_no_base(self):
        scripts = b"".join(b'<script src="' + url.encode("ascii") + b'"></script>' for url in URLS)
        relative = b"".join(b'<script src="' + url.replace("https://www.treasurydirect.gov", "").encode("ascii") + b'"></script>' for url in URLS)
        C.verify_literals(b"<html>" + relative + b"</html>")
        invalid = (b"<html>" + scripts + b"</html>",
                   b"<html>" + relative.replace(b"jqxdata.js", b"jqxdata.js.evil") + b"</html>",
                   b"<html><!--" + scripts + b"--></html>",
                   b'<html><base href="https://other.example/">' + scripts + b"</html>",
                   b"<html>" + scripts.replace(b"www.treasurydirect.gov", b"www.treasurydirect.gov.evil") + b"</html>",
                   b"<html>" + relative.replace(b"<script src=", b"<a href=") + b"</html>")
        for raw in invalid:
            with self.assertRaises(ValueError):
                C.verify_literals(raw)

    def test_exclusive_intent_receipt_and_cumulative_metadata_cap_cannot_overwrite(self):
        writer = self.writer()
        original = (self.root / "intent.json").read_bytes()
        with self.assertRaises(FileExistsError):
            C.Writer(self.root)
        with self.assertRaises(FileExistsError):
            writer.save_json("intent.json", {})
        with self.assertRaises(ValueError):
            writer.save_json("../escape.json", {})
        with self.assertRaises(ValueError):
            writer.save_json("receipt.json", {"large": "x" * C.METADATA_LIMIT})
        self.assertEqual((self.root / "intent.json").read_bytes(), original)
        writer.save_json("receipt.json", {"small": True})
        receipt_raw = (self.root / "receipt.json").read_bytes()
        with self.assertRaises(FileExistsError):
            writer.save_json("receipt.json", {"small": False})
        self.assertEqual((self.root / "receipt.json").read_bytes(), receipt_raw)

    def test_worker_requires_parent_PID_exact_plan_flags_and_budgets(self):
        with patch.object(C.H.os, "getppid", return_value=self.intent["supervisorPid"]):
            C.validate_worker_intent(self.intent, PREREG, SOURCES)
            alterations = (("requestBudget", 4), ("bodyLimitEach", C.BODY_LIMIT + 1),
                           ("metadataLimit", C.METADATA_LIMIT + 1), ("supervisorDeadlineSeconds", 60),
                           ("javascriptExecutionAllowed", True), ("redirectsAllowed", True),
                           ("planExpansionAllowed", True),
                           ("supervisorPid", self.intent["supervisorPid"] + 1))
            for key, value in alterations:
                altered = copy.deepcopy(self.intent)
                altered[key] = value
                with self.assertRaises(ValueError):
                    C.validate_worker_intent(altered, PREREG, SOURCES)
            for key in ("preregistration", "sourceFiles", "budget"):
                altered = copy.deepcopy(self.intent)
                altered[key] = {}
                with self.assertRaises(ValueError):
                    C.validate_worker_intent(altered, PREREG, SOURCES)
            for altered_requests in (list(reversed(self.intent["requests"])),
                                     self.intent["requests"][:-1],
                                     self.intent["requests"] + [copy.deepcopy(self.intent["requests"][0])]):
                altered = copy.deepcopy(self.intent)
                altered["requests"] = altered_requests
                with self.assertRaises(ValueError):
                    C.validate_worker_intent(altered, PREREG, SOURCES)
            altered = copy.deepcopy(self.intent)
            altered["requests"][0]["url"] += "?extra"
            with self.assertRaises(ValueError):
                C.validate_worker_intent(altered, PREREG, SOURCES)

    def test_supervisor_90_second_bound_rechecks_all_successful_disk_bytes(self):
        writer = self.writer()
        def complete(command, **kwargs):
            self.assertEqual(kwargs["timeout"], 90)
            self.assertEqual(command[0], C.H.sys.executable)
            self.assertIn("--worker", command)
            receipt = C.capture_plan(self.intent, writer, Opener(), lambda: SOURCES)
            return SimpleNamespace(returncode=0, stdout=json.dumps(receipt))
        result = C.supervise(self.intent, writer, complete, lambda: SOURCES)
        self.assertTrue(result["accepted"])
        self.assertTrue(result["workerCompletionConfirmed"])
        self.assertEqual(result["requestCount"], 3)
        self.assertEqual(json.loads((writer.root / "receipt.json").read_bytes()), result)

    def test_supervisor_timeout_preserves_disk_prefix_and_keeps_count_unknown(self):
        writer = self.writer()
        prefix = b"const interrupted=1;"
        (writer.root / C.PLAN[0]["name"]).write_bytes(prefix)
        def timeout(command, **kwargs):
            raise subprocess.TimeoutExpired(command, 90)
        result = C.supervise(self.intent, writer, timeout, lambda: SOURCES)
        self.assertFalse(result["accepted"])
        self.assertIsNone(result["requestCount"])
        self.assertEqual(result["requestCountUpperBound"], 3)
        self.assertFalse(result["workerCompletionConfirmed"])
        found = next(item for item in result["responses"] if item["name"] == C.PLAN[0]["name"])
        self.assertEqual(found["body"]["sha256"], hashlib.sha256(prefix).hexdigest())
        self.assertFalse(found["body"]["complete"])

    def test_malformed_worker_result_and_tampered_success_never_certify_counts_or_hashes(self):
        for index, tamper in enumerate((False, True)):
            self.fresh("worker" + str(index))
            writer = self.writer()
            def invalid(command, **kwargs):
                if not tamper:
                    (writer.root / C.PLAN[0]["name"]).write_bytes(b"partial")
                    return SimpleNamespace(returncode=0, stdout="{truncated")
                receipt = C.capture_plan(self.intent, writer, Opener(), lambda: SOURCES)
                (writer.root / C.PLAN[1]["name"]).write_bytes(b"changed")
                return SimpleNamespace(returncode=0, stdout=json.dumps(receipt))
            result = C.supervise(self.intent, writer, invalid, lambda: SOURCES)
            self.assertFalse(result["accepted"])
            self.assertIsNone(result["requestCount"])
            self.assertFalse(result["workerCompletionConfirmed"])
            for item in result["responses"]:
                self.assertFalse(item["body"]["complete"])
                raw = (writer.root / item["name"]).read_bytes()
                self.assertEqual(item["body"]["sha256"], hashlib.sha256(raw).hexdigest())

    def test_no_redirect_cookie_auth_handlers_and_frozen_nonrefundable_budget(self):
        self.assertIsNone(C.H.NoRedirect().redirect_request(None, None, 302, "moved", {}, "https://example.test/"))
        handlers = C.H.make_opener().handlers
        self.assertFalse(any("Auth" in type(item).__name__ or "Cookie" in type(item).__name__ for item in handlers))
        self.assertEqual(C.BODY_LIMIT, 1_048_576)
        self.assertEqual(C.METADATA_LIMIT, 131_072)
        self.assertEqual(C.TOTAL_LIMIT, 3_276_800)
        self.assertEqual(C.TIMEOUT_SECONDS, 20)
        self.assertEqual(C.SUPERVISOR_SECONDS, 90)
        self.assertFalse(self.intent["budget"]["refundOnFailure"])
        self.assertEqual(self.intent["budget"]["reservedBytes"], 3_276_800)


if __name__ == "__main__":
    unittest.main()
