"""Five frozen source PDFs, bytes only. No PDF actions, economics or market data."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import urllib.error
import urllib.request
from urllib.parse import urlsplit

PROJECT = Path(__file__).resolve().parents[1]
HELPER = PROJECT / "scripts/capture-treasury-auction-query-html-20261022.py"
HELPER_SHA = "5c6658aab7daa9d4b92c2440aa5ccedd509505a92d93d9af1a5dce33cbf12232"
if hashlib.sha256(HELPER.read_bytes()).hexdigest() != HELPER_SHA:
    raise ValueError("FROZEN_HTTP_HELPER_DRIFT")
SPEC = importlib.util.spec_from_file_location("treasury_pdf_frozen_http", HELPER)
H = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(H)
require, digest, bounded_read = H.require, H.digest, H.bounded_read
IDENTITY = "TREASURY_JUNE2019_ORIGINAL_PDF_SOURCE_PROBE_20261024_V1"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\treasury-june2019-pdfs-20261024")
PLAN_PATH = PROJECT / "reports/treasury-june2019-pdf-sources-20261024-plan.json"
PREREG = PROJECT / "reports/treasury-june2019-pdf-sources-20261024-prereg.md"
TEST = PROJECT / "tests/test_capture_treasury_june2019_pdfs_20261024.py"
LOCKED = True
PINS = {'metadataDiagnostic': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\reports\\treasury-nominal-metadata-support-20261023\\diagnostic.json', '6c51b5689615edbe8c6df75ca0420eaf6d065a522b47dec84d660a26a0672a08'), 'metadataProjection': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\reports\\treasury-nominal-metadata-support-20261023\\metadata-projection.json', '2f5e52de78ac81816c263a13f8745686a64b2651910dad1ab51e96bb954c7852'), 'metadataIntent': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\reports\\treasury-nominal-metadata-support-20261023\\intent.json', '65323072802c9e8a39b6e8b6ba105218a14f52e66ebb4679df152d5e5fd6b842'), 'metadataReceipt': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\reports\\treasury-nominal-metadata-support-20261023\\receipt.json', '18280de0257a9577f355c4845d76ae84435602ee16673a0305c3c0f1686b982a'), 'annualReceipt': ('F:\\sata for codex\\QuantMatrix_MT5_Data_Lake\\research_capture\\treasury-auction-history-2018-2025-20261023\\receipt.json', 'e0273ca1d6db3585605a0bbbdcc4a6227f9884c4124e04af4b1e0e103845fa4f'), 'annualIntent': ('F:\\sata for codex\\QuantMatrix_MT5_Data_Lake\\research_capture\\treasury-auction-history-2018-2025-20261023\\intent.json', 'fb432a39a7a53d6aeae806be967a0daeacff60367cf5561f1a024011798cb238'), 'annualPrereg': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\reports\\treasury-auction-history-2018-2025-20261023-prereg.md', 'fa4b8dded34fa17c37dc3bcf8e6b75fc57153f0e63f158c8d3d75db1f82f2a5b'), 'annualSourceAudit': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\reports\\treasury-annual-source-audit-20261023.md', '4b159e0bdc5cba8c587047c25811ebf5e1ba745101b50cbe5df2143b270eb6e6'), 'applicationJsRaw': ('F:\\sata for codex\\QuantMatrix_MT5_Data_Lake\\research_capture\\treasury-auction-query-js-20261022\\auction-query-js.response.raw', 'dd16386f22f7114604513ea9fa07adfbf94d3ccee2b05683619e0e13c1d7dd95'), 'applicationJsAudit': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\reports\\treasury-auction-query-js-source-audit-20261022.md', 'df373273d7f28661d7ed6497f61b8ffe4526e75222fd0240066d34ff63470aba'), 'annualRaw2018': ('F:\\sata for codex\\QuantMatrix_MT5_Data_Lake\\research_capture\\treasury-auction-history-2018-2025-20261023\\treasury-2018.response.raw', 'e803a38257411f58ba228efe5f4df065aa9611ad1819ee5481a477837d2a2f81'), 'annualRaw2019': ('F:\\sata for codex\\QuantMatrix_MT5_Data_Lake\\research_capture\\treasury-auction-history-2018-2025-20261023\\treasury-2019.response.raw', '3ccf11d7218b6c49fb66dd16119c1d6434dc46d6dcaed210753506a40d147881'), 'annualRaw2022': ('F:\\sata for codex\\QuantMatrix_MT5_Data_Lake\\research_capture\\treasury-auction-history-2018-2025-20261023\\treasury-2022.response.raw', 'ad4492aaa71c783d8fba3200009fdd603eb05989a346ba44917930f68f4d53fb'), 'annualRaw2025': ('F:\\sata for codex\\QuantMatrix_MT5_Data_Lake\\research_capture\\treasury-auction-history-2018-2025-20261023\\treasury-2025.response.raw', 'b6bda7a8775e5cac79c3301ea49789855a8d6245a1aea70619745704aa316054'), 'literalDocumentManifest': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\reports\\treasury-auction-target-document-manifest-20261024.json', '4bf5ac7ca197a57dd86e59a66193e42fae3e20a0ee075aa1d58740c6a5a2a124'), 'extractionContract': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\reports\\treasury-auction-target-document-manifest-20261024-prereg.md', '6433447695d04cc5cc709834c0606549462b4c3c4472a1fc6264214ee7a05a74'), 'fiveRequestPlan': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\reports\\treasury-june2019-pdf-sources-20261024-plan.json', '1a4685c3b8ea65ad8e476b570c5d6a2f832baf415a547da49b8252d031cacaf8'), 'fiveRequestPrereg': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\reports\\treasury-june2019-pdf-sources-20261024-prereg.md', 'f2fabebbe424e34287f3f3011b9bbf6de05672e19d6736cbb0f4c76cbea0dfe8'), 'twoIdentitySemanticsPrereg': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\reports\\treasury-june2019-field-semantics-20261024-prereg.md', '2187effcd35c8c686656664671b2e2623b4560dbbdea538c09f92a3e84408a99'), 'exceptionTriage': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\reports\\treasury-auction-exception-source-triage-20261024.md', '417e66e11e58a56c13cd90542b2b6ae79170ef48370cd4b6d9c1555d06fa9054'), 'frozenHttpHelper': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\scripts\\capture-treasury-auction-query-html-20261022.py', '5c6658aab7daa9d4b92c2440aa5ccedd509505a92d93d9af1a5dce33cbf12232'), 'frozenHttpHelperTests': ('C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main\\tests\\test_capture_treasury_auction_query_html_20261022.py', 'eef3aeeee235e75cb519ae1c2b8c52be97d4095a5ef89ad5a31f639f7f2354e7')}
BODY_LIMIT, METADATA_LIMIT = 1_048_576, 262_144
TOTAL_LIMIT = BODY_LIMIT * 5 + METADATA_LIMIT
PREVIOUS_REMAINING = 1_069_454_178
REMAINING = PREVIOUS_REMAINING - TOTAL_LIMIT
TIMEOUT_SECONDS, SUPERVISOR_SECONDS = 20, 120
ROLES = ("426-announcement", "426-result", "436-announcement", "436-result", "436-notice")
BODY_NAMES = {f"{i:02}.response.pdf" for i in range(1, 6)}


def validate_plan(plan):
    require(type(plan) is list and len(plan) == 5, "FIVE_REQUESTS_REQUIRED")
    urls = []
    for ordinal, (entry, role) in enumerate(zip(plan, ROLES), 1):
        require(type(entry) is dict and set(entry) == {"ordinal", "role", "url", "method", "bodyName"}, "PLAN_KEYS")
        require(entry["ordinal"] == ordinal and type(entry["ordinal"]) is int
                and entry["role"] == role and entry["method"] == "GET"
                and entry["bodyName"] == f"{ordinal:02}.response.pdf", "PLAN_ORDER_ROLE_METHOD")
        require(type(entry["url"]) is str, "URL_TYPE")
        parts = urlsplit(entry["url"])
        require(parts.scheme == "https" and parts.netloc == "www.treasurydirect.gov"
                and not parts.query and not parts.fragment
                and re.fullmatch(r"/instit/annceresult/press/preanre/2019/[A-Za-z0-9_]+\.pdf", parts.path), "LITERAL_TREASURY_PDF_URL")
        urls.append(entry["url"])
    require(len(set(urls)) == 5, "DUPLICATE_SOURCE_URL")
    return plan


def sources():
    require(LOCKED and len(PINS) >= 8, "SOURCE_CONFIGURATION_NOT_LOCKED")
    result = {}
    for name, (path, expected) in PINS.items():
        data = bounded_read(Path(path), 8_388_608)
        require(digest(data) == expected, "SOURCE_PIN_DRIFT:" + name)
        result[name] = {"path": str(path), "bytes": len(data), "sha256": expected}
    for name, path in (("captureScript", Path(__file__).resolve()), ("syntheticTests", TEST)):
        data = bounded_read(path, BODY_LIMIT)
        result[name] = {"path": str(path), "bytes": len(data), "sha256": digest(data)}
    return result


class Writer(H.Writer):
    def usage(self):
        H.directory_chain(self.root)
        body = metadata = 0
        for path in self.root.iterdir():
            require(path.name in BODY_NAMES | {"intent.json", "receipt.json"}, "OUTPUT_NAME")
            raw = bounded_read(path, BODY_LIMIT if path.name in BODY_NAMES else METADATA_LIMIT)
            if path.name in BODY_NAMES:
                body += len(raw)
            else:
                metadata += len(raw)
        require(body <= 5 * BODY_LIMIT and metadata <= METADATA_LIMIT, "OUTPUT_TOTAL_CAP")
        return body, metadata

    def save_json(self, name, value):
        require(name in ("intent.json", "receipt.json"), "OUTPUT_NAME")
        _, used = self.usage()
        raw = json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode()
        require(used + len(raw) <= METADATA_LIMIT, "OUTPUT_METADATA_CAP")
        with (self.root / name).open("xb") as handle:
            handle.write(raw)
            handle.flush()
            os.fsync(handle.fileno())


def make_intent(plan, source_files):
    return {"identity": IDENTITY, "supervisorPid": os.getpid(), "startedAtUtc": H.now(),
            "requests": validate_plan(plan), "sourceFiles": source_files,
            "budget": {"reservedBytes": TOTAL_LIMIT, "previousConservativeRemainingBytes": PREVIOUS_REMAINING,
                       "remainingConservativeBytes": REMAINING, "refundOnFailure": False},
            "bodyLimit": BODY_LIMIT, "metadataLimit": METADATA_LIMIT,
            "timeoutSeconds": TIMEOUT_SECONDS, "supervisorSeconds": SUPERVISOR_SECONDS,
            "redirectsAllowed": False, "retriesAllowed": False, "cookiesOrAuthenticationAllowed": False,
            "automaticLinkedRequestsAllowed": False, "pdfActionsAllowed": False,
            "pdfParsingAllowed": False, "marketDataReadAllowed": False}


def base_receipt(intent):
    return {"identity": IDENTITY, "accepted": False, "status": "STOP_FIXED_PDF_SOURCE_BATCH",
            "sourceFiles": intent["sourceFiles"], "budget": intent["budget"],
            "requestCount": 0, "requestCountUpperBound": 5, "workerCompletionConfirmed": True,
            "files": [{**entry, "accepted": False, "requestAttempted": False, "status": "NOT_ATTEMPTED",
                       "captureComplete": False, "body": None} for entry in validate_plan(intent["requests"])],
            "automaticLinkedRequests": 0, "pdfBodiesParsed": 0, "pdfActionsExecuted": 0,
            "qComputed": False, "marketDataRead": False, "pnlComputed": False,
            "firstPrintVintageCertified": False, "historicalArrivalCertified": False}


def capture(intent, writer, opener, source_reader=sources):
    receipt = base_receipt(intent)
    for item in receipt["files"]:
        path = writer.root / item["bodyName"]
        item.update(status="STOP_PDF_SOURCE", startedAtUtc=H.now())
        try:
            require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_BEFORE_REQUEST")
            writer.usage()
            req = urllib.request.Request(item["url"], method="GET", headers={
                "Accept": "application/pdf", "Accept-Encoding": "identity", "User-Agent": "QuantMatrix-source-research/1.0"})
            with path.open("xb") as sink:
                receipt["requestCount"] += 1
                item["requestAttempted"] = True
                try:
                    response = opener.open(req, timeout=TIMEOUT_SECONDS)
                except urllib.error.HTTPError as error:
                    response = error
                with response:
                    mime = response.headers.get("Content-Type", "")
                    encoding = response.headers.get("Content-Encoding", "identity")
                    length = response.headers.get("Content-Length")
                    location = response.headers.get("Location")
                    require(len(mime) <= 1024 and len(encoding) <= 128 and (length is None or len(length) <= 32), "HEADER_SIZE")
                    declared = int(length) if length is not None and length.isascii() and length.isdigit() else None
                    item.update(httpStatus=response.status, responseUrl=response.geturl(), contentType=mime,
                                contentEncoding=encoding, declaredContentLength=length)
                    transfer = H.copy_body(response, sink, declared)
                    item.update(transfer=transfer, captureComplete=transfer["complete"])
                    require(length is None or declared is not None, "CONTENT_LENGTH_INVALID")
                    require(location is None and response.status == 200 and response.geturl() == item["url"], "HTTP_STATUS_OR_REDIRECT")
                    require(encoding.lower() in ("", "identity"), "CONTENT_ENCODING_UNSUPPORTED")
                    require(mime.lower().split(";")[0].strip() == "application/pdf", "CONTENT_TYPE_NOT_PDF")
                    require(transfer["complete"] and transfer["bytes"] >= 5, "INCOMPLETE_OR_OVERSIZED_PDF")
                sink.flush()
                os.fsync(sink.fileno())
            require(bounded_read(path, BODY_LIMIT).startswith(b"%PDF-"), "PDF_MAGIC_HEADER_MISSING")
            require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_DURING_REQUEST")
            item.update(accepted=True, status="PASS_COMPLETE_PDF_BYTES_ONLY")
        except Exception as error:
            item.update(error=str(error) if isinstance(error, H.ContractError) else "SOURCE_TRANSPORT_EXCEPTION",
                        errorType=type(error).__name__)
        finally:
            if path.exists():
                raw = bounded_read(path, BODY_LIMIT)
                item["body"] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw), "complete": item["captureComplete"]}
            item["finishedAtUtc"] = H.now()
        if not item["accepted"]:
            receipt["stoppedAtOrdinal"] = item["ordinal"]
            break
    if all(item["accepted"] for item in receipt["files"]):
        receipt.update(accepted=True, status="PASS_FIVE_FIXED_ORIGINAL_PDF_BYTE_SOURCES_ONLY")
    receipt["finishedAtUtc"] = H.now()
    return receipt


def interrupted(intent, writer, status):
    result = base_receipt(intent)
    result.update(status=status, requestCount=None, workerCompletionConfirmed=False)
    for item in result["files"]:
        item.update(status="UNKNOWN_AFTER_INTERRUPTION", requestAttempted=None)
        path = writer.root / item["bodyName"]
        if path.exists():
            raw = bounded_read(path, BODY_LIMIT)
            item["body"] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw), "complete": False}
    return result


def supervise(intent, writer, runner=subprocess.run, source_reader=sources):
    try:
        completed = runner([sys.executable, "-B", str(Path(__file__).resolve()), "--worker"],
                           capture_output=True, text=True, timeout=SUPERVISOR_SECONDS, check=False,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        require(completed.returncode == 0 and len(completed.stdout.encode()) <= METADATA_LIMIT // 2, "WORKER_RESULT")
        result = json.loads(completed.stdout)
        require(result["identity"] == IDENTITY and result["sourceFiles"] == intent["sourceFiles"]
                and result["budget"] == intent["budget"] and result["workerCompletionConfirmed"] is True, "WORKER_IDENTITY")
        require(len(result["files"]) == 5 and type(result["requestCount"]) is int
                and type(result["requestCountUpperBound"]) is int and result["requestCountUpperBound"] == 5
                and type(result["accepted"]) is bool, "WORKER_COUNT_OR_VERDICT_TYPE")
        attempted = 0
        failed = False
        for item, entry in zip(result["files"], intent["requests"]):
            require(all(item.get(key) == value for key, value in entry.items()), "WORKER_PLAN")
            require(all(type(item.get(key)) is bool for key in ("accepted", "requestAttempted", "captureComplete")),
                    "WORKER_ITEM_BOOLEAN_TYPES")
            require(not failed or item["status"] == "NOT_ATTEMPTED", "REQUEST_AFTER_FAILURE")
            if item["requestAttempted"]:
                attempted += 1
            path = writer.root / entry["bodyName"]
            if path.exists():
                raw = bounded_read(path, BODY_LIMIT)
                require(item["body"] == {"path": str(path), "bytes": len(raw), "sha256": digest(raw),
                                         "complete": item["captureComplete"]}, "WORKER_RAW_HASH")
            else:
                require(item["body"] is None and not item["requestAttempted"], "WORKER_MISSING_BODY")
            if item["accepted"]:
                require(item["requestAttempted"] and item["captureComplete"] and raw.startswith(b"%PDF-")
                        and item["status"] == "PASS_COMPLETE_PDF_BYTES_ONLY"
                        and item["httpStatus"] == 200 and item["responseUrl"] == entry["url"]
                        and item["contentType"].lower().split(";")[0].strip() == "application/pdf"
                        and item["contentEncoding"].lower() in ("", "identity"), "WORKER_PDF_ACCEPTANCE")
                transfer = item.get("transfer", {})
                require(type(transfer.get("bytes")) is int and transfer["bytes"] == len(raw)
                        and transfer.get("complete") is True and transfer.get("overflow") is False
                        and transfer.get("incomplete") is False, "WORKER_TRANSFER_CONSISTENCY")
                length = item.get("declaredContentLength")
                require(length is None or (type(length) is str and len(length) <= 32
                        and length.isascii() and length.isdigit() and int(length) == len(raw)),
                        "WORKER_CONTENT_LENGTH_CONSISTENCY")
            elif item["status"] != "NOT_ATTEMPTED":
                require(item["status"] == "STOP_PDF_SOURCE", "WORKER_FAILED_ITEM_STATUS")
                failed = True
            else:
                require(not item["requestAttempted"] and not item["captureComplete"] and item["body"] is None,
                        "WORKER_NOT_ATTEMPTED_CONSISTENCY")
        require(attempted == result["requestCount"] <= 5 and result["accepted"] == all(i["accepted"] for i in result["files"]), "WORKER_BATCH_VERDICT")
        require(result["status"] == ("PASS_FIVE_FIXED_ORIGINAL_PDF_BYTE_SOURCES_ONLY" if result["accepted"]
                                     else "STOP_FIXED_PDF_SOURCE_BATCH"), "WORKER_BATCH_STATUS")
        require(all(result.get(key) == 0 for key in ("automaticLinkedRequests", "pdfBodiesParsed", "pdfActionsExecuted"))
                and all(result.get(key) is False for key in ("qComputed", "marketDataRead", "pnlComputed",
                                                           "firstPrintVintageCertified", "historicalArrivalCertified")), "WORKER_SCOPE")
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_AFTER_WORKER")
    except subprocess.TimeoutExpired:
        result = interrupted(intent, writer, "STOP_WORKER_TIMEOUT")
    except Exception:
        result = interrupted(intent, writer, "STOP_WORKER_RESULT_INVALID")
    result["finishedAtUtc"] = H.now()
    writer.save_json("receipt.json", result)
    return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    mode = cli.add_mutually_exclusive_group(required=True)
    mode.add_argument("--capture", action="store_true")
    mode.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    args = cli.parse_args()
    try:
        source_files = sources()
        plan = validate_plan(json.loads(bounded_read(PLAN_PATH, METADATA_LIMIT)))
        if args.worker:
            intent = json.loads(bounded_read(ROOT / "intent.json", METADATA_LIMIT))
            expected = make_intent(plan, source_files)
            require(intent.get("supervisorPid") == os.getppid()
                    and set(intent) == set(expected)
                    and all(intent.get(key) == value for key, value in expected.items()
                            if key not in ("supervisorPid", "startedAtUtc")), "SUPERVISOR_REQUIRED")
            print(json.dumps(capture(intent, Writer(ROOT, worker=True), H.make_opener()), separators=(",", ":")))
            return 0
        writer = Writer(ROOT)
        intent = make_intent(plan, source_files)
        writer.save_json("intent.json", intent)
        result = supervise(intent, writer)
        print(json.dumps({"identity": IDENTITY, "accepted": result["accepted"], "status": result["status"],
                          "requestCount": result["requestCount"], "root": str(ROOT)}))
        return 0 if result["accepted"] else 1
    except Exception as error:
        print(json.dumps({"identity": IDENTITY, "status": "STOP_PREFLIGHT", "error": str(error) if isinstance(error, H.ContractError) else "PREFLIGHT_EXCEPTION"}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
