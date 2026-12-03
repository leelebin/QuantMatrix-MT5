"""Synthetic strict JSONP/source-shape boundaries only; no network or market reads."""
import copy
from decimal import Decimal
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
    "treasury_january2018_shape_test", PROJECT / "scripts/capture-treasury-january2018-shape-20261022.py")
C = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(C)
CALLBACK = "QuantMatrixTreasuryJanuary2018"
FAKE_URL = "https://www.treasurydirect.gov/__synthetic_test_only__/january2018"
SOURCES = {"captureScript": {"path": "synthetic", "sha256": "a" * 64}}


def row(**updates):
    result = {"cusip": "SYNTHETIC01", "competitiveAuctionCloseDate": "2018-01-03T13:00:00",
              "issueDate": "2018-01-10T00:00:00", "securityType": "Note", "securityTerm": "2-Year",
              "originalSecurityTerm": "2-Year", "bidToCoverRatio": 2.31415926,
              "primaryDealersCompetitiveParAwarded": 123456789.125,
              "directBiddersCompetitiveParAwarded": 98765432.5,
              "indirectBiddersCompetitiveParAwarded": 24681357.75,
              "treasuryAuctionResultsPressReleaseFileName": "synthetic-no-follow.pdf"}
    result.update(updates)
    return result


def payload(rows=None, count=None):
    rows = [row()] if rows is None else rows
    return {"totalResultsCount": len(rows) if count is None else count, "securityList": rows}


def jsonp(value):
    return (CALLBACK + "(" + json.dumps(value, ensure_ascii=False, allow_nan=False) + ");\n").encode("utf-8")


BODY = jsonp(payload())


class Response:
    def __init__(self, body=BODY, status=200, headers=None, url=FAKE_URL):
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
    def __init__(self, value=None):
        self.value, self.calls = value if value is not None else Response(), []

    def open(self, request, **kwargs):
        self.calls.append((request, kwargs))
        if isinstance(self.value, Exception):
            raise self.value
        return self.value


