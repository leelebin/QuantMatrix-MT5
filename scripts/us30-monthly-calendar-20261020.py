"""Pure NYSE cash-calendar / turn-of-month support diagnostic; no market inputs.

Holiday lists are transcribed from the primary ICE/NYSE releases indexed in
reports/us30-monthly-calendar-sources-20261020.json. They are explicit dates,
not a guessed Federal holiday calendar. No third-party calendar dependency.
"""

from __future__ import annotations

import argparse
import calendar
import hashlib
import json
from collections import Counter
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo


IDENTITY = "US30_TOM_NYSE_CALENDAR_SUPPORT_20261020_V1"
START = date(2018, 1, 1)
END_EXCLUSIVE = date(2026, 1, 1)
SETTLEMENT_CHANGE = date(2024, 5, 28)
NY = ZoneInfo("America/New_York")
SOURCE_FILE = Path(__file__).resolve().parents[1] / "reports" / "us30-monthly-calendar-sources-20261020.json"

# Annual ICE releases: 2017 release -> 2018-2020; 2020 -> 2021 only;
# 2021 -> 2022-2023 (adds Juneteenth); 2023 -> 2024-2025.
ANNUAL_HOLIDAY_MONTH_DAYS = {
    2018: "01-01 01-15 02-19 03-30 05-28 07-04 09-03 11-22 12-25",
    2019: "01-01 01-21 02-18 04-19 05-27 07-04 09-02 11-28 12-25",
    2020: "01-01 01-20 02-17 04-10 05-25 07-03 09-07 11-26 12-25",
    2021: "01-01 01-18 02-15 04-02 05-31 07-05 09-06 11-25 12-24",
    2022: "01-17 02-21 04-15 05-30 06-20 07-04 09-05 11-24 12-26",
    2023: "01-02 01-16 02-20 04-07 05-29 06-19 07-04 09-04 11-23 12-25",
    2024: "01-01 01-15 02-19 03-29 05-27 06-19 07-04 09-02 11-28 12-25",
    2025: "01-01 01-20 02-17 04-18 05-26 06-19 07-04 09-01 11-27 12-25",
}
EARLY_CLOSE_MONTH_DAYS = {
    2018: "07-03 11-23 12-24", 2019: "07-03 11-29 12-24",
    2020: "11-27 12-24", 2021: "11-26", 2022: "11-25",
    2023: "07-03 11-24", 2024: "07-03 11-29 12-24", 2025: "07-03 11-28 12-24",
}
YEAR_SOURCE = {2018: "ice-2017-calendar", 2019: "ice-2017-calendar", 2020: "ice-2017-calendar",
               2021: "ice-2020-calendar", 2022: "ice-2021-calendar", 2023: "ice-2021-calendar",
               2024: "ice-2023-calendar", 2025: "ice-2023-calendar"}
SOURCE_PUBLISHED = {"ice-2017-calendar": "2017-11-27", "ice-2020-calendar": "2020-12-28",
                    "ice-2021-calendar": "2021-12-27", "ice-2023-calendar": "2023-11-10",
                    "ice-bush-2018": "2018-12-01", "ice-carter-2024": "2024-12-30"}
SPECIAL_CLOSURES = {
    "2018-12-05": {"reason": "BUSH_NATIONAL_DAY_OF_MOURNING", "sourceId": "ice-bush-2018"},
    "2025-01-09": {"reason": "CARTER_NATIONAL_DAY_OF_MOURNING", "sourceId": "ice-carter-2024"},
}
HOLIDAYS = {date.fromisoformat(f"{year}-{item}") for year, values in ANNUAL_HOLIDAY_MONTH_DAYS.items() for item in values.split()}
EARLY_CLOSES = {date.fromisoformat(f"{year}-{item}") for year, values in EARLY_CLOSE_MONTH_DAYS.items() for item in values.split()}
PHASES = {"2018-2020": (2018, 2020), "2021-2023": (2021, 2023), "2024-2025": (2024, 2025)}


def require_in_range(day: date) -> None:
    if not START <= day < END_EXCLUSIVE:
        raise ValueError("DATE_OUTSIDE_FROZEN_2018_2025_CALENDAR")


def iso_utc(day: date, hour: int, minute: int = 0) -> str:
    require_in_range(day)
    local = datetime.combine(day, time(hour, minute), NY)
    return local.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def closure(day: date) -> dict | None:
    require_in_range(day)
    if day.isoformat() in SPECIAL_CLOSURES:
        return dict(SPECIAL_CLOSURES[day.isoformat()])
    if day in HOLIDAYS:
        return {"reason": "NYSE_ANNUAL_HOLIDAY", "sourceId": YEAR_SOURCE[day.year]}
    if day.weekday() >= 5:
        return {"reason": "WEEKEND", "sourceId": "nyse-core-hours"}
    return None


