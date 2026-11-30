"""Pure metadata ceiling; no auction amounts, Q, prices, execution or network.

Input is an explicit metadata projection, never a raw auction response. All
source in-scope rows populate strictly prior-date history before final calendar
eligibility. The latest daily deadline cluster is selected before warmup.
"""
from collections import Counter, defaultdict
from collections.abc import Mapping
from datetime import date, datetime
import hashlib
import importlib.util
from pathlib import Path
import re


PROJECT = Path(__file__).resolve().parents[1]
IDENTITY = "TREASURY_NOMINAL_DAILY_SUPPORT_CEILING_20261023_V1"
PREREG = PROJECT / "reports/treasury-nominal-metadata-support-20261023-prereg.md"
PREREG_SHA = "77c29f6e8ab427430b0abb5af3f4bd1cb577bf891fb88f953365a273932b82ec"
CALENDAR_PATH = PROJECT / "scripts/us30-monthly-calendar-20261020.py"
CALENDAR_SHA = "531c069bbac924c58ecc61bc454fc93ed703dba1e07ea1b2923b599be12e42ab"
if hashlib.sha256(CALENDAR_PATH.read_bytes()).hexdigest() != CALENDAR_SHA:
    raise ValueError("FROZEN_CALENDAR_SOURCE_DRIFT")
_spec = importlib.util.spec_from_file_location("treasury_metadata_frozen_calendar", CALENDAR_PATH)
CALENDAR = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(CALENDAR)
FIELDS = frozenset(("cusip", "competitiveAuctionCloseDate", "competitiveAuctionCloseTime", "securityType", "type",
                    "originalSecurityTerm", "reopening", "floatingRate", "inflationProtected"))
ALLOWED_FIELDS = FIELDS | {"announcementDate", "issueDate", "originalIssueDate", "maturityDate", "updatedTimestamp",
    "treasuryAuctionResultsPressReleaseFileName", "treasuryOfferingAnnouncementPressReleaseFileName",
    "treasuryAuctionResultsXmlFileName", "treasuryOfferingAnnouncementXmlFileName"}
TERMS = {str(n) + "-Year" for n in (2, 3, 5, 7, 10, 30)}
KNOWN_NOMINAL_TERMS = TERMS | {"20-Year"}
PHASES = {"2018-2020": (2018, 2020), "2021-2023": (2021, 2023), "2024-2025": (2024, 2025)}
FLOORS = {"total": 300, "2018-2020": 90, "2021-2023": 90, "2024-2025": 60}


def verify_frozen_contract():
    if hashlib.sha256(PREREG.read_bytes()).hexdigest() != PREREG_SHA:
        raise ValueError("FROZEN_METADATA_PREREG_DRIFT")
    if hashlib.sha256(CALENDAR_PATH.read_bytes()).hexdigest() != CALENDAR_SHA:
        raise ValueError("FROZEN_CALENDAR_SOURCE_DRIFT")
    return {"preregSha256": PREREG_SHA, "calendarSha256": CALENDAR_SHA}


class MetadataError(ValueError):
    def __init__(self, code, index=None):
        self.code, self.index = code, index
        super().__init__(code)


def require(condition, code, index=None):
    if not condition:
        raise MetadataError(code, index)


def parse_day(value):
    require(type(value) is str and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}(?:T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})?)?", value), "INVALID_ISO_DATE_METADATA")
    try:
        if len(value) > 10:
            datetime.fromisoformat(value)  # Validate only; no UTC conversion.
        day = date.fromisoformat(value[:10])
    except ValueError:
        raise MetadataError("INVALID_ISO_DATE_METADATA") from None
    require(date(2018, 1, 1) <= day < date(2026, 1, 1), "DATE_OUTSIDE_2018_2025")
    return day


def clock_minutes(value):
    require(type(value) is str and re.fullmatch(r"(?:0?[1-9]|1[0-2]):[0-5][0-9] (?:AM|PM)", value), "UNKNOWN_CLOCK_METADATA")
    hour_literal, minute_literal = value[:-3].split(":")
    hours, minutes = int(hour_literal) % 12, int(minute_literal)
    return hours * 60 + minutes + (720 if value[-2:] == "PM" else 0)


def normalize(record, index):
    require(isinstance(record, Mapping), "ROW_NOT_METADATA_MAPPING", index)
    keys = set(record)  # Inspect names before accessing values; raw amount keys fail here.
    require(keys <= ALLOWED_FIELDS and {"cusip", "competitiveAuctionCloseDate"} <= keys, "NOT_EXACT_METADATA_PROJECTION", index)
    values = {key: record[key] if key in keys else None for key in FIELDS}
    require(type(values["cusip"]) is str and bool(values["cusip"].strip()), "EMPTY_CUSIP_METADATA", index)
    try:
        day = parse_day(values["competitiveAuctionCloseDate"])
    except MetadataError as error:
        raise MetadataError(error.code, index) from None
    kind, security = values["type"], values["securityType"]
    floating, inflation = values["floatingRate"], values["inflationProtected"]
    if kind in ("Bill", "CMB") or security == "Bill":
        excluded = "BILL_OR_CMB"
    elif kind == "TIPS" or inflation == "Yes":
        excluded = "TIPS"
    elif kind == "FRN" or floating == "Yes":
        excluded = "FRN"
    else:
        require(kind in ("Note", "Bond") and security == kind and floating == inflation == "No", "UNKNOWN_OR_CONTRADICTORY_NOMINAL_CLASS_FLAGS", index)
        require(values["reopening"] in ("Yes", "No"), "UNKNOWN_NOMINAL_REOPENING", index)
        require(type(values["originalSecurityTerm"]) is str and values["originalSecurityTerm"] in KNOWN_NOMINAL_TERMS, "UNKNOWN_NOMINAL_ORIGINAL_TERM", index)
        excluded = "20-Year" if values["originalSecurityTerm"] == "20-Year" else None
    minute = None
    if excluded is None:
        try:
            minute = clock_minutes(values["competitiveAuctionCloseTime"])
        except MetadataError as error:
            raise MetadataError(error.code, index) from None
    return {"id": index, "cusip": values["cusip"], "day": day, "minute": minute, "inScope": excluded is None,
            "bucket": (values["originalSecurityTerm"], values["reopening"]),
            "excludedType": excluded}


