"""Pure, outcome-blind DOL/US30 source, timestamp and common-risk diagnostic.

No CLI, market files, PDF, HTTP, MT5 or outcome readers. The coordinating runner
owns hash-bound input loading and the exclusive one-shot execution intent.
"""
from bisect import bisect_left
from collections import Counter
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_CEILING, ROUND_FLOOR
import hashlib
import importlib.util
from pathlib import Path
import re
from zoneinfo import ZoneInfo

PROJECT = Path(__file__).resolve().parents[1]
IDENTITY = "US30_DOL_OWN_FIRSTPRINT_DRIFT_20261021_E0_V1"
PREREG_SHA = "35411e0095be403e36845d299703072df94904a93c616566eaa708df354e082e"
CALENDAR_SHA = "531c069bbac924c58ecc61bc454fc93ed703dba1e07ea1b2923b599be12e42ab"
VALUATION_HELPER_SHA = "22acf73bd071c0eed3202205b79ca8b26681293807bcd342d1f807aa47993d55"
NY = ZoneInfo("America/New_York")
UTC = timezone.utc
START = int(datetime(2018, 1, 1, tzinfo=UTC).timestamp())
CUTOFF = int(datetime(2026, 1, 1, tzinfo=UTC).timestamp())
PHASES = {"2018-2020": (2018, 2020, 90), "2021-2023": (2021, 2023, 90), "2024-2025": (2024, 2025, 60)}
MIN_EVENTS = 300
HASH = re.compile(r"[0-9a-f]{64}")


class GateError(ValueError):
    pass


def require(condition, code):
    if not condition:
        raise GateError(code)


def number(value, code="INVALID_NUMBER", *, positive=False, allow_string=False):
    require(type(value) in ((int, float, Decimal, str) if allow_string else (int, float, Decimal)), code)
    try:
        result = Decimal(str(value))
    except (InvalidOperation, ValueError):
        raise GateError(code) from None
    require(result.is_finite() and (not positive or result > 0), code)
    return result


def utc_datetime(value, code="UTC_DATETIME_INVALID"):
    require(isinstance(value, str), code)
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise GateError(code) from None
    require(parsed.tzinfo is not None and parsed.utcoffset() == timedelta(0), code)
    return parsed


def iso_date(value, code="DATE_INVALID"):
    require(isinstance(value, str), code)
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        raise GateError(code) from None
    require(parsed.isoformat() == value, code)
    return parsed


def phase_for(day):
    year = iso_date(day).year if isinstance(day, str) else day.year
    for name, (first, last, _) in PHASES.items():
        if first <= year <= last:
            return name
    raise GateError("YEAR_OUTSIDE_FROZEN_RANGE")


def import_frozen(filename, sha, name):
    path = PROJECT / "scripts" / filename
    data = path.read_bytes()
    require(hashlib.sha256(data).hexdigest() == sha, "FROZEN_HELPER_SOURCE_DRIFT")
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def frozen_calendar():
    return import_frozen("us30-monthly-calendar-20261020.py", CALENDAR_SHA, "dol_e0_nyse_calendar")


def validate_current_model(history_receipt, valuation_receipt, *, receipt_sha):
    """Caller must bind receipt bytes/hash in its intent; no account interface."""
    helper = import_frozen("preflight-us30-monthly-calendar-20261020.py", VALUATION_HELPER_SHA, "dol_e0_current_valuation")
    require(receipt_sha == helper.ADJUDICATED_RECEIPT_SHA, "ONLY_FROZEN_MODE4_VALUATION_RECEIPT_ALLOWED")
    require(history_receipt.get("identity") == helper.RECOVERY_ID
            and history_receipt.get("raw", {}).get("sha256") == helper.FROZEN_RECOVERY_RAW_SHA,
            "ONLY_FROZEN_RECOVERY_HISTORY_ALLOWED")
    helper.validate_receipt(history_receipt)
    return helper.valuation_model(valuation_receipt, history_receipt, receipt_sha=receipt_sha)


