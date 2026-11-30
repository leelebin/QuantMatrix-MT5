"""One bounded, ascending eight-year DOL HTML POST batch; no PDF/network followups.

Import is inert. Only the source-bound supervisor/worker CLI may make requests.
The frozen offline parser is reused as text parsing, never as executable HTML.
"""
import argparse
from datetime import datetime, timezone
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


IDENTITY = "DOL_CLAIMS_ANNUAL_LINK_INVENTORY_20261021_V1"
PROJECT = Path(__file__).resolve().parents[1]
PREREG = PROJECT / "reports" / "dol-claims-annual-inventory-20261021-prereg.md"
PREREG_SHA = "2344acd21cc8026565ff1b97321156747723d1ba61a73fad3dba89ab685564a0"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\dol-claims-annual-inventory-20261021")
URL = "https://oui.doleta.gov/unemploy/archive.asp"
YEARS = tuple(range(2018, 2026))
TEST_PATH = PROJECT / "tests" / "test_capture_dol_claims_annual_inventory_20261021.py"
PARSER_PATH = PROJECT / "scripts" / "inspect-dol-claims-archive-index-20261020.py"
PARSER_TEST_PATH = PROJECT / "tests" / "test_dol_claims_archive_index_20261020.py"
PARENT_PATH = PROJECT / "scripts" / "capture-dol-claims-year-options-20261021.py"
ARCHIVE_SOURCE = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\dol-claims-archive-index-20261021\archive-index.response.raw")
SELECTOR_SOURCE = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\dol-claims-selectyear-source-20261021\selectyear.response.raw")
PINS = {
    "parser": "a1e46d78271acac905306ecc660682716edba63494a8e6ac8008b48831dd78d8",
    "parserTests": "b371b351f33437873041fbd60d1539c9660b35006f0dceb2ea9264fe722ec26f",
    "parentFetcher": "69d1730e3a9905a90030c24b1bbf9691cd4797b1c6db39e9efe324a432b1bdf9",
    "archiveHtml": "80e78de786a55636aec60c2bdb23773c237ef973eee33293b136016294ce3ded",
    "selectorScript": "a8db2e5517afb32191f907215baf39e5c870a8061a61ce057e97875c56f7db94",
}
BODY_LIMIT = 1_048_576
METADATA_LIMIT = 1_048_576
RECEIPT_RESERVE = 131_072
INSPECTION_LIMIT = 98_304
TOTAL_LIMIT = 9_437_184
TIMEOUT_SECONDS = 20
SUPERVISOR_SECONDS = 180
PREVIOUS_REMAINING = 1_591_579_490
REMAINING = PREVIOUS_REMAINING - TOTAL_LIMIT
BODY_NAMES = {f"{year}.response.raw" for year in YEARS}
INSPECTION_NAMES = {f"{year}.inspection.json" for year in YEARS}
NAMES = BODY_NAMES | INSPECTION_NAMES | {"intent.json", "receipt.json"}


class ContractError(ValueError):
    pass


def require(condition, code):
    if not condition:
        raise ContractError(code)


def now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def directory_chain(directory):
    require(directory.is_absolute(), "ABSOLUTE_ROOT_REQUIRED")
    for item in (directory, *directory.parents):
        info = item.lstat()
        require(stat.S_ISDIR(info.st_mode) and not item.is_symlink()
                and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                "DIRECTORY_REPARSE_OR_TYPE")