def diagnose_metadata(records, calendar=CALENDAR):
    result = {"identity": IDENTITY, "status": "STOP_METADATA_CONTRACT", "metadataContractPass": False,
              "upperBoundPass": False, "upperBoundOnly": True, "support": None,
              "qComputed": False, "amountFieldsAccessed": False, "marketDataRead": False,
              "riskSupportChecked": False, "publicationTimeCertified": False,
              "scheduledNyDeadlinePlus30MinutesAssumption": True, "timezoneShape": "UNVERIFIED"}
    try:
        require(type(records) in (list, tuple), "METADATA_PROJECTION_MUST_BE_ARRAY")
        rows = [normalize(record, index) for index, record in enumerate(records)]
        identities, bucket_days = set(), set()
        for row in rows:
            identity = (row["cusip"], row["day"])
            require(identity not in identities, "DUPLICATE_CALENDAR_IDENTITY")
            identities.add(identity)
            if row["inScope"]:
                bucket_day = (row["bucket"], row["day"])
                require(bucket_day not in bucket_days, "STOP_MULTI_SAME_BUCKET_DATE")
                bucket_days.add(bucket_day)
        in_scope = [row for row in rows if row["inScope"]]
        days = defaultdict(list)
        for row in in_scope:
            days[row["day"]].append(row)
        history, decisions, phases = defaultdict(list), [], Counter({phase: 0 for phase in PHASES})
        warmup_passed = deadline_passed = 0
        for day in sorted(days):
            members = days[day]
            latest = max(row["minute"] for row in members)
            cluster = sorted((row for row in members if row["minute"] == latest), key=lambda row: row["id"])
            priors = {row["id"]: [prior["id"] for prior in history[row["bucket"]][-4:]] for row in cluster}
            warmup = all(len(priors[row["id"]]) == 4 for row in cluster)
            clock_ok = latest + 30 <= 14 * 60
            # This is the only calendar access; TOM eligibility/direction is never read.
            full_nyse = (calendar.closure(day) is None and day not in calendar.EARLY_CLOSES) if warmup and clock_ok else None
            eligible = warmup and clock_ok and full_nyse
            warmup_passed += int(warmup)
            deadline_passed += int(warmup and clock_ok)
            phase = next(name for name, (first, last) in PHASES.items() if first <= day.year <= last)
            phases[phase] += int(eligible)
            decisions.append({"date": day.isoformat(), "latestDeadlineMinutesNy": latest,
                "clusterRecordIds": [row["id"] for row in cluster], "priorMetadataIds": priors,
                "warmupPass": warmup, "deadlinePlus30By14Pass": clock_ok, "fullNyse16Close": full_nyse,
                "eligibleUpperBoundDay": eligible, "phase": phase})
            # Retain every in-scope source record, including earlier same-day rows,
            # warmup failures, late deadlines and closed/early-close NYSE dates.
            for row in sorted(members, key=lambda row: row["id"]):
                history[row["bucket"]].append(row)
        total = sum(phases.values())
        gates = {"total": total >= FLOORS["total"], **{phase: phases[phase] >= FLOORS[phase] for phase in PHASES}}
        passed = all(gates.values())
        result.update(metadataContractPass=True, upperBoundPass=passed,
            status="PASS_METADATA_CEILING_ONLY_NOT_EXECUTABLE_SUPPORT" if passed else "STOP_METADATA_CEILING_BELOW_FROZEN_FLOOR",
            sourceDecisions=[{"recordIndex": row["id"], "date": row["day"].isoformat(), "inScope": row["inScope"],
                "bucket": list(row["bucket"]) if row["inScope"] else None, "exclusionReason": row["excludedType"]} for row in rows],
            support={"inputRecords": len(rows), "inScopeRecords": len(in_scope),
                "excludedRecordsByType": dict(Counter(row["excludedType"] for row in rows if not row["inScope"])),
                "latestClusters": len(days), "warmupSupportedClusters": warmup_passed,
                "warmupAndDeadlineSupportedClusters": deadline_passed, "eligibleUpperBoundDays": total,
                "phaseUpperBoundDays": dict(phases), "frozenFloors": dict(FLOORS), "gates": gates}, decisions=decisions)
    except MetadataError as error:
        result["status"] = "STOP_MULTI_SAME_BUCKET_DATE" if error.code == "STOP_MULTI_SAME_BUCKET_DATE" else "STOP_SOURCE_METADATA_UNCLASSIFIED"
        result["errorCode"], result["errorRowIndex"] = error.code, error.index
    return result
