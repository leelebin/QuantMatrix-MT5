"""Synthetic annual source boundaries only; no real requests or economic values."""
from decimal import Decimal
import hashlib
import http.client
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import urllib.error
from urllib.parse import parse_qsl, urlsplit


PROJECT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("treasury_annual_synthetic", PROJECT / "scripts/capture-treasury-auction-history-2018-2025-20261023.py")
C = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(C)
SOURCES = {"captureScript": {"path": "synthetic", "sha256": "a" * 64}}
PREREG = {"path": str(C.PREREG), "sha256": C.PREREG_SHA}
SENTINEL = "9876543210.1234567890123"


def row(year=2018, **changes):
    return {"cusip": "TEST00001", "competitiveAuctionCloseDate": str(year) + "-01-04T00:00:00",
            "issueDate": str(year) + "-01-08T00:00:00", "originalSecurityTerm": "2-Year",
            "primaryDealersCompetitiveParAwarded": SENTINEL, **changes}


def packet(entry, payload=None):
    payload = {"securityList": [row(entry["year"])], "totalResultsCount": 1} if payload is None else payload
    return (entry["callback"] + " (" + json.dumps(payload, separators=(",", ":")) + ");").encode()


class Response:
    def __init__(self, entry, body=None, status=200, headers=None, url=None):
        self.stream = io.BytesIO(packet(entry) if body is None else body)
        self.status, self.url = status, url or entry["url"]
        self.headers = {"Content-Type": "application/javascript", "Content-Length": str(len(self.stream.getvalue())), **(headers or {})}
    def read(self, n): return self.stream.read(n)
    def geturl(self): return self.url
    def __enter__(self): return self
    def __exit__(self, *args): return False


class Opener:
    def __init__(self, responses=None):
        self.responses = iter(responses or [Response(entry) for entry in C.PLAN])
        self.calls = []
    def open(self, request, **kwargs):
        self.calls.append((request, kwargs))
        response = next(self.responses)
        if isinstance(response, Exception): raise response
        return response


class AnnualTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.number = 0
        self.intent = C.make_intent(PREREG, SOURCES)

    def writer(self):
        self.number += 1
        writer = C.Writer(Path(self.tmp.name) / ("capture" + str(self.number)))
        writer.save_json("intent.json", self.intent)
        return writer

    def capture(self, responses=None, source_reader=None):
        writer, opener = self.writer(), Opener(responses)
        result = C.capture_plan(self.intent, writer, opener, source_reader or (lambda: SOURCES))
        return writer, opener, result

    def test_plan_is_exact_eight_source_supported_historical_scalar_queries(self):
        self.assertEqual([e["year"] for e in C.PLAN], list(range(2018, 2026)))
        for entry in C.PLAN:
            query = parse_qsl(urlsplit(entry["url"]).query)
            self.assertEqual(len(query), 19)
            self.assertEqual(len(dict(query)), 19)
            data = dict(query)
            self.assertEqual(data["filtervalue0"], "01/01/" + str(entry["year"]))
            self.assertEqual(data["filtervalue1"], "01/01/" + str(entry["year"] + 1))
            self.assertEqual((data["pagesize"], data["recordendindex"], data["pagenum"]), ("2000", "2000", "0"))
            self.assertEqual(data["callback"], entry["callback"])
        self.assertEqual((C.BODY_LIMIT, C.METADATA_LIMIT, C.TOTAL_LIMIT), (8388608, 262144, 67371008))
        self.assertEqual((C.TIMEOUT_SECONDS, C.SUPERVISOR_SECONDS, C.REMAINING), (20, 240, 1069454178))
        self.assertFalse(self.intent["budget"]["refundOnFailure"])
        names = {type(handler).__name__ for handler in C.H.make_opener().handlers}
        self.assertFalse(names.intersection({"HTTPBasicAuthHandler", "HTTPDigestAuthHandler", "HTTPCookieProcessor", "ProxyBasicAuthHandler"}))

    def test_each_fixed_callback_strict_JSON_rejects_code_duplicates_and_nonfinite(self):
        entry = C.PLAN[0]
        for raw in (b'Other({});', (entry["callback"] + '({},{});').encode(),
                    (entry["callback"] + '({"x":1,"x":2});').encode(),
                    (entry["callback"] + '({"a":{"x":1,"x":2}});').encode(),
                    (entry["callback"] + '({});alert(1);').encode(),
                    (entry["callback"] + '({"x":NaN});').encode(),
                    (entry["callback"] + '({"x":Infinity});').encode(), b'\xff'):
            with self.subTest(raw=raw), self.assertRaises(C.ContractError): C.parse_jsonp(raw, entry["callback"])
        parsed = C.parse_jsonp((entry["callback"] + '({"x":1e400});').encode(), entry["callback"])
        self.assertIsInstance(parsed["x"], Decimal)
        self.assertTrue(parsed["x"].is_finite())
        with self.assertRaises(C.ContractError): C.parse_jsonp(packet(C.PLAN[1]), entry["callback"])

    def test_identity_uses_validated_calendar_date_despite_time_and_issue_spelling(self):
        for changed in ({}, {"competitiveAuctionCloseDate": "2018-01-04T12:00:00Z"}, {"issueDate": "2018-02-01"}):
            rows = [row(), row(**changed)]
            shape = C.source_shape({"securityList": rows, "totalResultsCount": 2}, 2018)
            self.assertFalse(shape["sourceShapePass"])
            self.assertEqual(shape["shapeSummary"]["diagnostics"]["duplicateIdentity"]["count"], 1)
        self.assertFalse(C.source_shape({"securityList": [row(cusip=" ")], "totalResultsCount": 1}, 2018)["sourceShapePass"])

    def test_count_type_empty_partial_and_page_overflow_are_metadata_failures(self):
        cases = [None, [], {"securityList": {}, "totalResultsCount": 1}]
        cases += [{"securityList": [row()], "totalResultsCount": value} for value in (True, "1", 0, 2, 2001)]
        cases += [{"securityList": [], "totalResultsCount": 0}, {"securityList": [None], "totalResultsCount": 1},
                  {"securityList": [row()] * 2001, "totalResultsCount": 2001}]
        for payload in cases:
            with self.subTest(kind=type(payload).__name__): self.assertFalse(C.source_shape(payload, 2018)["sourceShapePass"])

    def test_full_ISO_clock_scope_and_timezone_are_checked_without_conversion(self):
        for value in ("2017-12-31", "2019-01-01", "2018-02-30", "2018-01-04junk", "2018-01-04T25:00:00", "2018-01-04T00:00:00+25:00"):
            self.assertFalse(C.source_shape({"securityList": [row(competitiveAuctionCloseDate=value)], "totalResultsCount": 1}, 2018)["sourceShapePass"])
        for value in ("2018-01-04", "2018-01-04T01:00:00Z", "2018-01-04T23:00:00-05:00"):
            shape = C.source_shape({"securityList": [row(competitiveAuctionCloseDate=value)], "totalResultsCount": 1}, 2018)
            self.assertTrue(shape["sourceShapePass"])
            self.assertEqual(shape["shapeSummary"]["dateMetadata"]["calendarMinimum"], "2018-01-04")
            self.assertEqual(shape["shapeSummary"]["timezoneShape"], "UNVERIFIED")

    def test_presence_null_empty_and_types_never_emit_economic_values(self):
        payload = {"securityList": [row(updatedTimestamp="later unzoned", issueDate=None, bidToCoverRatio="", inflationProtected=False)], "totalResultsCount": 1}
        shape = C.source_shape(payload, 2018)
        self.assertTrue(shape["sourceShapePass"])
        coverage = shape["shapeSummary"]["fieldPresence"]
        self.assertEqual(coverage["bidToCoverRatio"]["empty"], 1)
        self.assertEqual(coverage["issueDate"]["null"], 1)
        self.assertEqual(coverage["updatedTimestamp"]["types"], ["string"])
        self.assertNotIn(SENTINEL, json.dumps(shape))
        self.assertNotIn("later unzoned", json.dumps(shape))

    def test_eight_anonymous_GETs_match_order_and_stage_counts(self):
        writer, opener, result = self.capture()
        self.assertTrue(result["accepted"] and result["sourceShapePass"] and result["captureComplete"])
        self.assertEqual((result["requestCount"], result["historicalDataRequests"], result["metadataPassedCount"]), (8, 8, 8))
        self.assertEqual([req.full_url for req, _ in opener.calls], [e["url"] for e in C.PLAN])
        for req, kwargs in opener.calls:
            self.assertEqual(req.get_method(), "GET")
            self.assertIsNone(req.data)
            self.assertEqual(req.get_header("Accept-encoding"), "identity")
            self.assertFalse(any(req.has_header(name) for name in ("Authorization", "Cookie", "Proxy-authorization")))
            self.assertEqual(kwargs, {"timeout": 20})
        self.assertEqual(result["currentDataRequests"], 0)
        self.assertEqual(result["automaticLinkedRequests"], 0)
        self.assertIsNone(result["stoppedAtYear"])
        self.assertLess(len(json.dumps(result)), C.METADATA_LIMIT)

    def test_first_byte_failure_at_any_year_stops_later_requests(self):
        for failed in range(8):
            responses = [Response(entry, status=503 if n == failed else 200) for n, entry in enumerate(C.PLAN)]
            writer, opener, result = self.capture(responses)
            self.assertEqual(len(opener.calls), failed + 1)
            self.assertEqual(result["completedCount"], failed)
            self.assertFalse(result["accepted"])
            self.assertEqual(result["stoppedAtYear"], 2018 + failed)
            last = result["responses"][-1]
            self.assertEqual(last["body"]["sha256"], hashlib.sha256((writer.root / last["name"]).read_bytes()).hexdigest())

    def test_first_metadata_failure_preserves_byte_pass_and_stops(self):
        for failed in range(8):
            responses = [Response(entry, packet(entry, {"securityList": [row(entry["year"])], "totalResultsCount": "1"}) if n == failed else None)
                         for n, entry in enumerate(C.PLAN)]
            _, opener, result = self.capture(responses)
            self.assertEqual(len(opener.calls), failed + 1)
            self.assertTrue(result["responses"][-1]["accepted"])
            self.assertFalse(result["responses"][-1]["sourceShapePass"])
            self.assertEqual(result["accepted"], failed == 7)
            self.assertFalse(result["sourceShapePass"])
            self.assertEqual(result["metadataPassedCount"], failed)

    def test_source_drift_prevents_initial_or_following_request(self):
        _, opener, result = self.capture(source_reader=lambda: {})
        self.assertEqual(len(opener.calls), 0)
        self.assertEqual(result["requestCount"], 0)
        calls = iter((SOURCES, {}))
        _, opener, result = self.capture(source_reader=lambda: next(calls))
        self.assertEqual(len(opener.calls), 1)
        self.assertFalse(result["sourceShapePass"])

    def test_oversized_source_retains_only_exact_eight_MiB_prefix(self):
        raw = b'x' * (C.BODY_LIMIT + 1)
        writer, opener, result = self.capture([Response(C.PLAN[0], raw)])
        body = result["responses"][0]["body"]
        self.assertEqual(body["bytes"], C.BODY_LIMIT)
        self.assertEqual(body["sha256"], hashlib.sha256(raw[:-1]).hexdigest())
        self.assertFalse(body["complete"])
        self.assertEqual(len(opener.calls), 1)
        self.assertEqual((writer.root / C.PLAN[0]["name"]).stat().st_size, C.BODY_LIMIT)

    def test_redirect_HTTPError_MIME_encoding_URL_and_transport_fail_closed(self):
        entry = C.PLAN[0]
        cases = [Response(entry, headers={"Content-Type": "text/html"}), Response(entry, headers={"Content-Encoding": "gzip"}),
                 Response(entry, url=entry["url"] + "&other=1"), Response(entry, headers={"Content-Length": "bad"}),
                 urllib.error.HTTPError(entry["url"], 302, "redirect", {"Location": "https://example.invalid/next"}, io.BytesIO(b'prefix')),
                 OSError("SENSITIVE-TRANSPORT-TEXT")]
        for response in cases:
            _, opener, result = self.capture([response])
            self.assertEqual(len(opener.calls), 1)
            self.assertFalse(result["accepted"])
            self.assertNotIn("SENSITIVE-TRANSPORT-TEXT", json.dumps(result))

    def test_short_declared_and_IncompleteRead_preserve_failed_prefix(self):
        entry = C.PLAN[0]
        response = Response(entry, b'abc', headers={"Content-Length": "9"})
        _, _, result = self.capture([response])
        self.assertFalse(result["responses"][0]["body"]["complete"])
        response = Response(entry)
        response.read = lambda n: (_ for _ in ()).throw(http.client.IncompleteRead(b'part', 9))
        _, _, result = self.capture([response])
        self.assertEqual(result["responses"][0]["body"]["sha256"], hashlib.sha256(b'part').hexdigest())
        self.assertFalse(result["accepted"])

    def test_exclusive_outputs_and_shared_metadata_budget_cannot_overwrite(self):
        writer = self.writer()
        with self.assertRaises(FileExistsError): writer.save_json("intent.json", {})
        with self.assertRaises(FileExistsError): C.Writer(writer.root)
        with self.assertRaises(C.ContractError): writer.save_json("receipt.json", {"x": "x" * C.METADATA_LIMIT})
        with self.assertRaises(C.ContractError): writer.save_json("other.json", {})
        (writer.root / C.PLAN[0]["name"]).write_bytes(b'x' * (C.BODY_LIMIT + 1))
        with self.assertRaises(C.ContractError): writer.usage()

    def test_supervisor_recomputes_raw_and_metadata_and_rejects_forgery(self):
        for tamper in (None, "disk", "metadata", "count", "malformed"):
            writer, _, receipt = self.capture()
            if tamper == "disk": (writer.root / C.PLAN[0]["name"]).write_bytes(b'tampered')
            if tamper == "metadata": receipt["responses"][0]["shapeSummary"]["rowCount"] = 9
            if tamper == "count": receipt["historicalDataRequests"] = 7
            stdout = "not JSON" if tamper == "malformed" else json.dumps(receipt)
            result = C.supervise(self.intent, writer, runner=lambda *a, **k: SimpleNamespace(returncode=0, stdout=stdout), source_reader=lambda: SOURCES)
            if tamper is None:
                self.assertTrue(result["accepted"] and result["sourceShapePass"])
            else:
                self.assertFalse(result["workerCompletionConfirmed"])
                self.assertIsNone(result["requestCount"])
                self.assertIsNone(result["historicalDataRequests"])

    def test_240_second_unknown_worker_preserves_prefix_without_assumed_counts(self):
        writer = self.writer()
        path = writer.root / C.PLAN[0]["name"]
        path.write_bytes(b'prefix')
        def runner(*args, **kwargs):
            self.assertEqual(kwargs["timeout"], 240)
            raise subprocess.TimeoutExpired("synthetic", 240)
        result = C.supervise(self.intent, writer, runner=runner, source_reader=lambda: SOURCES)
        self.assertIsNone(result["requestCount"])
        self.assertIsNone(result["historicalDataRequests"])
        self.assertEqual(result["requestCountUpperBound"], 8)
        self.assertEqual(result["responses"][0]["body"]["sha256"], hashlib.sha256(b'prefix').hexdigest())
        self.assertFalse(result["responses"][0]["body"]["complete"])

    def test_worker_parent_exact_plan_scope_and_unfrozen_CLI_gate(self):
        with patch.object(C.os, "getppid", return_value=self.intent["supervisorPid"]):
            C.validate_worker_intent(self.intent, PREREG, SOURCES)
            for mutation in ("plan", "year", "callback", "scope", "parent", "budget"):
                intent = json.loads(json.dumps(self.intent))
                if mutation == "plan": intent["requests"].reverse()
                if mutation == "year": intent["requests"][0]["year"] = 2026
                if mutation == "callback": intent["requests"][0]["callback"] = "Other"
                if mutation == "scope": intent["planExpansionAllowed"] = True
                if mutation == "parent": intent["supervisorPid"] += 1
                if mutation == "budget": intent["bodyLimitEach"] += 1
                with self.assertRaises(C.ContractError): C.validate_worker_intent(intent, PREREG, SOURCES)
        with patch.object(C, "LOCKED", False), patch.object(C, "sources", side_effect=AssertionError("must not reach")), \
             patch.object(sys, "argv", ["capture", "--capture", "--prereg-sha256", C.PREREG_SHA]), patch("sys.stdout", new=io.StringIO()):
            self.assertEqual(C.main(), 1)


if __name__ == "__main__":
    unittest.main()
