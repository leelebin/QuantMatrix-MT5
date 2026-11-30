"""Capture three frozen official library sources as inert text, stopping on failure.

Import has no network effects. Only a parent-bound dedicated worker may capture.
No source is evaluated or followed; acceptance is byte evidence, not an API schema.
"""
import argparse
import hashlib
from html.parser import HTMLParser
import http.client
import importlib.util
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
HELPER = PROJECT / "scripts/capture-treasury-auction-query-js-20261022.py"
HELPER_SHA = "8697a2865bcfc655c82896ea7ee118fb7d9dee9e8baa0efc064aa7832e994e14"


def load_helpers():
    # Verify the frozen module before its inert definitions can be imported.
    info = HELPER.lstat()
    if (not stat.S_ISREG(info.st_mode) or HELPER.is_symlink()
            or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or info.st_size > 262144):
        raise ValueError("FROZEN_HELPER_FILE_BOUNDARY")
    with HELPER.open("rb") as handle:
        raw = handle.read(262145)
    if hashlib.sha256(raw).hexdigest() != HELPER_SHA:
        raise ValueError("FROZEN_HELPER_SOURCE_DRIFT")
    spec = importlib.util.spec_from_file_location("treasury_jqx_frozen_helpers", HELPER)
    helper = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    helper.require(helper.digest(helper.bounded_read(HELPER, 262144)) == HELPER_SHA,
                   "FROZEN_HELPER_CHANGED_DURING_IMPORT")
    return helper


H = load_helpers()
ContractError, require = H.ContractError, H.require
digest, bounded_read, now = H.digest, H.bounded_read, H.now
IDENTITY = "TREASURY_JQX_WIRE_SOURCE_CAPTURE_20261022_V1"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\treasury-jqx-wire-source-20261022")
PREREG = PROJECT / "reports/treasury-jqx-wire-source-20261022-prereg.md"
PREREG_SHA = "4e290c32c60ac1f1900b138953cf76d981667e6275c63c5999c032ccd3a38122"
PLAN = tuple({"ordinal": n, "name": name + ".response.raw",
              "url": "https://www.treasurydirect.gov/scripts/jqwidgets/" + name + ".js"}
             for n, name in enumerate(("jqxdata", "jqxgrid", "jqxgrid.filter"), 1))
BODY_LIMIT, METADATA_LIMIT = 1048576, 131072
TOTAL_LIMIT = 3 * BODY_LIMIT + METADATA_LIMIT
TIMEOUT_SECONDS, SUPERVISOR_SECONDS = 20, 90
PREVIOUS_REMAINING = 1142264674
REMAINING = PREVIOUS_REMAINING - TOTAL_LIMIT
BODY_NAMES = {entry["name"] for entry in PLAN}
NAMES = BODY_NAMES | {"intent.json", "receipt.json"}
HTML_URL = "https://www.treasurydirect.gov/auctions/auction-query/"
JS_ROOT = H.ROOT
PINS = {
    "parentJsRaw": (JS_ROOT / H.BODY_NAME, "dd16386f22f7114604513ea9fa07adfbf94d3ccee2b05683619e0e13c1d7dd95"),
    "parentJsReceipt": (JS_ROOT / "receipt.json", "78dfe5f500addf816044c6b7d1a9ca1214f6cd224e118c4d4fcdd9bbf4bcbf4f"),
    "parentJsIntent": (JS_ROOT / "intent.json", "1b9470a91d6b0ee4ceff57a2e338d390b49d92987e3aef4463956dbd14160662"),
    "parentJsAudit": (PROJECT / "reports/treasury-auction-query-js-source-audit-20261022.md", "df373273d7f28661d7ed6497f61b8ffe4526e75222fd0240066d34ff63470aba"),
}
TEST = PROJECT / "tests/test_capture_treasury_jqx_wire_source_20261022.py"
FORBIDDEN = (*H.FORBIDDEN, "planExpansionAllowed")