def bounded_read(path, limit):
    directory_chain(path.parent)
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and not path.is_symlink()
            and not getattr(before, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            and 0 <= before.st_size <= limit, "FILE_BOUNDARY")
    with path.open("rb") as handle:
        opened = os.fstat(handle.fileno())
        require(stat.S_ISREG(opened.st_mode) and opened.st_ino == before.st_ino
                and opened.st_dev == before.st_dev, "FILE_IDENTITY_CHANGED")
        data = handle.read(limit + 1)
        after = os.fstat(handle.fileno())
    final = path.lstat()
    require(len(data) <= limit and len(data) == before.st_size == after.st_size == final.st_size
            and before.st_mtime_ns == after.st_mtime_ns == final.st_mtime_ns
            and before.st_ino == after.st_ino == final.st_ino
            and before.st_dev == after.st_dev == final.st_dev
            and not getattr(final, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
            "FILE_CHANGED_OR_GREW_DURING_READ")
    return data


def sources():
    paths = {"captureScript": Path(__file__), "syntheticTests": TEST_PATH,
             "parser": PARSER_PATH, "parserTests": PARSER_TEST_PATH, "parentFetcher": PARENT_PATH,
             "archiveHtml": ARCHIVE_SOURCE, "selectorScript": SELECTOR_SOURCE}
    result = {key: {"path": str(path), "sha256": digest(bounded_read(path, BODY_LIMIT))}
              for key, path in paths.items()}
    require(all(result[key]["sha256"] == expected for key, expected in PINS.items()), "PARENT_OR_PARSER_SOURCE_DRIFT")
    return result


def verify_prereg(expected):
    require(expected == PREREG_SHA, "PREREG_ARGUMENT")
    require(digest(bounded_read(PREREG, 65_536)) == expected, "PREREG_SOURCE_DRIFT")
    return {"path": str(PREREG), "sha256": expected}


def request_spec(year):
    require(type(year) is int and year in YEARS, "YEAR_NOT_ALLOWLISTED")
    body = f"report=press&year={year}&submit=Submit".encode("ascii")
    return {"year": year, "url": URL, "method": "POST", "bodyAscii": body.decode("ascii"),
            "bodyBytes": len(body), "bodySha256": digest(body)}


def make_intent(prereg, source_files):
    return {"identity": IDENTITY, "supervisorPid": os.getpid(), "sourceFiles": source_files,
            "preregistration": prereg, "startedAtUtc": now(), "requests": [request_spec(year) for year in YEARS],
            "bodyLimitPerResponse": BODY_LIMIT, "metadataLimit": METADATA_LIMIT,
            "timeoutSecondsPerRequest": TIMEOUT_SECONDS, "supervisorDeadlineSeconds": SUPERVISOR_SECONDS,
            "requestBudget": 8, "redirectsAllowed": False, "retriesAllowed": False,
            "pdfRequestsAllowed": False, "scriptExecutionAllowed": False,
            "parentYearOptionsFailurePreserved": "HTTP302_NO_FOLLOW_NO_RETRY_NOT_YEAR_COVERAGE_EVIDENCE",
            "budget": {"reservedBytes": TOTAL_LIMIT, "previousConservativeRemainingBytes": PREVIOUS_REMAINING,
                       "remainingConservativeBytes": REMAINING, "refundOnFailure": False}}


class Writer:
    def __init__(self, root, worker=False):
        directory_chain(root.parent)
        if worker:
            directory_chain(root)
            require({item.name for item in root.iterdir()} == {"intent.json"}, "WORKER_ROOT_NOT_PRISTINE")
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
        require(body <= BODY_LIMIT * 8 and metadata <= METADATA_LIMIT and body + metadata <= TOTAL_LIMIT,
                "OUTPUT_TOTAL_CAP")
        return body, metadata

    def save_json(self, name, value):
        require(name in NAMES - BODY_NAMES, "OUTPUT_NAME")
        _, used = self.usage()
        data = json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode("utf-8")
        cap = METADATA_LIMIT if name == "receipt.json" else METADATA_LIMIT - RECEIPT_RESERVE
        require(used + len(data) <= cap, "OUTPUT_METADATA_CAP")
        require(name not in INSPECTION_NAMES or len(data) <= INSPECTION_LIMIT, "INSPECTION_METADATA_CAP")
        require(name != "receipt.json" or len(data) <= RECEIPT_RESERVE, "RECEIPT_METADATA_CAP")
        with (self.root / name).open("xb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        return {"path": str(self.root / name), "sha256": digest(data), "bytes": len(data)}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def make_opener():
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def copy_body(response, sink, declared_length=None):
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
        probe = response.read(1)
        require(type(probe) is bytes and len(probe) <= 1, "RESPONSE_PROBE_CONTRACT")
        overflow = bool(probe)
    if declared_length is not None:
        overflow = overflow or declared_length > BODY_LIMIT
        incomplete = incomplete or (not overflow and count != declared_length)
    return {"bytes": count, "overflow": overflow, "incomplete": incomplete, "complete": not overflow and not incomplete}


def frozen_parser():
    require(digest(bounded_read(PARSER_PATH, BODY_LIMIT)) == PINS["parser"], "PARSER_SOURCE_DRIFT")
    spec = importlib.util.spec_from_file_location("frozen_dol_archive_parser", PARSER_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def inspect_literal_html(raw, year, parser):
    require(len(raw) <= BODY_LIMIT, "HTML_BYTE_CAP")
    text = raw.decode("utf-8")
    class LiteralParser(parser.ArchiveParser):
        def __init__(self):
            super().__init__()
            self.comments = []
        def handle_comment(self, text):
            self.comments.append(text)
    structure = LiteralParser()
    structure.feed(text)
    structure.close()
    structure.finish_option()
    targets = []
    count = 0
    # Do not use inspect_archive_html's unique/sorted dictionary: preserve
    # duplicates and original literal order, including invalid/other-year links.
    for ordinal, literal in enumerate(structure.literal_targets):
        event = parser.explicit_pdf_event(literal, base_url=URL) if isinstance(literal, str) else None
        in_year = event is not None and event["candidateReleaseDate"].startswith(str(year) + "-")
        count += bool(in_year)
        targets.append({"ordinal": ordinal, "literal": literal, "event": event,
                        "matchesRequestedYear": in_year,
                        "classification": "REQUESTED_YEAR_LITERAL_PDF" if in_year else
                        "OTHER_YEAR_LITERAL_PDF" if event else "UNMATCHED_OR_INVALID_LITERAL"})
    return {"identity": IDENTITY, "requestedYear": year, "rawSha256": digest(raw), "parserSha256": PINS["parser"],
            "literalTargetsInSourceOrder": targets, "requestedYearLiteralPdfOccurrences": count,
            "uniqueRequestedYearLiteralPdfUrls": len({item["event"]["pdfUrl"] for item in targets if item["matchesRequestedYear"]}),
            "forms": structure.forms, "selectors": structure.selectors, "sourceComments": structure.comments,
            "knownParent2025NonpublicationNoticeRequiresVerification": True,
            "publicationTimesCertified": False, "allReleasesEnumeratedAndCertified": False,
            "pdfBodiesRead": 0, "firstPrintValuesRead": False, "marketDataRead": False, "pnlComputed": False,
            "scriptExecuted": False, "automaticallyFollowedLinks": 0}


def base_receipt(intent):
    return {"identity": IDENTITY, "accepted": False, "status": "STOP_ANNUAL_SOURCE_BATCH",
            "sourceFiles": intent["sourceFiles"], "preregistration": intent["preregistration"],
            "budget": intent["budget"], "requestCount": 0, "requestCountUpperBound": 8,
            "workerCompletionConfirmed": True,
            "years": [{**request_spec(year), "status": "NOT_ATTEMPTED", "requestAttempted": False,
                       "accepted": False, "body": None, "captureComplete": False} for year in YEARS],
            "pdfRequests": 0, "marketDataRead": False, "pnlComputed": False, "scriptExecuted": False,
            "publicationTimesCertified": False, "allReleasesEnumeratedAndCertified": False}


def capture_batch(intent, writer, opener, parser, source_reader=sources):
    require(intent.get("requests") == [request_spec(year) for year in YEARS], "INTENT_REQUEST_SPEC_MISMATCH")
    receipt = base_receipt(intent)
    for item in receipt["years"]:
        year = item["year"]
        path = writer.root / f"{year}.response.raw"
        item["startedAtUtc"] = now()
        item["status"] = "STOP_YEAR_SOURCE"
        try:
            require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_BEFORE_REQUEST")
            writer.usage()
            body = item["bodyAscii"].encode("ascii")
            require(digest(body) == item["bodySha256"], "REQUEST_BODY_HASH_MISMATCH")
            request = urllib.request.Request(URL, data=body, method="POST", headers={
                "Content-Type": "application/x-www-form-urlencoded", "Accept-Encoding": "identity",
                "Accept": "text/html, application/xhtml+xml", "User-Agent": "QuantMatrix-source-diagnostic-readonly/1.0"})
            with path.open("xb") as sink:
                item["requestAttempted"] = True
                receipt["requestCount"] += 1
                try:
                    response = opener.open(request, timeout=TIMEOUT_SECONDS)
                except urllib.error.HTTPError as error:
                    response = error
                with response:
                    item.update(httpStatus=response.status, responseUrl=response.geturl())
                    mime = response.headers.get("Content-Type", "")
                    encoding = response.headers.get("Content-Encoding", "identity")
                    length = response.headers.get("Content-Length")
                    location = response.headers.get("Location")
                    item.update(location=location[:2048] if location is not None else None,
                                locationTruncated=location is not None and len(location) > 2048)
                    require(len(mime) <= 1024 and len(encoding) <= 128
                            and (length is None or len(length) <= 32), "HEADER_SIZE")
                    declared = int(length) if length is not None and re.fullmatch(r"\d+", length) else None
                    item.update(contentType=mime, contentEncoding=encoding, declaredContentLength=length)
                    transfer = copy_body(response, sink, declared)
                    item.update(transfer=transfer, captureComplete=transfer["complete"])
                    require(length is None or declared is not None, "CONTENT_LENGTH_INVALID")
                    require(not item["locationTruncated"], "LOCATION_HEADER_SIZE")
                    require(response.status == 200 and response.geturl() == URL, "HTTP_STATUS_OR_REDIRECT")
                    require(encoding.lower() in ("", "identity"), "CONTENT_ENCODING_UNSUPPORTED")
                    require(mime.lower().split(";")[0].strip() in ("text/html", "application/xhtml+xml"), "CONTENT_TYPE_NOT_HTML")
                    require(transfer["complete"] and transfer["bytes"] > 0, "INCOMPLETE_OR_OVERSIZED_BODY")
                sink.flush()
                os.fsync(sink.fileno())
            raw = bounded_read(path, BODY_LIMIT)
            inspection = inspect_literal_html(raw, year, parser)
            item["inspection"] = writer.save_json(f"{year}.inspection.json", inspection)
            item["requestedYearLiteralPdfOccurrences"] = inspection["requestedYearLiteralPdfOccurrences"]
            item["uniqueRequestedYearLiteralPdfUrls"] = inspection["uniqueRequestedYearLiteralPdfUrls"]
            require(inspection["requestedYearLiteralPdfOccurrences"] > 0, "NO_REQUESTED_YEAR_LITERAL_PDF_LINKS")
            require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_DURING_REQUEST")
            item.update(accepted=True, status="PASS_YEAR_LITERAL_LINK_SOURCE_ONLY")
        except Exception as error:
            item["error"] = str(error) if type(error) is ContractError else "SOURCE_TRANSPORT_OR_PARSE_EXCEPTION"
            item["errorType"] = type(error).__name__
        finally:
            if path.exists():
                raw = bounded_read(path, BODY_LIMIT)
                item["body"] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw),
                                "complete": item["captureComplete"]}
            item["finishedAtUtc"] = now()
        if not item["accepted"]:
            receipt["stoppedAtYear"] = year
            break
    if all(item["accepted"] for item in receipt["years"]):
        receipt.update(accepted=True, status="PASS_EIGHT_ANNUAL_LITERAL_LINK_SOURCES_ONLY")
    receipt["finishedAtUtc"] = now()
    return receipt


def interrupted_receipt(intent, writer, status):
    receipt = base_receipt(intent)
    receipt.update(status=status, requestCount=None, workerCompletionConfirmed=False)
    for item in receipt["years"]:
        item.update(status="UNKNOWN_AFTER_WORKER_INTERRUPTION", requestAttempted=None)
        path = writer.root / f"{item['year']}.response.raw"
        if path.exists():
            raw = bounded_read(path, BODY_LIMIT)
            item["body"] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw), "complete": False}
    return receipt