def trading_days_in_month(year: int, month: int) -> list[date]:
    if year not in YEAR_SOURCE or not 1 <= month <= 12:
        raise ValueError("MONTH_OUTSIDE_FROZEN_2018_2025_CALENDAR")
    return [day for number in range(1, calendar.monthrange(year, month)[1] + 1)
            if closure(day := date(year, month, number)) is None]


def month_shift(year: int, month: int, shift: int) -> tuple[int, int]:
    value = year * 12 + month - 1 + shift
    return value // 12, value % 12 + 1


def phase_for_cycle(year: int) -> str:
    return next(key for key, (first, last) in PHASES.items() if first <= year <= last)


def session(day: date) -> dict:
    require_in_range(day)
    reason = closure(day)
    if reason is not None:
        return {"date": day.isoformat(), "tradingDay": False, "eligible10To15": False,
                "exclusionReasons": [reason["reason"]], "sourceId": reason["sourceId"]}
    early = day in EARLY_CLOSES
    return {"date": day.isoformat(), "tradingDay": True, "earlyClose": early,
            "sessionOpenUtc": iso_utc(day, 9, 30), "sessionCloseUtc": iso_utc(day, 13 if early else 16),
            "eligible10To15": not early, "direction": "BUY", "localEntry": "10:00", "localExit": "15:00",
            "entryUtc": iso_utc(day, 10) if not early else None,
            "exitUtc": iso_utc(day, 15) if not early else None,
            "requestedEntryUtc": iso_utc(day, 10), "requestedExitUtc": iso_utc(day, 15),
            "exclusionReasons": ["NYSE_13_ET_EARLY_CLOSE_NO_15_ET_EXIT"] if early else [],
            "sourceId": YEAR_SOURCE[day.year], "calendarSourcePublished": SOURCE_PUBLISHED[YEAR_SOURCE[day.year]],
            "settlementRegime": "T_PLUS_1" if day >= SETTLEMENT_CHANGE else "T_PLUS_2"}


def canonical_cycle(year: int, month: int) -> dict:
    """Ordinals include early closes; exclusions never pull another day into TOM."""
    current = trading_days_in_month(year, month)
    cycle_id = f"{year:04}-{month:02}"
    next_year, next_month = month_shift(year, month, 1)
    common = {"cycleId": cycle_id, "phase": phase_for_cycle(year), "direction": "BUY"}
    if next_year not in YEAR_SOURCE:
        return {**common, "completeCalendarCycle": False, "excluded": True,
                "exclusionReasons": ["FOLLOWING_MONTH_OUTSIDE_FROZEN_RANGE_NO_2026"],
                "canonicalDates": [current[-1].isoformat()], "events": [], "eligibleEvents": [],
                "executableRetainedCycle": False, "fourFullSessionCycle": False}
    following = trading_days_in_month(next_year, next_month)
    labels = [(current[-1], -1), *[(day, ordinal) for ordinal, day in enumerate(following[:3], 1)]]
    events = [{**session(day), "tomOrdinal": ordinal, "cycleId": cycle_id} for day, ordinal in labels]
    eligible = [event for event in events if event["eligible10To15"]]
    return {**common, "completeCalendarCycle": True, "excluded": False, "exclusionReasons": [],
            "canonicalDates": [day.isoformat() for day, _ in labels], "events": events,
            "eligibleEvents": eligible, "executableRetainedCycle": len(eligible) >= 3,
            "fourFullSessionCycle": len(eligible) == 4,
            "partialAfterEarlyCloseExclusion": len(eligible) != 4,
            "settlementRegimes": sorted({event["settlementRegime"] for event in events})}


def support_gate(cycles: list[dict], require_four_full_sessions: bool = False) -> dict:
    minimum_sessions = 4 if require_four_full_sessions else 3
    available = [cycle for cycle in cycles if cycle["completeCalendarCycle"]
                 and sum(event["eligible10To15"] is True for event in cycle["eligibleEvents"]) >= minimum_sessions]
    phases = {name: sum(cycle["phase"] == name for cycle in available) for name in PHASES}
    return {"policy": "ALL_FOUR_FULL_SESSIONS" if require_four_full_sessions else "AT_LEAST_THREE_FULL_SESSIONS_AFTER_PREDECLARED_EARLY_CLOSE_EVENT_EXCLUSIONS",
            "executableCycles": len(available), "minimumCycles": 80, "phaseCycles": phases,
            "minimumPerPhase": 20, "minimumFullSessionsPerCycle": minimum_sessions,
            "pass": len(available) >= 80 and all(count >= 20 for count in phases.values()),
            "marketCoverageChecked": False, "costOrRiskGeometryChecked": False}


