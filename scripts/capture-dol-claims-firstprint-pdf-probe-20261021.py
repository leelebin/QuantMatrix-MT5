"""Four frozen literal DOL PDF GETs, source bytes only; no PDF execution/parsing."""
import argparse
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import urllib.error
import urllib.request
from urllib.parse import urljoin, urlsplit


PROJECT = Path(__file__).resolve().parents[1]
IDENTITY = "DOL_FIRSTPRINT_PDF_SCHEMA_PROBE_20261021_V1"
PREREG = PROJECT / "reports" / "dol-claims-firstprint-pdf-probe-20261021-prereg.md"
PREREG_SHA = "5b27bddefd7aa6b6aafe8d604e7e65c9617eaf495ed6c403850848f27ed221a8"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\dol-claims-firstprint-pdf-probe-20261021")
TEST_PATH = PROJECT / "tests" / "test_capture_dol_claims_firstprint_pdf_probe_20261021.py"
HELPER_PATH = PROJECT / "scripts" / "capture-dol-claims-annual-inventory-20261021.py"
HELPER_SHA = "d0175bb843281c0fa14e7583f524c991bbf741485ba1a7f380d3670aeec1e965"
HELPER_TEST = PROJECT / "tests" / "test_capture_dol_claims_annual_inventory_20261021.py"
HELPER_TEST_SHA = "be758fdd51cc073e56a9129e715ec88f7bab672eaa31dd26a66b892859b7bf62"
ANNUAL_ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\dol-claims-annual-inventory-20261021")
ANNUAL_RECEIPT_SHA = "71b675531a8582ca20cfcca8ef754cd40abd601f4fc9f69ed6118a147da98632"
TARGETS = (
    "https://oui.doleta.gov/press/2018/010418.pdf",
    "https://oui.doleta.gov/press/2019/010318.pdf",
    "https://oui.doleta.gov/press/2025/112025.pdf",
    "https://oui.doleta.gov/press/2025/123125.pdf",
)
BODY_LIMIT = 1_048_576
METADATA_LIMIT = 1_048_576
RECEIPT_LIMIT = 131_072
TOTAL_LIMIT = 5_242_880
TIMEOUT_SECONDS = 20
SUPERVISOR_SECONDS = 120
PREVIOUS_REMAINING = 1_582_142_306
REMAINING = PREVIOUS_REMAINING - TOTAL_LIMIT


