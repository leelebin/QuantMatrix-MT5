"""Eight frozen annual Treasury JSONP bodies; metadata only, stop at first failure.

Import has no HTTP effects. Raw lexical values are retained, never evaluated or
interpreted as amounts. Byte acceptance and annual metadata acceptance differ.
"""
import argparse
from datetime import date, datetime
from decimal import Decimal
import hashlib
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
HELPER = PROJECT / "scripts/capture-treasury-january2018-shape-20261022.py"
HELPER_SHA = "8f8d2eb941125d9735ec27a33ec8c9d352cc76f1ba5dc45851831240b544a474"
if hashlib.sha256(HELPER.read_bytes()).hexdigest() != HELPER_SHA:
    raise ValueError("FROZEN_HELPER_SOURCE_DRIFT")
_spec = importlib.util.spec_from_file_location("treasury_annual_frozen_helpers", HELPER)
M = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(M)
H = M.H
ContractError, require = H.ContractError, H.require
digest, bounded_read, now = H.digest, H.bounded_read, H.now
require(digest(bounded_read(HELPER, M.BODY_LIMIT)) == HELPER_SHA, "FROZEN_HELPER_CHANGED_DURING_IMPORT")

IDENTITY = "TREASURY_AUCTION_2018_2025_METADATA_CENSUS_20261023_V1"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\treasury-auction-history-2018-2025-20261023")
PREREG = PROJECT / "reports/treasury-auction-history-2018-2025-20261023-prereg.md"
PREREG_SHA = "fa4b8dded34fa17c37dc3bcf8e6b75fc57153f0e63f158c8d3d75db1f82f2a5b"
JAN_AUDIT = PROJECT / "reports/treasury-january2018-source-audit-20261023.md"
JAN_AUDIT_SHA = "da7fbdc64d782226ae1bddec041d651be70ba870937abd830d461603ec2b72ab"
LOCKED = True
TEST = PROJECT / "tests/test_capture_treasury_auction_history_2018_2025_20261023.py"
BODY_LIMIT, METADATA_LIMIT = 8388608, 262144
TOTAL_LIMIT = 8 * BODY_LIMIT + METADATA_LIMIT
TIMEOUT_SECONDS, SUPERVISOR_SECONDS = 20, 240
PREVIOUS_REMAINING, REMAINING = 1136825186, 1069454178
MIMES = M.MIMES
EXPECTED_FIELDS = tuple(dict.fromkeys((*M.EXPECTED_FIELDS, "updatedTimestamp", "type", "announcementDate", "originalIssueDate", "maturityDate")))
FORBIDDEN = (*M.FORBIDDEN, "planExpansionAllowed")


def annual_url(year):
    return (M.URL.replace("01%2F01%2F2018", "01%2F01%2F" + str(year))
            .replace("02%2F01%2F2018", "01%2F01%2F" + str(year + 1))
            .replace("pagesize=100&", "pagesize=2000&").replace("recordendindex=100&", "recordendindex=2000&")
            .replace(M.CALLBACK, "QuantMatrixTreasury" + str(year)))


PLAN = tuple({"ordinal": ordinal, "year": year, "callback": "QuantMatrixTreasury" + str(year),
              "name": "treasury-" + str(year) + ".response.raw", "url": annual_url(year)}
             for ordinal, year in enumerate(range(2018, 2026), 1))
BODY_NAMES = {entry["name"] for entry in PLAN}
NAMES = BODY_NAMES | {"intent.json", "receipt.json"}
PINS = {
    "parentJanuaryRaw": (M.ROOT / M.BODY_NAME, "2a13df5e82b1594ddf42655a2509a5e603ad3c15ca0ab8780ecf420f55f98748"),
    "parentJanuaryReceipt": (M.ROOT / "receipt.json", "685fbcdd452b63890ce062d1c02769a15dada1ffbeb2ef0af3ba5996412b5e99"),
    "parentJanuaryIntent": (M.ROOT / "intent.json", "8d44e54ea1a62a54c40dbf5ae37a53ef4d83aab689283044824284879e353ced"),
    "annualProtocolReview": (PROJECT / "reports/treasury-auction-history-2018-2025-protocol-review-20261023.md", "93a3c294614a2f60de0464cffaf92b633eda2b9a1f04a0e0ba808718ed985e2e"),
}


