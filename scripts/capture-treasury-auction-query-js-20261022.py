"""One source-bound Treasury application-JS GET; no execution or linked requests.

Import is inert. Only the supervisor-bound worker CLI may open the exact URL.
Acceptance certifies complete UTF8 JavaScript source bytes, not historical auction inventory.
"""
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
from html.parser import HTMLParser
from urllib.parse import urljoin


IDENTITY = "TREASURY_AUCTION_QUERY_JS_CAPTURE_20261022_V1"
PROJECT = Path(__file__).resolve().parents[1]
URL = "https://www.treasurydirect.gov/scripts/auctions-section/auctionQuery.js"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\treasury-auction-query-js-20261022")
PREREG = PROJECT / "reports/treasury-auction-query-js-20261022-prereg.md"
PREREG_SHA = "1709bf9f2294e75cd5a4c7fb45885db23a18a8af238a020fb9cad770dc70058d"
DISCOVERY = PROJECT / "reports/treasury-auction-query-source-audit-20261022.md"
DISCOVERY_SHA = "2eb4ce76f924e40cc131a5e68238126e3548fd0bd55ee1a2d2b849412ced63ca"
TEST = PROJECT / "tests/test_capture_treasury_auction_query_js_20261022.py"
BODY_NAME = "auction-query-js.response.raw"
NAMES = {"intent.json", BODY_NAME, "receipt.json"}
BODY_LIMIT = 262_144
METADATA_LIMIT = 65_536
TOTAL_LIMIT = BODY_LIMIT + METADATA_LIMIT
TIMEOUT_SECONDS = 20
SUPERVISOR_SECONDS = 60
PREVIOUS_REMAINING = 1_142_592_354
REMAINING = PREVIOUS_REMAINING - TOTAL_LIMIT
FORBIDDEN = ("redirectsAllowed", "retriesAllowed", "cookiesOrAuthenticationAllowed",
             "javascriptExecutionAllowed", "formSubmissionAllowed", "automaticLinkFollowingAllowed",
             "auctionDataRequestsAllowed", "pdfRequestsAllowed")
JS_MIMES = {"application/javascript", "text/javascript", "application/x-javascript"}
HTML_ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\treasury-auction-query-html-20261022")
HTML_URL = "https://www.treasurydirect.gov/auctions/auction-query/"
PARENT_PINS = {
    "parentHtmlCollector": (PROJECT / "scripts/capture-treasury-auction-query-html-20261022.py", "5c6658aab7daa9d4b92c2440aa5ccedd509505a92d93d9af1a5dce33cbf12232"),
    "parentHtmlTests": (PROJECT / "tests/test_capture_treasury_auction_query_html_20261022.py", "eef3aeeee235e75cb519ae1c2b8c52be97d4095a5ef89ad5a31f639f7f2354e7"),
    "parentHtmlPrereg": (PROJECT / "reports/treasury-auction-query-html-20261022-prereg.md", "92e80c66fc8b8cac8a2f0a9ca3aeb5dadeef16fa986cdb6e4dd42cba244a5b3b"),
    "parentHtmlDiscovery": (PROJECT / "reports/treasury-auction-source-feasibility-20261022.md", "db8f9e70860f8b75b65b2afe16930fbf5df7eb5c2aeed94c8384da64f8f969af"),
    "parentHtmlRaw": (HTML_ROOT / "auction-query.response.raw", "eaf5ebfc3838a2badbfeebf5a39f69a27aefd3e2cff87c21a89b6d0d992308cd"),
    "parentHtmlReceipt": (HTML_ROOT / "receipt.json", "61185c847df8d9f40787f953ca62fac9f89f4be1089aba230e95c8f61db0c1e2"),
    "parentHtmlIntent": (HTML_ROOT / "intent.json", "fe0a797650da607a4c019fb9aa13612bc5a9b39bea048d22ea7fba74587c6cfb"),
}


class ContractError(ValueError):
    pass


def require(condition, code):
    if not condition:
        raise ContractError(code)


def now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def directory_chain(directory):
    require(directory.is_absolute(), "ABSOLUTE_ROOT_REQUIRED")
    for item in (directory, *directory.parents):
        info = item.lstat()
        require(stat.S_ISDIR(info.st_mode) and not item.is_symlink()
                and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                "DIRECTORY_REPARSE_OR_TYPE")


