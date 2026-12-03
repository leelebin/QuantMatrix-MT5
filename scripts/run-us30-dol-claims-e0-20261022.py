"""One source-bound conditional E0 attempt, with sequential support/path gates."""
import argparse
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[1]
OUT = PROJECT / "reports/us30-dol-claims-e0-20261022"
IDENTITY = "US30_DOL_OWN_FIRSTPRINT_DRIFT_20261021_E0_V1"
PREREG = PROJECT / "reports/us30-dol-own-firstprint-drift-20261021-prereg.md"
PREREG_SHA = "35411e0095be403e36845d299703072df94904a93c616566eaa708df354e082e"
EXTRACTION_ROOT = PROJECT / "reports/dol-claims-firstprint-extraction-20261022"
DOCS = EXTRACTION_ROOT / "documents.json"
E0 = PROJECT / "scripts/preflight-us30-dol-claims-drift-20261021.py"
PATH = PROJECT / "scripts/diagnose-us30-dol-claims-path-20261021.py"
PARENT = PROJECT / "scripts/preflight-us30-monthly-calendar-20261020.py"
PARENT_SHA = "22acf73bd071c0eed3202205b79ca8b26681293807bcd342d1f807aa47993d55"
E0_SHA = "84faa3d29b2ca92478b96af2d83b8ed2dd713cd59c547ffb1845c443e75bf5cd"
PATH_SHA = "91688fe6fbc28e300e56cf7a37490eb3e65c4bbe7750cd395e5967dc3353e925"
DOCS_SHA = "b9703bda12ae00f4f596afb2d54d94aa6959ef5415d8610673fe0e2a1b14b8d5"


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def require(value, message):
    if not value:
        raise ValueError(message)