def verify_literals(raw):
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
    require(not parser.bases, "HTML_BASE_NOT_ALLOWED")
    for entry in PLAN:
        literal = entry["url"].removeprefix("https://www.treasurydirect.gov")
        require(parser.srcs.count(literal) == 1, "EXACT_LIBRARY_LITERAL_NOT_IN_FROZEN_HTML")


def verify_prereg(expected):
    require(expected == PREREG_SHA and digest(bounded_read(PREREG, METADATA_LIMIT)) == expected,
            "PREREG_SOURCE_OR_ARGUMENT")
    return {"path": str(PREREG), "sha256": expected}


def sources():
    verify_prereg(PREREG_SHA)
    parent = H.sources()  # Pure closure verification, no source globals changed.
    result = {"parentJs." + key: value for key, value in parent.items()}
    parent_prereg = H.verify_prereg(H.PREREG_SHA)
    result["parentJsPrereg"] = parent_prereg
    for key, (path, expected) in PINS.items():
        raw = bounded_read(path, BODY_LIMIT)
        require(digest(raw) == expected, "PARENT_SOURCE_DRIFT_" + key)
        result[key] = {"path": str(path), "sha256": expected}
    receipt = json.loads(bounded_read(PINS["parentJsReceipt"][0], H.METADATA_LIMIT))
    intent = json.loads(bounded_read(PINS["parentJsIntent"][0], H.METADATA_LIMIT))
    raw = bounded_read(PINS["parentJsRaw"][0], H.BODY_LIMIT)
    require(receipt.get("identity") == intent.get("identity") == H.IDENTITY
            and receipt.get("accepted") is True and receipt.get("workerCompletionConfirmed") is True
            and receipt.get("status") == "PASS_COMPLETE_UTF8_JS_SOURCE_ONLY"
            and receipt.get("requestCount") == 1 and receipt.get("httpStatus") == 200
            and receipt.get("url") == intent.get("url") == H.URL
            and receipt.get("sourceFiles") == intent.get("sourceFiles") == parent
            and receipt.get("preregistration") == intent.get("preregistration") == parent_prereg,
            "PARENT_JS_CAPTURE_CLOSURE")
    require(receipt.get("body") == {"path": str(PINS["parentJsRaw"][0]), "bytes": len(raw),
            "sha256": digest(raw), "complete": True} and len(raw) == 71454, "PARENT_JS_RAW_IDENTITY")
    H.validate_js(raw)
    verify_literals(bounded_read(H.PARENT_PINS["parentHtmlRaw"][0], BODY_LIMIT))
    for key, path in (("captureScript", Path(__file__).resolve()), ("syntheticTests", TEST)):
        result[key] = {"path": str(path), "sha256": digest(bounded_read(path, BODY_LIMIT))}
    return result


class Writer:
    def __init__(self, root, worker=False):
        H.directory_chain(root.parent)
        if worker:
            H.directory_chain(root)
            require({path.name for path in root.iterdir()} == {"intent.json"}, "WORKER_ROOT_NOT_PRISTINE")
        else:
            root.mkdir(exist_ok=False)
        self.root = root
        self.usage()

    def usage(self):
        H.directory_chain(self.root)
        body = metadata = 0
        for path in self.root.iterdir():
            info = path.lstat()
            require(path.name in NAMES and stat.S_ISREG(info.st_mode) and not path.is_symlink()
                    and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                    "OUTPUT_FILE_BOUNDARY")
            if path.name in BODY_NAMES:
                require(info.st_size <= BODY_LIMIT, "OUTPUT_BODY_CAP")
                body += info.st_size
            else:
                metadata += info.st_size
        require(metadata <= METADATA_LIMIT and body + metadata <= TOTAL_LIMIT, "OUTPUT_TOTAL_CAP")
        return body, metadata

    def save_json(self, name, value):
        require(name in {"intent.json", "receipt.json"}, "OUTPUT_NAME")
        _, used = self.usage()
        raw = json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode("utf-8")
        cap = METADATA_LIMIT if name == "receipt.json" else METADATA_LIMIT // 2
        require(used + len(raw) <= cap, "OUTPUT_METADATA_CAP")
        with (self.root / name).open("xb") as handle:
            handle.write(raw)
            handle.flush()
            os.fsync(handle.fileno())
        return {"path": str(self.root / name), "bytes": len(raw), "sha256": digest(raw)}


