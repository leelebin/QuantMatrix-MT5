"""One frozen January2018 RRP source GET; JSON syntax only, no record selection."""
import argparse
from datetime import datetime, timezone
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import urllib.error
import urllib.request

PROJECT = Path(__file__).resolve().parents[1]
IDENTITY = "NYFED_RRP_JANUARY2018_SHAPE_PROBE_20261022_V1"
URL = "https://markets.newyorkfed.org/api/rp/results/search.json?startDate=2018-01-02&endDate=2018-01-31&operationTypes=Reverse%20Repo"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\nyfed-rrp-january2018-20261022")
PREREG = PROJECT / "reports/nyfed-rrp-january2018-20261022-prereg.md"
PREREG_SHA = "f5ce52ddfca74e91782e2137dc4d813c840ff4c343cf05f50cad724e286680e3"
DISCOVERY = PROJECT / "reports/nyfed-rrp-api-schema-audit-20261022.md"
DISCOVERY_SHA = "b9162ac76568c949ece74861adac569513a79591fbe45ce209773bad9eb6b7f8"
TEST = PROJECT / "tests/test_capture_nyfed_rrp_january2018_20261022.py"
SCHEMA_ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\nyfed-api-schema-20261022")
SCHEMA_RAW = SCHEMA_ROOT / "markets-api.response.raw"
SCHEMA_RAW_SHA = "5dbb331d86b91bfc115be9b5fe9c46735833a4f7280d33e4327e8acf7ad30d2b"
SCHEMA_RECEIPT_SHA = "8422c8d207c009f1a73cc868d5e0f06c17e23630f36791c60e313cf5e14a46e8"
SCHEMA_INTENT_SHA = "68dadc1e746225067486ab0e184781df845aa0fda1bc7e790336fabb09962d81"
BODY_LIMIT = 2_097_152
METADATA_LIMIT = 65_536
RECEIPT_LIMIT = 32_768
TOTAL_LIMIT = BODY_LIMIT + METADATA_LIMIT
TIMEOUT_SECONDS = 20
SUPERVISOR_SECONDS = 60
PREVIOUS_REMAINING = 1_145_869_154
REMAINING = PREVIOUS_REMAINING - TOTAL_LIMIT
BODY_NAME = "january2018.response.raw"
NAMES = {BODY_NAME, "intent.json", "receipt.json"}


class ContractError(ValueError):
    pass


def require(condition, code):
    if not condition:
        raise ContractError(code)


def now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def directory_chain(path):
    require(path.is_absolute(), "ABSOLUTE_DIRECTORY_REQUIRED")
    for directory in (path, *path.parents):
        info = directory.lstat()
        require(stat.S_ISDIR(info.st_mode) and not directory.is_symlink()
                and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                "DIRECTORY_BOUNDARY")


