"""Offline, fail-closed parsing of four already extracted DOL first pages.

No HTTP, MT5, prices, strategy or return calculation. The pure text parser reads
the current advance SA paragraph, never reconstructs an older first print from
a later revision. A lazy pypdf function accepts caller-supplied bytes; CLI inputs
remain the four frozen local texts and never scan a downloaded library.
"""
import argparse
from datetime import date, datetime, timedelta, timezone
import hashlib
import io
import json
from pathlib import Path
import re
import stat
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo


IDENTITY = "DOL_FIRSTPRINT_TEXT_SCHEMA_20261021_V1"
PROJECT = Path(__file__).resolve().parents[1]
FIXTURE_ROOT = PROJECT / "tmp" / "pdfs" / "dol-claims-probe-20261021"
EXTRACTION_PATH = FIXTURE_ROOT / "extraction.json"
EXTRACTION_SHA = "b9ca5ee22f461c4d0aa3120e54c9863aabfb25ffbe84e88d5060689bb17ec257"
PROBE_RECEIPT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\dol-claims-firstprint-pdf-probe-20261021\receipt.json")
PROBE_RECEIPT_SHA = "f1eb179d2367f5c8acb55d8ec038ccb2d262aca3755503e828442af7e44a786a"
OUTPUT_PATH = FIXTURE_ROOT / "parsed-firstprints.json"
TEXT_CAP = 65_536
JSON_CAP = 1_048_576
FIRST_YEAR, LAST_YEAR = 2018, 2025
OFFICIAL_SUPPLEMENT = "https://www.dol.gov/sites/dolgov/files/OPA/newsreleases/ui-claims/20191832.pdf"
FIXTURES = (
    ("01-press-2018-010418.pdf", "https://oui.doleta.gov/press/2018/010418.pdf",
     "7a4a55a0c15574219046d3ef82cf7e716ad421570a21a821568d9a6a9154821c",
     "ae9b9bb50e450fa2d893519cbdd30982b2d3830f257d67189539fda8b9b1317a"),
    ("02-press-2019-010318.pdf", "https://oui.doleta.gov/press/2019/010318.pdf",
     "dae8ab5a699292b916bcd49e1c3edd154b61d85fdf0ab5ecb6fa414f6d77e9b7",
     "ecab1a218d23b990179b7224e356867d7935bb7a7097165402b2fa1d79c3f04c"),
    ("03-press-2025-112025.pdf", "https://oui.doleta.gov/press/2025/112025.pdf",
     "7d02bdbd386763679f73260ed403956ca93b8bdc27460ddaa1664da2f0ec24c0",
     "f321f33884a81c801a0308f664125a4bd45e6523aa97e5d0183837a4e506d172"),
    ("04-press-2025-123125.pdf", "https://oui.doleta.gov/press/2025/123125.pdf",
     "3099d2855e34bfd72cc18aff101099bf20cbd84c5c5465bdfc8eeae078f0f8dc",
     "d5439d523d7b629d0fc2d4baf7dc6afd2db60356e687ef460f29512aeca587a5"),
)
MONTHS = {name: number for number, name in enumerate(
    ("January", "February", "March", "April", "May", "June", "July", "August",
     "September", "October", "November", "December"), 1)}
WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
MARKER = "TRANSMISSION OF MATERIALS IN THIS RELEASE IS EMBARGOED UNTIL"
CLOCK_RE = re.compile(
    r"(?P<hour>\d{1,2}):(?P<minute>\d{2})\s*(?P<ampm>A\.?M\.?|P\.?M\.?)"
    r"\s*\(\s*(?P<zone>[^)]+)\s*\)\s*(?P<weekday>[A-Za-z]+),?\s+"
    r"(?P<month>[A-Za-z]+)\s+(?P<day>\d{1,2}),?\s+(?P<year>\d{4})\b", re.I)
SA_RE = re.compile(r"^[ \t]*SEASONALLY[ \t]+ADJUSTED[ \t]+DATA[ \t\r]*$", re.M | re.I)
TITLE_RE = re.compile(r"^[ \t]*UNEMPLOYMENT INSURANCE WEEKLY CLAIMS[ \t\r]*$", re.M | re.I)
CURRENT_PREFIX = re.compile(r"\bIn the week ending\b[^.]{1,100}?\bthe advance figure for seasonally adjusted initial claims was\b", re.I)
CURRENT_RE = re.compile(
    r"^In the week ending (?P<month>[A-Za-z]+) (?P<day>\d{1,2})"
    r"(?:, (?P<year>\d{4}))?, the advance figure for seasonally adjusted initial claims was "
    r"(?P<value>[0-9][0-9,]*), (?:"
    r"(?P<direction>an increase|a decrease) of (?P<change>[0-9][0-9,]*) from|"
    r"(?P<unchanged>unchanged) from) the previous week['\u2019]s "
    r"(?:(?P<revision>revised|unrevised) )?level(?: of (?P<prior>[0-9][0-9,]*))?\.", re.I)