def copy_body(response, sink, declared=None):
    count = 0
    overflow = incomplete = False
    while count < BODY_LIMIT:
        requested = min(65536, BODY_LIMIT - count)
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
    return {"identity": IDENTITY, "requests": list(PLAN), "method": "GET", "supervisorPid": os.getpid(),
            "preregistration": prereg, "sourceFiles": source_files, "startedAtUtc": now(),
            "bodyLimitEach": BODY_LIMIT, "metadataLimit": METADATA_LIMIT, "requestBudget": 3,
            "requestTimeoutSeconds": TIMEOUT_SECONDS, "supervisorDeadlineSeconds": SUPERVISOR_SECONDS,
            **{key: False for key in FORBIDDEN},
            "budget": {"reservedBytes": TOTAL_LIMIT, "previousConservativeRemainingBytes": PREVIOUS_REMAINING,
                       "remainingConservativeBytes": REMAINING, "refundOnFailure": False}}


def base_receipt(intent):
    return {"identity": IDENTITY, "status": "STOP_LIBRARY_SOURCE_CAPTURE", "accepted": False,
            "requests": list(PLAN), "method": "GET", "sourceFiles": intent["sourceFiles"],
            "preregistration": intent["preregistration"], "budget": intent["budget"],
            "requestCount": 0, "requestCountUpperBound": 3, "workerCompletionConfirmed": True,
            "captureComplete": False, "completedCount": 0, "stoppedAtOrdinal": None, "responses": [],
            "javascriptExecuted": False, "automaticLinkedRequests": 0, "formSubmissions": 0,
            "auctionDataRequests": 0, "pdfRequests": 0, "marketDataRead": False, "pnlComputed": False,
            "historicalInventoryCertified": False, "historicalPublicationTimesCertified": False,
            "auctionRequestSchemaCertified": False}


def fetch_source(entry, writer, opener):
    item = {**entry, "requestCount": 0, "accepted": False, "captureComplete": False, "body": None}
    path = writer.root / entry["name"]
    try:
        request = urllib.request.Request(entry["url"], method="GET", headers={
            "Accept": "application/javascript, text/javascript, application/x-javascript",
            "Accept-Encoding": "identity", "User-Agent": "QuantMatrix-source-diagnostic-readonly/1.0"})
        with path.open("xb") as sink:
            try:
                try:
                    item["requestCount"] = 1
                    response = opener.open(request, timeout=TIMEOUT_SECONDS)
                except urllib.error.HTTPError as error:
                    response = error
                with response:
                    mime = response.headers.get("Content-Type", "")
                    encoding = response.headers.get("Content-Encoding", "identity")
                    length = response.headers.get("Content-Length")
                    location = response.headers.get("Location")
                    item.update(httpStatus=response.status, responseUrl=response.geturl(),
                                location=location[:2048] if location is not None else None,
                                locationTruncated=location is not None and len(location) > 2048)
                    require(len(mime) <= 1024 and len(encoding) <= 128
                            and (length is None or len(length) <= 32), "HEADER_SIZE")
                    declared = int(length) if length is not None and re.fullmatch(r"[0-9]+", length) else None
                    item.update(contentType=mime, contentEncoding=encoding, declaredContentLength=length)
                    transfer = copy_body(response, sink, declared)
                    item.update(transfer=transfer, captureComplete=transfer["complete"])
                    require(length is None or declared is not None, "CONTENT_LENGTH_INVALID")
                    require(not item["locationTruncated"], "LOCATION_HEADER_SIZE")
                    require(response.status == 200 and response.geturl() == entry["url"], "HTTP_STATUS_OR_REDIRECT")
                    require(encoding.lower() in ("", "identity"), "CONTENT_ENCODING_UNSUPPORTED")
                    require(mime.lower().split(";")[0].strip() in H.JS_MIMES, "CONTENT_TYPE_NOT_JAVASCRIPT")
                    require(transfer["complete"] and transfer["bytes"] > 0, "INCOMPLETE_OR_OVERSIZED_JS")
            finally:
                sink.flush()
                os.fsync(sink.fileno())
        item["byteValidation"] = validate_js(bounded_read(path, BODY_LIMIT))
        item["accepted"] = True
    except Exception as error:
        item["error"] = str(error) if type(error) is ContractError else "SOURCE_TRANSPORT_EXCEPTION"
        item["errorType"] = type(error).__name__
    finally:
        if path.exists():
            raw = bounded_read(path, BODY_LIMIT)
            item["body"] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw),
                            "complete": item["captureComplete"]}
    return item