def bounded_read(path, cap):
    directory_chain(path.parent)
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and not path.is_symlink()
            and not getattr(before, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            and 0 <= before.st_size <= cap, "FILE_BOUNDARY")
    with path.open("rb") as handle:
        opened = os.fstat(handle.fileno())
        require((opened.st_dev, opened.st_ino) == (before.st_dev, before.st_ino), "FILE_IDENTITY_CHANGED")
        raw = handle.read(cap + 1)
        after = os.fstat(handle.fileno())
    final = path.lstat()
    require(len(raw) == before.st_size == after.st_size == final.st_size <= cap
            and before.st_mtime_ns == after.st_mtime_ns == final.st_mtime_ns
            and before.st_ino == after.st_ino == final.st_ino
            and before.st_dev == after.st_dev == final.st_dev
            and not getattr(final, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
            "FILE_CHANGED_DURING_READ")
    return raw


def sources():
    paths = {"captureScript": Path(__file__).resolve(), "syntheticTests": TEST, "discoveryReport": DISCOVERY}
    result = {key: {"path": str(path), "sha256": digest(bounded_read(path, BODY_LIMIT))}
              for key, path in paths.items()}
    require(result["discoveryReport"]["sha256"] == DISCOVERY_SHA, "DISCOVERY_SOURCE_DRIFT")
    for key, (path, expected) in PARENT_PINS.items():
        raw = bounded_read(path, max(BODY_LIMIT, 1_048_576))
        require(digest(raw) == expected, "HTML_PARENT_SOURCE_DRIFT_" + key.upper())
        result[key] = {"path": str(path), "sha256": expected}
    receipt = json.loads(bounded_read(PARENT_PINS["parentHtmlReceipt"][0], METADATA_LIMIT))
    intent = json.loads(bounded_read(PARENT_PINS["parentHtmlIntent"][0], METADATA_LIMIT))
    parent_sources = {"captureScript": result["parentHtmlCollector"], "syntheticTests": result["parentHtmlTests"],
                      "discoveryReport": result["parentHtmlDiscovery"]}
    parent_prereg = result["parentHtmlPrereg"]
    require(receipt.get("identity") == intent.get("identity") == "TREASURY_AUCTION_QUERY_HTML_CAPTURE_20261022_V1"
            and receipt.get("status") == "PASS_COMPLETE_UTF8_HTML_SOURCE_ONLY" and receipt.get("accepted") is True
            and receipt.get("requestCount") == 1 and receipt.get("workerCompletionConfirmed") is True
            and receipt.get("captureComplete") is True and receipt.get("httpStatus") == 200
            and receipt.get("url") == receipt.get("responseUrl") == intent.get("url") == HTML_URL
            and receipt.get("method") == intent.get("method") == "GET"
            and receipt.get("sourceFiles") == intent.get("sourceFiles") == parent_sources
            and receipt.get("preregistration") == intent.get("preregistration") == parent_prereg,
            "HTML_PARENT_CAPTURE_IDENTITY")
    body = receipt.get("body", {})
    html_raw = bounded_read(PARENT_PINS["parentHtmlRaw"][0], 1_048_576)
    require(body.get("path") == str(PARENT_PINS["parentHtmlRaw"][0]) and body.get("bytes") == len(html_raw) == 31140
            and body.get("sha256") == digest(html_raw) and body.get("complete") is True, "HTML_PARENT_RAW_IDENTITY")
    verify_literal_script(html_raw)
    return result


def verify_literal_script(raw):
    class Scripts(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.srcs, self.bases = [], []
        def handle_starttag(self, tag, attrs):
            attrs = dict(attrs)
            if tag == "script" and attrs.get("src"):
                self.srcs.append(attrs["src"])
            if tag == "base":
                self.bases.append(attrs)
    parser = Scripts()
    parser.feed(raw.decode("utf-8", errors="strict"))
    parser.close()
    require(not parser.bases and sum(urljoin(HTML_URL, value) == URL for value in parser.srcs) == 1,
            "EXACT_JS_LITERAL_NOT_IN_FROZEN_HTML")


def verify_prereg(expected):
    require(expected == PREREG_SHA, "PREREG_ARGUMENT")
    require(digest(bounded_read(PREREG, METADATA_LIMIT)) == expected, "PREREG_SOURCE_DRIFT")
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
            info = path.lstat()
            require(path.name in NAMES and stat.S_ISREG(info.st_mode) and not path.is_symlink()
                    and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                    "OUTPUT_FILE_BOUNDARY")
            if path.name == BODY_NAME:
                body += info.st_size
            else:
                metadata += info.st_size
        require(body <= BODY_LIMIT and metadata <= METADATA_LIMIT, "OUTPUT_TOTAL_CAP")
        return body, metadata

    def save_json(self, name, value):
        require(name in NAMES - {BODY_NAME}, "OUTPUT_NAME")
        _, used = self.usage()
        raw = json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode("utf-8")
        cap = METADATA_LIMIT if name == "receipt.json" else METADATA_LIMIT // 2
        require(used + len(raw) <= cap, "OUTPUT_METADATA_CAP")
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
    count = 0
    overflow = incomplete = False
    while count < BODY_LIMIT:
        requested = min(65_536, BODY_LIMIT - count)
        try:
            chunk = response.read(requested)
        except http.client.IncompleteRead as error:
            require(type(error.partial) is bytes, "RESPONSE_CHUNK_CONTRACT")
            chunk = error.partial[:requested]
            sink.write(chunk)
            count += len(chunk)
            incomplete = True
            break
        require(type(chunk) is bytes and len(chunk) <= requested, "RESPONSE_CHUNK_CONTRACT")
        if not chunk:
            break
        sink.write(chunk)
        count += len(chunk)
    if count == BODY_LIMIT and not incomplete:
        try:
            extra = response.read(1)
            require(type(extra) is bytes and len(extra) <= 1, "RESPONSE_CHUNK_CONTRACT")
            overflow = bool(extra)
        except http.client.IncompleteRead:
            incomplete = True
    if declared is not None:
        overflow = overflow or declared > BODY_LIMIT
        incomplete = incomplete or (not overflow and count != declared)
    return {"bytes": count, "overflow": overflow, "incomplete": incomplete,
            "complete": not overflow and not incomplete}


def validate_js(raw):
    require(0 < len(raw) <= BODY_LIMIT, "JS_BODY_SIZE")
    try:
        text = raw.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        raise ContractError("JS_NOT_STRICT_UTF8") from None
    source = text.lstrip("\ufeff \t\r\n")
    require(bool(source), "JS_SOURCE_EMPTY")
    require(re.match(r"<!doctype\s+html\b|<html\b|<head\b|<body\b", source, re.I) is None,
            "HTML_DOCUMENT_INSTEAD_OF_JS_SOURCE")
    return {"strictUtf8": True, "htmlDocumentAtStart": False, "decodedCharacters": len(text),
            "javascriptExecuted": False, "syntaxEvaluated": False, "auctionRequestSchemaCertified": False}


def make_intent(prereg, source_files):
    return {"identity": IDENTITY, "url": URL, "method": "GET", "supervisorPid": os.getpid(),
            "preregistration": prereg, "sourceFiles": source_files, "startedAtUtc": now(),
            "bodyLimit": BODY_LIMIT, "metadataLimit": METADATA_LIMIT, "requestBudget": 1,
            "requestTimeoutSeconds": TIMEOUT_SECONDS, "supervisorDeadlineSeconds": SUPERVISOR_SECONDS,
            **{key: False for key in FORBIDDEN},
            "budget": {"reservedBytes": TOTAL_LIMIT, "previousConservativeRemainingBytes": PREVIOUS_REMAINING,
                       "remainingConservativeBytes": REMAINING, "refundOnFailure": False}}


def base_receipt(intent):
    return {"identity": IDENTITY, "status": "STOP_JS_SOURCE_CAPTURE", "accepted": False,
            "url": URL, "method": "GET", "sourceFiles": intent["sourceFiles"],
            "preregistration": intent["preregistration"], "budget": intent["budget"],
            "requestCount": 0, "requestCountUpperBound": 1, "workerCompletionConfirmed": True,
            "captureComplete": False, "body": None, "javascriptExecuted": False,
            "automaticLinkedRequests": 0, "formSubmissions": 0, "auctionDataRequests": 0,
            "pdfRequests": 0, "marketDataRead": False, "pnlComputed": False,
            "historicalInventoryCertified": False, "historicalPublicationTimesCertified": False}


def capture_once(intent, writer, opener, source_reader=sources):
    receipt = base_receipt(intent)
    receipt["startedAtUtc"] = now()
    path = writer.root / BODY_NAME
    try:
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_BEFORE_REQUEST")
        request = urllib.request.Request(URL, method="GET", headers={"Accept": "application/javascript, text/javascript, application/x-javascript",
            "Accept-Encoding": "identity", "User-Agent": "QuantMatrix-source-diagnostic-readonly/1.0"})
        with path.open("xb") as sink:
            receipt["requestCount"] = 1
            try:
                response = opener.open(request, timeout=TIMEOUT_SECONDS)
            except urllib.error.HTTPError as error:
                response = error
            with response:
                mime = response.headers.get("Content-Type", "")
                encoding = response.headers.get("Content-Encoding", "identity")
                length = response.headers.get("Content-Length")
                location = response.headers.get("Location")
                receipt.update(httpStatus=response.status, responseUrl=response.geturl(),
                               location=location[:2048] if location is not None else None,
                               locationTruncated=location is not None and len(location) > 2048)
                require(len(mime) <= 1024 and len(encoding) <= 128 and (length is None or len(length) <= 32), "HEADER_SIZE")
                declared = int(length) if length is not None and re.fullmatch(r"[0-9]+", length) else None
                receipt.update(contentType=mime, contentEncoding=encoding, declaredContentLength=length)
                transfer = copy_body(response, sink, declared)
                receipt.update(transfer=transfer, captureComplete=transfer["complete"])
                require(length is None or declared is not None, "CONTENT_LENGTH_INVALID")
                require(not receipt["locationTruncated"], "LOCATION_HEADER_SIZE")
                require(response.status == 200 and response.geturl() == URL, "HTTP_STATUS_OR_REDIRECT")
                require(encoding.lower() in ("", "identity"), "CONTENT_ENCODING_UNSUPPORTED")
                require(mime.lower().split(";")[0].strip() in JS_MIMES, "CONTENT_TYPE_NOT_JAVASCRIPT")
                require(transfer["complete"] and transfer["bytes"] > 0, "INCOMPLETE_OR_OVERSIZED_JS")
            sink.flush()
            os.fsync(sink.fileno())
        receipt["byteValidation"] = validate_js(bounded_read(path, BODY_LIMIT))
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_DURING_REQUEST")
        receipt.update(accepted=True, status="PASS_COMPLETE_UTF8_JS_SOURCE_ONLY")
    except Exception as error:
        receipt["error"] = str(error) if type(error) is ContractError else "SOURCE_TRANSPORT_EXCEPTION"
        receipt["errorType"] = type(error).__name__
    finally:
        if path.exists():
            raw = bounded_read(path, BODY_LIMIT)
            receipt["body"] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw),
                               "complete": receipt["captureComplete"]}
        receipt["finishedAtUtc"] = now()
    return receipt