def source_row(row, unit):
    require(unit == "CLAIMS_COUNT" and row.get("unit", unit) == unit, "SOURCE_UNIT_NOT_CLAIMS_COUNT")
    require(row.get("capture_accepted") is True and row.get("schema_valid") is True
            and row.get("text_schema_valid") is True and row.get("source_contract_valid") is True
            and row.get("source_identity_conflict") is False, "SOURCE_CAPTURE_OR_SCHEMA_NOT_ADMISSIBLE")
    require(row.get("raw_sha256_verified") is True or row.get("raw_sha256_verified_by_provided_extraction") is True,
            "SOURCE_RAW_HASH_UNVERIFIED")
    document = row.get("document_id")
    require(isinstance(document, str) and HASH.fullmatch(document) is not None
            and row.get("pdf_sha256") == document, "SOURCE_DOCUMENT_HASH_IDENTITY")
    day = iso_date(row.get("release_date"))
    require(2018 <= day.year <= 2025, "SOURCE_RELEASE_OUTSIDE_FROZEN_RANGE")
    require(row.get("release_weekday") == day.strftime("%A") and row.get("release_time_local") == "08:30"
            and row.get("canonical_timezone") == "America/New_York", "SOURCE_HEADER_CLOCK_INVALID")
    embargo = datetime.combine(day, time(8, 30), NY).astimezone(UTC)
    require(utc_datetime(row.get("scheduled_embargo_utc")) == embargo, "SOURCE_HEADER_UTC_MISMATCH")
    reference = iso_date(row.get("observation_week_ending"))
    require(reference.weekday() == 5 and 1 <= (day - reference).days <= 6, "SOURCE_REFERENCE_NOT_PREVIOUS_SATURDAY")
    advance = row.get("initial_claims_advance_sa")
    require(type(advance) is int and advance > 0, "SOURCE_OWN_ADVANCE_NOT_POSITIVE_INTEGER")
    metadata = row.get("pdf_metadata", {})
    for label in ("creation", "modification"):
        value = metadata.get(label, {})
        require(value.get("timezone_known") is True and value.get("later_than_scheduled_embargo") is False
                and value.get("status") == "VALID_EXPLICIT_OFFSET", "SOURCE_METADATA_LATE_OR_UNATTESTED_" + label.upper())
        require(utc_datetime(value.get("utc"), "SOURCE_METADATA_UTC_INVALID") <= embargo, "SOURCE_METADATA_AFTER_EMBARGO")
    return {"event_id": document, "document_id": document, "pdf_sha256": document,
            "release_date": day.isoformat(), "reference_week": reference.isoformat(),
            "scheduled_embargo_utc": embargo.isoformat(), "advance_sa": advance,
            "unit": unit, "source_vintage": "ARCHIVAL_FIRSTPRINT_PROXY_IMMUTABILITY_UNATTESTED"}


def adapt_source_rows(rows, *, unit):
    require(isinstance(rows, (list, tuple)), "SOURCE_DOCUMENT_LIST_REQUIRED")
    accepted, rejected = [], []
    release_ids, reference_ids = {}, {}
    duplicates = []
    # A known duplicate is not resolved by excluding a late/otherwise bad copy.
    for ordinal, row in enumerate(rows):
        require(isinstance(row, dict), "SOURCE_ROW_OBJECT_REQUIRED")
        for key, registry in (("release_date", release_ids), ("observation_week_ending", reference_ids)):
            value = row.get(key)
            if isinstance(value, str):
                try:
                    iso_date(value)
                except GateError:
                    continue
                if value in registry:
                    duplicates.append({"field": key, "value": value, "ordinals": [registry[value], ordinal]})
                else:
                    registry[value] = ordinal
        try:
            accepted.append(source_row(row, unit))
        except GateError as error:
            rejected.append({"ordinal": ordinal, "document_id": row.get("document_id"),
                             "release_date": row.get("release_date"), "reason": str(error),
                             "source_status": row.get("status"), "source_parse_error": row.get("error"),
                             "source_metadata_flags": row.get("retrospective_metadata_flags", []),
                             "source_path": row.get("source_path")})
    return {"pass": not duplicates, "status": "PASS_CONDITIONAL_SOURCE_ADJUDICATION" if not duplicates else "STOP_SOURCE_DUPLICATE_IDENTITY",
            "input_documents": len(rows), "accepted": sorted(accepted, key=lambda x: x["release_date"]),
            "rejected": rejected, "duplicates": duplicates, "firstPrintVintageCertified": False}