def capture_plan(intent, writer, opener, source_reader=sources):
    receipt = base_receipt(intent)
    receipt["startedAtUtc"] = now()
    try:
        for entry in PLAN:
            require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_BEFORE_REQUEST")
            receipt["stoppedAtOrdinal"] = entry["ordinal"]
            item = fetch_source(entry, writer, opener)
            receipt["responses"].append(item)
            receipt["requestCount"] += item["requestCount"]
            receipt["completedCount"] += int(item["accepted"])
            if not item["accepted"]:
                break
            require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_DURING_CAPTURE")
        else:
            receipt.update(accepted=True, captureComplete=True, stoppedAtOrdinal=None,
                           status="PASS_COMPLETE_UTF8_JS_SOURCES_ONLY")
    except Exception as error:
        receipt["error"] = str(error) if type(error) is ContractError else "SOURCE_CHECK_EXCEPTION"
        receipt["errorType"] = type(error).__name__
    receipt["finishedAtUtc"] = now()
    return receipt


def validate_worker_intent(intent, prereg, source_files):
    expected = make_intent(prereg, source_files)
    require(intent.get("supervisorPid") == os.getppid(), "SUPERVISOR_REQUIRED")
    require(all(intent.get(key) is False for key in FORBIDDEN), "SUPERVISOR_SCOPE_BOUNDARY")
    for key in expected.keys() - {"supervisorPid", "startedAtUtc"}:
        require(intent.get(key) == expected[key], "SUPERVISOR_INTENT_" + key)


def validate_worker_receipt(receipt, intent, writer):
    for key in ("identity", "requests", "method", "sourceFiles", "preregistration", "budget"):
        require(receipt.get(key) == base_receipt(intent)[key], "WORKER_RECEIPT_IDENTITY")
    require(type(receipt.get("requestCount")) is int and 0 <= receipt["requestCount"] <= 3
            and receipt.get("requestCountUpperBound") == 3 and receipt.get("workerCompletionConfirmed") is True
            and type(receipt.get("accepted")) is bool and type(receipt.get("captureComplete")) is bool,
            "WORKER_COUNT_OR_COMPLETION")
    require(all(receipt.get(key) == 0 for key in ("automaticLinkedRequests", "formSubmissions", "auctionDataRequests", "pdfRequests"))
            and all(receipt.get(key) is False for key in ("javascriptExecuted", "marketDataRead", "pnlComputed",
                      "historicalInventoryCertified", "historicalPublicationTimesCertified", "auctionRequestSchemaCertified")),
            "WORKER_SCOPE_BOUNDARY")
    responses = receipt.get("responses")
    require(type(responses) is list and len(responses) == receipt["requestCount"], "WORKER_RESPONSE_COUNT")
    present = {path.name for path in writer.root.iterdir() if path.name in BODY_NAMES}
    require(present == {entry["name"] for entry in PLAN[:len(responses)]}, "WORKER_FILE_PLAN_PREFIX")
    for entry, item in zip(PLAN, responses):
        require(all(item.get(key) == entry[key] for key in entry) and item.get("requestCount") == 1
                and type(item.get("accepted")) is bool and type(item.get("captureComplete")) is bool,
                "WORKER_RESPONSE_ORDER")
        raw = bounded_read(writer.root / entry["name"], BODY_LIMIT)
        require(item.get("body") == {"path": str(writer.root / entry["name"]), "bytes": len(raw),
                "sha256": digest(raw), "complete": item["captureComplete"]}, "WORKER_RAW_HASH")
        if item["accepted"]:
            require(item["captureComplete"] and item.get("httpStatus") == 200 and item.get("responseUrl") == entry["url"]
                    and item.get("contentEncoding", "").lower() in ("", "identity")
                    and item.get("contentType", "").lower().split(";")[0].strip() in H.JS_MIMES
                    and item.get("byteValidation") == validate_js(raw), "WORKER_JS_ACCEPTANCE")
    require(all(item["accepted"] for item in responses[:-1]), "WORKER_DID_NOT_STOP_AT_FIRST_FAILURE")
    require(type(receipt.get("completedCount")) is int
            and receipt["completedCount"] == sum(item["accepted"] for item in responses), "WORKER_COMPLETED_COUNT")
    if receipt["accepted"]:
        require(len(responses) == 3 and all(item["accepted"] for item in responses)
                and receipt["captureComplete"] and receipt.get("stoppedAtOrdinal") is None
                and receipt.get("status") == "PASS_COMPLETE_UTF8_JS_SOURCES_ONLY", "WORKER_PLAN_ACCEPTANCE")
    else:
        require(not receipt["captureComplete"]
                and receipt.get("stoppedAtOrdinal") in (None, 1, 2, 3), "WORKER_STOP_POSITION")
    writer.usage()