REVISION_RE = re.compile(
    r"The previous week['\u2019]s level was revised (?P<direction>up|down)(?: by)? "
    r"(?P<change>[0-9][0-9,]*) from (?P<original>[0-9][0-9,]*) to (?P<revised>[0-9][0-9,]*)\.", re.I)


class ParseError(ValueError):
    pass


def require(condition, code):
    if not condition:
        raise ParseError(code)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def whitespace(text):
    return " ".join(text.split())


def integer(token):
    require(isinstance(token, str) and re.fullmatch(r"(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)", token),
            "INVALID_INTEGER_GROUPING")
    return int(token.replace(",", ""))


def month_number(value):
    names = {name.lower(): number for name, number in MONTHS.items()}
    require(isinstance(value, str) and value.lower() in names, "INVALID_MONTH")
    return names[value.lower()]


def embargo(text):
    normalized = whitespace(text)
    require(normalized.upper().count(MARKER) == 1, "ONE_EMBARGO_MARKER_REQUIRED")
    candidates = list(CLOCK_RE.finditer(normalized))
    require(len(candidates) == 1, "ONE_UNAMBIGUOUS_EMBARGO_DATETIME_REQUIRED")
    match = candidates[0]
    require(normalized[:match.start()].upper().endswith(MARKER + " "), "EMBARGO_MARKER_DATETIME_NOT_ADJACENT")
    item = match.groupdict()
    require(item["zone"].strip().lower() == "eastern", "EASTERN_LABEL_REQUIRED")
    require(int(item["hour"]) == 8 and int(item["minute"]) == 30
            and item["ampm"].lower().replace(".", "") == "am", "EASTERN_0830_REQUIRED")
    year = int(item["year"])
    require(FIRST_YEAR <= year <= LAST_YEAR, "HEADER_YEAR_OUT_OF_SCOPE")
    try:
        day = date(year, month_number(item["month"]), int(item["day"]))
    except ValueError as error:
        raise ParseError("INVALID_RELEASE_DATE") from error
    require(item["weekday"].lower() == WEEKDAYS[day.weekday()].lower(), "RELEASE_WEEKDAY_MISMATCH")
    local = datetime.combine(day, datetime.min.time()).replace(hour=8, minute=30, tzinfo=ZoneInfo("America/New_York"))
    return {"release_date": day.isoformat(), "release_weekday": WEEKDAYS[day.weekday()],
            "release_time_local": "08:30", "source_zone_label": item["zone"].strip(),
            "canonical_timezone": "America/New_York", "scheduled_embargo_utc": local.astimezone(timezone.utc).isoformat(),
            "timing_evidence": "PDF_STATED_SCHEDULED_EMBARGO_NOT_HISTORICAL_ARRIVAL"}


def reference_saturday(release, month, day, explicit_year=None):
    release = date.fromisoformat(release)
    days_since_saturday = (release.weekday() - 5) % 7
    require(1 <= days_since_saturday <= 6, "REFERENCE_MUST_PRECEDE_RELEASE_BY_1_TO_6_DAYS")
    expected = release - timedelta(days=days_since_saturday)
    require(expected.month == month_number(month) and expected.day == int(day)
            and (explicit_year is None or expected.year == int(explicit_year)), "REFERENCE_WEEK_NOT_PREVIOUS_SATURDAY")
    return expected.isoformat()


