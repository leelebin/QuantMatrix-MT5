"""Offline canonical DOL document manifest; no HTTP, PDF parsing or market IO."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import stat
from urllib.parse import urljoin, urlsplit


PROJECT = Path(__file__).resolve().parents[1]
IDENTITY = "DOL_FIRSTPRINT_CANONICAL_MANIFEST_20261021_V1"
OUTPUT = PROJECT / "reports" / "dol-claims-firstprint-manifest-20261021.json"
TEST_PATH = PROJECT / "tests" / "test_build_dol_claims_firstprint_manifest_20261021.py"
PLAN = PROJECT / "reports" / "dol-claims-annual-inventory-20261021.md"
PLAN_SHA = "d1268aeaefd743f584be15c535b1a031b2847eb80f71b0fcd2688a51ea093fb0"
ANNUAL_ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\dol-claims-annual-inventory-20261021")
ANNUAL_ID = "DOL_CLAIMS_ANNUAL_LINK_INVENTORY_20261021_V1"
ANNUAL_RECEIPT_SHA = "71b675531a8582ca20cfcca8ef754cd40abd601f4fc9f69ed6118a147da98632"
ANNUAL_PREREG = PROJECT / "reports" / "dol-claims-annual-inventory-20261021-prereg.md"
ANNUAL_PREREG_SHA = "2344acd21cc8026565ff1b97321156747723d1ba61a73fad3dba89ab685564a0"
PARSER_SHA = "a1e46d78271acac905306ecc660682716edba63494a8e6ac8008b48831dd78d8"
PROBE_ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\dol-claims-firstprint-pdf-probe-20261021")
PROBE_ID = "DOL_FIRSTPRINT_PDF_SCHEMA_PROBE_20261021_V1"
PROBE_RECEIPT_SHA = "f1eb179d2367f5c8acb55d8ec038ccb2d262aca3755503e828442af7e44a786a"
PROBE_PREREG = PROJECT / "reports" / "dol-claims-firstprint-pdf-probe-20261021-prereg.md"
PROBE_PREREG_SHA = "5b27bddefd7aa6b6aafe8d604e7e65c9617eaf495ed6c403850848f27ed221a8"
ANOMALY_URL = "https://oui.doleta.gov/press/2019/010318.pdf"
SUPPLEMENT_URL = "https://www.dol.gov/sites/dolgov/files/OPA/newsreleases/ui-claims/20191832.pdf"
PROBE_URLS = ("https://oui.doleta.gov/press/2018/010418.pdf", ANOMALY_URL,
              "https://oui.doleta.gov/press/2025/112025.pdf", "https://oui.doleta.gov/press/2025/123125.pdf")
BASE_URL = "https://oui.doleta.gov/unemploy/archive.asp"
YEARS = tuple(range(2018, 2026))
EXPECTED_OUI_BY_YEAR = {2018: 52, 2019: 51, 2020: 53, 2021: 52, 2022: 52, 2023: 52, 2024: 52, 2025: 46}
FILE_CAP = 1_048_576
OUTPUT_CAP = 2_097_152


class ManifestError(ValueError):
    pass


def require(condition, code):
    if not condition:
        raise ManifestError(code)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def directory_chain(path):
    require(path.is_absolute(), "ABSOLUTE_PATH_REQUIRED")
    for item in (path, *path.parents):
        info = item.lstat()
        require(stat.S_ISDIR(info.st_mode) and not item.is_symlink()
                and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT, "DIRECTORY_BOUNDARY")


def bounded_read(path, limit=FILE_CAP):
    directory_chain(path.parent)
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and not path.is_symlink()
            and not getattr(before, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            and 0 < before.st_size <= limit, "INPUT_FILE_BOUNDARY")
    with path.open("rb") as handle:
        opened = os.fstat(handle.fileno())
        require(opened.st_ino == before.st_ino and opened.st_dev == before.st_dev, "INPUT_IDENTITY_CHANGED")
        data = handle.read(limit + 1)
        after = os.fstat(handle.fileno())
    final = path.lstat()
    require(len(data) <= limit and len(data) == before.st_size == after.st_size == final.st_size
            and before.st_ino == after.st_ino == final.st_ino and before.st_dev == after.st_dev == final.st_dev
            and before.st_mtime_ns == after.st_mtime_ns == final.st_mtime_ns
            and not getattr(final, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT, "INPUT_CHANGED_DURING_READ")
    return data


def parse_json(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, "DUPLICATE_JSON_KEY")
            result[key] = value
        return result
    def invalid(_):
        raise ManifestError("NONFINITE_JSON_VALUE")
    return json.loads(raw, object_pairs_hook=pairs, parse_constant=invalid)


def resolve_oui_literal(literal):
    """Only resolve an existing literal. Never synthesize a date or filename."""
    if not isinstance(literal, str):
        return None
    absolute = urljoin(BASE_URL, literal.strip())
    parts = urlsplit(absolute)
    if parts.scheme != "https" or parts.netloc != "oui.doleta.gov" or parts.query or parts.fragment:
        return None
    match = re.fullmatch(r"/press/(2018|2019|202[0-5])/(\d{6})\.pdf", parts.path)
    if not match:
        return None
    year, stamp = int(match[1]), match[2]
    return {"url": absolute, "candidateYear": year,
            "filenameYearSuffixMatchesDirectory": stamp[-2:] == str(year)[-2:]}


def read_evidence():
    source_files = {}
    def record(label, path, expected=None, limit=FILE_CAP):
        raw = bounded_read(path, limit)
        sha = digest(raw)
        require(expected is None or sha == expected, "SOURCE_HASH_MISMATCH_" + label.upper())
        source_files[label] = {"path": str(path), "bytes": len(raw), "sha256": sha}
        return raw
    record("builderScript", Path(__file__))
    record("builderTests", TEST_PATH)
    plan = record("originalSourcePlan", PLAN, PLAN_SHA).decode("utf-8")
    require(SUPPLEMENT_URL in plan, "SUPPLEMENT_NOT_IN_FROZEN_SOURCE_PLAN")
    record("annualPreregistration", ANNUAL_PREREG, ANNUAL_PREREG_SHA)
    record("probePreregistration", PROBE_PREREG, PROBE_PREREG_SHA)
    annual = parse_json(record("annualReceipt", ANNUAL_ROOT / "receipt.json", ANNUAL_RECEIPT_SHA))
    require(annual.get("identity") == ANNUAL_ID and annual.get("accepted") is True
            and annual.get("status") == "PASS_EIGHT_ANNUAL_LITERAL_LINK_SOURCES_ONLY"
            and annual.get("requestCount") == 8 and annual.get("pdfRequests") == 0,
            "ANNUAL_RECEIPT_NOT_ACCEPTED")
    require(annual.get("preregistration") == {"path": str(ANNUAL_PREREG), "sha256": ANNUAL_PREREG_SHA}, "ANNUAL_PREREG_IDENTITY")
    require([item["year"] for item in annual["years"]] == list(YEARS), "ANNUAL_YEAR_ORDER")
    annual_inputs = []
    for item in annual["years"]:
        year = item["year"]
        raw_path, inspection_path = ANNUAL_ROOT / f"{year}.response.raw", ANNUAL_ROOT / f"{year}.inspection.json"
        require(item.get("accepted") is True and item.get("captureComplete") is True
                and item.get("body", {}).get("complete") is True
                and item["body"].get("path") == str(raw_path)
                and item.get("inspection", {}).get("path") == str(inspection_path), "ANNUAL_YEAR_SOURCE_CONTRACT")
        raw = record(f"annual{year}Raw", raw_path, item["body"]["sha256"])
        require(len(raw) == item["body"]["bytes"], "ANNUAL_RAW_SIZE")
        inspection_bytes = record(f"annual{year}Inspection", inspection_path, item["inspection"]["sha256"])
        require(len(inspection_bytes) == item["inspection"]["bytes"], "ANNUAL_INSPECTION_SIZE")
        inspection = parse_json(inspection_bytes)
        require(inspection.get("identity") == ANNUAL_ID and inspection.get("requestedYear") == year
                and inspection.get("rawSha256") == digest(raw) and inspection.get("parserSha256") == PARSER_SHA,
                "ANNUAL_INSPECTION_IDENTITY")
        annual_inputs.append({"year": year, "inspection": inspection,
                              "rawEvidence": source_files[f"annual{year}Raw"],
                              "inspectionEvidence": source_files[f"annual{year}Inspection"]})
    probe = parse_json(record("probeReceipt", PROBE_ROOT / "receipt.json", PROBE_RECEIPT_SHA))
    require(probe.get("identity") == PROBE_ID and probe.get("accepted") is True
            and probe.get("status") == "PASS_FOUR_LITERAL_PDF_SOURCES_ONLY"
            and probe.get("requestCount") == 4 and probe.get("workerCompletionConfirmed") is True,
            "PROBE_RECEIPT_NOT_ACCEPTED")
    require(probe.get("preregistration") == {"path": str(PROBE_PREREG), "sha256": PROBE_PREREG_SHA}, "PROBE_PREREG_IDENTITY")
    require(tuple(item["url"] for item in probe["files"]) == PROBE_URLS, "PROBE_URL_ORDER")
    existing = {}
    for ordinal, item in enumerate(probe["files"], 1):
        url = item["url"]
        parts = urlsplit(url).path.split("/")
        name = f"{ordinal:02}-press-{parts[2]}-{parts[3]}"
        path = PROBE_ROOT / name
        require(item.get("ordinal") == ordinal and item.get("bodyName") == name
                and item.get("accepted") is True and item.get("captureComplete") is True
                and item.get("httpStatus") == 200 and item.get("responseUrl") == url
                and item.get("body", {}).get("complete") is True and item["body"].get("path") == str(path),
                "PROBE_BODY_IDENTITY")
        raw = record(f"savedProbePdf{ordinal}", path, item["body"]["sha256"])
        require(len(raw) == item["body"]["bytes"] and raw.startswith(b"%PDF-"), "SAVED_PROBE_BYTES")
        existing[url] = {"path": str(path), "bytes": len(raw), "sha256": digest(raw),
                         "receiptPath": str(PROBE_ROOT / "receipt.json"), "receiptSha256": PROBE_RECEIPT_SHA}
    return annual_inputs, existing, source_files


def assemble(annual_inputs, existing, source_files):
    require([item["year"] for item in annual_inputs] == list(YEARS), "INPUT_YEAR_ORDER")
    entries, index, excluded = [], {}, []
    def add(url, candidate_year, suffix_matches, occurrence):
        if url not in index:
            entry = {"ordinal": len(entries) + 1, "url": url, "candidateYear": candidate_year,
                     "existingBody": None, "filenameYearSuffixMatchesDirectory": suffix_matches,
                     "releaseDate": None, "releaseHeaderVerified": False, "referenceWeekEnding": None,
                     "firstPrintValue": None, "occurrences": []}
            entries.append(entry)
            index[url] = entry
        index[url]["occurrences"].append(occurrence)
    for source in annual_inputs:
        year, inspection = source["year"], source["inspection"]
        targets = inspection.get("literalTargetsInSourceOrder")
        require(isinstance(targets, list), "LITERAL_TARGETS_REQUIRED")
        for expected_ordinal, target in enumerate(targets):
            require(type(target.get("ordinal")) is int and target["ordinal"] == expected_ordinal, "LITERAL_SOURCE_ORDER_INVALID")
            literal = target.get("literal")
            occurrence = {"sourceKind": "ANNUAL_LITERAL", "sourceRequestedYear": year,
                          "sourceOrdinal": target["ordinal"], "literal": literal,
                          "upstreamClassification": target.get("classification"),
                          "inspectionPath": source["inspectionEvidence"]["path"],
                          "inspectionSha256": source["inspectionEvidence"]["sha256"],
                          "rawPath": source["rawEvidence"]["path"], "rawSha256": source["rawEvidence"]["sha256"]}
            resolved = resolve_oui_literal(literal)
            if resolved is None:
                excluded.append({**occurrence, "exclusion": "NOT_AN_IN_SCOPE_LITERAL_OUI_ORIGINAL_PDF"})
            else:
                add(resolved["url"], resolved["candidateYear"], resolved["filenameYearSuffixMatchesDirectory"], occurrence)
    oui_counts = Counter(entry["candidateYear"] for entry in entries)
    require(len(entries) == 410 and dict(oui_counts) == EXPECTED_OUI_BY_YEAR, "OUI_INVENTORY_COUNT_MISMATCH")
    anomalies = [entry["url"] for entry in entries if entry["filenameYearSuffixMatchesDirectory"] is False]
    require(anomalies == [ANOMALY_URL], "UNEXPECTED_FILENAME_YEAR_ANOMALY")
    require(SUPPLEMENT_URL not in index, "SUPPLEMENT_ALREADY_IN_ANNUAL_SOURCE")
    add(SUPPLEMENT_URL, 2019, None, {"sourceKind": "OFFICIAL_SUPPLEMENT_FROM_SOURCE_PLAN", "sourceRequestedYear": 2019,
        "sourceOrdinal": None, "literal": SUPPLEMENT_URL, "inspectionPath": None, "inspectionSha256": None,
        "rawPath": source_files["originalSourcePlan"]["path"], "rawSha256": source_files["originalSourcePlan"]["sha256"]})
    require(set(existing) == set(PROBE_URLS) and all(url in index for url in existing), "EXISTING_PROBE_SET_MISMATCH")
    for url, body in existing.items():
        require(set(body) == {"path", "bytes", "sha256", "receiptPath", "receiptSha256"}
                and type(body["bytes"]) is int and body["bytes"] > 0, "EXISTING_BODY_SCHEMA")
        index[url]["existingBody"] = dict(body)
    counts = {"ouiUrls": 410, "officialSupplements": 1, "totalUrls": len(entries),
              "existingBodies": sum(entry["existingBody"] is not None for entry in entries),
              "notDownloaded": sum(entry["existingBody"] is None for entry in entries)}
    require(counts == {"ouiUrls": 410, "officialSupplements": 1, "totalUrls": 411, "existingBodies": 4, "notDownloaded": 407},
            "FINAL_MANIFEST_COUNT_MISMATCH")
    return {"identity": IDENTITY, "kind": "OFFLINE_DOCUMENT_SOURCE_MANIFEST",
            "createdAtUtc": datetime.now(timezone.utc).isoformat(), "entries": entries, "counts": counts,
            "candidateYearCounts": {str(year): sum(entry["candidateYear"] == year for entry in entries) for year in YEARS},
            "sourceFiles": source_files, "excludedLiteralTargets": excluded,
            "sourceOrderPolicy": "2018_TO_2025_THEN_LITERAL_FIRST_OCCURRENCE_SUPPLEMENT_LAST",
            "deduplicationKey": "resolved_literal_url_without_filename_repair",
            "filenameYearAnomalies": anomalies, "publicationCalendarCertified": False,
            "firstPrintDatasetCertified": False, "historicalArrivalCertified": False,
            "pdfBodiesParsed": 0, "httpRequestsMade": 0, "marketDataRead": False, "pnlComputed": False,
            "limitations": ["Document count is not certified release or usable-feature count.",
                            "Filename/reference year is not a verified release date or embargo time.",
                            "The official supplement comes from the frozen source plan, not annual HTML.",
                            "Four saved bodies are reused unchanged; 407 bodies remain undownloaded."]}


def recheck_sources(source_files):
    for item in source_files.values():
        raw = bounded_read(Path(item["path"]))
        require(len(raw) == item["bytes"] and digest(raw) == item["sha256"], "SOURCE_DRIFT_BEFORE_PUBLICATION")


def write_exclusive(path, result):
    directory_chain(path.parent)
    pending = path.with_name(path.name + ".pending")
    require(not path.exists() and not path.is_symlink() and not pending.exists() and not pending.is_symlink(), "OUTPUT_ALREADY_EXISTS")
    data = (json.dumps(result, ensure_ascii=False, allow_nan=False, indent=2) + "\n").encode("utf-8")
    require(len(data) <= OUTPUT_CAP, "MANIFEST_OUTPUT_CAP")
    with pending.open("xb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    os.link(pending, path)  # Exclusive publication: never overwrite an existing manifest.
    pending.unlink()
    return {"path": str(path), "bytes": len(data), "sha256": digest(data)}


def run_once():
    require(Path.cwd().resolve() == PROJECT, "FORMAL_PROJECT_ROOT_REQUIRED")
    require(not OUTPUT.exists() and not OUTPUT.is_symlink()
            and not OUTPUT.with_name(OUTPUT.name + ".pending").exists(), "OUTPUT_ALREADY_EXISTS")
    annual_inputs, existing, source_files = read_evidence()
    result = assemble(annual_inputs, existing, source_files)
    recheck_sources(source_files)
    saved = write_exclusive(OUTPUT, result)
    return {"identity": IDENTITY, "counts": result["counts"], "output": saved, "httpRequestsMade": 0, "marketDataRead": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--save", action="store_true")
    args = parser.parse_args()
    require(args.save, "EXPLICIT_SAVE_REQUIRED")
    print(json.dumps(run_once()))


if __name__ == "__main__":
    main()