def bootstrap_helper():
    info = HELPER_PATH.lstat()
    if (not stat.S_ISREG(info.st_mode) or HELPER_PATH.is_symlink()
            or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or not 0 < info.st_size <= BODY_LIMIT):
        raise ValueError("HELPER_FILE_BOUNDARY")
    with HELPER_PATH.open("rb") as handle:
        data = handle.read(BODY_LIMIT + 1)
    if hashlib.sha256(data).hexdigest() != HELPER_SHA:
        raise ValueError("HELPER_SOURCE_DRIFT")
    spec = importlib.util.spec_from_file_location("frozen_dol_annual_http_helpers", HELPER_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


H = bootstrap_helper()  # Inert, frozen pure helpers; never invokes their CLI.
require = H.require
ContractError = H.ContractError
bounded_read = H.bounded_read
directory_chain = H.directory_chain
digest = H.digest


def now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def request_specs():
    result = []
    for ordinal, url in enumerate(TARGETS, 1):
        parts = urlsplit(url)
        require(parts.scheme == "https" and parts.netloc == "oui.doleta.gov"
                and not parts.query and not parts.fragment, "FROZEN_URL_SCOPE")
        _, branch, year, filename = parts.path.split("/")
        require(branch == "press" and year in ("2018", "2019", "2025")
                and filename.endswith(".pdf"), "FROZEN_URL_PATH")
        # Preserve 2019/010318.pdf exactly: it is a literal anomaly, not a typo
        # this downloader is allowed to repair or interpret as a release date.
        result.append({"ordinal": ordinal, "url": url, "method": "GET", "sourceYear": int(year),
                       "bodyName": f"{ordinal:02}-press-{year}-{filename}",
                       "filenameSuffixMatchesDirectoryYear": filename[-6:-4] == year[-2:],
                       "releaseHeaderVerified": False})
    return result


BODY_NAMES = {item["bodyName"] for item in request_specs()}
NAMES = BODY_NAMES | {"intent.json", "receipt.json"}


def sources():
    paths = {"captureScript": Path(__file__), "syntheticTests": TEST_PATH,
             "parentAnnualCollector": HELPER_PATH, "parentAnnualTests": HELPER_TEST,
             "parentAnnualReceipt": ANNUAL_ROOT / "receipt.json"}
    receipt_bytes = bounded_read(paths["parentAnnualReceipt"], METADATA_LIMIT)
    require(digest(receipt_bytes) == ANNUAL_RECEIPT_SHA, "ANNUAL_RECEIPT_HASH_MISMATCH")
    receipt = json.loads(receipt_bytes)
    require(receipt.get("identity") == H.IDENTITY and receipt.get("accepted") is True
            and receipt.get("status") == "PASS_EIGHT_ANNUAL_LITERAL_LINK_SOURCES_ONLY"
            and receipt.get("requestCount") == 8 and receipt.get("pdfRequests") == 0, "ANNUAL_RECEIPT_NOT_ACCEPTED")
    require(receipt.get("sourceFiles", {}).get("captureScript", {}).get("sha256") == HELPER_SHA
            and receipt.get("sourceFiles", {}).get("syntheticTests", {}).get("sha256") == HELPER_TEST_SHA,
            "ANNUAL_COLLECTOR_IDENTITY_MISMATCH")
    require([item["year"] for item in receipt["years"]] == list(range(2018, 2026)), "ANNUAL_YEAR_ORDER_MISMATCH")
    for year in (2018, 2019, 2025):
        annual = next(item for item in receipt["years"] if item["year"] == year)
        raw_path = ANNUAL_ROOT / f"{year}.response.raw"
        inspection_path = ANNUAL_ROOT / f"{year}.inspection.json"
        require(annual.get("accepted") is True and annual.get("captureComplete") is True
                and annual.get("body", {}).get("path") == str(raw_path)
                and annual["body"].get("complete") is True
                and annual.get("inspection", {}).get("path") == str(inspection_path), "ANNUAL_YEAR_EVIDENCE_MISMATCH")
        raw, inspection_bytes = bounded_read(raw_path, BODY_LIMIT), bounded_read(inspection_path, H.INSPECTION_LIMIT)
        require(digest(raw) == annual["body"]["sha256"] and len(raw) == annual["body"]["bytes"]
                and digest(inspection_bytes) == annual["inspection"]["sha256"], "ANNUAL_BODY_OR_INSPECTION_DRIFT")
        inspection = json.loads(inspection_bytes)
        require(inspection.get("requestedYear") == year and inspection.get("rawSha256") == digest(raw)
                and inspection.get("parserSha256") == H.PINS["parser"], "ANNUAL_LITERAL_INSPECTION_IDENTITY")
        literals = [item.get("literal") for item in inspection["literalTargetsInSourceOrder"]]
        for url in TARGETS:
            if f"/press/{year}/" in url:
                require(any(isinstance(literal, str) and urljoin(H.URL, literal.strip()) == url for literal in literals),
                        "FROZEN_PDF_NOT_IN_LITERAL_ANNUAL_SOURCE")
        paths[f"annual{year}Raw"] = raw_path
        paths[f"annual{year}Inspection"] = inspection_path
    result = {key: {"path": str(path), "sha256": digest(bounded_read(path, BODY_LIMIT))} for key, path in paths.items()}
    require(result["parentAnnualCollector"]["sha256"] == HELPER_SHA
            and result["parentAnnualTests"]["sha256"] == HELPER_TEST_SHA, "ANNUAL_HELPER_SOURCE_DRIFT")
    return result


def verify_prereg(expected):
    require(expected == PREREG_SHA, "PREREG_ARGUMENT")
    require(digest(bounded_read(PREREG, 65_536)) == expected, "PREREG_SOURCE_DRIFT")
    return {"path": str(PREREG), "sha256": expected}


class Writer:
    def __init__(self, root, worker=False):
        directory_chain(root.parent)
        if worker:
            directory_chain(root)
            require({path.name for path in root.iterdir()} == {"intent.json"}, "WORKER_ROOT_NOT_PRISTINE")
        else:
            root.mkdir(exist_ok=False)
        self.root = root
        self.usage()

    def usage(self):
        directory_chain(self.root)
        body = metadata = 0
        for path in self.root.iterdir():
            require(path.name in NAMES, "OUTPUT_NAME")
            info = path.lstat()
            require(stat.S_ISREG(info.st_mode) and not path.is_symlink()
                    and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT, "OUTPUT_FILE_BOUNDARY")
            if path.name in BODY_NAMES:
                require(info.st_size <= BODY_LIMIT, "OUTPUT_BODY_CAP")
                body += info.st_size
            else:
                metadata += info.st_size
        require(body <= BODY_LIMIT * 4 and metadata <= METADATA_LIMIT
                and body + metadata <= TOTAL_LIMIT, "OUTPUT_TOTAL_CAP")
        return body, metadata

    def save_json(self, name, value):
        require(name in ("intent.json", "receipt.json"), "OUTPUT_NAME")
        _, used = self.usage()
        data = json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode("utf-8")
        require(used + len(data) <= METADATA_LIMIT and len(data) <= RECEIPT_LIMIT, "OUTPUT_METADATA_CAP")
        with (self.root / name).open("xb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        return {"path": str(self.root / name), "sha256": digest(data), "bytes": len(data)}


def make_intent(prereg, source_files):
    return {"identity": IDENTITY, "supervisorPid": os.getpid(), "sourceFiles": source_files,
            "preregistration": prereg, "startedAtUtc": now(), "requests": request_specs(),
            "bodyLimitPerResponse": BODY_LIMIT, "metadataLimit": METADATA_LIMIT,
            "requestBudget": 4, "timeoutSecondsPerRequest": TIMEOUT_SECONDS,
            "supervisorDeadlineSeconds": SUPERVISOR_SECONDS, "redirectsAllowed": False,
            "retriesAllowed": False, "pdfActionsAllowed": False, "pdfParsingAllowed": False,
            "automaticLinkFollowingAllowed": False,
            "budget": {"reservedBytes": TOTAL_LIMIT, "previousConservativeRemainingBytes": PREVIOUS_REMAINING,
                       "remainingConservativeBytes": REMAINING, "refundOnFailure": False}}


def base_receipt(intent):
    return {"identity": IDENTITY, "accepted": False, "status": "STOP_PDF_SOURCE_PROBE",
            "sourceFiles": intent["sourceFiles"], "preregistration": intent["preregistration"],
            "budget": intent["budget"], "requestCount": 0, "requestCountUpperBound": 4,
            "workerCompletionConfirmed": True,
            "files": [{**spec, "accepted": False, "status": "NOT_ATTEMPTED", "requestAttempted": False,
                       "captureComplete": False, "body": None} for spec in request_specs()],
            "pdfBodiesParsed": 0, "pdfActionsExecuted": 0, "firstPrintValuesRead": False,
            "marketDataRead": False, "pnlComputed": False, "historicalArrivalCertified": False,
            "firstPrintVintageCertified": False}


def capture_batch(intent, writer, opener, source_reader=sources):
    require(intent.get("requests") == request_specs(), "INTENT_REQUEST_SPEC_MISMATCH")
    receipt = base_receipt(intent)
    for item in receipt["files"]:
        path = writer.root / item["bodyName"]
        item.update(status="STOP_PDF_SOURCE", startedAtUtc=now())
        try:
            require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_BEFORE_REQUEST")
            writer.usage()
            request = urllib.request.Request(item["url"], method="GET", headers={
                "Accept": "application/pdf", "Accept-Encoding": "identity",
                "User-Agent": "QuantMatrix-source-diagnostic-readonly/1.0"})
            with path.open("xb") as sink:
                item["requestAttempted"] = True
                receipt["requestCount"] += 1
                try:
                    response = opener.open(request, timeout=TIMEOUT_SECONDS)
                except urllib.error.HTTPError as error:
                    response = error
                with response:
                    item.update(httpStatus=response.status, responseUrl=response.geturl())
                    mime, encoding = response.headers.get("Content-Type", ""), response.headers.get("Content-Encoding", "identity")
                    length, location = response.headers.get("Content-Length"), response.headers.get("Location")
                    item.update(location=location[:2048] if location is not None else None,
                                locationTruncated=location is not None and len(location) > 2048)
                    require(len(mime) <= 1024 and len(encoding) <= 128 and (length is None or len(length) <= 32), "HEADER_SIZE")
                    declared = int(length) if length is not None and length.isascii() and length.isdigit() else None
                    item.update(contentType=mime, contentEncoding=encoding, declaredContentLength=length)
                    transfer = H.copy_body(response, sink, declared)
                    item.update(transfer=transfer, captureComplete=transfer["complete"])
                    require(length is None or declared is not None, "CONTENT_LENGTH_INVALID")
                    require(not item["locationTruncated"], "LOCATION_HEADER_SIZE")
                    require(response.status == 200 and response.geturl() == item["url"], "HTTP_STATUS_OR_REDIRECT")
                    require(encoding.lower() in ("", "identity"), "CONTENT_ENCODING_UNSUPPORTED")
                    require(mime.lower().split(";")[0].strip() == "application/pdf", "CONTENT_TYPE_NOT_PDF")
                    require(transfer["complete"] and transfer["bytes"] >= 5, "INCOMPLETE_OR_OVERSIZED_PDF")
                sink.flush()
                os.fsync(sink.fileno())
            raw = bounded_read(path, BODY_LIMIT)
            require(raw.startswith(b"%PDF-"), "PDF_MAGIC_HEADER_MISSING")
            require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_DURING_REQUEST")
            item.update(accepted=True, status="PASS_COMPLETE_LITERAL_PDF_BYTES_ONLY", pdfMagicHeader=True)
        except Exception as error:
            item["error"] = str(error) if type(error) is ContractError else "SOURCE_TRANSPORT_EXCEPTION"
            item["errorType"] = type(error).__name__
        finally:
            if path.exists():
                raw = bounded_read(path, BODY_LIMIT)
                item["body"] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw),
                                "complete": item["captureComplete"]}
            item["finishedAtUtc"] = now()
        if not item["accepted"]:
            receipt["stoppedAtOrdinal"] = item["ordinal"]
            break
    if all(item["accepted"] for item in receipt["files"]):
        receipt.update(accepted=True, status="PASS_FOUR_LITERAL_PDF_SOURCES_ONLY")
    receipt["finishedAtUtc"] = now()
    return receipt