def bounded_read(path, cap):
    directory_chain(path.parent)
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and not path.is_symlink()
            and not getattr(before, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            and 0 <= before.st_size <= cap, "FILE_BOUNDARY")
    with path.open("rb") as handle:
        opened = os.fstat(handle.fileno())
        require((opened.st_ino, opened.st_dev) == (before.st_ino, before.st_dev), "FILE_IDENTITY_CHANGED")
        raw = handle.read(cap + 1)
        after = os.fstat(handle.fileno())
    final = path.lstat()
    require(len(raw) == before.st_size == after.st_size == final.st_size <= cap
            and before.st_mtime_ns == after.st_mtime_ns == final.st_mtime_ns
            and before.st_ino == after.st_ino == final.st_ino
            and not getattr(final, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
            "FILE_CHANGED_DURING_READ")
    return raw


def sources():
    paths = {"captureScript": Path(__file__).resolve(), "syntheticTests": TEST,
             "discoveryReport": DISCOVERY, "preregistration": PREREG,
             "schemaRaw": SCHEMA_RAW, "schemaReceipt": SCHEMA_ROOT / "receipt.json",
             "schemaIntent": SCHEMA_ROOT / "intent.json"}
    result = {k: {"path": str(p), "sha256": digest(bounded_read(p, BODY_LIMIT))} for k, p in paths.items()}
    require(result["discoveryReport"]["sha256"] == DISCOVERY_SHA
            and result["preregistration"]["sha256"] == PREREG_SHA, "FROZEN_SOURCE_DRIFT")
    require(result["schemaRaw"]["sha256"] == SCHEMA_RAW_SHA
            and result["schemaReceipt"]["sha256"] == SCHEMA_RECEIPT_SHA
            and result["schemaIntent"]["sha256"] == SCHEMA_INTENT_SHA, "SCHEMA_CAPTURE_SOURCE_DRIFT")
    receipt = json.loads(bounded_read(paths["schemaReceipt"], METADATA_LIMIT))
    intent = json.loads(bounded_read(paths["schemaIntent"], METADATA_LIMIT))
    require(receipt.get("identity") == "NYFED_MARKETS_API_SCHEMA_CAPTURE_20261022_V1"
            and receipt.get("status") == "PASS_COMPLETE_API_SCHEMA_BYTES_ONLY"
            and receipt.get("accepted") is True and receipt.get("requestCount") == 1
            and receipt.get("body", {}).get("sha256") == SCHEMA_RAW_SHA
            and receipt["body"].get("path") == str(SCHEMA_RAW) and receipt["body"].get("complete") is True
            and receipt.get("sourceFiles") == intent.get("sourceFiles"), "SCHEMA_CAPTURE_CONTRACT")
    for key, value in receipt["sourceFiles"].items():
        raw = bounded_read(Path(value["path"]), BODY_LIMIT)
        require(digest(raw) == value["sha256"], "SCHEMA_CAPTURE_PARENT_DRIFT")
        result[f"schemaParent:{key}"] = dict(value)
    return result


def verify_prereg(expected):
    require(expected == PREREG_SHA and digest(bounded_read(PREREG, METADATA_LIMIT)) == expected, "PREREG_HASH")
    return {"path": str(PREREG), "sha256": expected}


def make_intent(prereg, source_files):
    return {"identity": IDENTITY, "supervisorPid": os.getpid(), "sourceFiles": source_files,
            "preregistration": prereg, "startedAtUtc": now(), "url": URL, "method": "GET", "requestBudget": 1,
            "bodyLimit": BODY_LIMIT, "metadataLimit": METADATA_LIMIT,
            "timeoutSeconds": TIMEOUT_SECONDS, "supervisorDeadlineSeconds": SUPERVISOR_SECONDS,
            "redirectsAllowed": False, "retriesAllowed": False, "linkedSourcesAllowed": False,
            "yamlObjectConstructionAllowed": False, "operationResultRequestBudget": 1,
            "sourceRecordSelectionAllowed": False, "unitsScalingAllowed": False,
            "automaticPaginationAllowed": False, "yearExpansionAllowed": False,
            "parentSchemaEvidence": {"path": str(SCHEMA_RAW), "sha256": SCHEMA_RAW_SHA,
                "receiptSha256": SCHEMA_RECEIPT_SHA, "intentSha256": SCHEMA_INTENT_SHA},
            "budget": {"reservedBytes": TOTAL_LIMIT, "previousConservativeRemainingBytes": PREVIOUS_REMAINING,
                       "remainingConservativeBytes": REMAINING, "refundOnFailure": False}}


class Writer:
    def __init__(self, root, worker=False):
        directory_chain(root.parent)
        self.root = root
        if worker:
            directory_chain(root)
            require({x.name for x in root.iterdir()} == {"intent.json"}, "WORKER_ROOT_NOT_PRISTINE")
        else:
            root.mkdir(exist_ok=False)
        self.usage()

    def usage(self):
        directory_chain(self.root)
        body = metadata = 0
        for path in self.root.iterdir():
            info = path.lstat()
            require(path.name in NAMES and stat.S_ISREG(info.st_mode) and not path.is_symlink()
                    and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                    "OUTPUT_BOUNDARY")
            if path.name == BODY_NAME:
                body += info.st_size
            else:
                metadata += info.st_size
        require(body <= BODY_LIMIT and metadata <= METADATA_LIMIT and body + metadata <= TOTAL_LIMIT, "OUTPUT_CAP")
        return body, metadata

    def save_json(self, name, value):
        require(name in {"intent.json", "receipt.json"}, "METADATA_NAME")
        raw = json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode("utf-8")
        _, used = self.usage()
        require(len(raw) <= RECEIPT_LIMIT and used + len(raw) <= METADATA_LIMIT, "METADATA_CAP")
        with (self.root / name).open("xb") as handle:
            handle.write(raw)
            handle.flush()
            os.fsync(handle.fileno())
        return {"path": str(self.root / name), "bytes": len(raw), "sha256": digest(raw)}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def make_opener():
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def copy_body(response, sink, declared=None):
    """Own 2MiB bound; never mutates/imports an old collector's body limit."""
    count, overflow, incomplete = 0, False, False
    while count < BODY_LIMIT:
        size = min(65_536, BODY_LIMIT - count)
        try:
            chunk = response.read(size)
        except http.client.IncompleteRead as error:
            require(type(error.partial) is bytes, "RESPONSE_CHUNK_TYPE")
            chunk = error.partial[:size]
            sink.write(chunk)
            count += len(chunk)
            incomplete = True
            break
        require(type(chunk) is bytes and len(chunk) <= size, "RESPONSE_CHUNK_CONTRACT")
        if not chunk:
            break
        sink.write(chunk)
        count += len(chunk)
    if count == BODY_LIMIT and not incomplete:
        extra = response.read(1)
        require(type(extra) is bytes and len(extra) <= 1, "RESPONSE_PROBE_CONTRACT")
        overflow = bool(extra)
    if declared is not None:
        overflow = overflow or declared > BODY_LIMIT
        incomplete = incomplete or (not overflow and count != declared)
    return {"bytes": count, "overflow": overflow, "incomplete": incomplete,
            "complete": not overflow and not incomplete}


def json_byte_check(raw, mime):
    require(type(raw) is bytes and 0 < len(raw) <= BODY_LIMIT, "JSON_BODY_EMPTY_OR_SIZE")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as error:
        raise ContractError("JSON_NOT_STRICT_UTF8") from error
    stripped = text.lstrip("\ufeff \t\r\n")
    require(stripped and "\x00" not in text, "JSON_EMPTY_OR_NUL")
    require(mime.lower().split(";")[0].strip() not in ("text/html", "application/xhtml+xml")
            and not stripped.startswith("<"), "HTML_IS_NOT_JSON_SOURCE")
    def no_nonstandard_constant(value):
        raise ContractError("JSON_NONSTANDARD_NUMBER")
    try:
        document = json.loads(text, parse_constant=no_nonstandard_constant)
    except json.JSONDecodeError as error:
        raise ContractError("JSON_SYNTAX_INVALID") from error
    require(type(document) in (dict, list), "JSON_ROOT_MUST_BE_OBJECT_OR_ARRAY")
    # Syntax only. No root key, record, number, date, unit or link is interpreted.
    return {"strictUtf8": True, "jsonSyntaxValid": True,
            "jsonRootType": "object" if type(document) is dict else "array",
            "sourceRecordsInterpreted": False, "historicalDateTypeCoverageCertified": False,
            "historicalFirstAvailabilityCertified": False, "yamlObjectConstructed": False}


def base_receipt(intent):
    return {"identity": IDENTITY, "status": "STOP_JSON_SOURCE", "accepted": False,
            "sourceFiles": intent["sourceFiles"], "preregistration": intent["preregistration"],
            "budget": intent["budget"], "parentSchemaEvidence": intent["parentSchemaEvidence"],
            "url": URL, "method": "GET", "requestCount": 0, "requestCountUpperBound": 1,
            "workerCompletionConfirmed": True, "captureComplete": False, "body": None,
            "yamlObjectConstructed": False, "linkedSourceRequests": 0, "operationResultRequests": 0,
            "marketPriceDataRead": False, "qComputed": False, "pnlComputed": False, "mt5OrAccountAccess": False}


def capture_once(intent, writer, opener, source_reader=sources):
    receipt = base_receipt(intent)
    path = writer.root / BODY_NAME
    receipt["startedAtUtc"] = now()
    try:
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_BEFORE_REQUEST")
        request = urllib.request.Request(URL, method="GET", headers={"Accept": "application/json",
            "Accept-Encoding": "identity", "User-Agent": "QuantMatrix-source-diagnostic-readonly/1.0"})
        with path.open("xb") as sink:
            receipt["requestCount"] = 1
            receipt["operationResultRequests"] = 1
            try:
                response = opener.open(request, timeout=TIMEOUT_SECONDS)
            except urllib.error.HTTPError as error:
                response = error
            with response:
                mime, encoding = response.headers.get("Content-Type", ""), response.headers.get("Content-Encoding", "identity")
                length, location = response.headers.get("Content-Length"), response.headers.get("Location")
                receipt.update(httpStatus=response.status, responseUrl=response.geturl(),
                    location=location[:2048] if location is not None else None,
                    locationTruncated=location is not None and len(location) > 2048)
                require(len(mime) <= 1024 and len(encoding) <= 128 and (length is None or len(length) <= 32), "HEADER_SIZE")
                receipt.update(contentType=mime, contentEncoding=encoding, declaredContentLength=length)
                declared = int(length) if length is not None and length.isascii() and length.isdigit() else None
                transfer = copy_body(response, sink, declared)
                receipt.update(transfer=transfer, captureComplete=transfer["complete"])
                require(length is None or declared is not None, "CONTENT_LENGTH_INVALID")
                require(not receipt["locationTruncated"], "LOCATION_HEADER_SIZE")
                require(response.status == 200 and response.geturl() == URL, "HTTP_STATUS_OR_REDIRECT")
                require(encoding.lower() in ("", "identity"), "CONTENT_ENCODING_UNSUPPORTED")
                require(transfer["complete"], "INCOMPLETE_OR_OVERSIZED_JSON_SOURCE")
            sink.flush()
            os.fsync(sink.fileno())
        receipt.update(json_byte_check(bounded_read(path, BODY_LIMIT), mime))
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_DURING_REQUEST")
        receipt.update(accepted=True, status="PASS_COMPLETE_HISTORICAL_JSON_BYTES_ONLY")
    except Exception as error:
        receipt.update(error=str(error) if type(error) is ContractError else "SOURCE_TRANSPORT_EXCEPTION",
                       errorType=type(error).__name__)
    finally:
        if path.exists():
            raw = bounded_read(path, BODY_LIMIT)
            receipt["body"] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw),
                               "complete": receipt["captureComplete"]}
        receipt["finishedAtUtc"] = now()
    return receipt


