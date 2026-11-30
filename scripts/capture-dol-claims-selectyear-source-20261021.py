"""One bounded anonymous DOL year-selector JS source GET; never execute JavaScript."""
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

IDENTITY = "DOL_CLAIMS_SELECTYEAR_SOURCE_20261021_V1"
PROJECT = Path(__file__).resolve().parents[1]
PREREG = PROJECT / "reports" / "dol-claims-selectyear-source-20261021-prereg.md"
PREREG_SHA = "52c05efa0577fef097917ad4d0666b28424b5d8971591a549914727a02ae286b"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\dol-claims-selectyear-source-20261021")
URL = "https://oui.doleta.gov/javascript/selectyear.js"
TEST_PATH = PROJECT / "tests" / "test_capture_dol_claims_selectyear_source_20261021.py"
PARENT_PATH = PROJECT / "scripts" / "capture-dol-claims-archive-index-20261021.py"
PARENT_SHA = "334c7659d2b83fc414a0d0170e8016950edf9fcdf190c5355f6b2116a0338a5e"
BODY_LIMIT = 131_072
METADATA_LIMIT = 65_536
TOTAL_LIMIT = BODY_LIMIT + METADATA_LIMIT
TIMEOUT_SECONDS = 20
PREVIOUS_REMAINING = 1_591_972_706
REMAINING = PREVIOUS_REMAINING - TOTAL_LIMIT
BODY_NAME = "selectyear.response.raw"
NAMES = {"intent.json", BODY_NAME, "receipt.json", "source-inspection.json"}


class ContractError(ValueError):
    pass


def require(condition, code):
    if not condition:
        raise ContractError(code)


def now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def directory_chain(directory):
    require(directory.is_absolute(), "ABSOLUTE_ROOT_REQUIRED")
    for item in (directory, *directory.parents):
        info = item.lstat()
        require(stat.S_ISDIR(info.st_mode) and not item.is_symlink()
                and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                "DIRECTORY_REPARSE_OR_TYPE")


def bounded_read(path, limit):
    directory_chain(path.parent)
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and not path.is_symlink()
            and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            and 0 <= info.st_size <= limit, "FILE_BOUNDARY")
    return path.read_bytes()


def sha_file(path, limit=1_048_576):
    return hashlib.sha256(bounded_read(path, limit)).hexdigest()


def sources():
    values = {"captureScript": Path(__file__), "syntheticTests": TEST_PATH, "parentFetcher": PARENT_PATH}
    result = {key: {"path": str(path), "sha256": sha_file(path)} for key, path in values.items()}
    require(result["parentFetcher"]["sha256"] == PARENT_SHA, "PARENT_SOURCE_DRIFT")
    return result


def verify_prereg(expected):
    require(expected == PREREG_SHA, "PREREG_ARGUMENT")
    require(sha_file(PREREG, METADATA_LIMIT) == expected, "PREREG_SOURCE_DRIFT")
    return {"path": str(PREREG), "sha256": expected}


class Writer:
    def __init__(self, root, worker=False):
        directory_chain(root.parent)
        if worker:
            directory_chain(root)
            require({p.name for p in root.iterdir()} == {"intent.json"}, "WORKER_ROOT_NOT_PRISTINE")
        else:
            root.mkdir(exist_ok=False)
        self.root = root
        self.usage()

    def usage(self):
        directory_chain(self.root)
        body = metadata = 0
        for item in self.root.iterdir():
            require(item.name in NAMES, "OUTPUT_NAME")
            info = item.lstat()
            require(stat.S_ISREG(info.st_mode) and not item.is_symlink()
                    and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                    "OUTPUT_FILE_BOUNDARY")
            if item.name == BODY_NAME:
                body += info.st_size
            else:
                metadata += info.st_size
        require(body <= BODY_LIMIT and metadata <= METADATA_LIMIT, "OUTPUT_TOTAL_CAP")
        return body, metadata

    def save_json(self, name, value):
        require(name in NAMES - {BODY_NAME}, "OUTPUT_NAME")
        _, used = self.usage()
        body = json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode()
        require(used + len(body) <= METADATA_LIMIT, "OUTPUT_METADATA_CAP")
        with (self.root / name).open("xb") as handle:
            handle.write(body)
            handle.flush()
            os.fsync(handle.fileno())
        return {"path": str(self.root / name), "sha256": hashlib.sha256(body).hexdigest(), "bytes": len(body)}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def make_opener():
    # Explicitly ignore proxy environment settings; no cookies/auth handler.
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def copy_body(response, sink, declared_length=None):
    count = 0
    overflow = incomplete = False
    while count < BODY_LIMIT:
        try:
            chunk = response.read(min(65_536, BODY_LIMIT - count))
        except http.client.IncompleteRead as error:
            chunk = error.partial[:BODY_LIMIT - count]
            sink.write(chunk)
            count += len(chunk)
            incomplete = True
            break
        if not chunk:
            break
        require(type(chunk) is bytes and len(chunk) <= min(65_536, BODY_LIMIT - count), "RESPONSE_CHUNK_CONTRACT")
        sink.write(chunk)
        count += len(chunk)
    if count == BODY_LIMIT and not incomplete:
        overflow = bool(response.read(1))  # Probe byte is never written.
    if declared_length is not None:
        overflow = overflow or declared_length > BODY_LIMIT
        incomplete = incomplete or (not overflow and count != declared_length)
    return {"bytes": count, "overflow": overflow, "incomplete": incomplete,
            "complete": not overflow and not incomplete}