def supervise(intent, writer, runner=subprocess.run, source_reader=sources):
    command = [sys.executable, "-B", str(Path(__file__).resolve()), "--worker", "--prereg-sha256", PREREG_SHA]
    try:
        result = runner(command, capture_output=True, text=True, timeout=SUPERVISOR_SECONDS,
                        check=False, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        require(result.returncode == 0 and len(result.stdout.encode("utf-8")) <= METADATA_LIMIT // 2, "WORKER_RESULT")
        receipt = json.loads(result.stdout)
        validate_worker_receipt(receipt, intent, writer)
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_AFTER_WORKER")
    except subprocess.TimeoutExpired:
        receipt = base_receipt(intent)
        receipt["status"] = "STOP_WORKER_TIMEOUT"
        receipt["workerCompletionConfirmed"], receipt["requestCount"] = False, None
    except Exception:
        receipt = base_receipt(intent)
        receipt["status"] = "STOP_WORKER_RESULT_INVALID"
        receipt["workerCompletionConfirmed"], receipt["requestCount"] = False, None
    if not receipt["workerCompletionConfirmed"]:
        receipt.update(completedCount=None, stoppedAtOrdinal=None, responses=[])
        for entry in PLAN:
            path = writer.root / entry["name"]
            if path.exists():
                raw = bounded_read(path, BODY_LIMIT)
                receipt["responses"].append({**entry, "accepted": False,
                    "body": {"path": str(path), "bytes": len(raw), "sha256": digest(raw), "complete": False}})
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
            receipt = capture_plan(intent, Writer(ROOT, worker=True), H.make_opener())
            print(json.dumps(receipt, ensure_ascii=True, separators=(",", ":")))
            return 0
        writer = Writer(ROOT)
        intent = make_intent(prereg, source_files)
        writer.save_json("intent.json", intent)
        receipt = supervise(intent, writer)
        print(json.dumps({"identity": IDENTITY, "status": receipt["status"], "accepted": receipt["accepted"],
                          "requestCount": receipt["requestCount"], "completedCount": receipt["completedCount"], "root": str(ROOT)}))
        return 0 if receipt["accepted"] else 1
    except Exception as error:
        print(json.dumps({"identity": IDENTITY, "status": "STOP_PREFLIGHT",
                          "error": str(error) if type(error) is ContractError else "PREFLIGHT_EXCEPTION"}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