def supervise(intent, writer, runner=subprocess.run):
    command = [sys.executable, "-B", str(Path(__file__).resolve()), "--worker", "--prereg-sha256", PREREG_SHA]
    try:
        completed = runner(command, capture_output=True, text=True, timeout=SUPERVISOR_SECONDS,
                           check=False, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        require(completed.returncode == 0 and len(completed.stdout.encode("utf-8")) <= RECEIPT_RESERVE, "WORKER_RESULT")
        receipt = json.loads(completed.stdout)
        require(receipt["identity"] == IDENTITY and receipt["sourceFiles"] == intent["sourceFiles"]
                and receipt["preregistration"] == intent["preregistration"]
                and [item["year"] for item in receipt["years"]] == list(YEARS), "WORKER_IDENTITY")
        require(sources() == intent["sourceFiles"], "SOURCE_DRIFT_AFTER_REQUEST")
        for item in receipt["years"]:
            require(all(item[key] == value for key, value in request_spec(item["year"]).items()), "WORKER_REQUEST_SPEC")
            path = writer.root / f"{item['year']}.response.raw"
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
            and intent.get("requests") == [request_spec(year) for year in YEARS]
            and intent.get("bodyLimitPerResponse") == BODY_LIMIT and intent.get("metadataLimit") == METADATA_LIMIT
            and intent.get("timeoutSecondsPerRequest") == TIMEOUT_SECONDS
            and intent.get("supervisorDeadlineSeconds") == SUPERVISOR_SECONDS
            and intent.get("requestBudget") == 8 and intent.get("redirectsAllowed") is False
            and intent.get("retriesAllowed") is False and intent.get("pdfRequestsAllowed") is False
            and intent.get("scriptExecutionAllowed") is False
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
            writer = Writer(ROOT, worker=True)
            print(json.dumps(capture_batch(intent, writer, make_opener(), frozen_parser()), separators=(",", ":")))
            return 0
        source_files = sources()
        writer = Writer(ROOT)
        intent = make_intent(prereg, source_files)
        writer.save_json("intent.json", intent)
        receipt = supervise(intent, writer)
        print(json.dumps({"identity": IDENTITY, "status": receipt["status"], "accepted": receipt["accepted"],
                          "root": str(ROOT), "requestCount": receipt["requestCount"],
                          "stoppedAtYear": receipt.get("stoppedAtYear"), "pdfRequests": 0}))
        return 0 if receipt["accepted"] else 1
    except Exception as error:
        print(json.dumps({"identity": IDENTITY, "status": "STOP_PREFLIGHT",
                          "error": str(error) if type(error) is ContractError else "PREFLIGHT_EXCEPTION"}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