def verify_prereg(expected):
    require(LOCKED and type(JAN_AUDIT_SHA) is str and re.fullmatch(r"[0-9a-f]{64}", JAN_AUDIT_SHA), "JANUARY_AUDIT_NOT_FROZEN")
    raw = bounded_read(PREREG, METADATA_LIMIT)
    require(expected == PREREG_SHA and digest(raw) == expected, "PREREG_SOURCE_OR_ARGUMENT")
    urls = [match.group(1) for line in raw.decode("utf-8").splitlines()
            if (match := re.fullmatch(r"`(https://[^`]+)`", line))]
    require(urls == [entry["url"] for entry in PLAN], "EXACT_EIGHT_URLS_NOT_IN_PREREG")
    return {"path": str(PREREG), "sha256": expected}


def sources():
    verify_prereg(PREREG_SHA)
    parent = M.sources()
    result = {"parentJanuary." + key: value for key, value in parent.items()}
    result["parentJanuaryPrereg"] = M.verify_prereg(M.PREREG_SHA)
    for key, (path, expected) in {**PINS, "januarySourceAudit": (JAN_AUDIT, JAN_AUDIT_SHA)}.items():
        require(digest(bounded_read(path, BODY_LIMIT)) == expected, "PARENT_SOURCE_DRIFT_" + key)
        result[key] = {"path": str(path), "sha256": expected}
    receipt = json.loads(bounded_read(PINS["parentJanuaryReceipt"][0], M.METADATA_LIMIT))
    intent = json.loads(bounded_read(PINS["parentJanuaryIntent"][0], M.METADATA_LIMIT))
    require(receipt.get("identity") == intent.get("identity") == M.IDENTITY
            and receipt.get("sourceFiles") == intent.get("sourceFiles") == parent
            and receipt.get("preregistration") == intent.get("preregistration") == result["parentJanuaryPrereg"]
            and receipt.get("accepted") is True and receipt.get("sourceShapePass") is True
            and receipt.get("workerCompletionConfirmed") is True and receipt.get("requestCount") == 1,
            "PARENT_JANUARY_CAPTURE_CLOSURE")
    raw_path = PINS["parentJanuaryRaw"][0]
    require(receipt.get("body") == {"path": str(raw_path), "bytes": raw_path.stat().st_size,
            "sha256": PINS["parentJanuaryRaw"][1], "complete": True}, "PARENT_JANUARY_RAW_IDENTITY")
    for key, path in (("captureScript", Path(__file__).resolve()), ("syntheticTests", TEST)):
        result[key] = {"path": str(path), "sha256": digest(bounded_read(path, BODY_LIMIT))}
    return result


def parse_jsonp(raw, callback):
    require(0 < len(raw) <= BODY_LIMIT, "JSONP_BODY_SIZE")
    require(type(callback) is str and re.fullmatch(r"QuantMatrixTreasury20(?:1[89]|2[0-5])", callback), "FROZEN_YEAR_CALLBACK")
    try:
        text = raw.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        raise ContractError("JSONP_NOT_STRICT_UTF8") from None
    match = re.fullmatch(re.escape(callback) + r"[ \t\r\n]*\(([\s\S]*)\)[ \t\r\n]*;?", text.lstrip("\ufeff").strip(" \t\r\n"))
    require(match is not None, "FIXED_CALLBACK_WRAPPER_REQUIRED")
    def pairs(values):
        obj = {}
        for key, value in values:
            require(key not in obj, "DUPLICATE_JSON_KEY")
            obj[key] = value
        return obj
    def constant(_):
        raise ContractError("JSON_NONFINITE_CONSTANT")
    try:
        return json.loads(match.group(1), object_pairs_hook=pairs, parse_float=Decimal, parse_constant=constant)
    except ContractError:
        raise
    except (ValueError, ArithmeticError, RecursionError):
        raise ContractError("STRICT_JSON_REQUIRED") from None