def make_intent(prereg, source_files):
    return {"identity": IDENTITY, "url": URL, "method": "GET", "supervisorPid": os.getpid(),
            "sourceFiles": source_files, "preregistration": prereg, "startedAtUtc": now(),
            "bodyLimit": BODY_LIMIT, "metadataLimit": METADATA_LIMIT, "timeoutSeconds": TIMEOUT_SECONDS,
            "requestBudget": 1, "redirectsAllowed": False, "retriesAllowed": False,
            "pdfRequestsAllowed": False,
            "budget": {"reservedBytes": TOTAL_LIMIT, "previousConservativeRemainingBytes": PREVIOUS_REMAINING,
                       "remainingConservativeBytes": REMAINING, "refundOnFailure": False}}


def base_receipt(intent):
    return {"identity": IDENTITY, "status": "STOP_SOURCE_ACQUISITION", "accepted": False,
            "url": URL, "method": "GET", "sourceFiles": intent["sourceFiles"],
            "preregistration": intent["preregistration"], "budget": intent["budget"],
            "requestCount": 0, "body": None, "captureComplete": False,
            "historicalPublicationTimesCertified": False, "pdfRequests": 0,
            "marketDataRead": False, "pnlComputed": False}


def capture_once(intent, writer, opener, source_reader=sources):
    receipt = base_receipt(intent)
    receipt["retrievalStartedAtUtc"] = now()
    try:
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_BEFORE_REQUEST")
        request = urllib.request.Request(URL, method="GET", headers={
            "User-Agent": "QuantMatrix-source-diagnostic-readonly/1.0", "Accept-Encoding": "identity",
            "Accept": "text/javascript, application/javascript, text/plain"})
        with (writer.root / BODY_NAME).open("xb") as sink:
            receipt["requestCount"] = 1  # A failed connection consumes the sole attempt.
            try:
                response = opener.open(request, timeout=TIMEOUT_SECONDS)
            except urllib.error.HTTPError as error:
                response = error  # Preserve bounded error/redirect body, never follow it.
            with response:
                receipt["httpStatus"] = response.status
                receipt["responseUrl"] = response.geturl()
                content_type = response.headers.get("Content-Type", "")
                content_encoding = response.headers.get("Content-Encoding", "identity")
                length_text = response.headers.get("Content-Length")
                require(len(content_type) <= 1024 and len(content_encoding) <= 128
                        and (length_text is None or len(length_text) <= 32), "HEADER_SIZE")
                declared = int(length_text) if length_text is not None and re.fullmatch(r"\d+", length_text) else None
                receipt.update(contentType=content_type, contentEncoding=content_encoding,
                               declaredContentLength=length_text)
                transfer = copy_body(response, sink, declared)
                receipt.update(transfer=transfer, captureComplete=transfer["complete"])
                require(length_text is None or declared is not None, "CONTENT_LENGTH_INVALID")
                require(response.status == 200 and response.geturl() == URL, "HTTP_STATUS_OR_REDIRECT")
                require(content_encoding.lower() in ("", "identity"), "CONTENT_ENCODING_UNSUPPORTED")
                require(content_type.lower().split(";")[0].strip() in ("text/javascript", "application/javascript", "application/x-javascript", "text/plain"), "CONTENT_TYPE_NOT_SCRIPT")
                require(transfer["complete"] and transfer["bytes"] > 0, "INCOMPLETE_OR_OVERSIZED_BODY")
            sink.flush()
            os.fsync(sink.fileno())
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_DURING_REQUEST")
        receipt.update(accepted=True, status="PASS_COMPLETE_SCRIPT_SOURCE_ONLY")
    except Exception as error:
        receipt["error"] = str(error) if type(error) is ContractError else "SOURCE_TRANSPORT_EXCEPTION"
        receipt["errorType"] = type(error).__name__
    finally:
        path = writer.root / BODY_NAME
        if path.exists():
            body = bounded_read(path, BODY_LIMIT)
            receipt["body"] = {"path": str(path), "bytes": len(body),
                               "sha256": hashlib.sha256(body).hexdigest(),
                               "complete": receipt["captureComplete"]}
        receipt["retrievalFinishedAtUtc"] = now()
    return receipt


