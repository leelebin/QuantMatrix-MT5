"""Original-source inventory/transport boundaries; synthetic bytes, no HTTP."""
import copy
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
import urllib.error

PROJECT = Path(__file__).resolve().parents[1]
S = importlib.util.spec_from_file_location("dol_history_capture_test", PROJECT / "scripts/capture-dol-claims-firstprint-history-20261021.py")
C = importlib.util.module_from_spec(S)
S.loader.exec_module(C)
PDF = b"%PDF-1.7\nsynthetic, never parsed\n%%EOF\n"


class Response:
    def __init__(self, url, body=PDF, status=200, headers=None):
        self.url, self.status, self.stream = url, status, io.BytesIO(body)
        self.headers = {"Content-Type": "application/pdf", "Content-Length": str(len(body)), **(headers or {})}
    def read(self, count):
        return self.stream.read(count)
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
        return self.response or Response(request.full_url)


def synthetic_manifest():
    entries = []
    targets = list(C.P.TARGETS)
    for ordinal in range(1, 412):
        if ordinal <= 4:
            url = targets[ordinal - 1]
            year = int(url.split("/")[-2])
        elif ordinal == 411:
            url, year = C.SUPPLEMENT, 2019
        else:
            year = 2020
            url = f"https://oui.doleta.gov/press/2020/synthetic-{ordinal}.pdf"
        entries.append({"ordinal": ordinal, "url": url, "candidateYear": year, "releaseDate": None,
                        "releaseHeaderVerified": False, "existingBody": {"path": "synthetic"} if ordinal <= 4 else None})
    return {"identity": "DOL_FIRSTPRINT_CANONICAL_MANIFEST_20261021_V1", "entries": entries}


class HistoryCaptureTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "exclusive"
        self.specs, _ = C.manifest_specs(synthetic_manifest())
        self.spec = self.specs[0]

    def writer(self):
        return C.Writer(self.root, self.specs)

    def test_manifest_keeps_exact_411_and_reuses_only_four_originals(self):
        pending, existing = C.manifest_specs(synthetic_manifest())
        self.assertEqual((len(pending), len(existing)), (407, 4))
        self.assertIn("https://oui.doleta.gov/press/2019/010318.pdf", [x["url"] for x in existing])
        self.assertFalse(any("010319.pdf" in x["url"] for x in existing + pending))
        self.assertEqual(pending[-1]["url"], C.SUPPLEMENT)

    def test_manifest_rejects_spoof_duplicate_future_and_inferred_release(self):
        transforms = [lambda d: d["entries"][4].update(url="https://oui.doleta.gov.evil/press/2020/x.pdf"),
                      lambda d: d["entries"][4].update(url=d["entries"][5]["url"]),
                      lambda d: d["entries"][4].update(candidateYear=2026),
                      lambda d: d["entries"][4].update(releaseDate="2020-01-01"),
                      lambda d: d["entries"][0].update(existingBody=None)]
        for mutate in transforms:
            document = synthetic_manifest()
            mutate(document)
            with self.assertRaises(C.H.ContractError):
                C.manifest_specs(document)

    def test_get_anonymous_identity_encoding_and_raw_unchanged(self):
        writer, opener = self.writer(), Opener()
        item = C.fetch_one(self.spec, writer, opener)
        self.assertTrue(item["accepted"])
        request, kwargs = opener.calls[0]
        self.assertEqual(request.get_method(), "GET")
        self.assertIsNone(request.data)
        self.assertEqual(kwargs, {"timeout": 20})
        self.assertEqual(request.get_header("Accept-encoding"), "identity")
        for field in ("Authorization", "Cookie", "Proxy-authorization"):
            self.assertIsNone(request.get_header(field))
        self.assertEqual((self.root / self.spec["bodyName"]).read_bytes(), PDF)
        self.assertEqual(item["body"]["sha256"], hashlib.sha256(PDF).hexdigest())
        self.assertEqual(json.loads((self.root / "005.record.json").read_bytes()), item)

    def test_redirect_and_location_preserved_without_follow(self):
        item = C.fetch_one(self.spec, self.writer(), Opener(Response(self.spec["url"], body=b"", status=302,
                                                                    headers={"Location": "/new.pdf"})))
        self.assertFalse(item["accepted"])
        self.assertEqual(item["location"], "/new.pdf")
        self.assertEqual(item["httpStatus"], 302)

    def test_failed_source_does_not_retry_or_change_other_fixed_requests(self):
        writer = self.writer()
        calls = []
        class FailOne(Opener):
            def open(self, request, **kwargs):
                calls.append(request.full_url)
                if request.full_url == self_outer.spec["url"]:
                    raise TimeoutError("not serialized")
                return Response(request.full_url)
        self_outer = self
        result = C.run_requests(self.specs[:3], writer, FailOne)
        self.assertEqual(sorted(calls), sorted(x["url"] for x in self.specs[:3]))
        self.assertEqual(sum(x["accepted"] for x in result), 2)
        self.assertEqual(result[0]["error"], "SOURCE_TRANSPORT_EXCEPTION")

    def test_concurrency_never_exceeds_two(self):
        lock = threading.Lock()
        active = peak = 0
        class Slow(Opener):
            def open(self, request, **kwargs):
                nonlocal active, peak
                with lock:
                    active += 1
                    peak = max(peak, active)
                time.sleep(0.015)
                with lock:
                    active -= 1
                return Response(request.full_url)
        result = C.run_requests(self.specs[:6], self.writer(), Slow)
        self.assertEqual(len(result), 6)
        self.assertLessEqual(peak, 2)

    def test_mime_encoding_magic_length_and_url_mismatch_reject(self):
        responses = [Response(self.spec["url"], headers={"Content-Type": "text/html"}),
                     Response(self.spec["url"], headers={"Content-Encoding": "gzip"}),
                     Response(self.spec["url"], body=b"not a PDF"),
                     Response(self.spec["url"], headers={"Content-Length": "500"}),
                     Response(self.spec["url"] + "?alternate")]
        for index, response in enumerate(responses):
            self.root = Path(self.tmp.name) / f"rejected-{index}"
            item = C.fetch_one(self.spec, self.writer(), Opener(response))
            self.assertFalse(item["accepted"])

    def test_oversize_keeps_bounded_failed_prefix(self):
        with patch.object(C, "BODY_LIMIT", 64), patch.object(C.H, "BODY_LIMIT", 64):
            response = Response(self.spec["url"], body=b"%PDF-" + b"x" * 100)
            item = C.fetch_one(self.spec, self.writer(), Opener(response))
            self.assertFalse(item["accepted"])
            self.assertEqual(item["body"]["bytes"], 64)
            self.assertFalse(item["body"]["complete"])

    def test_exclusive_root_and_output_unchanged(self):
        writer = self.writer()
        writer.save("intent.json", {"locked": True})
        before = (self.root / "intent.json").read_bytes()
        with self.assertRaises(FileExistsError):
            writer.save("intent.json", {"locked": False})
        with self.assertRaises(FileExistsError):
            self.writer()
        self.assertEqual((self.root / "intent.json").read_bytes(), before)

    def test_interrupted_completion_never_claims_zero_requests(self):
        intent = {"reusedSources": [], "sourceFiles": {}, "preregistration": {}, "budget": {}}
        receipt = C.receipt_for(intent, [], False)
        self.assertIsNone(receipt["requestCount"])
        self.assertFalse(receipt["accepted"])
        self.assertFalse(receipt["historicalArrivalCertified"])
        self.assertEqual(receipt["pdfBodiesParsed"], 0)

    def test_shared_budget_conservatively_reserves_407_plus_metadata(self):
        self.assertEqual(C.TOTAL_LIMIT, 428_867_584)
        self.assertEqual(C.REMAINING, 1_148_031_842)

    def test_killed_worker_truncated_record_retains_unknown_raw_evidence(self):
        writer = self.writer()
        (self.root / self.spec["bodyName"]).write_bytes(PDF[:10])
        broken = self.root / f"{self.spec['ordinal']:03d}.record.json"
        broken.write_bytes(b'{"accepted":')
        intent = {"reusedSources": [], "sourceFiles": {}, "preregistration": {}, "budget": {}}
        result = C.recover_interrupted(intent, [self.spec], self.root, TimeoutError())
        self.assertIsNone(result["requestCount"])
        self.assertEqual(result["completedRecords"], 0)
        self.assertEqual(result["invalidCompletionRecords"][0]["sha256"], hashlib.sha256(broken.read_bytes()).hexdigest())
        self.assertEqual(result["rawWithoutCompletedRecord"][0]["sha256"], hashlib.sha256(PDF[:10]).hexdigest())
        self.assertFalse(result["rawWithoutCompletedRecord"][0]["complete"])


if __name__ == "__main__":
    unittest.main()
