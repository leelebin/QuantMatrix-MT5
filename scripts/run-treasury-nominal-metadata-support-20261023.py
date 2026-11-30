"""One offline metadata ceiling run; no predictor, market, network or F writes."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path


PROJECT = Path(__file__).resolve().parents[1]
OUTPUT = PROJECT / "reports/treasury-nominal-metadata-support-20261023"
PREREG = PROJECT / "reports/treasury-nominal-metadata-support-20261023-prereg.md"
PREREG_SHA = "77c29f6e8ab427430b0abb5af3f4bd1cb577bf891fb88f953365a273932b82ec"
ANNUAL = PROJECT / "scripts/capture-treasury-auction-history-2018-2025-20261023.py"
ANNUAL_SHA = "322328896201018cf632d4f1565b8fdef428667928b5a6e1a8a874296789f449"
HELPER = PROJECT / "scripts/diagnose-treasury-nominal-metadata-support-20261023.py"
TEST = PROJECT / "tests/test_diagnose_treasury_nominal_metadata_support_20261023.py"
HELPER_SHA = "a9a704bf0df423acfe30385e3021067b6055119b336b367cc439107e4ae9fd42"
TEST_SHA = "7ade75a89fc633c4f9e0431e89022f8d37f04e0ef7ced628d56ca36a729f3714"
SOURCE_AUDIT = PROJECT / "reports/treasury-annual-source-audit-20261023.md"
SOURCE_AUDIT_SHA = "4b159e0bdc5cba8c587047c25811ebf5e1ba745101b50cbe5df2143b270eb6e6"
EXECUTION_AUDIT = PROJECT / "reports/treasury-annual-capture-result-audit-20261023.md"
EXECUTION_AUDIT_SHA = "099eb3559da436287fdb10f36143e6898bead6be0545151363743aabb2daf810"
CALENDAR = PROJECT / "scripts/us30-monthly-calendar-20261020.py"
CALENDAR_SHA = "531c069bbac924c58ecc61bc454fc93ed703dba1e07ea1b2923b599be12e42ab"
RECEIPT_SHA = "e0273ca1d6db3585605a0bbbdcc4a6227f9884c4124e04af4b1e0e103845fa4f"
INTENT_SHA = "fb432a39a7a53d6aeae806be967a0daeacff60367cf5561f1a024011798cb238"
RAW_SHAS = (
    "e803a38257411f58ba228efe5f4df065aa9611ad1819ee5481a477837d2a2f81",
    "3ccf11d7218b6c49fb66dd16119c1d6434dc46d6dcaed210753506a40d147881",
    "e813aab17d3bc1111e69f71c1eda28b307d5c35ab6d865fa17921e32c29a8262",
    "8a21ffbc67a8f24c05e01d0165ecb975cee9ce5c7ea7958e9b0d01074d485653",
    "ad4492aaa71c783d8fba3200009fdd603eb05989a346ba44917930f68f4d53fb",
    "b56b3c34e320fade93c168b381ba96c072388026143dea0b2fef050f3baef7e2",
    "616c06dc8f76df584251019a4e02bb2e0f7b01872888727b7cb74157deeedbeb",
    "b6bda7a8775e5cac79c3301ea49789855a8d6245a1aea70619745704aa316054",
)
CORE_FIELDS = ("cusip", "securityType", "type", "originalSecurityTerm", "reopening",
               "floatingRate", "inflationProtected", "competitiveAuctionCloseDate",
               "competitiveAuctionCloseTime")
IDENTITY = "TREASURY_NOMINAL_DAILY_SUPPORT_CEILING_20261023_V1"
LOCKED = True


def require(condition, code):
    if not condition:
        raise ValueError(code)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def import_locked(path, expected, name):
    require(type(expected) is str and len(expected) == 64, "SOURCE_LOCK_NOT_FINAL")
    require(path.is_file() and path.stat().st_size <= 1_048_576, "MODULE_FILE_BOUNDARY")
    require(digest(path.read_bytes()) == expected, "MODULE_SOURCE_DRIFT")
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    require(digest(path.read_bytes()) == expected, "MODULE_SOURCE_CHANGED_DURING_IMPORT")
    return module


def source_manifest(annual):
    require(LOCKED, "RUNNER_NOT_FROZEN")
    manifest = {}
    def add(path, expected=None, cap=annual.BODY_LIMIT):
        raw = annual.bounded_read(path, cap)
        sha = digest(raw)
        require(expected is None or sha == expected, "SOURCE_PIN_DRIFT_" + path.name)
        value = {"path": str(path), "bytes": len(raw), "sha256": sha}
        require(str(path) not in manifest or manifest[str(path)] == value, "DUPLICATE_SOURCE_CONFLICT")
        manifest[str(path)] = value
    parent = annual.sources()
    for value in parent.values():
        add(Path(value["path"]), value["sha256"])
    add(annual.PREREG, annual.PREREG_SHA)
    for path, sha in ((PREREG, PREREG_SHA), (HELPER, HELPER_SHA), (TEST, TEST_SHA),
                      (SOURCE_AUDIT, SOURCE_AUDIT_SHA), (EXECUTION_AUDIT, EXECUTION_AUDIT_SHA),
                      (CALENDAR, CALENDAR_SHA), (annual.ROOT / "receipt.json", RECEIPT_SHA),
                      (annual.ROOT / "intent.json", INTENT_SHA)):
        require(type(sha) is str and len(sha) == 64, "SOURCE_LOCK_NOT_FINAL")
        add(path, sha)
    for entry, sha in zip(annual.PLAN, RAW_SHAS):
        add(annual.ROOT / entry["name"], sha)
    add(Path(__file__).resolve())
    receipt = json.loads(annual.bounded_read(annual.ROOT / "receipt.json", annual.METADATA_LIMIT))
    intent = json.loads(annual.bounded_read(annual.ROOT / "intent.json", annual.METADATA_LIMIT))
    require(receipt.get("identity") == intent.get("identity") == annual.IDENTITY
            and receipt.get("accepted") is True and receipt.get("sourceShapePass") is True
            and receipt.get("requestCount") == receipt.get("historicalDataRequests") == 8
            and receipt.get("workerCompletionConfirmed") is True
            and receipt.get("sourceFiles") == intent.get("sourceFiles") == parent
            and receipt.get("preregistration") == intent.get("preregistration")
            == {"path": str(annual.PREREG), "sha256": annual.PREREG_SHA}
            and receipt.get("requests") == intent.get("requests") == list(annual.PLAN),
            "ANNUAL_CAPTURE_CLOSURE")
    require(len(receipt.get("responses", [])) == 8, "ANNUAL_RESPONSE_COUNT")
    for entry, item, sha in zip(annual.PLAN, receipt["responses"], RAW_SHAS):
        require(item.get("year") == entry["year"] and item.get("accepted") is True
                and item.get("sourceShapePass") is True and item.get("body", {}).get("sha256") == sha,
                "ANNUAL_RESPONSE_METADATA")
    return manifest


def save_json(path, value, cap=33_554_432):
    raw = json.dumps(value, ensure_ascii=False, allow_nan=False, indent=2).encode("utf-8")
    require(len(raw) <= cap, "DERIVED_OUTPUT_CAP")
    with path.open("xb") as handle:
        handle.write(raw)
        handle.flush()
        os.fsync(handle.fileno())
    return {"path": str(path), "bytes": len(raw), "sha256": digest(raw)}


def run():
    require(LOCKED, "RUNNER_NOT_FROZEN")
    annual = import_locked(ANNUAL, ANNUAL_SHA, "treasury_metadata_annual_frozen")
    manifest = source_manifest(annual)  # Hashing only; records are not decoded yet.
    helper = import_locked(HELPER, HELPER_SHA, "treasury_metadata_ceiling_frozen")
    annual.H.directory_chain(OUTPUT.parent)
    require(OUTPUT.parent.resolve() == (PROJECT / "reports").resolve(), "OUTPUT_OUTSIDE_REPORTS")
    OUTPUT.mkdir(exist_ok=False)
    save_json(OUTPUT / "intent.json", {
        "identity": IDENTITY, "startedAtUtc": annual.now(), "sourceFiles": manifest,
        "inputFields": list(CORE_FIELDS), "recordsLoaded": False, "networkRequests": 0,
        "marketDataRead": False, "amountsInterpreted": False, "predictorsComputed": 0,
        "returnTrials": 0, "originalsWritable": False,
    })
    projection = []
    for entry in annual.PLAN:
        raw = annual.bounded_read(annual.ROOT / entry["name"], annual.BODY_LIMIT)
        parsed = annual.parse_jsonp(raw, entry["callback"])
        require(type(parsed) is dict and type(parsed.get("securityList")) is list
                and type(parsed.get("totalResultsCount")) is int
                and 0 < parsed["totalResultsCount"] == len(parsed["securityList"]) <= 2000,
                "ANNUAL_ENVELOPE_CHANGED")
        for row in parsed["securityList"]:
            require(type(row) is dict, "ANNUAL_ROW_NOT_OBJECT")
            projection.append({key: row.get(key) for key in CORE_FIELDS})
    require(len(projection) == 3253, "SOURCE_ROW_COUNT_CHANGED")
    projection_file = save_json(OUTPUT / "metadata-projection.json", projection)
    result = helper.diagnose_metadata(projection)
    require(source_manifest(annual) == manifest, "SOURCE_CHANGED_DURING_DIAGNOSTIC")
    result_file = save_json(OUTPUT / "diagnostic.json", result)
    receipt = {
        "identity": IDENTITY, "finishedAtUtc": annual.now(), "sourceFiles": manifest,
        "projection": projection_file, "diagnostic": result_file, "networkRequests": 0,
        "marketDataRead": False, "amountsInterpreted": False, "predictorsComputed": 0,
        "returnTrials": 0, "originalsModified": False, "balanceBytes": 1069454178,
        "firstprintCertified": False, "actualPublicTimeCertified": False,
        "qSupport": "NOT_RUN", "nativeBarSupport": "NOT_RUN", "riskSupport": "NOT_RUN",
        "pathDiagnostic": "NOT_RUN", "profitability": "NOT_RUN", "holdout": "NOT_RUN",
    }
    save_json(OUTPUT / "receipt.json", receipt)
    print(json.dumps({"identity": IDENTITY, "status": result.get("status"),
                      "sourceRowCount": len(projection), "diagnostic": result_file}, ensure_ascii=True))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--run", action="store_true", required=True)
    cli.parse_args()
    try:
        run()
    except Exception as error:
        print(json.dumps({"identity": IDENTITY, "status": "STOP_DIAGNOSTIC_RUNNER",
                          "error": str(error) if type(error) is ValueError else type(error).__name__}))
        raise SystemExit(1)
