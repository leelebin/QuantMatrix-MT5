"""Synthetic byte-capture boundaries; temp roots, no source PDFs or network."""
import copy
import hashlib
import http.client
import importlib.util
import io
import json
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import urllib.error


PROJECT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "treasury_june2019_pdf_synthetic",
    PROJECT / "scripts/capture-treasury-june2019-pdfs-20261024.py")
C = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(C)
SOURCES = {"syntheticPin": {"path": "synthetic-only", "bytes": 1, "sha256": "a" * 64}}
# Deliberately synthetic paths: these are not proposed source URLs and never open.
PLAN = [{"ordinal": n, "role": role,
         "url": "https://www.treasurydirect.gov/instit/annceresult/press/preanre/2019/SYNTHETIC_" + str(n) + ".pdf",
         "method": "GET", "bodyName": f"{n:02}.response.pdf"}
        for n, role in enumerate(C.ROLES, 1)]
PDF = b"%PDF-1.7\nSYNTHETIC BYTE FIXTURE ONLY\n%%EOF\n"


class Response:
    def __init__(self, entry, raw=PDF, status=200, headers=None, url=None):
        self.stream = io.BytesIO(raw)
        self.status = status
        self.url = entry["url"] if url is None else url
        self.headers = {"Content-Type": "application/pdf", "Content-Length": str(len(raw)),
                        **(headers or {})}

    def read(self, size): return self.stream.read(size)
    def geturl(self): return self.url
    def __enter__(self): return self
    def __exit__(self, *args): return False


class Opener:
    def __init__(self, responses=None):
        self.responses = iter([Response(e) for e in PLAN] if responses is None else responses)
        self.calls = []

    def open(self, request, **kwargs):
        self.calls.append((request, kwargs))
        result = next(self.responses)
        if isinstance(result, Exception):
            raise result
        return result


class PdfTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.number = 0
        self.intent = C.make_intent(copy.deepcopy(PLAN), copy.deepcopy(SOURCES))
        self.addCleanup(patch.stopall)
        patch("urllib.request.OpenerDirector.open", side_effect=AssertionError("REAL_NETWORK_FORBIDDEN")).start()
        patch("socket.create_connection", side_effect=AssertionError("REAL_SOCKET_FORBIDDEN")).start()

    def writer(self, save_intent=True):
        self.number += 1
        writer = C.Writer(Path(self.tmp.name) / ("capture" + str(self.number)))
        if save_intent:
            writer.save_json("intent.json", self.intent)
        return writer

    def capture(self, responses=None, source_reader=None):
        writer, opener = self.writer(), Opener(responses)
        receipt = C.capture(self.intent, writer, opener, source_reader or (lambda: SOURCES))
        return writer, opener, receipt

    def supervise(self, writer, receipt, source_reader=None, runner=None):
        if runner is None:
            runner = lambda *args, **kwargs: SimpleNamespace(returncode=0, stdout=json.dumps(receipt))
        return C.supervise(self.intent, writer, runner=runner,
                           source_reader=source_reader or (lambda: SOURCES))

    def assert_unknown(self, result):
        self.assertFalse(result["accepted"])
        self.assertFalse(result["workerCompletionConfirmed"])
        self.assertIsNone(result["requestCount"])
        self.assertEqual(result["requestCountUpperBound"], 5)
        self.assertTrue(all(item["requestAttempted"] is None for item in result["files"]))

    def test_exact_five_roles_order_body_names_and_fixed_budget(self):
        self.assertEqual(C.validate_plan(copy.deepcopy(PLAN)), PLAN)
        self.assertEqual(C.ROLES, ("426-announcement", "426-result", "436-announcement", "436-result", "436-notice"))
        self.assertEqual(C.BODY_NAMES, {f"{n:02}.response.pdf" for n in range(1, 6)})
        self.assertEqual((C.BODY_LIMIT, C.METADATA_LIMIT, C.TOTAL_LIMIT), (1048576, 262144, 5505024))
        self.assertEqual((C.TIMEOUT_SECONDS, C.SUPERVISOR_SECONDS), (20, 120))
        self.assertEqual(self.intent["budget"], {"reservedBytes": 5505024,
                         "previousConservativeRemainingBytes": 1069454178,
                         "remainingConservativeBytes": 1063949154, "refundOnFailure": False})

    def test_wrong_cardinality_roles_method_ordinal_and_extra_keys_rejected(self):
        cases = [PLAN[:4], PLAN + [PLAN[0]], list(reversed(PLAN))]
        for key, value in (("ordinal", True), ("ordinal", 2), ("role", "other"),
                           ("method", "POST"), ("bodyName", "../01.response.pdf"), ("url", 5)):
            plan = copy.deepcopy(PLAN)
            plan[0][key] = value
            cases.append(plan)
        plan = copy.deepcopy(PLAN)
        plan[0]["extra"] = "forbidden"
        cases.append(plan)
        plan = copy.deepcopy(PLAN)
        plan[1]["url"] = plan[0]["url"]
        cases.append(plan)
        for plan in cases:
            with self.subTest(plan=plan), self.assertRaises(C.H.ContractError):
                C.validate_plan(plan)

    def test_domain_directory_query_fragment_credentials_and_traversal_rejected(self):
        prefix = "https://www.treasurydirect.gov/instit/annceresult/press/preanre/2019/"
        urls = [prefix.replace("https:", "http:") + "a.pdf",
                prefix.replace("www.treasurydirect.gov", "treasurydirect.gov") + "a.pdf",
                prefix.replace("www.treasurydirect.gov", "www.treasurydirect.gov.evil.invalid") + "a.pdf",
                prefix.replace("www.treasurydirect.gov", "user:pass@www.treasurydirect.gov") + "a.pdf",
                prefix.replace("www.treasurydirect.gov", "www.treasurydirect.gov:443") + "a.pdf",
                prefix.replace("/2019/", "/2020/") + "a.pdf",
                prefix + "a.pdf?format=pdf", prefix + "a.pdf#page=1",
                prefix + "../a.pdf", prefix + "%2e%2e/a.pdf", prefix + "nested/a.pdf",
                prefix + "..%2fa.pdf", prefix + "a.pdf/../b.pdf", prefix + "a.PDF"]
        for url in urls:
            plan = copy.deepcopy(PLAN)
            plan[0]["url"] = url
            with self.subTest(url=url), self.assertRaises(C.H.ContractError):
                C.validate_plan(plan)

    def test_five_successes_have_exact_anonymous_requests_and_raw_hashes(self):
        writer, opener, result = self.capture()
        self.assertTrue(result["accepted"])
        self.assertEqual(result["requestCount"], 5)
        self.assertEqual([req.full_url for req, _ in opener.calls], [e["url"] for e in PLAN])
        for item, (req, kwargs) in zip(result["files"], opener.calls):
            self.assertTrue(item["accepted"] and item["captureComplete"])
            self.assertEqual(item["body"]["sha256"], hashlib.sha256(PDF).hexdigest())
            self.assertEqual((writer.root / item["bodyName"]).read_bytes(), PDF)
            self.assertEqual(req.get_method(), "GET")
            self.assertIsNone(req.data)
            self.assertEqual(req.get_header("Accept"), "application/pdf")
            self.assertEqual(req.get_header("Accept-encoding"), "identity")
            self.assertFalse(any(req.has_header(key) for key in ("Authorization", "Cookie", "Proxy-authorization")))
            self.assertEqual(kwargs, {"timeout": 20})
        self.assertTrue(all(result[key] == 0 for key in ("automaticLinkedRequests", "pdfBodiesParsed", "pdfActionsExecuted")))
        self.assertTrue(all(result[key] is False for key in ("qComputed", "marketDataRead", "pnlComputed",
                                                           "firstPrintVintageCertified", "historicalArrivalCertified")))

    def test_each_http_failure_stops_at_first_failed_ordinal_and_retains_body(self):
        for failed in range(5):
            responses = [Response(entry, status=503 if n == failed else 200) for n, entry in enumerate(PLAN)]
            writer, opener, result = self.capture(responses)
            self.assertEqual(len(opener.calls), failed + 1)
            self.assertEqual(result["requestCount"], failed + 1)
            self.assertEqual(result["stoppedAtOrdinal"], failed + 1)
            self.assertFalse(result["accepted"])
            self.assertEqual(result["files"][failed]["body"]["sha256"], hashlib.sha256(PDF).hexdigest())
            self.assertTrue(all(i["status"] == "NOT_ATTEMPTED" for i in result["files"][failed + 1:]))
            self.assertFalse(any((writer.root / e["bodyName"]).exists() for e in PLAN[failed + 1:]))

    def test_bad_mime_magic_encoding_length_url_and_redirect_stop_without_retry(self):
        cases = [Response(PLAN[0], headers={"Content-Type": "text/html"}),
                 Response(PLAN[0], raw=b"not-a-pdf"), Response(PLAN[0], raw=b"%PDF"),
                 Response(PLAN[0], headers={"Content-Encoding": "gzip"}),
                 Response(PLAN[0], headers={"Content-Length": "bad"}),
                 Response(PLAN[0], headers={"Content-Length": "-1"}),
                 Response(PLAN[0], headers={"Content-Length": "1.0"}),
                 Response(PLAN[0], headers={"Content-Length": "\u0664"}),
                 Response(PLAN[0], headers={"Content-Length": str(len(PDF) + 1)}),
                 Response(PLAN[0], url=PLAN[0]["url"] + "?changed=1"),
                 Response(PLAN[0], headers={"Location": "https://example.invalid/next"}),
                 urllib.error.HTTPError(PLAN[0]["url"], 302, "redirect", {"Location": "https://example.invalid/next"}, io.BytesIO(b"prefix")),
                 OSError("SENSITIVE_TRANSPORT_TEXT")]
        for response in cases:
            with self.subTest(kind=type(response).__name__):
                writer, opener, result = self.capture([response])
                self.assertEqual(len(opener.calls), 1)
                self.assertFalse(result["accepted"])
                self.assertEqual(result["stoppedAtOrdinal"], 1)
                body = result["files"][0]["body"]
                self.assertEqual(body["sha256"], hashlib.sha256((writer.root / PLAN[0]["bodyName"]).read_bytes()).hexdigest())
                self.assertNotIn("SENSITIVE_TRANSPORT_TEXT", json.dumps(result))

    def test_optional_content_length_and_case_insensitive_pdf_mime_accept(self):
        responses = [Response(e, headers={"Content-Type": "Application/PDF; charset=binary", "Content-Encoding": "IDENTITY"}) for e in PLAN]
        for response in responses:
            response.headers.pop("Content-Length")
        _, _, result = self.capture(responses)
        self.assertTrue(result["accepted"])

    def test_incomplete_read_retains_partial_hash_and_stops(self):
        response = Response(PLAN[0])
        def incomplete(size):
            raise http.client.IncompleteRead(b"%PDF-prefix", 99)
        response.read = incomplete
        _, opener, result = self.capture([response])
        item = result["files"][0]
        self.assertEqual(len(opener.calls), 1)
        self.assertEqual(item["body"]["sha256"], hashlib.sha256(b"%PDF-prefix").hexdigest())
        self.assertFalse(item["captureComplete"] or item["accepted"])

    def test_overcap_retains_exact_prefix_and_never_requests_next(self):
        raw = b"%PDF-" + b"x" * (C.BODY_LIMIT - 4)
        writer, opener, result = self.capture([Response(PLAN[0], raw)])
        item = result["files"][0]
        self.assertEqual(len(opener.calls), 1)
        self.assertEqual(item["body"]["bytes"], C.BODY_LIMIT)
        self.assertEqual(item["body"]["sha256"], hashlib.sha256(raw[:C.BODY_LIMIT]).hexdigest())
        self.assertEqual((writer.root / PLAN[0]["bodyName"]).read_bytes(), raw[:C.BODY_LIMIT])
        self.assertFalse(item["body"]["complete"] or item["accepted"])

    def test_oversized_headers_fail_before_body_read(self):
        for key, value in (("Content-Type", "x" * 1025), ("Content-Encoding", "x" * 129), ("Content-Length", "1" * 33)):
            response = Response(PLAN[0], headers={key: value})
            response.read = lambda size: self.fail("oversized header must stop before read")
            _, opener, result = self.capture([response])
            self.assertEqual(len(opener.calls), 1)
            self.assertEqual(result["files"][0]["body"]["bytes"], 0)
            self.assertFalse(result["accepted"])

    def test_source_drift_before_request_is_zero_and_after_request_retains_failure(self):
        _, opener, result = self.capture(source_reader=lambda: {})
        self.assertEqual((len(opener.calls), result["requestCount"]), (0, 0))
        calls = iter((SOURCES, {}))
        _, opener, result = self.capture(source_reader=lambda: next(calls))
        self.assertEqual((len(opener.calls), result["requestCount"]), (1, 1))
        self.assertFalse(result["accepted"])
        self.assertEqual(result["files"][0]["error"], "SOURCE_DRIFT_DURING_REQUEST")

    def test_writer_exclusive_names_and_shared_metadata_budget(self):
        writer = self.writer()
        with self.assertRaises(FileExistsError): C.Writer(writer.root)
        with self.assertRaises(FileExistsError): writer.save_json("intent.json", {})
        for name in ("../receipt.json", "01.response.pdf", "other.json"):
            with self.subTest(name=name), self.assertRaises(C.H.ContractError): writer.save_json(name, {})
        with self.assertRaises(C.H.ContractError): writer.save_json("receipt.json", {"x": "x" * C.METADATA_LIMIT})
        self.assertFalse((writer.root / "receipt.json").exists())
        (writer.root / "receipt.json").write_bytes(b"x" * C.METADATA_LIMIT)
        with self.assertRaises(C.H.ContractError): writer.usage()

    def test_writer_rejects_unknown_name_oversized_body_and_worker_nonpristine(self):
        for name, raw in (("other.pdf", b"x"), ("01.response.pdf", b"x" * (C.BODY_LIMIT + 1))):
            writer = self.writer()
            (writer.root / name).write_bytes(raw)
            with self.assertRaises(C.H.ContractError): writer.usage()
            with self.assertRaises(C.H.ContractError): C.Writer(writer.root, worker=True)

    def test_existing_body_cannot_be_overwritten_or_trigger_a_request(self):
        writer = self.writer()
        path = writer.root / PLAN[0]["bodyName"]
        path.write_bytes(b"ORIGINAL SYNTHETIC BYTES")
        opener = Opener()
        result = C.capture(self.intent, writer, opener, source_reader=lambda: SOURCES)
        self.assertEqual((len(opener.calls), result["requestCount"]), (0, 0))
        self.assertEqual(path.read_bytes(), b"ORIGINAL SYNTHETIC BYTES")
        self.assertFalse(result["accepted"])
        self.assertEqual(result["files"][0]["body"]["sha256"], hashlib.sha256(path.read_bytes()).hexdigest())

    def test_worker_rejects_parent_scope_budget_and_plan_mismatch_before_opener(self):
        root = Path(self.tmp.name)
        plan_path = root / "synthetic-plan.json"
        plan_path.write_text(json.dumps(PLAN), encoding="utf-8")
        for changed in ("parent", "scope", "budget", "plan", "extra"):
            writer = self.writer(save_intent=False)
            intent = copy.deepcopy(self.intent)
            if changed == "parent": intent["supervisorPid"] += 1
            if changed == "scope": intent["pdfActionsAllowed"] = True
            if changed == "budget": intent["bodyLimit"] += 1
            if changed == "plan": intent["requests"][0]["url"] = PLAN[1]["url"]
            if changed == "extra": intent["unexpected"] = True
            writer.save_json("intent.json", intent)
            with self.subTest(changed=changed), patch.object(C, "sources", return_value=SOURCES), \
                 patch.object(C, "PLAN_PATH", plan_path), patch.object(C, "ROOT", writer.root), \
                 patch.object(C.os, "getppid", return_value=self.intent["supervisorPid"]), \
                 patch.object(C.H, "make_opener", side_effect=AssertionError("NO_OPENER")) as opener, \
                 patch.object(sys, "argv", ["capture", "--worker"]), patch("sys.stdout", new=io.StringIO()):
                self.assertEqual(C.main(), 1)
                opener.assert_not_called()

    def test_writer_and_bounded_read_reject_reparse_file_and_directory(self):
        writer = self.writer()
        target = writer.root / "01.response.pdf"
        target.write_bytes(PDF)
        original = Path.lstat
        def reparse(path, *args, **kwargs):
            info = original(path, *args, **kwargs)
            if path == target:
                return SimpleNamespace(st_mode=info.st_mode, st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT,
                                       st_size=info.st_size)
            return info
        with patch.object(Path, "lstat", reparse), self.assertRaises(C.H.ContractError):
            writer.usage()
        def reparse_directory(path, *args, **kwargs):
            info = original(path, *args, **kwargs)
            if path == writer.root:
                return SimpleNamespace(st_mode=info.st_mode, st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
            return info
        with patch.object(Path, "lstat", reparse_directory), self.assertRaises(C.H.ContractError):
            writer.usage()

    def test_frozen_sources_require_lock_and_hashes_using_only_temp_pins(self):
        root = Path(self.tmp.name)
        paths = {}
        for n in range(8):
            path = root / (str(n) + ".txt")
            path.write_bytes(b"synthetic")
            paths[str(n)] = (path, hashlib.sha256(b"synthetic").hexdigest())
        synthetic_script = root / "capture.py"
        synthetic_script.write_bytes(b"# inert synthetic source")
        synthetic_test = root / "test.py"
        synthetic_test.write_bytes(b"# inert synthetic test")
        with patch.object(C, "LOCKED", False), self.assertRaises(C.H.ContractError): C.sources()
        with patch.object(C, "LOCKED", True), patch.object(C, "PINS", paths), \
             patch.object(C, "__file__", str(synthetic_script)), patch.object(C, "TEST", synthetic_test):
            self.assertEqual(len(C.sources()), 10)
            paths["0"][0].write_bytes(b"changed")
            with self.assertRaises(C.H.ContractError): C.sources()

    def test_supervisor_accepts_valid_worker_and_rejects_disk_count_scope_plan_forgery(self):
        for tamper in (None, "disk", "count", "scope", "plan", "source", "budget", "boolcount", "afterfailure"):
            writer, _, receipt = self.capture()
            receipt = copy.deepcopy(receipt)
            if tamper == "disk": (writer.root / PLAN[0]["bodyName"]).write_bytes(b"changed")
            if tamper == "count": receipt["requestCount"] = 4
            if tamper == "scope": receipt["pdfBodiesParsed"] = 1
            if tamper == "plan": receipt["files"][0]["url"] = PLAN[1]["url"]
            if tamper == "source": receipt["sourceFiles"] = {}
            if tamper == "budget": receipt["budget"]["reservedBytes"] += 1
            if tamper == "boolcount": receipt["requestCount"] = True
            if tamper == "afterfailure": receipt["files"][0].update(accepted=False, status="STOP_PDF_SOURCE")
            result = self.supervise(writer, receipt)
            if tamper is None:
                self.assertTrue(result["accepted"])
            else:
                with self.subTest(tamper=tamper): self.assert_unknown(result)

    def test_supervisor_rejects_postworker_source_drift(self):
        writer, _, receipt = self.capture()
        self.assert_unknown(self.supervise(writer, receipt, source_reader=lambda: {}))

    def test_worker_timeout_keeps_unknown_counters_and_hashes_existing_prefix(self):
        writer = self.writer()
        (writer.root / PLAN[0]["bodyName"]).write_bytes(b"%PDF-prefix")
        def timeout(*args, **kwargs):
            self.assertEqual(kwargs["timeout"], 120)
            self.assertFalse(kwargs["check"])
            self.assertIn("--worker", args[0])
            raise subprocess.TimeoutExpired("synthetic", 120)
        result = self.supervise(writer, None, runner=timeout)
        self.assert_unknown(result)
        self.assertEqual(result["status"], "STOP_WORKER_TIMEOUT")
        self.assertEqual(result["files"][0]["body"]["sha256"], hashlib.sha256(b"%PDF-prefix").hexdigest())
        self.assertFalse(result["files"][0]["body"]["complete"])

    def test_invalid_worker_json_exit_and_oversized_stdout_fail_closed(self):
        for code, stdout in ((0, "invalid"), (1, "{}"), (0, "x" * (C.METADATA_LIMIT // 2 + 1))):
            writer = self.writer()
            runner = lambda *args, **kwargs: SimpleNamespace(returncode=code, stdout=stdout)
            self.assert_unknown(self.supervise(writer, None, runner=runner))

    def test_no_auth_cookie_proxy_credentials_or_redirect_follow_handlers(self):
        opener = C.H.make_opener()
        names = {type(handler).__name__ for handler in opener.handlers}
        self.assertFalse(names.intersection({"HTTPBasicAuthHandler", "HTTPDigestAuthHandler", "HTTPCookieProcessor",
                                            "ProxyBasicAuthHandler", "ProxyDigestAuthHandler"}))
        self.assertIn("NoRedirect", names)
        redirect = next(handler for handler in opener.handlers if type(handler).__name__ == "NoRedirect")
        self.assertIsNone(redirect.redirect_request(None, None, 302, "redirect", {}, "https://example.invalid"))
        proxies = [handler for handler in opener.handlers if isinstance(handler, C.urllib.request.ProxyHandler)]
        self.assertTrue(all(handler.proxies == {} for handler in proxies))

    def test_unlocked_cli_cannot_construct_opener_or_capture_root(self):
        with patch.object(C, "LOCKED", False), patch.object(C.H, "make_opener", side_effect=AssertionError("NO_OPENER")), \
             patch.object(C, "Writer", side_effect=AssertionError("NO_WRITER")), \
             patch.object(sys, "argv", ["capture", "--capture"]), patch("sys.stdout", new=io.StringIO()):
            self.assertEqual(C.main(), 1)

    def test_supervisor_rejects_falsified_request_upper_bound(self):
        writer, _, receipt = self.capture()
        receipt["requestCountUpperBound"] = 6
        self.assert_unknown(self.supervise(writer, receipt))

    def test_supervisor_rejects_falsified_transfer_and_declared_length(self):
        for key in ("declared", "transfer"):
            writer, _, receipt = self.capture()
            if key == "declared": receipt["files"][0]["declaredContentLength"] = "999"
            else: receipt["files"][0]["transfer"]["bytes"] += 1
            with self.subTest(key=key): self.assert_unknown(self.supervise(writer, receipt))

    def test_supervisor_rejects_falsified_success_status(self):
        for location in ("batch", "item"):
            writer, _, receipt = self.capture()
            if location == "batch": receipt["status"] = "STOP_FIXED_PDF_SOURCE_BATCH"
            else: receipt["files"][0]["status"] = "NOT_ATTEMPTED"
            with self.subTest(location=location): self.assert_unknown(self.supervise(writer, receipt))

    def test_supervisor_rejects_integer_substitutes_for_boolean_verdicts(self):
        for field in ("accepted", "requestAttempted", "captureComplete"):
            writer, _, receipt = self.capture()
            receipt["files"][0][field] = 1
            if field == "captureComplete": receipt["files"][0]["body"]["complete"] = 1
            with self.subTest(field=field): self.assert_unknown(self.supervise(writer, receipt))
        writer, _, receipt = self.capture()
        receipt["accepted"] = 1
        self.assert_unknown(self.supervise(writer, receipt))


if __name__ == "__main__":
    unittest.main()