def build_four_week_events(source):
    require(source.get("pass") is True, "SOURCE_STAGE_NOT_PASSED")
    rows = source["accepted"]
    by_reference = {x["reference_week"]: x for x in rows}
    events, rejected, ties = [], [], []
    earliest = min((iso_date(x["reference_week"]) for x in rows), default=None)
    for row in rows:
        reference = iso_date(row["reference_week"])
        required = [(reference - timedelta(days=7 * offset)).isoformat() for offset in range(1, 5)]
        missing = [value for value in required if value not in by_reference]
        if missing:
            rejected.append({**row, "reason": "INITIAL_WINDOW_WARMUP" if all(iso_date(value) < earliest for value in missing)
                             else "BROKEN_OWN_FIRSTPRINT_CHAIN", "missing_reference_weeks": missing})
            continue
        previous = [by_reference[value] for value in required]
        if not all(x["release_date"] < row["release_date"] for x in previous):
            rejected.append({**row, "reason": "PRIOR_OWN_FIRSTPRINT_NOT_YET_RELEASED"})
            continue
        q = 4 * row["advance_sa"] - sum(x["advance_sa"] for x in previous)
        item = {**row, "q_numerator": q, "prior_firstprint_ids": [x["document_id"] for x in previous],
                "prior_reference_weeks": required, "direction": "SELL" if q > 0 else "BUY" if q < 0 else "CASH",
                "phase": phase_for(row["release_date"]), "year": iso_date(row["release_date"]).year}
        (ties if q == 0 else events).append(item)
    return {"events": events, "zero_q": ties, "rejected": rejected,
            "scorable_count": len(events) + len(ties), "nonzero_count": len(events)}


def sample_gate(events):
    counts = Counter(phase_for(x["release_date"]) for x in events)
    phases = {name: counts[name] for name in PHASES}
    return {"pass": len(events) >= MIN_EVENTS and all(phases[name] >= values[2] for name, values in PHASES.items()),
            "event_count": len(events), "minimum_events": MIN_EVENTS, "phase_counts": phases,
            "minimum_phase_counts": {name: values[2] for name, values in PHASES.items()}}


def calendar_preflight(events, *, calendar=None):
    calendar = calendar if calendar is not None else frozen_calendar()
    accepted, rejected = [], []
    for event in events:
        day = iso_date(event["release_date"])
        session = calendar.session(day)
        reason = None
        if not session["tradingDay"]:
            reason = "NYSE_FULL_CLOSURE"
        elif utc_datetime(session["sessionCloseUtc"]) < datetime.combine(day, time(14), NY).astimezone(UTC):
            reason = "NYSE_CLOSE_BEFORE_14_ET"
        if reason:
            rejected.append({**event, "reason": reason, "calendar_source": session.get("sourceId")})
            continue
        entry = int(datetime.combine(day, time(9), NY).timestamp())
        exit_epoch = int(datetime.combine(day, time(14), NY).timestamp())
        available = int(utc_datetime(event["scheduled_embargo_utc"]).timestamp()) + 1800
        require(available <= entry and exit_epoch - entry == 5 * 3600, "MODEL_AVAILABILITY_OR_HORIZON_INVALID")
        accepted.append({**event, "entry_epoch": entry, "exit_epoch": exit_epoch,
                         "path_epochs": [entry + offset * 3600 for offset in range(5)],
                         "model_available_epoch": available, "calendar_source": session.get("sourceId")})
    return {"events": accepted, "rejected": rejected, "gate": sample_gate(accepted)}