def pdf_date(raw):
    """Validate supported PDF date precision/offset; never assume a missing zone."""
    result = {"raw": raw, "status": "MISSING", "utc": None, "timezone_known": False}
    if raw is None:
        return result
    if not isinstance(raw, str):
        return {**result, "status": "INVALID_TYPE"}
    match = re.fullmatch(r"D:(\d{4}(?:\d{2}){0,5})(Z|[+-]\d{2}'\d{2}')?", raw)
    if not match:
        return {**result, "status": "INVALID_OR_UNSUPPORTED_PDF_DATE"}
    digits, zone = match.groups()
    parts = [int(digits[:4])] + [int(digits[n:n + 2]) for n in range(4, len(digits), 2)]
    defaults = [1, 1, 0, 0, 0]
    while len(parts) < 6:
        parts.append(defaults[len(parts) - 1])
    try:
        value = datetime(*parts)
        offset = None
        if zone == "Z":
            offset = timezone.utc
        elif zone:
            hours, minutes = int(zone[1:3]), int(zone[4:6])
            require(hours <= 23 and minutes <= 59, "INVALID_PDF_OFFSET")
            offset = timezone((1 if zone[0] == "+" else -1) * timedelta(hours=hours, minutes=minutes))
        result.update(status="VALID_PARTIAL_PRECISION" if len(digits) < 14 else
                      "VALID_OFFSET_UNKNOWN" if offset is None else "VALID_EXPLICIT_OFFSET",
                      precision_digits=len(digits), timezone_known=offset is not None)
        if len(digits) == 14 and offset is not None:
            result["utc"] = value.replace(tzinfo=offset).astimezone(timezone.utc).isoformat()
    except (ValueError, OverflowError):
        result["status"] = "INVALID_PDF_DATE_OR_OFFSET"
        result["timezone_known"] = False
    return result


def metadata_diagnostics(metadata, embargo_utc):
    require(metadata is None or isinstance(metadata, dict), "METADATA_OBJECT_REQUIRED")
    metadata = metadata or {}
    release = datetime.fromisoformat(embargo_utc)
    result = {}
    for key, label in (("/CreationDate", "creation"), ("/ModDate", "modification")):
        parsed = pdf_date(metadata.get(key))
        parsed["later_than_scheduled_embargo"] = (datetime.fromisoformat(parsed["utc"]) > release
                                                 if parsed["utc"] else None)
        result[label] = parsed
    a, b = result["creation"]["utc"], result["modification"]["utc"]
    result["modification_precedes_creation"] = (datetime.fromisoformat(b) < datetime.fromisoformat(a) if a and b else None)
    result.update(metadata_dates_are_first_availability_proof=False, immutable_first_available_certified=False)
    return result


def validate_literal_url(url):
    require(isinstance(url, str), "LITERAL_SOURCE_URL_REQUIRED")
    # This one literal was independently located in the official newsroom and
    # included in the frozen 411-document manifest. Its basename is an opaque
    # document identifier, never a release-date source or a generic DOL route.
    if url == OFFICIAL_SUPPLEMENT:
        return "2019", None
    parts = urlsplit(url)
    match = re.fullmatch(r"/press/(20\d{2})/(\d{6})\.pdf", parts.path)
    require(parts.scheme == "https" and parts.netloc == "oui.doleta.gov" and not parts.query
            and not parts.fragment and match is not None, "LITERAL_SOURCE_URL_OUT_OF_SCOPE")
    directory_year, stamp = match.groups()
    require(FIRST_YEAR <= int(directory_year) <= LAST_YEAR, "SOURCE_DIRECTORY_YEAR_OUT_OF_SCOPE")
    return directory_year, stamp


def source_diagnostics(url, release_date):
    directory_year, stamp = validate_literal_url(url)
    candidate = None
    if stamp is not None:
        try:
            candidate = date(2000 + int(stamp[4:]), int(stamp[:2]), int(stamp[2:4])).isoformat()
        except ValueError:
            pass
    return {"literal_url": url, "source_url_changed": False, "filename_date_candidate": candidate,
            "filename_suffix_matches_directory_year": stamp[4:] == directory_year[-2:] if stamp is not None else None,
            "filename_date_matches_header": candidate == release_date if stamp is not None else None,
            "directory_year_matches_header": int(directory_year) == int(release_date[:4]),
            "source_year_basis": "FROZEN_OFFICIAL_SUPPLEMENT_PROVENANCE" if stamp is None else "ARCHIVE_DIRECTORY",
            "release_date_basis": "EMBARGO_HEADER_NOT_FILENAME"}


