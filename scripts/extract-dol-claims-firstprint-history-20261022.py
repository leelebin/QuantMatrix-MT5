"""One offline, hash-bound first-page extraction census; no Q, prices or network."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import stat

PROJECT = Path(__file__).resolve().parents[1]
IDENTITY = "DOL_FIRSTPRINT_HISTORY_EXTRACTION_20261022_V1"
MANIFEST = PROJECT / "reports/dol-claims-firstprint-manifest-20261021.json"
MANIFEST_SHA = "e0960e9416d3cd8d57a3baebbc5b56ccfdbf5d748875b3e7a3a9ce358bdc3af1"
CAPTURE_ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\dol-claims-firstprint-history-20261021")
CAPTURE_RECEIPT_SHA = "f020e3e9e7435e3bdd55364a58eaf8467b90bf3165cf1318deedf54ef3ed3859"
CAPTURE_INTENT_SHA = "e02d4c39d65da3a2d249aa942c3879bb3e3fe5df1bfd33390a663bf918e16fa7"
OUTPUT = PROJECT / "reports/dol-claims-firstprint-extraction-20261022"
PARSER = PROJECT / "scripts/parse-dol-claims-firstprint-20261021.py"
PARSER_TEST = PROJECT / "tests/test_parse_dol_claims_firstprint_20261021.py"
TEST = PROJECT / "tests/test_extract_dol_claims_firstprint_history_20261022.py"
PREREG = PROJECT / "reports/dol-claims-firstprint-history-20261021-prereg.md"
PREREG_SHA = "8f59399a224a0735da1d74601680cc675eae77ad373871984526b1b67c84e376"
PARSER_SHA = "af5e98db719182c2be6e8bf030efae7c3ee9d64722268e9532eec7112b4c3220"
PARSER_TEST_SHA = "364baed744a734fcf4d1eb1c0bd42cbbca1c787b05b25b5831340ca58f8c25da"
BODY_CAP = 1_048_576
JSON_CAP = 4_194_304
OUTPUT_CAP = 33_554_432
FAILED_ORDINALS = {131, 151, 153, 154, 197}


class ExtractionError(ValueError):
    pass


def require(condition, code):
    if not condition:
        raise ExtractionError(code)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def now():
    return datetime.now(timezone.utc).isoformat()


def directory_chain(path):
    require(path.is_absolute(), "ABSOLUTE_PATH_REQUIRED")
    for directory in (path, *path.parents):
        info = directory.lstat()
        require(stat.S_ISDIR(info.st_mode) and not directory.is_symlink()
                and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                "DIRECTORY_BOUNDARY")


def read_bounded(path, cap):
    directory_chain(path.parent)
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and not path.is_symlink()
            and not getattr(before, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            and 0 <= before.st_size <= cap, "FILE_BOUNDARY")
    with path.open("rb") as handle:
        opened = os.fstat(handle.fileno())
        require((opened.st_ino, opened.st_dev) == (before.st_ino, before.st_dev), "FILE_IDENTITY_CHANGED")
        data = handle.read(cap + 1)
        after = os.fstat(handle.fileno())
    final = path.lstat()
    require(len(data) == before.st_size == after.st_size == final.st_size <= cap
            and before.st_mtime_ns == after.st_mtime_ns == final.st_mtime_ns
            and before.st_ino == after.st_ino == final.st_ino, "FILE_CHANGED_DURING_READ")
    return data


def pinned(path, expected, cap=JSON_CAP):
    raw = read_bounded(path, cap)
    require(sha(raw) == expected, "PINNED_SOURCE_HASH_MISMATCH")
    return raw


def source_entry(path, cap=JSON_CAP):
    data = read_bounded(path, cap)
    return {"path": str(path), "bytes": len(data), "sha256": sha(data)}


def align_capture(manifest, receipt):
    require(manifest.get("identity") == "DOL_FIRSTPRINT_CANONICAL_MANIFEST_20261021_V1", "MANIFEST_IDENTITY")
    require(receipt.get("identity") == "DOL_FIRSTPRINT_HISTORY_ACQUISITION_20261021_V1"
            and receipt.get("workerCompletionConfirmed") is True and receipt.get("requestCount") == 407
            and receipt.get("completedRecords") == 407 and receipt.get("acceptedSourceCount") == 406
            and receipt.get("accepted") is False and receipt.get("status") == "COMPLETE_CENSUS_WITH_SOURCE_FAILURES",
            "CAPTURE_COMPLETION_CONTRACT")
    entries, files = manifest.get("entries", []), receipt.get("files", [])
    require(len(entries) == len(files) == 411
            and [x.get("ordinal") for x in entries] == list(range(1, 412))
            and [x.get("ordinal") for x in files] == list(range(1, 412)), "EXACT_411_ORDINALS")
    require(len({x.get("url") for x in entries}) == 411, "DUPLICATE_MANIFEST_URL")
    require({x["ordinal"] for x in files if x.get("accepted") is False} == FAILED_ORDINALS, "CAPTURE_FAILURE_SET")
    result = []
    for entry, item in zip(entries, files):
        require(entry["url"] == item.get("url") and entry["candidateYear"] == item.get("candidateYear"), "CAPTURE_MANIFEST_ALIGNMENT")
        require(type(item.get("accepted")) is bool and isinstance(item.get("body"), dict), "CAPTURE_BODY_SCHEMA")
        body = item["body"]
        if entry.get("existingBody") is not None:
            require(body == entry["existingBody"] and item.get("status") == "REUSED_EXACT_PROBE_SOURCE"
                    and item.get("requestAttempted") is False and item["accepted"] is True, "EXISTING_PROBE_IDENTITY")
        else:
            require(body.get("path") == str(CAPTURE_ROOT / f"{entry['ordinal']:03d}-original.pdf")
                    and item.get("requestAttempted") is True, "CAPTURE_RAW_PATH")
            if item["accepted"]:
                require(item.get("captureComplete") is True and body.get("complete") is True, "CAPTURE_BODY_INCOMPLETE")
            else:
                require(body.get("complete") is False and item.get("error") == "INCOMPLETE_OR_OVERSIZED_PDF", "FAILED_CAPTURE_NOT_PREFIX")
        result.append({"ordinal": entry["ordinal"], "url": entry["url"], "candidate_year": entry["candidateYear"],
                       "capture_accepted": item["accepted"], "capture_status": item["status"],
                       "capture_error": item.get("error"), "body": body})
    return result


def prepare_inputs():
    manifest = json.loads(pinned(MANIFEST, MANIFEST_SHA))
    receipt = json.loads(pinned(CAPTURE_ROOT / "receipt.json", CAPTURE_RECEIPT_SHA))
    capture_intent = json.loads(pinned(CAPTURE_ROOT / "intent.json", CAPTURE_INTENT_SHA))
    require(capture_intent.get("sourceFiles") == receipt.get("sourceFiles")
            and capture_intent.get("preregistration") == receipt.get("preregistration"), "CAPTURE_INTENT_ALIGNMENT")
    require(receipt.get("preregistration") == {"path": str(PREREG), "sha256": PREREG_SHA}, "CAPTURE_PREREG_IDENTITY")
    aligned = align_capture(manifest, receipt)
    paths = {"extractor": Path(__file__).resolve(), "extractorTests": TEST, "parser": PARSER,
             "parserTests": PARSER_TEST, "manifest": MANIFEST, "captureReceipt": CAPTURE_ROOT / "receipt.json",
             "captureIntent": CAPTURE_ROOT / "intent.json", "capturePrereg": PREREG}
    sources = {key: source_entry(path) for key, path in paths.items()}
    require(sources["parser"]["sha256"] == PARSER_SHA and sources["parserTests"]["sha256"] == PARSER_TEST_SHA
            and sources["capturePrereg"]["sha256"] == PREREG_SHA, "EXTRACTION_SOURCE_PINS")
    for key, value in receipt["sourceFiles"].items():
        entry = source_entry(Path(value["path"]))
        require(entry["sha256"] == value["sha256"], "CAPTURE_PARENT_SOURCE_DRIFT")
        sources[f"captureParent:{key}"] = entry
    for item in aligned:
        body = item["body"]
        data = read_bounded(Path(body["path"]), BODY_CAP)
        require(len(data) == body.get("bytes") and sha(data) == body.get("sha256"), "RAW_BODY_DRIFT")
        if item["capture_accepted"]:
            require(data.startswith(b"%PDF-"), "ACCEPTED_PDF_MAGIC")
    return sources, aligned


def load_parser():
    pinned(PARSER, PARSER_SHA)
    module_spec = importlib.util.spec_from_file_location("frozen_dol_history_parser", PARSER)
    module = importlib.util.module_from_spec(module_spec)
    module_spec.loader.exec_module(module)
    return module


def extract_documents(aligned, parser, reader=read_bounded):
    result = []
    for source in aligned:
        body = source["body"]
        base = {"ordinal": source["ordinal"], "literal_url": source["url"], "candidate_year": source["candidate_year"],
                "capture_accepted": source["capture_accepted"], "capture_status": source["capture_status"],
                "capture_error": source["capture_error"], "source_path": body["path"],
                "document_id": body["sha256"], "pdf_sha256": body["sha256"], "pdf_bytes": body["bytes"],
                "firstPrintVintageCertified": False, "market_data_read": False, "pnl_computed": False}
        if not source["capture_accepted"]:
            result.append({**base, "status": "STOP_CAPTURE_NOT_ACCEPTED_PREFIX_NOT_PARSED", "schema_valid": False,
                           "pdf_read_performed": False, "source_contract_valid": False})
            continue
        raw = reader(Path(body["path"]), BODY_CAP)
        require(len(raw) == body["bytes"] and sha(raw) == body["sha256"], "RAW_BODY_DRIFT_BEFORE_PARSE")
        try:
            parsed = parser.parse_pdf_bytes(raw, source["url"], expected_pdf_sha256=body["sha256"],
                                            source_path=body["path"], capture_accepted=True, retain_schema_error=True)
            result.append({**base, **parsed})
        except parser.ParseError as error:
            result.append({**base, "status": "STOP_PDF_EXTRACTION", "schema_error": str(error), "schema_valid": False,
                           "pdf_read_performed": True, "source_contract_valid": False})
    return result


def save_exclusive(path, value):
    data = json.dumps(value, ensure_ascii=True, allow_nan=False, indent=2).encode("utf-8")
    require(len(data) <= OUTPUT_CAP, "DERIVED_OUTPUT_CAP")
    with path.open("xb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    return {"path": str(path), "bytes": len(data), "sha256": sha(data)}


def run_once():
    source_files, aligned = prepare_inputs()
    parser = load_parser()
    directory_chain(OUTPUT.parent)
    OUTPUT.mkdir(exist_ok=False)
    intent = {"identity": IDENTITY, "started_at_utc": now(), "kind": "OFFLINE_SOURCE_ONLY_EXTRACTION_INTENT",
              "sourceFiles": source_files, "rawSources": aligned, "parseOnlyAcceptedSources": True,
              "schemaFailuresRetained": True, "pageIndex": 0, "strictPdfReader": True,
              "httpRequests": 0, "qComputed": False, "marketDataRead": False, "pnlComputed": False,
              "firstPrintVintageCertified": False, "singleAttempt": True}
    save_exclusive(OUTPUT / "intent.json", intent)
    documents = extract_documents(aligned, parser)
    require(len(documents) == 411, "EXTRACTION_DOCUMENT_COUNT")
    for key, entry in source_files.items():
        require(source_entry(Path(entry["path"])) == entry, "SOURCE_DRIFT_DURING_EXTRACTION")
    result = {"identity": IDENTITY, "status": "COMPLETE_SOURCE_EXTRACTION_CENSUS_ONLY", "documents": documents,
              "counts": {"totalDocuments": 411, "acceptedCapturedSources": 406,
                         "pdfsAttempted": sum(x.get("pdf_read_performed") is True for x in documents),
                         "schemaValid": sum(x.get("schema_valid") is True for x in documents),
                         "schemaInvalidOrCaptureFailed": sum(x.get("schema_valid") is not True for x in documents),
                         "statuses": dict(Counter(x["status"] for x in documents))},
              "finished_at_utc": now(), "sourceFiles": source_files,
              "httpRequests": 0, "qComputed": False, "marketDataRead": False, "pnlComputed": False,
              "firstPrintVintageCertified": False, "historicalArrivalCertified": False}
    output_record = save_exclusive(OUTPUT / "documents.json", result)
    save_exclusive(OUTPUT / "receipt.json", {"identity": IDENTITY, "status": result["status"], "output": output_record,
                                             "counts": result["counts"], "finished_at_utc": now()})
    return result["counts"]


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--extract", action="store_true", required=True)
    cli.parse_args()
    print(json.dumps({"identity": IDENTITY, "counts": run_once(), "output": str(OUTPUT)}))


if __name__ == "__main__":
    main()