class TimestampView:
    """Construction reads only timestamp fields, never OHLC or spread."""
    def __init__(self, rows):
        require(isinstance(rows, (list, tuple)), "MARKET_ROWS_LIST_REQUIRED")
        self.rows, self.epochs, self.positions = tuple(rows), [], {}
        previous = None
        for index, row in enumerate(self.rows):
            value = row.get("sourceEpoch")
            require(type(value) is int and row.get("time") == value and type(row.get("time")) is int,
                    "SOURCE_TIMESTAMP_IDENTITY_INVALID")
            require(START <= value < CUTOFF and value % 3600 == 0 and value + 3600 <= CUTOFF,
                    "SOURCE_TIMESTAMP_OR_FINALITY_INVALID")
            require(previous is None or value > previous, "SOURCE_TIMESTAMP_ORDER_OR_DUPLICATE")
            self.epochs.append(value)
            self.positions[value] = index
            previous = value


def timestamp_preflight(events, rows):
    view = rows if isinstance(rows, TimestampView) else TimestampView(rows)
    accepted, rejected = [], []
    for event in events:
        required = [*event["path_epochs"], event["exit_epoch"]]
        missing = [value for value in required if value not in view.positions]
        if missing:
            rejected.append({**event, "reason": "MISSING_EXACT_PATH_TIMESTAMPS", "missing_epochs": missing})
        else:
            accepted.append(event)
    return {"events": accepted, "rejected": rejected, "gate": sample_gate(accepted), "view": view}


def validate_model(model):
    keys = ("point", "trade_tick_size", "volume_min", "volume_max", "volume_step", "lossPerPriceUnitPerLot")
    result = {key: number(model.get(key), "MODEL_" + key.upper(), positive=True, allow_string=True) for key in keys}
    result["minimumStopDistance"] = number(model.get("minimumStopDistance"), "MODEL_MIN_STOP", allow_string=True)
    require(result["minimumStopDistance"] >= 0 and result["volume_min"] <= result["volume_max"]
            and result["volume_min"] % result["volume_step"] == 0
            and result["volume_max"] % result["volume_step"] == 0
            and result["trade_tick_size"] % result["point"] == 0, "MODEL_GRID_OR_STOP_INVALID")
    return result