def interrupted_receipt(intent, writer, status):
    receipt = base_receipt(intent)
    receipt.update(status=status, requestCount=None, workerCompletionConfirmed=False)
    for item in receipt["files"]:
        item.update(status="UNKNOWN_AFTER_WORKER_INTERRUPTION", requestAttempted=None)
        path = writer.root / item["bodyName"]
        if path.exists():
            raw = bounded_read(path, BODY_LIMIT)
            item["body"] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw), "complete": False}
    return receipt


def supervise(intent, writer, runner=subprocess.run):
    command = [sys.executable, "-B", str(Path(__file__).resolve()), "--worker", "--prereg-sha256", PREREG_SHA]
    try:
        completed = runner(command, capture_output=True, text=True, timeout=SUPERVISOR_SECONDS,
                           check=False, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        require(completed.returncode == 0 and len(completed.stdout.encode("utf-8")) <= RECEIPT_LIMIT, "WORKER_RESULT")
        receipt = json.loads(completed.stdout)
        require(receipt["identity"] == IDENTITY and receipt["sourceFiles"] == intent["sourceFiles"]
                and receipt["preregistration"] == intent["preregistration"], "WORKER_IDENTITY")
        require(sources() == intent["sourceFiles"], "SOURCE_DRIFT_AFTER_REQUEST")
        require(len(receipt["files"]) == 4, "WORKER_FILE_COUNT")
        for item, spec in zip(receipt["files"], request_specs()):
            require(all(item.get(key) == value for key, value in spec.items()), "WORKER_REQUEST_SPEC")
            path = writer.root / item["bodyName"]
            if path.exists():
                raw = bounded_read(path, BODY_LIMIT)
                require(item.get("body", {}).get("sha256") == digest(raw)
                        and item["body"]["bytes"] == len(raw), "WORKER_RAW_HASH_MISMATCH")
    except subprocess.TimeoutExpired:
        receipt = interrupted_receipt(intent, writer, "STOP_WORKER_TIMEOUT")
    except Exception:
        receipt = interrupted_receipt(intent, writer, "STOP_WORKER_RESULT_INVALID")
    receipt["finishedAtUtc"] = now()
    writer.save_json("receipt.json", receipt)
    return receipt


def validate_worker_intent(intent, prereg):
    require(intent.get("identity") == IDENTITY and intent.get("supervisorPid") == os.getppid()
            and intent.get("sourceFiles") == sources() and intent.get("preregistration") == prereg
            and intent.get("requests") == request_specs() and intent.get("requestBudget") == 4
            and intent.get("bodyLimitPerResponse") == BODY_LIMIT and intent.get("metadataLimit") == METADATA_LIMIT
            and intent.get("timeoutSecondsPerRequest") == TIMEOUT_SECONDS
            and intent.get("supervisorDeadlineSeconds") == SUPERVISOR_SECONDS
            and all(intent.get(key) is False for key in ("redirectsAllowed", "retriesAllowed", "pdfActionsAllowed",
                                                        "pdfParsingAllowed", "automaticLinkFollowingAllowed"))
            and intent.get("budget", {}).get("reservedBytes") == TOTAL_LIMIT, "SUPERVISOR_REQUIRED")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    mode = cli.add_mutually_exclusive_group(required=True)
    mode.add_argument("--capture", action="store_true")
    mode.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    cli.add_argument("--prereg-sha256", required=True)
    args = cli.parse_args()
    try:
        prereg = verify_prereg(args.prereg_sha256)
        if args.worker:
            intent = json.loads(bounded_read(ROOT / "intent.json", METADATA_LIMIT))
            validate_worker_intent(intent, prereg)
            receipt = capture_batch(intent, Writer(ROOT, worker=True), H.make_opener())
            print(json.dumps(receipt, separators=(",", ":")))
            return 0
        source_files = sources()
        writer = Writer(ROOT)
        intent = make_intent(prereg, source_files)
        writer.save_json("intent.json", intent)
        receipt = supervise(intent, writer)
        print(json.dumps({"identity": IDENTITY, "status": receipt["status"], "accepted": receipt["accepted"],
                          "requestCount": receipt["requestCount"], "stoppedAtOrdinal": receipt.get("stoppedAtOrdinal"),
                          "root": str(ROOT), "pdfBodiesParsed": 0}))
        return 0 if receipt["accepted"] else 1
    except Exception as error:
        print(json.dumps({"identity": IDENTITY, "status": "STOP_PREFLIGHT",
                          "error": str(error) if type(error) is ContractError else "PREFLIGHT_EXCEPTION"}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