class SourceShapeTests(unittest.TestCase):
    def test_invalid_date_suffix_or_clock_never_passes_metadata_shape(self):
        for value in ("2018-01-03garbage", "2018-01-03T25:00:00", "2018-01-03T13:99:00",
                      "2018-01-03T13:00:00trailing", "2018-01-03X13:00:00"):
            with self.subTest(value=value):
                result = C.source_shape(payload([row(competitiveAuctionCloseDate=value)]))
                self.assertFalse(result["sourceShapePass"])
                self.assertEqual(result["shapeSummary"]["dateMetadata"]["invalidRowIndices"], [0])

    def test_same_cusip_calendar_date_conflicts_cannot_create_distinct_identities(self):
        variants = (row(competitiveAuctionCloseDate="2018-01-03T14:00:00"),
                    row(competitiveAuctionCloseDate="2018-01-03"),
                    row(issueDate="2018-01-11T00:00:00"))
        for other in variants:
            with self.subTest(other=other):
                result = C.source_shape(payload([row(), other]))
                self.assertFalse(result["sourceShapePass"])
                self.assertEqual(result["sourceShapeStatus"], "STOP_IDENTITY_OR_DUPLICATE_METADATA")
                self.assertEqual(result["shapeSummary"]["identityMetadata"]["duplicateIdentityRowIndices"], [1])

    def assert_shape_fails(self, value):
        result = C.source_shape(value)
        self.assertIs(result["sourceShapePass"], False)
        self.assertIsInstance(result["sourceShapeStatus"], str)
        self.assertTrue(result["sourceShapeStatus"])
        self.assertIsInstance(result["shapeSummary"], dict)
        return result

    def test_fixed_callback_parses_strict_JSON_without_evaluating_and_preserves_finite_numbers(self):
        raw = b'QuantMatrixTreasuryJanuary2018({"label":"synthetic","large":1e400,"fraction":0.125});\n'
        parsed = C.parse_jsonp(raw)
        self.assertEqual(parsed["label"], "synthetic")
        self.assertEqual(parsed["large"], Decimal("1e400"))
        self.assertTrue(parsed["large"].is_finite())
        self.assertEqual(parsed["fraction"], Decimal("0.125"))
        self.assertEqual(C.parse_jsonp(jsonp(["strict JSON root may be a list"])), ["strict JSON root may be a list"])

    def test_wrong_callback_or_executable_prefix_suffix_never_parse(self):
        samples = (b'OtherCallback({});', b'window.QuantMatrixTreasuryJanuary2018({});',
                   b'alert(1);QuantMatrixTreasuryJanuary2018({});',
                   b'QuantMatrixTreasuryJanuary2018({});alert(1);',
                   b'QuantMatrixTreasuryJanuary2018({});OtherCallback({});',
                   b'/* comment */QuantMatrixTreasuryJanuary2018({});',
                   b'QuantMatrixTreasuryJanuary2018(function(){return {};});')
        for raw in samples:
            with self.assertRaises(ValueError):
                C.parse_jsonp(raw)

    def test_invalid_UTF8_truncated_callback_and_invalid_JSON_are_rejected(self):
        samples = (b'QuantMatrixTreasuryJanuary2018({"x":"\xff"});',
                   b'QuantMatrixTreasuryJanuary2018({"x":1}',
                   b'QuantMatrixTreasuryJanuary2018({"x":1,});',
                   b'QuantMatrixTreasuryJanuary2018({x:1});', b'', b' \n')
        for raw in samples:
            with self.assertRaises(ValueError):
                C.parse_jsonp(raw)

    def test_duplicate_JSON_keys_at_any_depth_and_nonfinite_constants_are_rejected(self):
        values = ('{"same":1,"same":2}', '{"nested":{"same":1,"same":2}}',
                  '{"number":NaN}', '{"number":Infinity}', '{"number":-Infinity}')
        for value in values:
            with self.assertRaises(ValueError):
                C.parse_jsonp((CALLBACK + "(" + value + ");").encode("ascii"))

    def test_valid_shape_reports_only_types_presence_and_date_identity_metadata(self):
        result = C.source_shape(C.parse_jsonp(BODY))
        self.assertIs(result["sourceShapePass"], True)
        summary = result["shapeSummary"]
        self.assertEqual(summary["rowCount"], 1)
        self.assertEqual(summary["dateMetadata"]["field"], "competitiveAuctionCloseDate")
        self.assertEqual(summary["dateMetadata"]["validJanuaryCount"], 1)
        self.assertEqual(summary["dateMetadata"]["timezoneShape"], "UNVERIFIED")
        self.assertEqual(summary["identityMetadata"]["duplicateIdentityRowIndices"], [])
        field = summary["fieldPresence"]["bidToCoverRatio"]
        self.assertEqual(field["present"], 1)
        self.assertEqual(field["missing"], 0)
        self.assertEqual(field["null"], 0)
        self.assertIsInstance(field["types"], list)
        rendered = json.dumps(summary)
        for raw_value in ("123456789.125", "98765432.5", "24681357.75", "2.31415926", "SYNTHETIC01"):
            self.assertNotIn(raw_value, rendered)

    def test_nonobject_roots_and_noninteger_or_boolean_count_fail_shape_only(self):
        for value in (None, [], "synthetic", 1, True,
                      payload(count="1"), payload(count=True), payload(count=Decimal("1")),
                      {"securityList": [row()]}, {"totalResultsCount": 1}):
            self.assert_shape_fails(value)

    def test_empty_over100_mismatched_counts_and_nonlist_or_nondict_rows_fail_shape(self):
        too_many = [row(cusip="SYNTHETIC" + str(index)) for index in range(101)]
        for value in (payload(rows=[]), payload(count=2), payload(count=-1), payload(rows=too_many),
                      {"totalResultsCount": 1, "securityList": {}}, payload(rows=["not a record"])):
            self.assert_shape_fails(value)
        self.assertTrue(C.source_shape(payload(rows=too_many[:100]))["sourceShapePass"])

    def test_outside_or_invalid_January_dates_and_duplicate_or_invalid_identities_fail_shape(self):
        invalid_rows = (row(competitiveAuctionCloseDate="2018-02-01T13:00:00"),
                        row(competitiveAuctionCloseDate="2017-01-03T13:00:00"),
                        row(competitiveAuctionCloseDate="2018-01-99T13:00:00"),
                        row(competitiveAuctionCloseDate=None), row(cusip=""), row(cusip=None))
        for invalid in invalid_rows:
            self.assert_shape_fails(payload(rows=[invalid]))
        duplicate = self.assert_shape_fails(payload(rows=[row(), row()]))["shapeSummary"]["identityMetadata"]
        self.assertTrue(duplicate["duplicateIdentityRowIndices"])
        self.assertTrue(duplicate["duplicateRowIndices"])
        duplicate_identity = row(bidToCoverRatio=3.75)
        result = self.assert_shape_fails(payload(rows=[row(), duplicate_identity]))
        self.assertTrue(result["shapeSummary"]["identityMetadata"]["duplicateIdentityRowIndices"])
        metadata_only = row(issueDate=None, bidToCoverRatio="unknown", additionalMetadata=None)
        result = C.source_shape(payload(rows=[metadata_only]))
        self.assertTrue(result["sourceShapePass"])
        self.assertEqual(result["shapeSummary"]["fieldPresence"]["issueDate"]["null"], 1)
        self.assertNotIn("additionalMetadata", result["shapeSummary"]["fieldPresence"])


class CaptureTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "exclusive"
        self.url_patch = patch.object(C, "URL", FAKE_URL)
        self.url_patch.start()
        self.addCleanup(self.url_patch.stop)
        self.prereg = {"path": str(C.PREREG), "sha256": C.PREREG_SHA}
        self.intent = C.make_intent(self.prereg, SOURCES)

    def fresh(self, suffix):
        self.root = Path(self.temp.name) / str(suffix)

    def writer(self):
        writer = C.Writer(self.root)
        writer.save_json("intent.json", self.intent)
        return writer

    def run_capture(self, value=None, source_reader=None):
        writer, opener = self.writer(), Opener(value)
        result = C.capture_once(self.intent, writer, opener, source_reader or (lambda: SOURCES))
        return writer, opener, result

    def test_byte_acceptance_stays_true_when_strict_JSONP_has_invalid_source_shape(self):
        for index, value in enumerate(([], payload(count="1"), payload(rows=[]),
                                       payload(rows=[row(competitiveAuctionCloseDate="2019-01-03T13:00:00")]))):
            self.fresh("shape" + str(index))
            body = jsonp(value)
            writer, opener, result = self.run_capture(Response(body=body))
            self.assertTrue(result["accepted"])
            self.assertFalse(result["sourceShapePass"])
            self.assertEqual(len(opener.calls), 1)
            self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), body)
            self.assertTrue(result["body"]["complete"])

    def test_exact_single_anonymous_GET_and_initial_source_drift_cannot_request(self):
        writer, opener, result = self.run_capture()
        self.assertTrue(result["accepted"])
        self.assertTrue(result["sourceShapePass"])
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual(result["auctionDataRequests"], 1)
        self.assertEqual(result["currentDataRequests"], 0)
        self.assertEqual(result["automaticLinkedRequests"], 0)
        self.assertFalse(result["javascriptExecuted"])
        self.assertFalse(result["amountsInterpreted"])
        request, kwargs = opener.calls[0]
        self.assertEqual(request.full_url, FAKE_URL)
        self.assertEqual(request.get_method(), "GET")
        self.assertIsNone(request.data)
        self.assertEqual(kwargs, {"timeout": 20})
        self.assertEqual(request.get_header("Accept-encoding"), "identity")
        for field in ("Cookie", "Authorization", "Proxy-authorization"):
            self.assertIsNone(request.get_header(field))
        self.assertEqual(result["body"]["sha256"], hashlib.sha256(BODY).hexdigest())
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), BODY)
        self.fresh("drift")
        _, opener, result = self.run_capture(source_reader=lambda: {})
        self.assertFalse(result["accepted"])
        self.assertEqual(result["requestCount"], 0)
        self.assertEqual(opener.calls, [])

    def test_HTTPError_and_transport_failures_preserve_attempt_prefix_without_retry_or_detail_leak(self):
        error = urllib.error.HTTPError(FAKE_URL, 302, "moved", {"Location": "/other"}, io.BytesIO(b"move"))
        writer, opener, result = self.run_capture(error)
        self.assertFalse(result["accepted"])
        self.assertEqual(result["httpStatus"], 302)
        self.assertEqual(result["location"], "/other")
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual(len(opener.calls), 1)
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), b"move")
        self.fresh("transport")
        writer, opener, result = self.run_capture(TimeoutError("confidential external detail"))
        self.assertFalse(result["accepted"])
        self.assertEqual(result["requestCount"], 1)
        self.assertEqual(len(opener.calls), 1)
        self.assertNotIn("confidential", json.dumps(result))
        self.assertEqual((writer.root / C.BODY_NAME).read_bytes(), b"")

    def test_HTTP_contract_and_non_JSONP_bytes_never_get_byte_acceptance(self):
        samples = (Response(headers={"Content-Type": "text/html"}),
                   Response(headers={"Content-Encoding": "gzip"}), Response(url=FAKE_URL + "?other"),
                   Response(headers={"Content-Length": "invalid"}),
                   Response(body=b'{"totalResultsCount":1,"securityList":[]}'),
                   Response(body=b'QuantMatrixTreasuryJanuary2018({"duplicate":1,"duplicate":2});'),
                   Response(body=b'QuantMatrixTreasuryJanuary2018({"x":NaN});'))
        for index, response in enumerate(samples):
            self.fresh("reject" + str(index))
            writer, opener, result = self.run_capture(response)
            self.assertFalse(result["accepted"])
            self.assertEqual(result["requestCount"], 1)
            self.assertEqual(len(opener.calls), 1)
            self.assertEqual(result["body"]["sha256"], hashlib.sha256((writer.root / C.BODY_NAME).read_bytes()).hexdigest())

    def test_overflow_and_incomplete_transfer_retain_bounded_rejected_prefix(self):
        class Broken(Response):
            def read(self, size):
                raise http.client.IncompleteRead(b"QuantMatrixTreasuryJanuary2018({", 1000)
        samples = (Response(body=b"x" * (C.BODY_LIMIT + 1), headers={"Content-Length": None}),
                   Response(headers={"Content-Length": str(len(BODY) + 10)}), Broken())
        for index, response in enumerate(samples):
            self.fresh("prefix" + str(index))
            writer, _, result = self.run_capture(response)
            self.assertFalse(result["accepted"])
            self.assertFalse(result["body"]["complete"])
            self.assertLessEqual((writer.root / C.BODY_NAME).stat().st_size, C.BODY_LIMIT)
            self.assertEqual(result["body"]["sha256"], hashlib.sha256((writer.root / C.BODY_NAME).read_bytes()).hexdigest())
        self.assertEqual((Path(self.temp.name) / "prefix0" / C.BODY_NAME).stat().st_size, C.BODY_LIMIT)

    def test_supervisor_rechecks_shape_and_bytes_and_keeps_timeout_or_tamper_count_unknown(self):
        for mode in ("complete", "timeout", "tamper"):
            self.fresh(mode)
            writer = self.writer()
            def runner(command, **kwargs):
                self.assertEqual(kwargs["timeout"], 60)
                if mode == "timeout":
                    (writer.root / C.BODY_NAME).write_bytes(b"interrupted prefix")
                    raise subprocess.TimeoutExpired(command, 60)
                receipt = C.capture_once(self.intent, writer, Opener(), lambda: SOURCES)
                if mode == "tamper":
                    receipt["sourceShapePass"] = False
                return SimpleNamespace(returncode=0, stdout=json.dumps(receipt))
            result = C.supervise(self.intent, writer, runner, lambda: SOURCES)
            if mode == "complete":
                self.assertTrue(result["accepted"])
                self.assertTrue(result["sourceShapePass"])
                self.assertTrue(result["workerCompletionConfirmed"])
            else:
                self.assertFalse(result["accepted"])
                self.assertIsNone(result["requestCount"])
                self.assertIsNone(result["auctionDataRequests"])
                self.assertEqual(result["currentDataRequests"], 0)
                self.assertEqual(result["requestCountUpperBound"], 1)
                self.assertFalse(result["workerCompletionConfirmed"])
                self.assertFalse(result["body"]["complete"])
                self.assertEqual(result["body"]["sha256"], hashlib.sha256((writer.root / C.BODY_NAME).read_bytes()).hexdigest())

    def test_exclusive_writer_frozen_budget_and_parent_bound_intent(self):
        writer = self.writer()
        original = (writer.root / "intent.json").read_bytes()
        with self.assertRaises(FileExistsError):
            writer.save_json("intent.json", {})
        with self.assertRaises(FileExistsError):
            C.Writer(self.root)
        with self.assertRaises(ValueError):
            writer.save_json("../escape.json", {})
        with self.assertRaises(ValueError):
            writer.save_json("receipt.json", {"oversized": "x" * C.METADATA_LIMIT})
        self.assertEqual((writer.root / "intent.json").read_bytes(), original)
        self.assertEqual(C.BODY_LIMIT, 2_097_152)
        self.assertEqual(C.METADATA_LIMIT, 65_536)
        self.assertEqual(C.TOTAL_LIMIT, 2_162_688)
        self.assertFalse(self.intent["budget"]["refundOnFailure"])
        self.assertIs(self.intent["auctionDataRequestsAllowed"], True)
        self.assertIs(self.intent["additionalAuctionDataRequestsAllowed"], False)
        with patch.object(C.os, "getppid", return_value=self.intent["supervisorPid"]):
            C.validate_worker_intent(self.intent, self.prereg, SOURCES)
            for key, value in (("url", FAKE_URL + "?changed"), ("requestBudget", 2),
                               ("javascriptExecutionAllowed", True), ("redirectsAllowed", True),
                               ("bodyLimit", C.BODY_LIMIT + 1), ("supervisorDeadlineSeconds", 61),
                               ("auctionDataRequestsAllowed", False), ("additionalAuctionDataRequestsAllowed", True)):
                altered = copy.deepcopy(self.intent)
                altered[key] = value
                with self.assertRaises(ValueError):
                    C.validate_worker_intent(altered, self.prereg, SOURCES)
        output = io.StringIO()
        with patch.object(C, "LOCKED", False), patch.object(C, "WIRE_AUDIT_SHA", None), \
                patch.object(C.sys, "argv", ["synthetic", "--capture", "--prereg-sha256", "0" * 64]), \
                patch.object(C, "sources") as source_reader, patch.object(C, "supervise") as supervisor, \
                patch.object(C.sys, "stdout", output):
            self.assertEqual(C.main(), 1)
        source_reader.assert_not_called()
        supervisor.assert_not_called()
        self.assertEqual(json.loads(output.getvalue())["status"], "STOP_PREFLIGHT")


if __name__ == "__main__":
    unittest.main()