def feature_risk_event(view, event, model):
    entry = event["entry_epoch"]
    require(entry in view.positions, "ENTRY_TIMESTAMP_MISSING")
    position = bisect_left(view.epochs, entry)
    require(position >= 24, "FEATURE_HISTORY_INSUFFICIENT")
    indices = list(range(position - 24, position))
    require(view.epochs[indices[-1]] + 3600 == entry, "LATEST_CLOSED_BAR_NOT_EXACT_09")
    history = []
    for index in indices:
        require(view.epochs[index] + 3600 <= entry, "FEATURE_LOOKAHEAD_BLOCKED")
        row = view.rows[index]
        o, h, l, c = [number(row[key], "CLOSED_OHLC_INVALID", positive=True) for key in ("open", "high", "low", "close")]
        require(l <= min(o, c) <= max(o, c) <= h, "CLOSED_OHLC_GEOMETRY_INVALID")
        history.append((o, h, l, c))
    trend = history[-1][3] - history[0][0]
    atr_history = history[-15:]
    ranges = [max(current[1] - current[2], abs(current[1] - previous[3]), abs(current[2] - previous[3]))
              for previous, current in zip(atr_history, atr_history[1:])]
    atr = sum(ranges, Decimal(0)) / Decimal(14)
    require(atr > 0, "ATR_NONPOSITIVE")
    bid = number(view.rows[position]["open"], "ENTRY_OPEN_INVALID", positive=True)
    spread_raw = view.rows[indices[-1]]["spread"]
    require(type(spread_raw) is int and spread_raw >= 0, "PRIOR_CLOSED_SPREAD_INVALID")
    tick = model["trade_tick_size"]
    buy_stop = ((bid - Decimal("1.5") * atr) / tick).to_integral_value(rounding=ROUND_FLOOR) * tick
    sell_stop = ((bid + Decimal("1.5") * atr) / tick).to_integral_value(rounding=ROUND_CEILING) * tick
    require(0 < buy_stop < bid < sell_stop and bid - buy_stop >= model["minimumStopDistance"], "STOP_PRICE_OR_DISTANCE_INVALID")
    observed_spread = Decimal(spread_raw) * model["point"]
    costs = {"base": (max(Decimal(3), observed_spread), Decimal(1)),
             "stress": (max(Decimal(6), 2 * observed_spread), Decimal(2))}
    calculated = {}
    for case, (spread, slip) in costs.items():
        require(bid + spread < sell_stop and sell_stop - (bid + spread) >= model["minimumStopDistance"],
                "SHORT_SYNTHETIC_ASK_NOT_BELOW_STOP")
        buy_entry, sell_entry = bid + spread + slip, bid - slip
        require(sell_entry > 0, "SELL_ENTRY_NONPOSITIVE")
        buy_loss = (buy_entry - (buy_stop - slip)) * model["lossPerPriceUnitPerLot"] + Decimal(7)
        sell_loss = ((sell_stop + slip) - sell_entry) * model["lossPerPriceUnitPerLot"] + Decimal(7)
        require(buy_loss > 0 and sell_loss > 0, "PLANNED_LOSS_NONPOSITIVE")
        calculated[case] = {"spread": spread, "slippage": slip, "buy_entry": buy_entry, "sell_entry": sell_entry,
                            "buy_loss_per_lot": buy_loss, "sell_loss_per_lot": sell_loss}
    worst = max(x[key] for x in calculated.values() for key in ("buy_loss_per_lot", "sell_loss_per_lot"))
    step = model["volume_step"]
    volume = (min(Decimal(25) / worst, model["volume_max"]) / step).to_integral_value(rounding=ROUND_FLOOR) * step
    require(volume >= model["volume_min"], "STRICT_BUDGET_BELOW_MIN_VOLUME")
    require(volume % step == 0 and volume <= model["volume_max"], "FINAL_VOLUME_GRID_INVALID")
    cases = {}
    for case, values in calculated.items():
        buy_loss, sell_loss = values["buy_loss_per_lot"] * volume, values["sell_loss_per_lot"] * volume
        require(0 < buy_loss <= 25 and 0 < sell_loss <= 25, "FINAL_VOLUME_BUDGET_OVERFLOW")
        cases[case] = {**{key: str(value) for key, value in values.items()},
                       "buy_planned_loss": str(buy_loss), "sell_planned_loss": str(sell_loss)}
    gaps = [{"previous_epoch": left, "next_epoch": right, "elapsed_seconds": right - left,
             "unobserved_seconds": right - left - 3600}
            for left, right in zip(view.epochs[position - 24:position - 1], view.epochs[position - 23:position])
            if right - left != 3600]
    return {**event, "trend_direction": "BUY" if trend > 0 else "SELL" if trend < 0 else "CASH",
            "trend_delta": str(trend), "bid_open": str(bid), "atr14": str(atr),
            "buy_bid_stop": str(buy_stop), "sell_ask_stop": str(sell_stop), "volume": str(volume), "cases": cases,
            "roundtrip_fee_per_lot": "7", "loss_per_price_unit_per_lot": str(model["lossPerPriceUnitPerLot"]),
            "fixed_initial_balance": "500", "fixed_risk_budget": "25", "compounding": False,
            "spread_source_epoch": view.epochs[position - 1], "spread_source_closed_epoch": entry,
            "prior_closed_spread_points": spread_raw, "history_gaps": gaps,
            "history_first_epoch": view.epochs[position - 24], "history_last_epoch": view.epochs[position - 1],
            "history_elapsed_seconds": view.epochs[position - 1] - view.epochs[position - 24],
            "history_oldest_age_seconds": entry - view.epochs[position - 24],
            "source_calendar_complete": False, "historical_ask_certified": False,
            "historical_contract_applicability": "UNATTESTED"}