def parse_first_page(text, source_url, metadata=None):
    require(isinstance(text, str) and 0 < len(text.encode("utf-8")) <= TEXT_CAP, "FIRST_PAGE_TEXT_BOUNDARY")
    require("\x00" not in text and "\ufffd" not in text, "TEXT_DECODING_OR_CONTROL_ERROR")
    header = embargo(text)
    titles, headings = list(TITLE_RE.finditer(text)), list(SA_RE.finditer(text))
    require(len(titles) == 1 and len(headings) == 1 and titles[0].end() < headings[0].start(),
            "ONE_ORDERED_WEEKLY_CLAIMS_SA_SECTION_REQUIRED")
    section = whitespace(text[headings[0].end():])
    require(len(list(CURRENT_PREFIX.finditer(whitespace(text)))) == 1, "ONE_CURRENT_ADVANCE_SA_PARAGRAPH_REQUIRED")
    current = CURRENT_RE.match(section)
    require(current is not None, "CURRENT_ADVANCE_SA_SENTENCE_INVALID")
    values = current.groupdict()
    current_value = integer(values["value"])
    reference = reference_saturday(header["release_date"], values["month"], values["day"], values["year"])
    change = (0 if values["unchanged"] else integer(values["change"]) *
              (1 if values["direction"].lower() == "an increase" else -1))
    prior_status = (values["revision"] or "unspecified").lower()
    # Only the current initial-claims paragraph, before its moving average or
    # continuing claims. Never borrow a prior revision from the continuing block.
    paragraph = re.split(r"\bThe 4-week moving average\b|\bThe advance seasonally adjusted insured unemployment rate\b",
                         section, maxsplit=1, flags=re.I)[0]
    revisions = list(REVISION_RE.finditer(paragraph))
    revision_markers = re.findall(r"The previous week['\u2019]s level was revised\b", paragraph, re.I)
    require(len(revisions) == len(revision_markers) <= 1, "PRIOR_REVISION_AMBIGUOUS_OR_INVALID")
    prior_level = integer(values["prior"]) if values["prior"] is not None else None
    revision = None
    if revisions:
        require(prior_status != "unrevised", "PRIOR_REVISION_STATUS_CONFLICT")
        item = revisions[0].groupdict()
        original, revised, amount = integer(item["original"]), integer(item["revised"]), integer(item["change"])
        signed = amount * (1 if item["direction"].lower() == "up" else -1)
        require(original + signed == revised, "PRIOR_REVISION_ARITHMETIC_CONFLICT")
        require(prior_level is None or prior_level == revised, "PRIOR_LEVEL_CONFLICT")
        prior_level = revised
        revision = {"original_as_quoted_in_this_later_release": original,
                    "revised_as_quoted_in_this_release": revised, "reported_revision": signed}
    require(prior_level is None or current_value - prior_level == change, "CURRENT_CHANGE_ARITHMETIC_CONFLICT")
    metadata_result = metadata_diagnostics(metadata, header["scheduled_embargo_utc"])
    flags = []
    for label in ("creation", "modification"):
        item = metadata_result[label]
        if item["later_than_scheduled_embargo"] is True:
            flags.append("PDF_" + label.upper() + "_AFTER_SCHEDULED_EMBARGO")
        elif item["later_than_scheduled_embargo"] is None:
            flags.append("PDF_" + label.upper() + "_TIMING_UNKNOWN")
    source = source_diagnostics(source_url, header["release_date"])
    return {"identity": IDENTITY, "status": "PASS_CURRENT_FIRST_PAGE_SCHEMA_ONLY", "text_schema_valid": True, **header,
            "observation_week_ending": reference, "initial_claims_advance_sa": current_value,
            "reported_change_from_previous_week": change,
            "prior_week_revision_status": prior_status,
            "prior_week_level_explicitly_reported_this_release": prior_level,
            "prior_week_revision_details": revision,
            "older_firstprints_backfilled": False,
            "prior_values_are_not_independent_earlier_firstprint_evidence": True,
            "source": source, "source_identity_conflict": not source["directory_year_matches_header"],
            "pdf_metadata": metadata_result, "retrospective_metadata_flags": flags,
            "original_first_page_text": text, "text_utf8_sha256": sha(text.encode("utf-8")),
            "parsing_normalization": "WHITESPACE_ONLY_ORIGINAL_TEXT_PRESERVED",
            "source_vintage": "CURRENT_RETRIEVAL_OF_HISTORICAL_SOURCE_UNCERTIFIED_IMMUTABILITY",
            "firstPrintVintageCertified": False, "immutable_first_available_certified": False,
            "historical_receive_time_certified": False, "strict_historical_pit_eligible": False,
            "pdf_read_performed": False, "http_requests": 0, "market_data_read": False, "pnl_computed": False}