def source_shape(parsed, year):
    summary = {"year": year, "rootType": M.json_type(parsed), "timezoneShape": "UNVERIFIED"}
    def verdict(status):
        return {"sourceShapePass": status == "PASS_ANNUAL_METADATA_SHAPE", "sourceShapeStatus": status, "shapeSummary": summary}
    if type(parsed) is not dict:
        return verdict("STOP_ROOT_NOT_OBJECT")
    count, rows = parsed.get("totalResultsCount"), parsed.get("securityList")
    summary.update(countType=M.json_type(count), securityListType=M.json_type(rows), rootFieldCount=len(parsed))
    if type(rows) is not list:
        return verdict("STOP_SECURITY_LIST_NOT_ARRAY")
    summary["rowCount"] = len(rows)
    if len(rows) > 2000 or any(type(row) is not dict for row in rows):
        return verdict("STOP_PAGE_OVER_2000_OR_ROW_NOT_OBJECT")
    summary["fieldPresence"] = {key: {"present": sum(key in row for row in rows),
        "missing": sum(key not in row for row in rows), "null": sum(key in row and row[key] is None for row in rows),
        "empty": sum(key in row and type(row[key]) in (str, list, dict) and not row[key] for row in rows),
        "types": sorted({M.json_type(row[key]) for row in rows if key in row})} for key in sorted(EXPECTED_FIELDS)}
    diagnostics = {key: [] for key in ("invalidDate", "outOfScope", "invalidIdentity", "duplicateIdentity", "duplicateRow", "conflictingMetadata")}
    valid_dates, seen = [], {}
    for index, row in enumerate(rows):
        value, calendar_date = row.get("competitiveAuctionCloseDate"), None
        try:
            require(type(value) is str and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}(?:T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})?)?", value), "ISO_DATE_LITERAL")
            if len(value) > 10:
                datetime.fromisoformat(value)  # Validate literal only; never convert timezone.
            calendar_date = date.fromisoformat(value[:10])
            valid_dates.append(calendar_date)
            if calendar_date.year != year:
                diagnostics["outOfScope"].append(index)
        except (ContractError, ValueError):
            diagnostics["invalidDate"].append(index)
        cusip = row.get("cusip")
        if type(cusip) is not str or not cusip.strip() or calendar_date is None:
            diagnostics["invalidIdentity"].append(index)
        else:
            key = (cusip, calendar_date)
            if key in seen:
                diagnostics["duplicateIdentity"].append(index)
                diagnostics["duplicateRow" if row == seen[key] else "conflictingMetadata"].append(index)
            else:
                seen[key] = row
    summary["dateMetadata"] = {"calendarMinimum": min(valid_dates).isoformat() if valid_dates else None,
        "calendarMaximum": max(valid_dates).isoformat() if valid_dates else None, "timezoneShape": "UNVERIFIED"}
    summary["diagnostics"] = {key: {"count": len(indices), "rowIndices": indices[:32], "indicesTruncated": len(indices) > 32}
                              for key, indices in diagnostics.items()}
    if type(count) is not int or not 0 < count == len(rows) <= 2000:
        return verdict("STOP_COUNT_TYPE_EMPTY_MISMATCH_OR_PAGINATED")
    if any(diagnostics.values()):
        return verdict("STOP_DATE_SCOPE_IDENTITY_OR_DUPLICATE_METADATA")
    return verdict("PASS_ANNUAL_METADATA_SHAPE")