def build_calendar() -> dict:
    cycles = [canonical_cycle(year, month) for year in YEAR_SOURCE for month in range(1, 13)]
    cycle_by_id = {cycle["cycleId"]: cycle for cycle in cycles}
    trading = []
    for year in YEAR_SOURCE:
        for month in range(1, 13):
            days = trading_days_in_month(year, month)
            for ordinal, day in enumerate(days, 1):
                item = session(day)
                item["monthTradingOrdinal"] = ordinal
                item["monthTradingCount"] = len(days)
                item["tomOrdinal"] = -1 if ordinal == len(days) else ordinal if ordinal <= 3 else None
                parent_year, parent_month = month_shift(year, month, -1) if ordinal <= 3 else (year, month)
                item["tomCycleId"] = f"{parent_year:04}-{parent_month:02}" if item["tomOrdinal"] is not None else None
                parent = cycle_by_id.get(item["tomCycleId"])
                item["inFrozenCompleteTomCycle"] = bool(parent and parent["completeCalendarCycle"])
                # Includes Jan 2018 boundary first-three days so they cannot become non-TOM controls.
                item["isTomCalendarDate"] = item["tomOrdinal"] is not None
                trading.append(item)
    complete = [cycle for cycle in cycles if cycle["completeCalendarCycle"]]
    exclusions = [event for cycle in complete for event in cycle["events"] if not event["eligible10To15"]]
    holidays = [{"date": day.isoformat(), **closure(day),
                 "sourcePublished": SOURCE_PUBLISHED[closure(day)["sourceId"]]}
                for day in sorted(HOLIDAYS | {date.fromisoformat(key) for key in SPECIAL_CLOSURES})]
    if any(item["sourcePublished"] >= item["date"] for item in holidays):
        raise ValueError("CLOSURE_SOURCE_NOT_KNOWN_BEFORE_SESSION")
    if any(SOURCE_PUBLISHED[YEAR_SOURCE[year]] >= f"{year}-01-01" for year in YEAR_SOURCE):
        raise ValueError("ANNUAL_CALENDAR_NOT_PUBLISHED_BEFORE_YEAR")
    return {"identity": IDENTITY, "kind": "PURE_CALENDAR_NO_MARKET_NO_PNL", "timezone": "America/New_York",
            "range": {"from": START.isoformat(), "toExclusive": END_EXCLUSIVE.isoformat()},
            "candidateRule": {"direction": "BUY", "entryLocal": "10:00", "exitLocal": "15:00",
                              "tomOrdinals": [-1, 1, 2, 3], "relabelAfterExclusion": False},
            "potentialCycles": len(cycles), "completeCalendarCycles": len(complete),
            "canonicalTomEvents": sum(len(cycle["events"]) for cycle in complete),
            "eligibleTomEventsCalendarOnly": sum(len(cycle["eligibleEvents"]) for cycle in complete),
            "earlyCloseTomExclusions": exclusions,
            "support": support_gate(cycles), "strictFourFullSessionSensitivity": support_gate(cycles, True),
            "annualTradingDays": dict(sorted(Counter(item["date"][:4] for item in trading).items())),
            "annualEarlyCloses": {str(year): len(values.split()) for year, values in EARLY_CLOSE_MONTH_DAYS.items()},
            "closedHolidays": holidays, "tradingDays": trading, "cycles": cycles,
            "preCodeDecision": "DIAGNOSTIC_ONLY", "promotionEligible": False,
            "limitations": ["Calendar proxy; no observed institutional flows or profit evidence.",
                            "Fixed TOM labels do not reproduce a historical T+3 settlement-flow implementation.",
                            "T+2/T+1 annotations never alter the candidate rule or select a winning regime.",
                            "NYSE calendar does not attest broker CFD sessions, quotes, finality, fees or risk geometry.",
                            "Calendar-only cycles remain conditional on complete price and cost-executable events."]}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="New JSON only; existing files are never overwritten.")
    args = parser.parse_args()
    report = build_calendar()
    if SOURCE_FILE.is_file():
        raw = SOURCE_FILE.read_bytes()
        report["sources"] = {"path": str(SOURCE_FILE), "sha256": hashlib.sha256(raw).hexdigest(), "references": json.loads(raw)}
    else:
        raise ValueError("PRIMARY_SOURCE_REFERENCE_FILE_MISSING")
    if args.output:
        with args.output.open("x", encoding="utf-8", newline="\n") as stream:
            json.dump(report, stream, indent=2, ensure_ascii=False)
            stream.write("\n")
    print(json.dumps({key: report[key] for key in ("identity", "potentialCycles", "completeCalendarCycles", "canonicalTomEvents",
                                                     "eligibleTomEventsCalendarOnly", "annualTradingDays", "support", "strictFourFullSessionSensitivity")}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