def feature_risk_preflight(view, events, model):
    model = validate_model(model)
    accepted, rejected = [], []
    for event in events:
        try:
            accepted.append(feature_risk_event(view, event, model))
        except (GateError, KeyError) as error:
            rejected.append({**event, "reason": str(error) if isinstance(error, GateError) else "CLOSED_OR_ENTRY_FIELD_MISSING"})
    gate = sample_gate(accepted)
    risk_codes = {"STOP_PRICE_OR_DISTANCE_INVALID", "SHORT_SYNTHETIC_ASK_NOT_BELOW_STOP", "SELL_ENTRY_NONPOSITIVE",
                  "PLANNED_LOSS_NONPOSITIVE", "STRICT_BUDGET_BELOW_MIN_VOLUME", "FINAL_VOLUME_GRID_INVALID",
                  "FINAL_VOLUME_BUDGET_OVERFLOW"}
    risk_count = sum(item["reason"] in risk_codes for item in rejected)
    gate["rejection_count"] = len(rejected)
    gate["feature_rejection_count"] = len(rejected) - risk_count
    gate["risk_rejection_count"] = risk_count
    gate["risk_input_count"] = len(events)
    gate["majority_risk_rejection"] = risk_count * 2 > len(events)
    gate["pass"] = gate["pass"] and not gate["majority_risk_rejection"]
    return {"events": accepted, "rejected": rejected, "gate": gate}


def run_preflight(source_loader, market_loader, valuation_loader, *, unit="CLAIMS_COUNT", source_evidence=None):
    """Lazy orchestration; loaders are supplied by the source-bound root runner."""
    result = {"identity": IDENTITY, "pass": False, "status": "STOP_SOURCE", "stages": {}, "events": [],
              "source_evidence": source_evidence, "market_data_read": False, "market_prices_read": False,
              "valuation_loaded": False, "outcome_prices_read": False, "pnl_computed": False,
              "firstPrintVintageCertified": False, "accepted_edge": False}
    source = adapt_source_rows(source_loader(), unit=unit)
    result["stages"]["source"] = source
    if not source["pass"]:
        result["status"] = source["status"]
        return result
    chain = build_four_week_events(source)
    chain["gate"] = sample_gate(chain["events"])
    result["stages"]["chain"] = chain
    if not chain["gate"]["pass"]:
        result["status"] = "STOP_SOURCE_SIGNAL_SUPPORT"
        return result
    calendar = calendar_preflight(chain["events"])
    result["stages"]["calendar"] = calendar
    if not calendar["gate"]["pass"]:
        result["status"] = "STOP_CALENDAR_SUPPORT"
        return result
    result["market_data_read"] = True
    timestamps = timestamp_preflight(calendar["events"], market_loader())
    view = timestamps.pop("view")
    result["stages"]["timestamps"] = timestamps
    if not timestamps["gate"]["pass"]:
        result["status"] = "STOP_TIMESTAMP_SUPPORT"
        return result
    model = valuation_loader()
    result["valuation_loaded"] = True
    result["market_prices_read"] = True
    risk = feature_risk_preflight(view, timestamps["events"], model)
    result["stages"]["risk"] = risk
    if not risk["gate"]["pass"]:
        result["status"] = "STOP_CONDITIONAL_RISK_SUPPORT"
        return result
    result.update(status="PASS_CONDITIONAL_E0_SUPPORT_RISK_ONLY", events=risk["events"])
    result["pass"] = True
    return result