class Writer(M.J.Writer):
    def usage(self):
        H.directory_chain(self.root)
        body = metadata = 0
        for path in self.root.iterdir():
            info = path.lstat()
            require(path.name in NAMES and stat.S_ISREG(info.st_mode) and not path.is_symlink()
                    and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT, "OUTPUT_FILE_BOUNDARY")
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
        require(used + len(raw) <= (METADATA_LIMIT if name == "receipt.json" else METADATA_LIMIT // 4), "OUTPUT_METADATA_CAP")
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
    return {"bytes": count, "overflow": overflow, "incomplete": incomplete, "complete": not overflow and not incomplete}


def make_intent(prereg, source_files):
    return {"identity": IDENTITY, "requests": list(PLAN), "method": "GET", "supervisorPid": os.getpid(),
            "preregistration": prereg, "sourceFiles": source_files, "startedAtUtc": now(),
            "bodyLimitEach": BODY_LIMIT, "metadataLimit": METADATA_LIMIT, "requestBudget": 8, "auctionDataRequestsAllowed": True,
            "requestTimeoutSeconds": TIMEOUT_SECONDS, "supervisorDeadlineSeconds": SUPERVISOR_SECONDS,
            **{key: False for key in FORBIDDEN}, "budget": {"reservedBytes": TOTAL_LIMIT,
                "previousConservativeRemainingBytes": PREVIOUS_REMAINING, "remainingConservativeBytes": REMAINING, "refundOnFailure": False}}


def base_receipt(intent):
    return {"identity": IDENTITY, "status": "STOP_ANNUAL_SOURCE_CAPTURE", "accepted": False,
            "requests": list(PLAN), "method": "GET", "sourceFiles": intent["sourceFiles"], "preregistration": intent["preregistration"],
            "budget": intent["budget"], "requestCount": 0, "requestCountUpperBound": 8, "workerCompletionConfirmed": True,
            "captureComplete": False, "completedCount": 0, "metadataPassedCount": 0, "sourceShapePass": False,
            "stoppedAtOrdinal": None, "stoppedAtYear": None, "responses": [], "historicalDataRequests": 0,
            "currentDataRequests": 0, "automaticLinkedRequests": 0, "formSubmissions": 0, "pdfRequests": 0,
            "javascriptExecuted": False, "marketDataRead": False, "pnlComputed": False, "amountsInterpreted": False,
            "historicalInventoryCertified": False, "historicalPublicationTimesCertified": False}


def fetch_source(entry, writer, opener):
    item = {**entry, "requestCount": 0, "accepted": False, "captureComplete": False,
            "sourceShapePass": False, "sourceShapeStatus": "NOT_EVALUATED", "shapeSummary": None, "body": None}
    path = writer.root / entry["name"]
    try:
        request = urllib.request.Request(entry["url"], method="GET", headers={"Accept": ", ".join(sorted(MIMES)),
            "Accept-Encoding": "identity", "User-Agent": "QuantMatrix-source-diagnostic-readonly/1.0"})
        with path.open("xb") as sink:
            try:
                item["requestCount"] = 1
                try:
                    response = opener.open(request, timeout=TIMEOUT_SECONDS)
                except urllib.error.HTTPError as error:
                    response = error
                with response:
                    mime, encoding = response.headers.get("Content-Type", ""), response.headers.get("Content-Encoding", "identity")
                    length, location = response.headers.get("Content-Length"), response.headers.get("Location")
                    item.update(httpStatus=response.status, responseUrl=response.geturl(), location=location[:2048] if location is not None else None,
                                locationTruncated=location is not None and len(location) > 2048)
                    require(len(mime) <= 1024 and len(encoding) <= 128 and (length is None or len(length) <= 32), "HEADER_SIZE")
                    declared = int(length) if length is not None and re.fullmatch(r"[0-9]+", length) else None
                    item.update(contentType=mime, contentEncoding=encoding, declaredContentLength=length)
                    transfer = copy_body(response, sink, declared)
                    item.update(transfer=transfer, captureComplete=transfer["complete"])
                    require(length is None or declared is not None, "CONTENT_LENGTH_INVALID")
                    require(not item["locationTruncated"], "LOCATION_HEADER_SIZE")
                    require(response.status == 200 and response.geturl() == entry["url"], "HTTP_STATUS_OR_REDIRECT")
                    require(encoding.lower() in ("", "identity") and mime.lower().split(";")[0].strip() in MIMES, "CONTENT_TYPE_OR_ENCODING")
                    require(transfer["complete"] and transfer["bytes"] > 0, "INCOMPLETE_OR_OVERSIZED_JSONP")
            finally:
                sink.flush()
                os.fsync(sink.fileno())
        parsed = parse_jsonp(bounded_read(path, BODY_LIMIT), entry["callback"])
        item["accepted"] = True
        item.update(source_shape(parsed, entry["year"]))
    except Exception as error:
        item["error"] = str(error) if type(error) is ContractError else "SOURCE_TRANSPORT_OR_PARSE_EXCEPTION"
        item["errorType"] = type(error).__name__
    finally:
        if path.exists():
            raw = bounded_read(path, BODY_LIMIT)
            item["body"] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw), "complete": item["captureComplete"]}
    return item