def interrupted_receipt(intent, writer, status):
    receipt = base_receipt(intent)
    receipt.update(status=status, requestCount=None, workerCompletionConfirmed=False)
    receipt["operationResultRequests"] = None
    path = writer.root / BODY_NAME
    if path.exists():
        raw = bounded_read(path, BODY_LIMIT)
        receipt["body"] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw), "complete": False}
    receipt["finishedAtUtc"] = now()
    return receipt


def supervise(intent, writer, runner=subprocess.run, source_reader=sources):
    command = [sys.executable, "-B", str(Path(__file__).resolve()), "--worker", "--prereg-sha256", PREREG_SHA]
    try:
        result = runner(command, capture_output=True, text=True, timeout=SUPERVISOR_SECONDS,
                        check=False, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        require(result.returncode == 0 and len(result.stdout.encode("utf-8")) <= RECEIPT_LIMIT, "WORKER_RESULT")
        receipt = json.loads(result.stdout)
        require(receipt["identity"] == IDENTITY and receipt["sourceFiles"] == intent["sourceFiles"]
                and receipt["preregistration"] == intent["preregistration"] and receipt["url"] == URL
                and receipt["method"] == "GET" and receipt["budget"] == intent["budget"]
                and type(receipt["accepted"]) is bool and type(receipt["requestCount"]) is int
                and receipt["requestCount"] in (0, 1) and receipt["workerCompletionConfirmed"] is True
                and receipt["operationResultRequests"] == receipt["requestCount"] and receipt["linkedSourceRequests"] == 0
                and receipt["yamlObjectConstructed"] is False and receipt["marketPriceDataRead"] is False
                and receipt["qComputed"] is False and receipt["pnlComputed"] is False
                and receipt["mt5OrAccountAccess"] is False, "WORKER_IDENTITY")
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_AFTER_REQUEST")
        path = writer.root / BODY_NAME
        if path.exists():
            raw = bounded_read(path, BODY_LIMIT)
            require(receipt.get("body", {}).get("sha256") == digest(raw)
                    and receipt["body"]["bytes"] == len(raw) and receipt["body"]["path"] == str(path), "WORKER_RAW_HASH")
        else:
            require(receipt.get("body") is None and receipt["accepted"] is False, "WORKER_MISSING_RAW")
        if receipt["accepted"]:
            require(receipt["requestCount"] == 1 and receipt["captureComplete"] is True
                    and receipt["body"]["complete"] is True and receipt["httpStatus"] == 200
                    and receipt["responseUrl"] == URL, "ACCEPTED_RECEIPT_CONTRACT")
            json_byte_check(raw, receipt["contentType"])
    except subprocess.TimeoutExpired:
        receipt = interrupted_receipt(intent, writer, "STOP_WORKER_TIMEOUT")
    except Exception:
        receipt = interrupted_receipt(intent, writer, "STOP_WORKER_RESULT_INVALID")
    writer.save_json("receipt.json", receipt)
    return receipt


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    mode = cli.add_mutually_exclusive_group(required=True)
    mode.add_argument("--capture", action="store_true")
    mode.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    cli.add_argument("--prereg-sha256", required=True)
    args = cli.parse_args()
    prereg, source_files = verify_prereg(args.prereg_sha256), sources()
    if args.worker:
        intent = json.loads(bounded_read(ROOT / "intent.json", METADATA_LIMIT))
        expected = make_intent(prereg, source_files)
        require(intent.get("supervisorPid") == os.getppid(), "SUPERVISOR_REQUIRED")
        for key in expected:
            if key not in ("supervisorPid", "startedAtUtc"):
                require(intent.get(key) == expected[key], "WORKER_INTENT_CONTRACT")
        receipt = capture_once(intent, Writer(ROOT, worker=True), make_opener())
        print(json.dumps(receipt, separators=(",", ":")))
        return 0
    writer = Writer(ROOT)
    intent = make_intent(prereg, source_files)
    writer.save_json("intent.json", intent)
    receipt = supervise(intent, writer)
    print(json.dumps({key: receipt[key] for key in ("identity", "status", "accepted", "requestCount", "body")}))
    return 0 if receipt["accepted"] else 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(json.dumps({"identity": IDENTITY, "status": "STOP_PREFLIGHT", "errorType": type(error).__name__,
                          "error": str(error) if type(error) is ContractError else "PREFLIGHT_EXCEPTION"}))
        raise SystemExit(1)
