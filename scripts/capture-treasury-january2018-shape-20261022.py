"""One frozen January2018 JSONP source probe; inert JSON and metadata only.

Import performs no HTTP. Byte acceptance and source-shape acceptance are separate.
Only a parent-bound worker may issue the sole exact request after all pins close.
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
HELPER = PROJECT / "scripts/capture-treasury-jqx-wire-source-20261022.py"
HELPER_SHA = "cac882f093cc8591d20b55089848468cb539ddc284a49e8b5d15715ff2053edd"
if hashlib.sha256(HELPER.read_bytes()).hexdigest() != HELPER_SHA:
    raise ValueError("FROZEN_HELPER_SOURCE_DRIFT")
_spec = importlib.util.spec_from_file_location("treasury_january_frozen_helpers", HELPER)
J = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(J)
H = J.H
ContractError, require = H.ContractError, H.require
digest, bounded_read, now = H.digest, H.bounded_read, H.now
require(digest(bounded_read(HELPER, J.BODY_LIMIT)) == HELPER_SHA, "FROZEN_HELPER_CHANGED_DURING_IMPORT")

IDENTITY = "TREASURY_JANUARY2018_SHAPE_PROBE_20261022_V1"
CALLBACK = "QuantMatrixTreasuryJanuary2018"
URL = "https://www.treasurydirect.gov/TA_WS/securities/jqsearch?format=jsonp&competitiveAuctionCloseDateoperator=and&filtervalue0=01%2F01%2F2018&filtercondition0=GREATER_THAN_OR_EQUAL&filteroperator0=0&filterdatafield0=competitiveAuctionCloseDate&filtervalue1=02%2F01%2F2018&filtercondition1=LESS_THAN&filteroperator1=0&filterdatafield1=competitiveAuctionCloseDate&filterscount=2&groupscount=0&sortdatafield=competitiveAuctionCloseDate&sortorder=asc&pagenum=0&pagesize=100&recordstartindex=0&recordendindex=100&callback=QuantMatrixTreasuryJanuary2018"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\treasury-january2018-shape-20261022")
PREREG = PROJECT / "reports/treasury-january2018-shape-20261022-prereg.md"
PREREG_SHA = "2fc12fa066c618012ec03015733a5525983db861d70f3a7dd58f696b720c16fd"
WIRE_AUDIT = PROJECT / "reports/treasury-jqx-wire-source-audit-20261022.md"
WIRE_AUDIT_SHA = "d74b94c2402f16f91aafaad7f93c3ed1a2a1b4e37dbbf89672fd2d300014a1be"
LOCKED = True
TEST = PROJECT / "tests/test_capture_treasury_january2018_shape_20261022.py"
BODY_NAME = "january2018.response.raw"
BODY_LIMIT, METADATA_LIMIT = 2097152, 65536
TOTAL_LIMIT = BODY_LIMIT + METADATA_LIMIT
TIMEOUT_SECONDS, SUPERVISOR_SECONDS = 20, 60
PREVIOUS_REMAINING, REMAINING = 1138987874, 1136825186
NAMES = {BODY_NAME, "intent.json", "receipt.json"}
FORBIDDEN = (*(key for key in H.FORBIDDEN if key != "auctionDataRequestsAllowed"),
             "additionalAuctionDataRequestsAllowed", "paginationAllowed", "alternativeRequestsAllowed", "amountInterpretationAllowed")
MIMES = H.JS_MIMES | {"application/json", "text/json"}
PINS = {
    "parentJqxRaw1": (J.ROOT / "jqxdata.response.raw", "efccd8649ad81a2056775bc883e9299aff588247a40ac2519a41124179aaa335"),
    "parentJqxRaw2": (J.ROOT / "jqxgrid.response.raw", "b0ff37f3a034e145769464c49decb3676876c2e5a1042e633e81ee4c8ef2d9eb"),
    "parentJqxRaw3": (J.ROOT / "jqxgrid.filter.response.raw", "00efbe62154bcbb2cc6398e771e9160c02e6541cdb12c2577f901344ce69e6b4"),
    "parentJqxReceipt": (J.ROOT / "receipt.json", "4ac4ec3d3335dc073822627476e3a12e12710daafc6df4e71f76693696bc37ee"),
    "parentJqxIntent": (J.ROOT / "intent.json", "50cd642e84c9cfbb0a0366a665b30539a8048c91b645f0f5ea2fc82e5c4ef7b7"),
    "parentJqxResultAudit": (PROJECT / "reports/treasury-jqx-capture-result-audit-20261022.md", "819b981d852382dc80f1c7433737fede48fc0d2b04f66dcaf746dddcead139c3"),
}
EXPECTED_FIELDS = (
    "cusip", "securityType", "securityTerm", "competitiveAuctionCloseDate", "competitiveAuctionCloseTime",
    "issueDate", "originalSecurityTerm", "reopening", "floatingRate", "inflationProtected",
    "treasuryAuctionResultsPressReleaseFileName", "treasuryAuctionResultsXmlFileName",
    "treasuryOfferingAnnouncementPressReleaseFileName", "treasuryOfferingAnnouncementXmlFileName",
    "bidToCoverRatio", "directBiddersCompetitiveParAwarded", "directBiddersCompetitiveParRecognized",
    "indirectBiddersCompetitiveParAwarded", "indirectBiddersCompetitiveParRecognized",
    "primaryDealersCompetitiveParAwarded", "primaryDealersCompetitiveParRecognized",
    "subtotalCompetitiveParAwardedInsideOfOfferingAmount", "subtotalCompetitiveParAwardedOutsideOfOfferingAmount",
    "directBiddersNoncompetitiveParAwarded", "directBiddersNoncompetitiveParRecognized",
    "indirectBiddersNoncompetitiveParAwarded", "indirectBiddersNoncompetitiveParRecognized",
    "primaryDealersNoncompetitiveParAwarded", "primaryDealersNoncompetitiveParRecognized",
    "retailNoncompetitiveParAwarded", "retailNoncompetitiveParRecognized",
    "somaNoncompetitiveParAwarded", "somaNoncompetitiveParRecognized",
    "fimaNoncompetitiveParAwarded", "fimaNoncompetitiveParRecognized",
    "offeringAmount", "grandTotalParAwarded", "grandTotalParRecognized",
    "totalParAwardedInsideOfOfferingAmount", "totalParAwardedOutsideOfOfferingAmount",
)


def verify_prereg(expected):
    require(LOCKED and type(WIRE_AUDIT_SHA) is str and re.fullmatch(r"[0-9a-f]{64}", WIRE_AUDIT_SHA),
            "WIRE_AUDIT_NOT_FROZEN")
    raw = bounded_read(PREREG, METADATA_LIMIT)
    require(expected == PREREG_SHA and digest(raw) == expected, "PREREG_SOURCE_OR_ARGUMENT")
    require(raw.decode("utf-8").count("`" + URL + "`") == 1, "EXACT_URL_NOT_IN_PREREG")
    return {"path": str(PREREG), "sha256": expected}


def sources():
    verify_prereg(PREREG_SHA)
    parent = J.sources()
    result = {"parentJqx." + key: value for key, value in parent.items()}
    result["parentJqxPrereg"] = J.verify_prereg(J.PREREG_SHA)
    for key, (path, expected) in {**PINS, "wireAudit": (WIRE_AUDIT, WIRE_AUDIT_SHA)}.items():
        require(digest(bounded_read(path, BODY_LIMIT)) == expected, "PARENT_SOURCE_DRIFT_" + key)
        result[key] = {"path": str(path), "sha256": expected}
    receipt = json.loads(bounded_read(PINS["parentJqxReceipt"][0], J.METADATA_LIMIT))
    intent = json.loads(bounded_read(PINS["parentJqxIntent"][0], J.METADATA_LIMIT))
    require(receipt.get("identity") == intent.get("identity") == J.IDENTITY
            and receipt.get("sourceFiles") == intent.get("sourceFiles") == parent
            and receipt.get("preregistration") == intent.get("preregistration") == result["parentJqxPrereg"]
            and receipt.get("accepted") is True and receipt.get("workerCompletionConfirmed") is True
            and receipt.get("requestCount") == receipt.get("completedCount") == 3
            and receipt.get("requests") == intent.get("requests") == list(J.PLAN), "PARENT_CAPTURE_CLOSURE")
    for entry, item in zip(J.PLAN, receipt.get("responses", [])):
        raw = bounded_read(J.ROOT / entry["name"], J.BODY_LIMIT)
        require(item.get("body") == {"path": str(J.ROOT / entry["name"]), "bytes": len(raw),
                "sha256": digest(raw), "complete": True} and item.get("accepted") is True,
                "PARENT_RAW_IDENTITY")
    for key, path in (("captureScript", Path(__file__).resolve()), ("syntheticTests", TEST)):
        result[key] = {"path": str(path), "sha256": digest(bounded_read(path, BODY_LIMIT))}
    return result


def parse_jsonp(raw):
    require(0 < len(raw) <= BODY_LIMIT, "JSONP_BODY_SIZE")
    try:
        text = raw.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        raise ContractError("JSONP_NOT_STRICT_UTF8") from None
    match = re.fullmatch(re.escape(CALLBACK) + r"[ \t\r\n]*\(([\s\S]*)\)[ \t\r\n]*;?",
                         text.lstrip("\ufeff").strip(" \t\r\n"))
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


def json_type(value):
    if value is None:
        return "null"
    return {bool: "boolean", int: "integer", Decimal: "number", str: "string",
            list: "array", dict: "object"}.get(type(value), "unsupported")


def source_shape(parsed):
    summary = {"rootType": json_type(parsed), "timezoneShape": "UNVERIFIED"}
    def verdict(status):
        return {"sourceShapePass": status == "PASS_JANUARY2018_METADATA_SHAPE",
                "sourceShapeStatus": status, "shapeSummary": summary}
    if type(parsed) is not dict:
        return verdict("STOP_ROOT_NOT_OBJECT")
    count, rows = parsed.get("totalResultsCount"), parsed.get("securityList")
    summary.update(countType=json_type(count), securityListType=json_type(rows), rootFieldCount=len(parsed),
                   rootFieldTypes={key: json_type(parsed[key]) for key in ("totalResultsCount", "securityList") if key in parsed})
    if type(rows) is not list:
        return verdict("STOP_SECURITY_LIST_NOT_ARRAY")
    summary["rowCount"] = len(rows)
    if len(rows) > 100:
        return verdict("STOP_PAGE_EXCEEDS_100")
    if any(type(row) is not dict for row in rows):
        return verdict("STOP_ROW_NOT_OBJECT")
    # Fixed-name coverage keeps arbitrary response keys within the metadata cap.
    observed_fields = set().union(*(set(row) for row in rows))
    fields = sorted(EXPECTED_FIELDS)
    summary.update(observedRowFieldCount=len(observed_fields),
                   unknownRowFieldCount=len(observed_fields.difference(EXPECTED_FIELDS)))
    summary["fieldPresence"] = {key: {"present": sum(key in row for row in rows),
        "missing": sum(key not in row for row in rows), "null": sum(key in row and row[key] is None for row in rows),
        "types": sorted({json_type(row[key]) for row in rows if key in row})} for key in fields}
    dates = {"field": "competitiveAuctionCloseDate", "presentCount": 0, "validJanuaryCount": 0,
             "invalidRowIndices": [], "outOfScopeRowIndices": [], "timezoneShape": "UNVERIFIED"}
    identities = {"invalidIdentityRowIndices": [], "duplicateIdentityRowIndices": [], "duplicateRowIndices": []}
    seen = set()
    for index, row in enumerate(rows):
        value = row.get("competitiveAuctionCloseDate")
        dates["presentCount"] += int("competitiveAuctionCloseDate" in row)
        calendar_date = None
        try:
            require(type(value) is str and re.fullmatch(
                r"[0-9]{4}-[0-9]{2}-[0-9]{2}(?:T[0-9]{2}:[0-9]{2}:[0-9]{2}"
                r"(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})?)?", value), "ISO_DATE_LITERAL")
            if len(value) > 10:
                datetime.fromisoformat(value)  # Validate the clock only; never convert its timezone.
            calendar_date = date.fromisoformat(value[:10])
            if date(2018, 1, 1) <= calendar_date < date(2018, 2, 1):
                dates["validJanuaryCount"] += 1
            else:
                dates["outOfScopeRowIndices"].append(index)
        except (ContractError, ValueError):
            dates["invalidRowIndices"].append(index)
        cusip = row.get("cusip")
        if type(cusip) is not str or not cusip.strip() or calendar_date is None:
            identities["invalidIdentityRowIndices"].append(index)
        else:
            key = (cusip, calendar_date)
            if key in seen:
                identities["duplicateIdentityRowIndices"].append(index)
            seen.add(key)
        if any(row == previous for previous in rows[:index]):
            identities["duplicateRowIndices"].append(index)
    summary.update(dateMetadata=dates, identityMetadata=identities)
    if type(count) is not int:
        return verdict("STOP_TOTAL_COUNT_NOT_JSON_INTEGER")
    if not 0 < count == len(rows) <= 100:
        return verdict("STOP_COUNT_MISMATCH_EMPTY_OR_PAGINATED")
    if dates["invalidRowIndices"] or dates["outOfScopeRowIndices"]:
        return verdict("STOP_DATE_METADATA_OUTSIDE_JANUARY2018_OR_INVALID")
    if any(identities.values()):
        return verdict("STOP_IDENTITY_OR_DUPLICATE_METADATA")
    return verdict("PASS_JANUARY2018_METADATA_SHAPE")


class Writer(J.Writer):
    def usage(self):
        H.directory_chain(self.root)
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
        require(name in {"intent.json", "receipt.json"}, "OUTPUT_NAME")
        _, used = self.usage()
        raw = json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode("utf-8")
        require(used + len(raw) <= (METADATA_LIMIT if name == "receipt.json" else METADATA_LIMIT // 2), "OUTPUT_METADATA_CAP")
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


def make_intent(prereg, source_files):
    return {"identity": IDENTITY, "url": URL, "method": "GET", "callback": CALLBACK, "supervisorPid": os.getpid(),
            "preregistration": prereg, "sourceFiles": source_files, "startedAtUtc": now(),
            "bodyLimit": BODY_LIMIT, "metadataLimit": METADATA_LIMIT, "requestBudget": 1, "auctionDataRequestsAllowed": True,
            "requestTimeoutSeconds": TIMEOUT_SECONDS, "supervisorDeadlineSeconds": SUPERVISOR_SECONDS,
            **{key: False for key in FORBIDDEN},
            "budget": {"reservedBytes": TOTAL_LIMIT, "previousConservativeRemainingBytes": PREVIOUS_REMAINING,
                       "remainingConservativeBytes": REMAINING, "refundOnFailure": False}}


def base_receipt(intent):
    return {"identity": IDENTITY, "status": "STOP_JSONP_SOURCE_CAPTURE", "accepted": False,
            "url": URL, "method": "GET", "callback": CALLBACK, "sourceFiles": intent["sourceFiles"],
            "preregistration": intent["preregistration"], "budget": intent["budget"], "requestCount": 0,
            "requestCountUpperBound": 1, "workerCompletionConfirmed": True, "captureComplete": False, "body": None,
            "sourceShapePass": False, "sourceShapeStatus": "NOT_EVALUATED", "shapeSummary": None,
            "javascriptExecuted": False, "automaticLinkedRequests": 0, "formSubmissions": 0,
            "auctionDataRequests": 0, "currentDataRequests": 0, "pdfRequests": 0, "marketDataRead": False, "pnlComputed": False,
            "amountsInterpreted": False, "historicalInventoryCertified": False, "historicalPublicationTimesCertified": False}


def capture_once(intent, writer, opener, source_reader=sources):
    receipt = base_receipt(intent)
    receipt["startedAtUtc"] = now()
    path = writer.root / BODY_NAME
    try:
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_BEFORE_REQUEST")
        request = urllib.request.Request(URL, method="GET", headers={"Accept": ", ".join(sorted(MIMES)),
            "Accept-Encoding": "identity", "User-Agent": "QuantMatrix-source-diagnostic-readonly/1.0"})
        with path.open("xb") as sink:
            try:
                receipt["requestCount"], receipt["auctionDataRequests"] = 1, 1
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
                    declared = int(length) if length is not None and re.fullmatch(r"[0-9]+", length) else None
                    receipt.update(contentType=mime, contentEncoding=encoding, declaredContentLength=length)
                    transfer = copy_body(response, sink, declared)
                    receipt.update(transfer=transfer, captureComplete=transfer["complete"])
                    require(length is None or declared is not None, "CONTENT_LENGTH_INVALID")
                    require(not receipt["locationTruncated"], "LOCATION_HEADER_SIZE")
                    require(response.status == 200 and response.geturl() == URL, "HTTP_STATUS_OR_REDIRECT")
                    require(encoding.lower() in ("", "identity") and mime.lower().split(";")[0].strip() in MIMES,
                            "CONTENT_TYPE_OR_ENCODING")
                    require(transfer["complete"] and transfer["bytes"] > 0, "INCOMPLETE_OR_OVERSIZED_JSONP")
            finally:
                sink.flush()
                os.fsync(sink.fileno())
        parsed = parse_jsonp(bounded_read(path, BODY_LIMIT))
        receipt.update(source_shape(parsed))
        receipt["byteValidation"] = {"strictUtf8": True, "fixedCallback": CALLBACK, "strictJson": True, "javascriptExecuted": False}
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_DURING_REQUEST")
        receipt.update(accepted=True, status="PASS_COMPLETE_FIXED_CALLBACK_STRICT_JSON_SOURCE")
    except Exception as error:
        receipt["error"] = str(error) if type(error) is ContractError else "SOURCE_TRANSPORT_OR_PARSE_EXCEPTION"
        receipt["errorType"] = type(error).__name__
    finally:
        if path.exists():
            raw = bounded_read(path, BODY_LIMIT)
            receipt["body"] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw), "complete": receipt["captureComplete"]}
    receipt["finishedAtUtc"] = now()
    return receipt


def validate_worker_intent(intent, prereg, source_files):
    expected = make_intent(prereg, source_files)
    require(intent.get("supervisorPid") == os.getppid() and all(intent.get(key) is False for key in FORBIDDEN), "SUPERVISOR_REQUIRED")
    for key in expected.keys() - {"startedAtUtc", "supervisorPid"}:
        require(intent.get(key) == expected[key], "SUPERVISOR_INTENT_" + key)


def supervise(intent, writer, runner=subprocess.run, source_reader=sources):
    command = [sys.executable, "-B", str(Path(__file__).resolve()), "--worker", "--prereg-sha256", PREREG_SHA]
    try:
        result = runner(command, capture_output=True, text=True, timeout=SUPERVISOR_SECONDS,
                        check=False, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        require(result.returncode == 0 and len(result.stdout.encode("utf-8")) <= METADATA_LIMIT // 2, "WORKER_RESULT")
        receipt = json.loads(result.stdout)
        for key in ("identity", "url", "method", "callback", "sourceFiles", "preregistration", "budget"):
            require(receipt.get(key) == base_receipt(intent)[key], "WORKER_RECEIPT_IDENTITY")
        require(type(receipt.get("requestCount")) is int and receipt["requestCount"] in (0, 1)
                and receipt.get("requestCountUpperBound") == 1 and receipt.get("workerCompletionConfirmed") is True
                and type(receipt.get("accepted")) is bool and type(receipt.get("captureComplete")) is bool, "WORKER_COUNT_OR_COMPLETION")
        require(all(receipt.get(key) == 0 for key in ("automaticLinkedRequests", "formSubmissions", "pdfRequests", "currentDataRequests"))
                and receipt.get("auctionDataRequests") == receipt["requestCount"]
                and all(receipt.get(key) is False for key in ("javascriptExecuted", "marketDataRead", "pnlComputed", "amountsInterpreted",
                    "historicalInventoryCertified", "historicalPublicationTimesCertified")), "WORKER_SCOPE_BOUNDARY")
        path = writer.root / BODY_NAME
        if path.exists():
            raw = bounded_read(path, BODY_LIMIT)
            require(receipt.get("body") == {"path": str(path), "bytes": len(raw), "sha256": digest(raw),
                    "complete": receipt["captureComplete"]} and receipt["requestCount"] == 1, "WORKER_RAW_HASH_OR_COUNT")
        else:
            require(receipt.get("body") is None and receipt["requestCount"] == 0 and not receipt["accepted"], "WORKER_BODY_ABSENT")
        if receipt["accepted"]:
            require(receipt["captureComplete"] and receipt.get("httpStatus") == 200 and receipt.get("responseUrl") == URL
                    and receipt.get("contentEncoding", "").lower() in ("", "identity")
                    and receipt.get("contentType", "").lower().split(";")[0].strip() in MIMES
                    and receipt.get("status") == "PASS_COMPLETE_FIXED_CALLBACK_STRICT_JSON_SOURCE", "WORKER_BYTE_ACCEPTANCE")
            expected_shape = source_shape(parse_jsonp(raw))
            require(all(receipt.get(key) == value for key, value in expected_shape.items()), "WORKER_SHAPE_METADATA")
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_AFTER_WORKER")
    except subprocess.TimeoutExpired:
        receipt = base_receipt(intent)
        receipt["status"] = "STOP_WORKER_TIMEOUT"
        receipt["workerCompletionConfirmed"], receipt["requestCount"], receipt["auctionDataRequests"] = False, None, None
    except Exception:
        receipt = base_receipt(intent)
        receipt["status"] = "STOP_WORKER_RESULT_INVALID"
        receipt["workerCompletionConfirmed"], receipt["requestCount"], receipt["auctionDataRequests"] = False, None, None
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
            receipt = capture_once(intent, Writer(ROOT, worker=True), H.make_opener())
            print(json.dumps(receipt, ensure_ascii=True, separators=(",", ":")))
            return 0
        writer = Writer(ROOT)
        intent = make_intent(prereg, source_files)
        writer.save_json("intent.json", intent)
        receipt = supervise(intent, writer)
        print(json.dumps({key: receipt[key] for key in ("identity", "status", "accepted", "requestCount", "sourceShapePass", "sourceShapeStatus")}))
        return 0 if receipt["accepted"] else 1
    except Exception as error:
        print(json.dumps({"identity": IDENTITY, "status": "STOP_PREFLIGHT",
                          "error": str(error) if type(error) is ContractError else "PREFLIGHT_EXCEPTION"}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