def capture_plan(intent, writer, opener, source_reader=sources):
    receipt = base_receipt(intent)
    receipt["startedAtUtc"] = now()
    try:
        for entry in PLAN:
            require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_BEFORE_REQUEST")
            receipt.update(stoppedAtOrdinal=entry["ordinal"], stoppedAtYear=entry["year"])
            item = fetch_source(entry, writer, opener)
            receipt["responses"].append(item)
            receipt["requestCount"] += item["requestCount"]
            receipt["historicalDataRequests"] = receipt["requestCount"]
            receipt["completedCount"] += int(item["accepted"])
            receipt["metadataPassedCount"] += int(item["sourceShapePass"])
            if not item["accepted"] or not item["sourceShapePass"]:
                receipt["status"] = "STOP_BYTE_SOURCE_FAILURE" if not item["accepted"] else "STOP_ANNUAL_METADATA_SHAPE"
                break
            require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_DURING_CAPTURE")
        else:
            receipt.update(sourceShapePass=True, stoppedAtOrdinal=None, stoppedAtYear=None,
                           status="PASS_COMPLETE_ANNUAL_BYTE_AND_METADATA_SOURCES")
    except Exception as error:
        receipt["error"] = str(error) if type(error) is ContractError else "SOURCE_CHECK_EXCEPTION"
        receipt["errorType"] = type(error).__name__
    receipt["accepted"] = len(receipt["responses"]) == 8 and receipt["completedCount"] == 8
    receipt["captureComplete"] = len(receipt["responses"]) == 8 and all(item["captureComplete"] for item in receipt["responses"])
    receipt["finishedAtUtc"] = now()
    return receipt


def validate_worker_intent(intent, prereg, source_files):
    expected = make_intent(prereg, source_files)
    require(intent.get("supervisorPid") == os.getppid() and all(intent.get(key) is False for key in FORBIDDEN), "SUPERVISOR_REQUIRED")
    for key in expected.keys() - {"startedAtUtc", "supervisorPid"}:
        require(intent.get(key) == expected[key], "SUPERVISOR_INTENT_" + key)