def inspect_complete_source(receipt, writer):
    require(receipt["accepted"] and receipt["captureComplete"] and receipt["body"]["complete"],
            "COMPLETE_SCRIPT_REQUIRED")
    raw = bounded_read(writer.root / BODY_NAME, BODY_LIMIT)
    require(hashlib.sha256(raw).hexdigest() == receipt["body"]["sha256"], "RAW_SOURCE_HASH_DRIFT")
    text = raw.decode("utf-8")  # Strict source decoding, no eval/JS runtime.
    functions = sorted(set(re.findall(r"function\s+([A-Za-z_$][\w$]*)\s*\(", text)))
    quoted = re.findall(r"""["']([^"'\r\n]{1,128})["']""", text)
    relevant_literals = sorted(set(value for value in quoted
                                  if value in ("press", "page8", "trigger", "euc_trigger", "claims", "report", "year")))
    years = sorted(set(int(value) for value in re.findall(r"\b(?:19|20)\d{2}\b", text)))
    controls = sorted(set(re.findall(r"\bdocument(?:\.[A-Za-z_$][\w$]*){1,4}", text)))
    loops = re.findall(r"\bfor\s*\([^)]{1,512}\)", text)
    return {"identity": IDENTITY, "rawSha256": receipt["body"]["sha256"], "sourceKind": "javascript_as_text_only",
            "functionNames": functions, "relevantStringLiterals": relevant_literals,
            "numericYearLiterals": years, "documentControlExpressions": controls,
            "yearLoopSourceText": loops[:20], "containsCurrentYearExpression": "getFullYear" in text,
            "scriptExecuted": False, "automaticallySubmittedForms": 0, "pdfRequests": 0,
            "firstPrintValuesRead": False, "marketDataRead": False, "pnlComputed": False,
            "allowedYearValuesAutomaticallyCertified": False,
            "limitation": "Literal tokens are source evidence; inspect their branch context before freezing annual requests."}


def supervise(intent, writer, runner=subprocess.run):
    command = [sys.executable, "-B", str(Path(__file__).resolve()), "--worker",
               "--prereg-sha256", intent["preregistration"]["sha256"]]
    try:
        completed = runner(command, capture_output=True, text=True, timeout=TIMEOUT_SECONDS,
                           check=False, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        require(completed.returncode == 0 and len(completed.stdout) <= METADATA_LIMIT // 2, "WORKER_RESULT")
        receipt = json.loads(completed.stdout)
        require(receipt["identity"] == IDENTITY and receipt["sourceFiles"] == intent["sourceFiles"]
                and receipt["preregistration"] == intent["preregistration"], "WORKER_IDENTITY")
        require(sources() == intent["sourceFiles"], "SOURCE_DRIFT_AFTER_REQUEST")
    except subprocess.TimeoutExpired:
        receipt = base_receipt(intent)
        receipt.update(status="STOP_WORKER_TIMEOUT", error="WORKER_TIMEOUT", requestCount=None,
                       requestCountUpperBound=1, workerCompletionConfirmed=False)
    except Exception:
        receipt = base_receipt(intent)
        receipt.update(status="STOP_WORKER_RESULT_INVALID", requestCount=None, requestCountUpperBound=1)
    path = writer.root / BODY_NAME
    if path.exists():
        raw = bounded_read(path, BODY_LIMIT)
        require(receipt.get("body") is None or receipt["body"]["sha256"] == hashlib.sha256(raw).hexdigest(),
                "WORKER_RAW_HASH_MISMATCH")
        receipt["body"] = {"path": str(path), "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(),
                           "complete": bool(receipt["captureComplete"])}
    if receipt["accepted"]:
        try:
            result = inspect_complete_source(receipt, writer)
            receipt["inspection"] = writer.save_json("source-inspection.json", result)
            receipt["inspectionStatus"] = "COMPLETE_SOURCE_INSPECTED_NO_JS_EXECUTION"
        except Exception as error:
            receipt["inspectionStatus"] = "STOP_SOURCE_PARSE"
            receipt["inspectionErrorType"] = type(error).__name__
    receipt["finishedAtUtc"] = now()
    writer.save_json("receipt.json", receipt)
    return receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--capture", action="store_true")
    group.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--prereg-sha256", required=True)
    args = parser.parse_args()
    try:
        prereg = verify_prereg(args.prereg_sha256)
        if args.worker:
            intent = json.loads(bounded_read(ROOT / "intent.json", METADATA_LIMIT))
            require(intent["identity"] == IDENTITY and intent["supervisorPid"] == os.getppid()
                    and intent["sourceFiles"] == sources() and intent["preregistration"] == prereg
                    and intent["url"] == URL and intent["bodyLimit"] == BODY_LIMIT, "SUPERVISOR_REQUIRED")
            writer = Writer(ROOT, worker=True)
            print(json.dumps(capture_once(intent, writer, make_opener()), separators=(",", ":")))
            return 0
        source_files = sources()
        writer = Writer(ROOT)
        intent = make_intent(prereg, source_files)
        writer.save_json("intent.json", intent)
        receipt = supervise(intent, writer)
        print(json.dumps({"identity": IDENTITY, "status": receipt["status"], "accepted": receipt["accepted"],
                          "root": str(ROOT), "requestCount": receipt["requestCount"], "body": receipt["body"],
                          "inspectionStatus": receipt.get("inspectionStatus"), "error": receipt.get("error")}))
        return 0 if receipt["accepted"] else 1
    except Exception as error:
        print(json.dumps({"identity": IDENTITY, "status": "STOP_PREFLIGHT",
                          "error": str(error) if type(error) is ContractError else "PREFLIGHT_EXCEPTION"}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())