def parse_pdf_bytes(pdf_bytes, source_url, *, expected_pdf_sha256, source_path=None, capture_accepted,
                    retain_schema_error=False):
    """Root-callable single-document extractor; never scans or downloads a library.

    Caller supplies bytes and accepted receipt metadata. Only the first page is
    extracted with pypdf strict=True; PDF actions are never executed. A valid
    captured schema does not certify historical immutable first availability.
    ParseError codes must be kept as rejected document rows by a batch caller.
    The explicit retain_schema_error mode preserves the extracted original first
    page on a text-schema failure, without admitting its fields as observations.
    """
    validate_literal_url(source_url)  # Reject a 2026 source before opening PDF.
    require(capture_accepted is True, "CAPTURE_ACCEPTED_REQUIRED")
    require(type(pdf_bytes) is bytes and 0 < len(pdf_bytes) <= JSON_CAP and pdf_bytes.startswith(b"%PDF-"),
            "PDF_BYTES_BOUNDARY_OR_MAGIC")
    require(isinstance(expected_pdf_sha256, str) and re.fullmatch(r"[0-9a-f]{64}", expected_pdf_sha256)
            and sha(pdf_bytes) == expected_pdf_sha256, "PDF_RAW_SHA256_MISMATCH")
    require(source_path is None or isinstance(source_path, (str, Path)), "SOURCE_PATH_METADATA_TYPE")
    require(type(retain_schema_error) is bool, "RETAIN_SCHEMA_ERROR_BOOLEAN")
    try:
        import pypdf
    except ImportError as error:
        raise ParseError("BUNDLED_PYPDF_REQUIRED") from error
    try:
        reader = pypdf.PdfReader(io.BytesIO(pdf_bytes), strict=True)
        require(not reader.is_encrypted and len(reader.pages) > 0, "PDF_ENCRYPTED_OR_NO_PAGES")
        first_page = reader.pages[0].extract_text()
        info = reader.metadata or {}
        metadata = {}
        for key in ("/CreationDate", "/ModDate"):
            value = info.get(key)
            metadata[key] = (str(value) if isinstance(value, str) else value if value is None else
                             {"unsupported_pdf_metadata_type": type(value).__name__})
        try:
            result = parse_first_page(first_page, source_url, metadata)
        except ParseError as error:
            if not retain_schema_error:
                raise
            require(isinstance(first_page, str) and len(first_page.encode("utf-8")) <= TEXT_CAP,
                    "FIRST_PAGE_TEXT_BOUNDARY")
            result = {"identity": IDENTITY, "status": "STOP_FIRST_PAGE_TEXT_SCHEMA", "text_schema_valid": False,
                      "schema_error": str(error), "original_first_page_text": first_page,
                      "text_utf8_sha256": sha(first_page.encode("utf-8")), "pdf_metadata_raw": metadata,
                      "source_identity_conflict": None, "firstPrintVintageCertified": False,
                      "immutable_first_available_certified": False, "historical_receive_time_certified": False,
                      "strict_historical_pit_eligible": False, "http_requests": 0,
                      "market_data_read": False, "pnl_computed": False}
        result.update(document_id=expected_pdf_sha256, pdf_sha256=expected_pdf_sha256,
                      pdf_bytes=len(pdf_bytes), source_path=str(source_path) if source_path is not None else None,
                      capture_accepted=True, raw_sha256_verified=True, schema_valid=result["text_schema_valid"],
                      source_contract_valid=result["text_schema_valid"] and result["source_identity_conflict"] is False,
                      pdf_read_performed=True, original_text_bytes_sha256=sha(first_page.encode("utf-8")),
                      pdf_page_count=len(reader.pages), extractor={"name": "pypdf", "strict": True,
                      "version": getattr(pypdf, "__version__", "unknown"), "page_index": 0,
                      "all_pages_extracted": False, "pdf_actions_executed": False})
        return result
    except ParseError:
        raise
    except Exception as error:
        raise ParseError("PDF_STRICT_EXTRACTION_FAILED") from error


def read_bounded(path, cap):
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and not path.is_symlink()
            and not getattr(before, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            and 0 <= before.st_size <= cap, "LOCAL_INPUT_FILE_BOUNDARY")
    with path.open("rb") as handle:
        data = handle.read(cap + 1)
    after = path.lstat()
    require(len(data) == before.st_size == after.st_size <= cap and before.st_ino == after.st_ino
            and before.st_mtime_ns == after.st_mtime_ns, "LOCAL_INPUT_CHANGED_OR_OVERSIZED")
    return data