def validate_worker_receipt(receipt, intent, writer):
    for key in ("identity", "requests", "method", "sourceFiles", "preregistration", "budget"):
        require(receipt.get(key) == base_receipt(intent)[key], "WORKER_RECEIPT_IDENTITY")
    require(type(receipt.get("requestCount")) is int and 0 <= receipt["requestCount"] <= 8
            and receipt.get("historicalDataRequests") == receipt["requestCount"] and receipt.get("requestCountUpperBound") == 8
            and receipt.get("workerCompletionConfirmed") is True, "WORKER_COUNT_OR_COMPLETION")
    require(all(receipt.get(key) == 0 for key in ("currentDataRequests", "automaticLinkedRequests", "formSubmissions", "pdfRequests"))
            and all(receipt.get(key) is False for key in ("javascriptExecuted", "marketDataRead", "pnlComputed", "amountsInterpreted",
                                                       "historicalInventoryCertified", "historicalPublicationTimesCertified")), "WORKER_SCOPE_BOUNDARY")
    responses = receipt.get("responses")
    require(type(responses) is list and len(responses) == receipt["requestCount"], "WORKER_RESPONSE_COUNT")
    require({path.name for path in writer.root.iterdir() if path.name in BODY_NAMES} == {entry["name"] for entry in PLAN[:len(responses)]}, "WORKER_FILE_PLAN_PREFIX")
    for entry, item in zip(PLAN, responses):
        require(all(item.get(key) == entry[key] for key in entry) and type(item.get("requestCount")) is int and item["requestCount"] == 1
                and all(type(item.get(key)) is bool for key in ("accepted", "captureComplete", "sourceShapePass")), "WORKER_RESPONSE_ORDER")
        raw = bounded_read(writer.root / entry["name"], BODY_LIMIT)
        require(item.get("body") == {"path": str(writer.root / entry["name"]), "bytes": len(raw),
                "sha256": digest(raw), "complete": item["captureComplete"]}, "WORKER_RAW_HASH")
        if item["accepted"]:
            require(item["captureComplete"] and item.get("httpStatus") == 200 and item.get("responseUrl") == entry["url"]
                    and item.get("contentEncoding", "").lower() in ("", "identity")
                    and item.get("contentType", "").lower().split(";")[0].strip() in MIMES, "WORKER_BYTE_ACCEPTANCE")
            shape = source_shape(parse_jsonp(raw, entry["callback"]), entry["year"])
            require(all(item.get(key) == value for key, value in shape.items()), "WORKER_SHAPE_METADATA")
    require(all(item["accepted"] and item["sourceShapePass"] for item in responses[:-1]), "WORKER_DID_NOT_STOP_AT_FIRST_FAILURE")
    require(type(receipt.get("completedCount")) is int and type(receipt.get("metadataPassedCount")) is int
            and receipt["completedCount"] == sum(item["accepted"] for item in responses)
            and receipt["metadataPassedCount"] == sum(item["sourceShapePass"] for item in responses), "WORKER_STAGE_COUNTS")
    expected_byte = len(responses) == 8 and all(item["accepted"] for item in responses)
    expected_shape = len(responses) == 8 and all(item["accepted"] and item["sourceShapePass"] for item in responses)
    require(receipt.get("accepted") is expected_byte and receipt.get("sourceShapePass") is expected_shape, "WORKER_PLAN_ACCEPTANCE")
    require(receipt.get("captureComplete") is (len(responses) == 8 and all(item["captureComplete"] for item in responses)), "WORKER_TRANSFER_COMPLETION")
    if expected_shape:
        require(receipt.get("stoppedAtOrdinal") is None and receipt.get("stoppedAtYear") is None
                and receipt.get("status") == "PASS_COMPLETE_ANNUAL_BYTE_AND_METADATA_SOURCES", "WORKER_PLAN_COMPLETION")
    writer.usage()


def supervise(intent, writer, runner=subprocess.run, source_reader=sources):
    command = [sys.executable, "-B", str(Path(__file__).resolve()), "--worker", "--prereg-sha256", PREREG_SHA]
    try:
        result = runner(command, capture_output=True, text=True, timeout=SUPERVISOR_SECONDS, check=False,
                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        require(result.returncode == 0 and len(result.stdout.encode("utf-8")) <= METADATA_LIMIT, "WORKER_RESULT")
        receipt = json.loads(result.stdout)
        validate_worker_receipt(receipt, intent, writer)
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_AFTER_WORKER")
    except subprocess.TimeoutExpired:
        receipt = base_receipt(intent)
        receipt["status"] = "STOP_WORKER_TIMEOUT"
        receipt["workerCompletionConfirmed"] = False
    except Exception:
        receipt = base_receipt(intent)
        receipt["status"] = "STOP_WORKER_RESULT_INVALID"
        receipt["workerCompletionConfirmed"] = False
    if not receipt["workerCompletionConfirmed"]:
        receipt.update(requestCount=None, historicalDataRequests=None, completedCount=None, metadataPassedCount=None, responses=[])
        for entry in PLAN:
            path = writer.root / entry["name"]
            if path.exists():
                raw = bounded_read(path, BODY_LIMIT)
                receipt["responses"].append({**entry, "accepted": False, "body": {
                    "path": str(path), "bytes": len(raw), "sha256": digest(raw), "complete": False}})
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
        prereg, source_files = verify_prereg(args.prereg_sha256), sources()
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
        print(json.dumps({key: receipt[key] for key in ("identity", "status", "accepted", "sourceShapePass", "requestCount", "metadataPassedCount")}))
        return 0 if receipt["accepted"] and receipt["sourceShapePass"] else 1
    except Exception as error:
        print(json.dumps({"identity": IDENTITY, "status": "STOP_PREFLIGHT",
                          "error": str(error) if type(error) is ContractError else "PREFLIGHT_EXCEPTION"}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