def load_module(path, expected, label):
    require(sha(path.read_bytes()) == expected, "MODULE_SOURCE_DRIFT_" + label)
    spec = importlib.util.spec_from_file_location(label, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def save(path, document):
    raw = json.dumps(document, ensure_ascii=True, allow_nan=False, indent=2).encode("utf-8")
    require(len(raw) <= 33_554_432, "DERIVED_OUTPUT_CAP")
    with path.open("xb") as handle:
        handle.write(raw)
        handle.flush()
        os.fsync(handle.fileno())
    return {"path": str(path), "bytes": len(raw), "sha256": sha(raw)}


def run_once():
    parent = load_module(PARENT, PARENT_SHA, "dol_runner_frozen_parent")
    preflight = load_module(E0, E0_SHA, "dol_runner_preflight")
    path_kernel = load_module(PATH, PATH_SHA, "dol_runner_path")
    read = parent.read_bytes
    require(sha(read(PREREG, 65_536)) == PREREG_SHA, "PREREG_DRIFT")
    sources = parent.source_manifest(include_valuation=True)
    extra_paths = {"runner": Path(__file__).resolve(), "e0": E0,
                   "e0Tests": PROJECT / "tests/test_preflight_us30_dol_claims_drift_20261021.py",
                   "path": PATH, "pathTests": PROJECT / "tests/test_diagnose_us30_dol_claims_path_20261021.py",
                   "dolPrereg": PREREG, "sourceDocuments": DOCS,
                   "extractionIntent": EXTRACTION_ROOT / "intent.json",
                   "extractionReceipt": EXTRACTION_ROOT / "receipt.json"}
    for key, path in extra_paths.items():
        raw = read(path, 33_554_432 if key == "sourceDocuments" else 1_048_576)
        sources[key] = {"path": str(path), "sha256": sha(raw), "bytes": len(raw)}
    require(sources["sourceDocuments"]["sha256"] == DOCS_SHA, "PARSED_DOCUMENTS_DRIFT")
    er = json.loads(read(EXTRACTION_ROOT / "receipt.json", 65_536))
    require(er.get("identity") == "DOL_FIRSTPRINT_HISTORY_EXTRACTION_20261022_V1"
            and er.get("output", {}).get("sha256") == DOCS_SHA
            and er["output"].get("path") == str(DOCS), "EXTRACTION_RECEIPT_IDENTITY")
    source_pack = json.loads(read(DOCS, 33_554_432))
    require(source_pack.get("identity") == er["identity"]
            and source_pack.get("status") == "COMPLETE_SOURCE_EXTRACTION_CENSUS_ONLY"
            and len(source_pack.get("documents", [])) == 411
            and source_pack.get("qComputed") is False
            and source_pack.get("marketDataRead") is False, "EXTRACTION_CONTENT_CONTRACT")
    ei = json.loads(read(EXTRACTION_ROOT / "intent.json", 1_048_576))
    require(ei.get("sourceFiles") == source_pack.get("sourceFiles"), "EXTRACTION_INTENT_CONTRACT")
    for key, entry in source_pack["sourceFiles"].items():
        raw = read(Path(entry["path"]), 4_194_304)
        require(sha(raw) == entry["sha256"], "EXTRACTION_PARENT_DRIFT")
        sources[f"extractionParent:{key}"] = entry
    history_root = parent.RECOVERY_ROOT
    history_receipt_raw = read(history_root / "receipt.json", 1_048_576)
    require(sha(history_receipt_raw) == parent.FROZEN_RECOVERY_RECEIPT_SHA, "HISTORY_RECEIPT_HASH")
    history_receipt = json.loads(history_receipt_raw)
    parent.validate_receipt(history_receipt)
    require(history_receipt["raw"]["sha256"] == parent.FROZEN_RECOVERY_RAW_SHA, "HISTORY_RAW_DECLARATION")
    history_intent_raw = read(history_root / "intent.json", 1_048_576)
    history_intent = json.loads(history_intent_raw)
    require(history_intent.get("sourceFiles") == history_receipt.get("sourceFiles")
            and history_intent.get("preregistration") == history_receipt.get("preregistration")
            and history_intent.get("requested") == parent.REQUESTED, "HISTORY_INTENT_IDENTITY")
    require(history_receipt.get("preregistration") == {"path": str(parent.RECOVERY_PREREG),
                                                       "sha256": parent.RECOVERY_PREREG_SHA}, "HISTORY_PREREG")
    require(history_receipt["sourceFiles"]["captureScript"] == sources["recoveryScript"]
            and history_receipt["sourceFiles"]["syntheticTests"] == sources["recoveryTests"], "HISTORY_CODE_IDENTITY")
    sources["historyReceipt"] = {"path": str(history_root / "receipt.json"), "sha256": sha(history_receipt_raw)}
    sources["historyIntent"] = {"path": str(history_root / "intent.json"), "sha256": sha(history_intent_raw)}
    parent.regular_chain(OUT.parent)
    OUT.mkdir(exist_ok=False)
    intent = {"identity": IDENTITY, "startedAtUtc": datetime.now(timezone.utc).isoformat(),
              "kind": "MINIMAL_CONDITIONAL_DIAGNOSTIC_NOT_PRODUCTION_BACKTEST_SNAPSHOT",
              "singleAttempt": True, "sourceFiles": sources, "readOnlyMarketRaw": history_receipt["raw"],
              "qPreviouslyComputed": False, "marketReadOnlyAfterSourcePass": True,
              "pathReadOnlyAfterE0Pass": True, "stageC": "NOT_AUTHORIZED_BY_THIS_PLAN_NOT_RUN",
              "noOrdersOrAccountQueries": True, "sealed2026AndGold2021Excluded": True}
    save(OUT / "intent.json", intent)
    state = {}
    def market_loader():
        raw = read(Path(history_receipt["raw"]["path"]), parent.MAX_RAW_BYTES)
        require(sha(raw) == parent.FROZEN_RECOVERY_RAW_SHA and len(raw) == history_receipt["raw"]["bytes"], "HISTORY_RAW_HASH")
        payload = json.loads(raw)
        require(payload.get("identity") == history_receipt["identity"] and payload.get("symbol") == "US30"
                and payload.get("timeframe") == "H1" and payload.get("requested") == parent.REQUESTED
                and payload.get("acquiredAtUtc") == history_receipt.get("acquiredAtUtc"), "HISTORY_PAYLOAD_IDENTITY")
        rows = payload.get("rows")
        require(isinstance(rows, list) and len(rows) == history_receipt["rowCount"], "HISTORY_ROWCOUNT")
        # This view inspects timestamps/order/finality only, not OHLC/spread.
        view = parent.TimestampView(rows, acquired_at=parent.epoch(payload["acquiredAtUtc"], allow_fractional=True))
        require(view.epochs[0] == history_receipt["bounds"]["firstSourceEpoch"]
                and view.epochs[-1] == history_receipt["bounds"]["lastSourceEpoch"], "HISTORY_BOUNDS")
        state["rows"] = rows
        return rows
    def valuation_loader():
        vr, evidence = parent.load_valuation_receipt(parent.VALUATION_RECEIPT, parent.ADJUDICATED_RECEIPT_SHA, sources)
        state["valuationEvidence"] = evidence
        model = preflight.validate_current_model(history_receipt, vr, receipt_sha=parent.ADJUDICATED_RECEIPT_SHA)
        state["model"] = model
        return model
    try:
        result = preflight.run_preflight(lambda: source_pack["documents"], market_loader, valuation_loader,
                    unit="CLAIMS_COUNT", source_evidence={"path": str(DOCS), "sha256": DOCS_SHA})
        result["valuationEvidence"] = state.get("valuationEvidence")
        gate_record = save(OUT / "preflight.json", result)
        final = {"identity": IDENTITY, "status": result["status"], "preflight": gate_record,
                 "preflightPass": result["pass"], "pathDiagnostic": "NOT_RUN", "acceptedEdge": False,
                 "productionBacktestSnapshotCreated": False, "stageC": "NOT_RUN",
                 "historicalArrivalCertified": False, "independentHoldoutRead": False}
        if result["pass"]:
            lookup = {row["sourceEpoch"]: row for row in state["rows"]}
            paths = []
            for event in result["events"]:
                bars = [lookup[event["entry_epoch"] + i * 3600] for i in range(5)]
                paths.append(path_kernel.diagnose_event(event, bars, lookup[event["exit_epoch"]], state["model"]))
            detail_record = save(OUT / "paths.json", paths)
            summary = path_kernel.summarize_events(paths)
            summary_record = save(OUT / "path-summary.json", summary)
            final.update(status=summary["status"], pathDiagnostic="COMPLETED_CONDITIONAL_MODEL_ONLY",
                         paths=detail_record, summary=summary_record)
        for key, entry in sources.items():
            require(sha(read(Path(entry["path"]), 33_554_432 if key == "sourceDocuments" else 4_194_304)) == entry["sha256"],
                    "SOURCE_DRIFT_DURING_DIAGNOSTIC")
        final["finishedAtUtc"] = datetime.now(timezone.utc).isoformat()
        save(OUT / "result.json", final)
        print(json.dumps(final, ensure_ascii=True))
    except Exception as error:
        save(OUT / "failure.json", {"identity": IDENTITY, "status": "STOP_DIAGNOSTIC_EXCEPTION",
                                    "errorType": type(error).__name__, "error": str(error), "rerunAllowed": False})
        raise


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--run-once", action="store_true", required=True)
    cli.parse_args()
    run_once()
