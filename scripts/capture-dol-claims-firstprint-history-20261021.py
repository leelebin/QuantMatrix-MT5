"""Frozen original-PDF availability census; no PDF parsing or market access."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from urllib.parse import urlsplit

PROJECT = Path(__file__).resolve().parents[1]
IDENTITY = "DOL_FIRSTPRINT_HISTORY_ACQUISITION_20261021_V1"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\dol-claims-firstprint-history-20261021")
MANIFEST = PROJECT / "reports/dol-claims-firstprint-manifest-20261021.json"
PREREG = PROJECT / "reports/dol-claims-firstprint-history-20261021-prereg.md"
PREREG_SHA = "8f59399a224a0735da1d74601680cc675eae77ad373871984526b1b67c84e376"
MANIFEST_SHA = "e0960e9416d3cd8d57a3baebbc5b56ccfdbf5d748875b3e7a3a9ce358bdc3af1"
TEST = PROJECT / "tests/test_capture_dol_claims_firstprint_history_20261021.py"
PROBE = PROJECT / "scripts/capture-dol-claims-firstprint-pdf-probe-20261021.py"
PROBE_SHA = "19a91a0f69350c24b62a9596b70e590633b6f0693c4bd75afc8c6f93eba7de55"
SUPPLEMENT = "https://www.dol.gov/sites/dolgov/files/OPA/newsreleases/ui-claims/20191832.pdf"
BODY_LIMIT = 1_048_576
METADATA_LIMIT = 2_097_152
REQUEST_COUNT = 407
TOTAL_LIMIT = REQUEST_COUNT * BODY_LIMIT + METADATA_LIMIT
PREVIOUS_REMAINING = 1_576_899_426
REMAINING = PREVIOUS_REMAINING - TOTAL_LIMIT
TIMEOUT = 20
DEADLINE = 1800
CONCURRENCY = 2


def bootstrap():
    data = PROBE.read_bytes()
    if hashlib.sha256(data).hexdigest() != PROBE_SHA:
        raise ValueError("FROZEN_PROBE_SOURCE_DRIFT")
    spec = importlib.util.spec_from_file_location("frozen_dol_probe_history", PROBE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


P = bootstrap()
H = P.H
require, bounded_read, digest = H.require, H.bounded_read, H.digest


def now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def manifest_specs(document):
    require(document.get("identity") == "DOL_FIRSTPRINT_CANONICAL_MANIFEST_20261021_V1", "MANIFEST_IDENTITY")
    entries = document.get("entries", [])
    require(len(entries) == 411 and [x.get("ordinal") for x in entries] == list(range(1, 412)), "MANIFEST_ORDINALS")
    require(len({x.get("url") for x in entries}) == 411, "MANIFEST_DUPLICATE_URL")
    requests, existing = [], []
    for entry in entries:
        url = entry["url"]
        parts = urlsplit(url)
        require(parts.scheme == "https" and not parts.query and not parts.fragment
                and not parts.username and not parts.password, "URL_SCOPE")
        require(url == SUPPLEMENT or (parts.netloc == "oui.doleta.gov"
                and parts.path.startswith(f"/press/{entry['candidateYear']}/")
                and parts.path.endswith(".pdf") and parts.path.count("/") == 3), "LITERAL_URL_ALLOWLIST")
        require(type(entry["candidateYear"]) is int and 2018 <= entry["candidateYear"] <= 2025, "YEAR_SCOPE")
        require(entry.get("releaseDate") is None and entry.get("releaseHeaderVerified") is False, "NO_FILENAME_RELEASE_INFERENCE")
        spec = {"ordinal": entry["ordinal"], "url": url, "candidateYear": entry["candidateYear"],
                "bodyName": f"{entry['ordinal']:03d}-original.pdf"}
        if entry.get("existingBody") is None:
            requests.append(spec)
        else:
            existing.append({**spec, "body": entry["existingBody"]})
    require(len(requests) == REQUEST_COUNT and len(existing) == 4, "MANIFEST_COUNTS")
    require({x["url"] for x in existing} == set(P.TARGETS), "EXISTING_PROBE_URLS")
    require(sum(x["url"] == SUPPLEMENT for x in requests) == 1, "SUPPLEMENT_COUNT")
    return requests, existing


def load_sources():
    raw = bounded_read(MANIFEST, METADATA_LIMIT)
    require(digest(raw) == MANIFEST_SHA, "MANIFEST_HASH")
    manifest = json.loads(raw)
    requests, existing = manifest_specs(manifest)
    source_files = {"manifest": {"path": str(MANIFEST), "sha256": digest(raw)},
                    "collector": {"path": str(Path(__file__).resolve()), "sha256": digest(bounded_read(Path(__file__).resolve(), BODY_LIMIT))},
                    "tests": {"path": str(TEST), "sha256": digest(bounded_read(TEST, BODY_LIMIT))},
                    "probe": {"path": str(PROBE), "sha256": digest(bounded_read(PROBE, BODY_LIMIT))}}
    require(source_files["probe"]["sha256"] == PROBE_SHA, "FROZEN_PROBE_SOURCE_DRIFT")
    for key, item in manifest.get("sourceFiles", {}).items():
        path = Path(item["path"])
        data = bounded_read(path, METADATA_LIMIT)
        require(digest(data) == item["sha256"], "MANIFEST_PARENT_SOURCE_DRIFT")
        source_files[f"manifestParent:{key}"] = {"path": str(path), "sha256": digest(data)}
    for item in existing:
        body = item["body"]
        raw = bounded_read(Path(body["path"]), BODY_LIMIT)
        require(digest(raw) == body["sha256"] and len(raw) == body["bytes"] and raw.startswith(b"%PDF-"), "EXISTING_PDF_DRIFT")
        receipt_raw = bounded_read(Path(body["receiptPath"]), BODY_LIMIT)
        require(digest(receipt_raw) == body["receiptSha256"], "EXISTING_RECEIPT_DRIFT")
    return source_files, requests, existing


class Writer:
    def __init__(self, root, specs, worker=False):
        H.directory_chain(root.parent)
        self.root, self.lock = root, threading.Lock()
        self.body_names = {x["bodyName"] for x in specs}
        self.record_names = {f"{x['ordinal']:03d}.record.json" for x in specs}
        self.names = self.body_names | self.record_names | {"intent.json", "receipt.json"}
        if worker:
            require({p.name for p in root.iterdir()} == {"intent.json"}, "WORKER_ROOT_NOT_PRISTINE")
        else:
            root.mkdir(exist_ok=False)
        self.usage()

    def usage(self):
        H.directory_chain(self.root)
        body = metadata = 0
        for path in self.root.iterdir():
            info = path.lstat()
            require(path.name in self.names and stat.S_ISREG(info.st_mode) and not path.is_symlink()
                    and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT, "OUTPUT_BOUNDARY")
            if path.name in self.body_names:
                require(info.st_size <= BODY_LIMIT, "BODY_CAP")
                body += info.st_size
            else:
                metadata += info.st_size
        require(body <= REQUEST_COUNT * BODY_LIMIT and metadata <= METADATA_LIMIT, "TOTAL_CAP")
        return body, metadata

    def save(self, name, value):
        require(name in self.names - self.body_names, "METADATA_NAME")
        data = json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode("utf-8")
        with self.lock:
            _, used = self.usage()
            reserve = 0 if name == "receipt.json" else 786_432
            require(used + len(data) <= METADATA_LIMIT - reserve, "METADATA_CAP")
            with (self.root / name).open("xb") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
        return {"path": str(self.root / name), "bytes": len(data), "sha256": digest(data)}


def fetch_one(spec, writer, opener):
    item = {**spec, "accepted": False, "requestAttempted": False,
            "status": "STOP_SOURCE", "captureComplete": False, "startedAtUtc": now()}
    path = writer.root / spec["bodyName"]
    try:
        request = urllib.request.Request(spec["url"], method="GET", headers={
            "Accept": "application/pdf", "Accept-Encoding": "identity",
            "User-Agent": "QuantMatrix-source-diagnostic-readonly/1.0"})
        with path.open("xb") as sink:
            item["requestAttempted"] = True
            try:
                response = opener.open(request, timeout=TIMEOUT)
            except urllib.error.HTTPError as error:
                response = error
            with response:
                mime = response.headers.get("Content-Type", "")
                encoding = response.headers.get("Content-Encoding", "identity")
                length = response.headers.get("Content-Length")
                location = response.headers.get("Location")
                require(len(mime) <= 1024 and len(encoding) <= 128
                        and (length is None or len(length) <= 32), "HEADER_SIZE")
                item.update(httpStatus=response.status, responseUrl=response.geturl(), contentType=mime,
                            contentEncoding=encoding, declaredContentLength=length,
                            location=location[:2048] if location is not None else None,
                            locationTruncated=location is not None and len(location) > 2048)
                declared = int(length) if length is not None and length.isascii() and length.isdigit() else None
                transfer = H.copy_body(response, sink, declared)
                item.update(transfer=transfer, captureComplete=transfer["complete"])
                require(length is None or declared is not None, "CONTENT_LENGTH_INVALID")
                require(not item["locationTruncated"], "LOCATION_HEADER_SIZE")
                require(response.status == 200 and response.geturl() == spec["url"], "HTTP_STATUS_OR_REDIRECT")
                require(encoding.lower() in ("", "identity"), "CONTENT_ENCODING_UNSUPPORTED")
                require(mime.lower().split(";")[0].strip() == "application/pdf", "CONTENT_TYPE_NOT_PDF")
                require(transfer["complete"] and transfer["bytes"] >= 5, "INCOMPLETE_OR_OVERSIZED_PDF")
            sink.flush()
            os.fsync(sink.fileno())
        require(bounded_read(path, BODY_LIMIT).startswith(b"%PDF-"), "PDF_MAGIC_HEADER_MISSING")
        item.update(accepted=True, status="PASS_COMPLETE_LITERAL_PDF_BYTES_ONLY")
    except Exception as error:
        item["error"] = str(error) if type(error) is H.ContractError else "SOURCE_TRANSPORT_EXCEPTION"
        item["errorType"] = type(error).__name__
    finally:
        if path.exists():
            raw = bounded_read(path, BODY_LIMIT)
            item["body"] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw), "complete": item["captureComplete"]}
        item["finishedAtUtc"] = now()
    writer.save(f"{spec['ordinal']:03d}.record.json", item)
    return item


def run_requests(specs, writer, opener_factory=H.make_opener):
    # The inventory is fixed before requests. Individual unavailable originals
    # remain failures while every other preselected source is attempted once.
    with ThreadPoolExecutor(max_workers=CONCURRENCY) as pool:
        return list(pool.map(lambda spec: fetch_one(spec, writer, opener_factory()), specs))


def receipt_for(intent, files, completion):
    reused = [{**x, "accepted": True, "status": "REUSED_EXACT_PROBE_SOURCE", "requestAttempted": False}
              for x in intent["reusedSources"]]
    all_files = sorted(files + reused, key=lambda x: x["ordinal"])
    good = sum(x.get("accepted") is True for x in all_files)
    return {"identity": IDENTITY, "sourceFiles": intent["sourceFiles"], "preregistration": intent["preregistration"],
            "budget": intent["budget"], "workerCompletionConfirmed": completion,
            "requestCount": sum(x.get("requestAttempted") is True for x in files) if completion else None,
            "requestCountUpperBound": REQUEST_COUNT, "completedRecords": len(files), "reusedSources": 4,
            "acceptedSourceCount": good, "accepted": completion and good == 411,
            "status": ("PASS_ALL_ORIGINAL_SOURCE_BYTES_ONLY" if completion and good == 411
                       else "COMPLETE_CENSUS_WITH_SOURCE_FAILURES" if completion else "STOP_WORKER_COMPLETION_UNKNOWN"),
            "files": all_files, "finishedAtUtc": now(), "marketDataRead": False, "pdfBodiesParsed": 0,
            "pdfActionsExecuted": 0, "pnlComputed": False, "firstPrintVintageCertified": False,
            "historicalArrivalCertified": False}


def recover_interrupted(intent, specs, root, error):
    records, invalid, uncertain_bodies = [], [], []
    for spec in specs:
        path = root / f"{spec['ordinal']:03d}.record.json"
        completed = False
        if path.exists():
            raw = bounded_read(path, METADATA_LIMIT)
            try:
                record = json.loads(raw)
                require(isinstance(record, dict) and all(record.get(k) == v for k, v in spec.items()), "INTERRUPTED_RECORD_SPEC")
                require(type(record.get("accepted")) is bool and type(record.get("requestAttempted")) is bool,
                        "INTERRUPTED_RECORD_SCHEMA")
                if record.get("body"):
                    body_raw = bounded_read(root / spec["bodyName"], BODY_LIMIT)
                    require(digest(body_raw) == record["body"]["sha256"]
                            and len(body_raw) == record["body"]["bytes"], "INTERRUPTED_RECORD_BODY")
                records.append(record)
                completed = True
            except Exception:
                invalid.append({"ordinal": spec["ordinal"], "path": str(path), "bytes": len(raw),
                                "sha256": digest(raw), "status": "INVALID_OR_TRUNCATED_COMPLETION_RECORD"})
        body_path = root / spec["bodyName"]
        if not completed and body_path.exists():
            raw = bounded_read(body_path, BODY_LIMIT)
            uncertain_bodies.append({"ordinal": spec["ordinal"], "path": str(body_path), "bytes": len(raw),
                                     "sha256": digest(raw), "complete": False})
    receipt = receipt_for(intent, records, False)
    receipt.update(supervisorError=type(error).__name__, invalidCompletionRecords=invalid,
                   rawWithoutCompletedRecord=uncertain_bodies)
    return receipt


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    mode = cli.add_mutually_exclusive_group(required=True)
    mode.add_argument("--capture", action="store_true")
    mode.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    cli.add_argument("--prereg-sha256", required=True)
    args = cli.parse_args()
    require(args.prereg_sha256 == PREREG_SHA and digest(bounded_read(PREREG, 65_536)) == PREREG_SHA, "PREREG_HASH")
    source_files, specs, existing = load_sources()
    prereg = {"path": str(PREREG), "sha256": PREREG_SHA}
    if args.worker:
        intent = json.loads(bounded_read(ROOT / "intent.json", METADATA_LIMIT))
        require(intent["identity"] == IDENTITY and intent["supervisorPid"] == os.getppid()
                and intent["sourceFiles"] == source_files and intent["requests"] == specs
                and intent["reusedSources"] == existing and intent["preregistration"] == prereg, "SUPERVISOR_REQUIRED")
        writer = Writer(ROOT, specs, worker=True)
        files = run_requests(specs, writer)
        require(load_sources()[0] == source_files, "SOURCE_DRIFT_AFTER_REQUESTS")
        print(json.dumps(receipt_for(intent, files, True), ensure_ascii=True, separators=(",", ":")))
        return 0
    writer = Writer(ROOT, specs)
    intent = {"identity": IDENTITY, "supervisorPid": os.getpid(), "sourceFiles": source_files,
              "preregistration": prereg, "requests": specs, "reusedSources": existing, "startedAtUtc": now(),
              "concurrency": CONCURRENCY, "timeoutSeconds": TIMEOUT, "supervisorSeconds": DEADLINE,
              "requestBudget": REQUEST_COUNT, "bodyLimit": BODY_LIMIT, "metadataLimit": METADATA_LIMIT,
              "redirectsAllowed": False, "retriesAllowed": False, "pdfParsingAllowed": False,
              "continueOtherFixedSourcesAfterIndividualFailure": True,
              "budget": {"reservedBytes": TOTAL_LIMIT, "previousConservativeRemainingBytes": PREVIOUS_REMAINING,
                         "remainingConservativeBytes": REMAINING, "refundOnFailure": False}}
    writer.save("intent.json", intent)
    try:
        result = subprocess.run([sys.executable, "-B", str(Path(__file__).resolve()), "--worker",
                                 "--prereg-sha256", PREREG_SHA], capture_output=True, text=True,
                                timeout=DEADLINE, check=False, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        require(result.returncode == 0 and len(result.stdout.encode("utf-8")) <= 786_432, "WORKER_RESULT")
        receipt = json.loads(result.stdout)
        require(receipt["sourceFiles"] == source_files and receipt["preregistration"] == prereg
                and receipt["completedRecords"] == REQUEST_COUNT, "WORKER_RECEIPT_IDENTITY")
        require(load_sources()[0] == source_files, "SOURCE_DRIFT_AFTER_WORKER")
        for spec in specs:
            saved = json.loads(bounded_read(ROOT / f"{spec['ordinal']:03d}.record.json", 16_384))
            item = next(x for x in receipt["files"] if x["ordinal"] == spec["ordinal"])
            require(saved == item and all(item[k] == v for k, v in spec.items()), "SAVED_RECORD_MISMATCH")
            if item.get("body"):
                raw = bounded_read(ROOT / spec["bodyName"], BODY_LIMIT)
                require(len(raw) == item["body"]["bytes"] and digest(raw) == item["body"]["sha256"], "SAVED_BODY_MISMATCH")
    except Exception as error:
        receipt = recover_interrupted(intent, specs, ROOT, error)
    writer.save("receipt.json", receipt)
    print(json.dumps({k: receipt[k] for k in ("identity", "status", "accepted", "acceptedSourceCount", "requestCount", "completedRecords")}))
    return 0 if receipt["workerCompletionConfirmed"] else 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except H.ContractError as error:
        print(json.dumps({"identity": IDENTITY, "status": "STOP_PREFLIGHT", "error": str(error)}))
        raise SystemExit(1)