def validate_worker_intent(intent, prereg, source_files):
    require(intent.get("identity") == IDENTITY and intent.get("supervisorPid") == os.getppid()
            and intent.get("preregistration") == prereg and intent.get("sourceFiles") == source_files
            and intent.get("url") == URL and intent.get("method") == "GET"
            and intent.get("requestBudget") == 1 and intent.get("bodyLimit") == BODY_LIMIT
            and intent.get("metadataLimit") == METADATA_LIMIT
            and intent.get("requestTimeoutSeconds") == TIMEOUT_SECONDS
            and intent.get("supervisorDeadlineSeconds") == SUPERVISOR_SECONDS
            and all(intent.get(key) is False for key in FORBIDDEN)
            and intent.get("budget") == make_intent(prereg, source_files)["budget"], "SUPERVISOR_REQUIRED")


def unknown_receipt(intent, status):
    receipt = base_receipt(intent)
    receipt.update(status=status, requestCount=None, workerCompletionConfirmed=False)
    return receipt


def supervise(intent, writer, runner=subprocess.run, source_reader=sources):
    command = [sys.executable, "-B", str(Path(__file__).resolve()), "--worker", "--prereg-sha256", PREREG_SHA]
    try:
        result = runner(command, capture_output=True, text=True, timeout=SUPERVISOR_SECONDS,
                        check=False, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        require(result.returncode == 0 and len(result.stdout.encode("utf-8")) <= METADATA_LIMIT // 2, "WORKER_RESULT")
        receipt = json.loads(result.stdout)
        require(receipt.get("identity") == IDENTITY and receipt.get("url") == URL and receipt.get("method") == "GET"
                and receipt.get("sourceFiles") == intent["sourceFiles"]
                and receipt.get("preregistration") == intent["preregistration"]
                and receipt.get("budget") == intent["budget"] and type(receipt.get("requestCount")) is int
                and receipt["requestCount"] in (0, 1) and type(receipt.get("accepted")) is bool
                and type(receipt.get("captureComplete")) is bool
                and receipt.get("workerCompletionConfirmed") is True, "WORKER_RECEIPT_IDENTITY")
        require(all(receipt.get(key) == 0 for key in ("automaticLinkedRequests", "formSubmissions", "auctionDataRequests", "pdfRequests"))
                and all(receipt.get(key) is False for key in ("javascriptExecuted", "marketDataRead", "pnlComputed")),
                "WORKER_SCOPE_BOUNDARY")
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_AFTER_WORKER")
        path = writer.root / BODY_NAME
        if path.exists():
            raw = bounded_read(path, BODY_LIMIT)
            expected = {"path": str(path), "bytes": len(raw), "sha256": digest(raw), "complete": receipt["captureComplete"]}
            require(receipt.get("body") == expected and receipt["requestCount"] == 1, "WORKER_RAW_HASH_OR_COUNT")
        else:
            require(receipt.get("body") is None and receipt["requestCount"] == 0 and not receipt["accepted"], "WORKER_BODY_ABSENT")
        if receipt["accepted"]:
            require(receipt["status"] == "PASS_COMPLETE_UTF8_JS_SOURCE_ONLY" and receipt["captureComplete"]
                    and receipt.get("httpStatus") == 200 and receipt.get("responseUrl") == URL
                    and receipt.get("contentType", "").lower().split(";")[0].strip() in JS_MIMES
                    and receipt.get("contentEncoding", "").lower() in ("", "identity"), "WORKER_JS_ACCEPTANCE")
            require(receipt.get("byteValidation") == validate_js(raw), "WORKER_UTF8_JS_VALIDATION")
    except subprocess.TimeoutExpired:
        receipt = unknown_receipt(intent, "STOP_WORKER_TIMEOUT")
    except Exception:
        receipt = unknown_receipt(intent, "STOP_WORKER_RESULT_INVALID")
    path = writer.root / BODY_NAME
    if not receipt["workerCompletionConfirmed"] and path.exists():
        raw = bounded_read(path, BODY_LIMIT)
        receipt["body"] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw), "complete": False}
    receipt["finishedAtUtc"] = now()
    writer.save_json("receipt.json", receipt)
    return receipt


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    mode = cli.add_mutually_exclusive_group(required=True)
    mode.add_argument("--capture", action="store_true")
    mode.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    cli.add_argument("--prereg-sha256", required=True)
    args = cli.parse_args()
    try:
        prereg = verify_prereg(args.prereg_sha256)
        source_files = sources()
        if args.worker:
            intent = json.loads(bounded_read(ROOT / "intent.json", METADATA_LIMIT))
            validate_worker_intent(intent, prereg, source_files)
            receipt = capture_once(intent, Writer(ROOT, worker=True), make_opener())
            print(json.dumps(receipt, ensure_ascii=True, separators=(",", ":")))
            return 0
        writer = Writer(ROOT)
        intent = make_intent(prereg, source_files)
        writer.save_json("intent.json", intent)
        receipt = supervise(intent, writer)
        print(json.dumps({"identity": IDENTITY, "status": receipt["status"], "accepted": receipt["accepted"],
                          "requestCount": receipt["requestCount"], "body": receipt["body"], "root": str(ROOT)}))
        return 0 if receipt["accepted"] else 1
    except Exception as error:
        print(json.dumps({"identity": IDENTITY, "status": "STOP_PREFLIGHT",
                          "error": str(error) if type(error) is ContractError else "PREFLIGHT_EXCEPTION"}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