def parse_probe():
    extraction_bytes, receipt_bytes = read_bounded(EXTRACTION_PATH, JSON_CAP), read_bounded(PROBE_RECEIPT, JSON_CAP)
    require(sha(extraction_bytes) == EXTRACTION_SHA, "EXTRACTION_SOURCE_HASH_DRIFT")
    require(sha(receipt_bytes) == PROBE_RECEIPT_SHA, "PROBE_RECEIPT_HASH_DRIFT")
    extraction, receipt = json.loads(extraction_bytes), json.loads(receipt_bytes)
    require(receipt.get("identity") == "DOL_FIRSTPRINT_PDF_SCHEMA_PROBE_20261021_V1"
            and receipt.get("accepted") is True and receipt.get("requestCount") == 4
            and receipt.get("status") == "PASS_FOUR_LITERAL_PDF_SOURCES_ONLY", "PROBE_RECEIPT_CONTRACT")
    require(isinstance(extraction, list) and len(extraction) == len(receipt.get("files", [])) == 4,
            "EXACT_FOUR_EXTRACTED_FILES_REQUIRED")
    results = []
    for row, captured, (name, url, pdf_hash, text_hash) in zip(extraction, receipt["files"], FIXTURES):
        require(row.get("file") == captured.get("bodyName") == name and captured.get("url") == url
                and captured.get("accepted") is True and captured.get("body", {}).get("complete") is True
                and row.get("sha256") == captured["body"].get("sha256") == pdf_hash, "EXTRACTION_PDF_IDENTITY_MISMATCH")
        path = FIXTURE_ROOT / (name[:-4] + ".page1.txt")
        data = read_bounded(path, TEXT_CAP)
        require(sha(data) == text_hash, "EXTRACTED_TEXT_SOURCE_HASH_DRIFT")
        text = data.decode("utf-8")
        # Windows write_text newline translation is checked, not silently used
        # to replace the original text bytes/hash retained in the result.
        require(text.replace("\r\n", "\n") == row.get("textHead")
                and len(row["textHead"]) == row.get("firstPageCharacters"), "FIRST_PAGE_EXTRACTION_TEXT_MISMATCH")
        parsed = parse_first_page(text, url, row.get("metadata"))
        parsed.update(document_id=pdf_hash, pdf_sha256=pdf_hash, capture_accepted=True,
                      raw_sha256_verified_by_provided_extraction=True, schema_valid=True,
                      source_contract_valid=not parsed["source_identity_conflict"],
                      pdf_sha256_from_extraction_and_capture=pdf_hash, original_text_path=str(path),
                      original_text_bytes=len(data), original_text_bytes_sha256=sha(data),
                      extraction_pdf_pages=row.get("pages"), extractor_reexecuted=False)
        results.append(parsed)
    return {"identity": IDENTITY, "status": "PASS_FOUR_CURRENT_FIRST_PAGE_SCHEMAS_ONLY", "documents": results,
            "extraction": {"path": str(EXTRACTION_PATH), "sha256": EXTRACTION_SHA},
            "capture_receipt": {"path": str(PROBE_RECEIPT), "sha256": PROBE_RECEIPT_SHA},
            "source_sha256": sha(read_bounded(Path(__file__), JSON_CAP)),
            "synthetic_tests_sha256": sha(read_bounded(PROJECT / "tests" / "test_parse_dol_claims_firstprint_20261021.py", JSON_CAP)),
            "firstPrintVintageCertified": False, "immutable_first_available_certified": False,
            "historical_receive_time_certified": False,
            "http_requests": 0, "pdf_reads": 0, "market_data_read": False, "pnl_computed": False}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--save", action="store_true", help="Write the fixed new parsed-firstprints.json once; never overwrite.")
    args = cli.parse_args()
    try:
        result = parse_probe()
        if args.save:
            with OUTPUT_PATH.open("xb") as handle:
                handle.write(json.dumps(result, ensure_ascii=False, allow_nan=False, indent=2).encode("utf-8"))
        summary = {"status": result["status"], "documents": len(result["documents"]),
                   "immutable_first_available_certified": False, "http_requests": 0,
                   "pdf_reads": 0, "market_data_read": False, "pnl_computed": False}
        if args.save:
            summary["output"] = str(OUTPUT_PATH)
        print(json.dumps(summary))
        return 0
    except (ParseError, OSError, ValueError, KeyError, TypeError):
        print(json.dumps({"identity": IDENTITY, "status": "STOP_FIRSTPRINT_TEXT_SCHEMA", "http_requests": 0}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
