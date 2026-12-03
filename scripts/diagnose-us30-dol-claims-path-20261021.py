"""Pure conditional path diagnostics for the frozen DOL E0; no file or network I/O.

The caller must pass the prior source/timestamp/common-risk gates before passing
real paths. This module is unregistered and is not a production strategy/runner.
All prices are BID; a scenario's entry-frozen spread synthesizes SELL exit ASK.
"""
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo


IDENTITY = "US30_DOL_OWN_FIRSTPRINT_DRIFT_20261021_E0_V1"
PREREG_SHA256 = "35411e0095be403e36845d299703072df94904a93c616566eaa708df354e082e"
CASES = ("base", "stress")
CONTROLS = ("Q", "BUY", "SELL", "TREND")
PHASES = ("2018-2020", "2021-2023", "2024-2025")
ZERO, ONE = Decimal(0), Decimal(1)
REACH_LEVELS = (Decimal("0.25"), Decimal("0.50"), Decimal("1.00"))


class PathError(ValueError):
    pass


def require(condition, code):
    if not condition:
        raise PathError(code)


def dec(value, code="INVALID_DECIMAL", *, positive=False, nonnegative=False):
    require(not isinstance(value, bool) and isinstance(value, (str, int, float, Decimal)), code)
    try:
        result = Decimal(str(value))
    except (InvalidOperation, ValueError):
        raise PathError(code) from None
    require(result.is_finite() and (not positive or result > 0)
            and (not nonnegative or result >= 0), code)
    return result


def phase_for(year):
    require(type(year) is int and 2018 <= year <= 2025, "YEAR_SCOPE")
    return PHASES[0] if year <= 2020 else PHASES[1] if year <= 2023 else PHASES[2]


def epoch_of(bar):
    result = bar["sourceEpoch"]
    require(type(result) is int, "INTEGER_NATIVE_EPOCH_REQUIRED")
    return result


def _context(event, bars):
    require(type(event["entry_epoch"]) is int and type(event["exit_epoch"]) is int,
            "INTEGER_EVENT_EPOCH_REQUIRED")
    require(event["exit_epoch"] == event["entry_epoch"] + 5 * 3600, "EXACT_FIVE_HOUR_WINDOW_REQUIRED")
    require(len(bars) == 5, "EXACT_FIVE_BARS_REQUIRED")
    expected = [event["entry_epoch"] + i * 3600 for i in range(5)]
    require([epoch_of(bar) for bar in bars] == expected, "EXACT_ORDERED_PATH_EPOCHS_REQUIRED")
    require(event.get("path_epochs", expected) == expected, "EVENT_PATH_EPOCHS_CONFLICT")
    day = date.fromisoformat(event["release_date"])
    scheduled_entry = datetime(day.year, day.month, day.day, 9, tzinfo=ZoneInfo("America/New_York"))
    require(event["entry_epoch"] == int(scheduled_entry.astimezone(timezone.utc).timestamp()),
            "ENTRY_NOT_EXACT_RELEASE_NY09")
    year = event.get("year", day.year)
    require(year == day.year, "EVENT_YEAR_CONFLICT")
    phase = phase_for(year)
    require(event.get("phase", phase) == phase, "EVENT_PHASE_CONFLICT")
    return {"event_id": event["event_id"], "release_date": day.isoformat(),
            "year": year, "phase": phase, "entry_epoch": event["entry_epoch"],
            "scheduled_exit_epoch": event["exit_epoch"]}


def _exit_bid(exit_open, expected_epoch):
    if hasattr(exit_open, "keys"):
        require(epoch_of(exit_open) == expected_epoch, "EXACT_EXIT_OPEN_EPOCH_REQUIRED")
        return dec(exit_open["open"], "EXIT_OPEN_INVALID", positive=True)
    return dec(exit_open, "EXIT_OPEN_INVALID", positive=True)


def _cash(context, scenario):
    return {**context, "scenario": scenario, "side": "CASH", "entry_fill": None,
            "exit_fill": None, "exit_epoch": context["scheduled_exit_epoch"],
            "exit_time_resolution": "NO_POSITION_SCHEDULED_BOUNDARY",
            "exit_bar_index": 5, "exit_reason": "CASH_CONTROL", "gap_fill": False,
            "exit_beyond_protection": False, "stopped": False, "volume": "0",
            "fee": "0", "gross_pnl": "0", "net_pnl": "0", "planned_loss": "0",
            "realized_loss_exceeds_planned": False, "mfe_lower_r": None,
            "mfe_upper_r": None, "mae_r": None, "stop_bar_order_ambiguous": False,
            "first_reach_lower_bar": None, "first_reach_upper_bar": None}


def simulate_trade(event, bars, exit_open, scenario, side, model=None):
    """Return one deterministic path. No H/L/C/spread after its model exit.

    Timestamps of all five rows may be checked, as already admitted by stage A.
    Only a held row's open/high/low are read. Its close/spread are never used.
    A gap fill at an open reads neither high nor low of that bar.
    """
    require(scenario in CASES and side in ("BUY", "SELL", "CASH"), "SCENARIO_OR_SIDE")
    context = _context(event, bars)
    if side == "CASH":
        return _cash(context, scenario)
    cost = event["cases"][scenario]
    bid = dec(event["bid_open"], "ENTRY_BID_INVALID", positive=True)
    volume = dec(event["volume"], "COMMON_VOLUME_INVALID", positive=True)
    slope = dec(event["loss_per_price_unit_per_lot"], "VALUATION_SLOPE_INVALID", positive=True)
    if model is not None:
        supplied = model.get("loss_per_price_unit_per_lot", model.get("lossPerPriceUnitPerLot"))
        require(dec(supplied, "MODEL_SLOPE_REQUIRED", positive=True) == slope, "MODEL_SLOPE_CONFLICT")
    spread = dec(cost["spread"], "FROZEN_SPREAD_INVALID", positive=True)
    slip = dec(cost["slippage"], "SLIPPAGE_INVALID", positive=True)
    fee_per_lot = dec(event["roundtrip_fee_per_lot"], "FEE_INVALID", nonnegative=True)
    require(fee_per_lot == Decimal(7), "FROZEN_FEE_REQUIRED")
    require(slip == (ONE if scenario == "base" else Decimal(2)), "FROZEN_SLIPPAGE_REQUIRED")
    require(spread >= (Decimal(3) if scenario == "base" else Decimal(6)), "FROZEN_SPREAD_FLOOR_REQUIRED")
    fee = fee_per_lot * volume
    buy_stop = dec(event["buy_bid_stop"], "BUY_STOP_INVALID", positive=True)
    sell_stop = dec(event["sell_ask_stop"], "SELL_STOP_INVALID", positive=True)
    require(buy_stop < bid and sell_stop > bid + spread, "PROTECTION_GEOMETRY_INVALID")
    stop = buy_stop if side == "BUY" else sell_stop
    entry = bid + spread + slip if side == "BUY" else bid - slip
    require(entry > 0, "ENTRY_FILL_NONPOSITIVE")
    expected_entry = dec(cost["buy_entry" if side == "BUY" else "sell_entry"], positive=True)
    require(expected_entry == entry, "PREENTRY_FILL_CONFLICT")
    planned = dec(cost["buy_planned_loss" if side == "BUY" else "sell_planned_loss"],
                  "PLANNED_LOSS_INVALID", positive=True)
    stop_fill = stop - slip if side == "BUY" else stop + slip
    planned_check = ((entry - stop_fill) if side == "BUY" else (stop_fill - entry)) * slope * volume + fee
    require(planned == planned_check and planned <= Decimal(25), "PREENTRY_PLANNED_LOSS_CONFLICT")
    sign = ONE if side == "BUY" else -ONE

    def net_at_bid(mark):
        fill = mark - slip if side == "BUY" else mark + spread + slip
        return (fill - entry) * sign * slope * volume - fee

    initial_net = net_at_bid(bid)
    best_lower = best_upper = max(ZERO, initial_net)
    worst = min(ZERO, initial_net)
    lower_reaches = {str(level): None for level in REACH_LEVELS}
    upper_reaches = {str(level): None for level in REACH_LEVELS}

    def update_reaches(index):
        for level in REACH_LEVELS:
            key = str(level)
            if lower_reaches[key] is None and best_lower >= level * planned:
                lower_reaches[key] = index
            if upper_reaches[key] is None and best_upper >= level * planned:
                upper_reaches[key] = index

    stopped = gap = ambiguous = False
    exit_fill = None
    exit_index = 5
    exit_epoch = event["exit_epoch"]
    exit_interval_start = None
    exit_interval_end = None
    for index, bar in enumerate(bars):
        opening = dec(bar["open"], "PATH_OPEN_INVALID", positive=True)
        if index == 0:
            require(opening == bid, "ENTRY_OPEN_CHANGED_FROM_GATE")
        opening_net = net_at_bid(opening)
        best_lower = max(best_lower, opening_net)
        best_upper = max(best_upper, opening_net)
        worst = min(worst, opening_net)
        open_quote = opening if side == "BUY" else opening + spread
        breached_open = open_quote <= stop if side == "BUY" else open_quote >= stop
        if breached_open:
            stopped = True
            gap = open_quote < stop if side == "BUY" else open_quote > stop
            exit_fill = open_quote - slip if side == "BUY" else open_quote + slip
            exit_index, exit_epoch = index, epoch_of(bar)
            update_reaches(index)
            break
        high = dec(bar["high"], "PATH_HIGH_INVALID", positive=True)
        low = dec(bar["low"], "PATH_LOW_INVALID", positive=True)
        require(low <= opening <= high, "PATH_OHL_GEOMETRY_INVALID")
        hit_stop = low <= stop if side == "BUY" else high + spread >= stop
        favourable = net_at_bid(high if side == "BUY" else low)
        best_upper = max(best_upper, favourable)
        if hit_stop:
            stopped, ambiguous = True, True
            exit_fill = stop_fill
            exit_index, exit_epoch = index, None
            exit_interval_start, exit_interval_end = epoch_of(bar), epoch_of(bar) + 3600
            # The adverse extreme beyond the protective fill occurs after the
            # model has exited. Its favourable extreme is only an upper bound.
            worst = min(worst, -planned)
            update_reaches(index)
            break
        best_lower = max(best_lower, favourable)
        worst = min(worst, net_at_bid(low if side == "BUY" else high))
        update_reaches(index)
    if exit_fill is None:
        final_bid = _exit_bid(exit_open, event["exit_epoch"])
        exit_fill = final_bid - slip if side == "BUY" else final_bid + spread + slip
        final_net = (exit_fill - entry) * sign * slope * volume - fee
        best_lower, best_upper = max(best_lower, final_net), max(best_upper, final_net)
        worst = min(worst, final_net)
        update_reaches(5)
    require(exit_fill > 0, "EXIT_FILL_NONPOSITIVE")
    gross = (exit_fill - entry) * sign * slope * volume
    net = gross - fee
    worst = min(worst, net)
    return {**context, "scenario": scenario, "side": side, "entry_fill": str(entry),
            "exit_fill": str(exit_fill), "exit_epoch": exit_epoch, "exit_bar_index": exit_index,
            "exit_time_resolution": "H1_CONTAINING_STOP_ONLY" if ambiguous else "MODEL_BAR_OPEN_PROXY",
            "exit_interval_start_epoch": exit_interval_start, "exit_interval_end_epoch": exit_interval_end,
            "exit_reason": "INITIAL_STOP" if stopped else "TIME_EXIT", "gap_fill": gap,
            "exit_beyond_protection": (exit_fill < stop_fill if side == "BUY" else exit_fill > stop_fill),
            "stopped": stopped, "stop_quote_side": "BID" if side == "BUY" else "SYNTHETIC_ASK",
            "protective_price": str(stop), "frozen_spread": str(spread), "slippage_per_fill": str(slip),
            "volume": str(volume), "fee": str(fee), "gross_pnl": str(gross), "net_pnl": str(net),
            "planned_loss": str(planned), "realized_loss_exceeds_planned": max(ZERO, -net) > planned,
            "mfe_lower_r": str(max(ZERO, best_lower) / planned),
            "mfe_upper_r": str(max(ZERO, best_upper) / planned), "mae_r": str(-min(ZERO, worst) / planned),
            "stop_bar_order_ambiguous": ambiguous,
            "first_reach_lower_bar": lower_reaches, "first_reach_upper_bar": upper_reaches,
            "reach_time_resolution": "H1_BAR_INDEX_BOUND_NOT_INTRABAR_TIME"}


def diagnose_event(event, bars, exit_open, model=None):
    """Compare four frozen controls on one common event/volume under two costs."""
    context = _context(event, bars)
    require(event["direction"] in ("BUY", "SELL") and event["trend_direction"] in ("BUY", "SELL", "CASH"),
            "FROZEN_DIRECTION_REQUIRED")
    result = {**context, "identity": IDENTITY, "cases": {}, "conditional_only": True,
              "common_feasible_volume": str(dec(event["volume"], positive=True)),
              "firstPrintVintageCertified": False, "historical_execution_certified": False}
    for scenario in CASES:
        buy = simulate_trade(event, bars, exit_open, scenario, "BUY", model)
        sell = simulate_trade(event, bars, exit_open, scenario, "SELL", model)
        lookup = {"BUY": buy, "SELL": sell}
        result["cases"][scenario] = {"BUY": buy, "SELL": sell,
            "Q": dict(lookup[event["direction"]]),
            "TREND": (_cash(context, scenario) if event["trend_direction"] == "CASH"
                      else dict(lookup[event["trend_direction"]]))}
    return result


def median(values):
    if not values:
        return None
    ordered = sorted(values)
    index = len(ordered) // 2
    return ordered[index] if len(ordered) % 2 else (ordered[index - 1] + ordered[index]) / 2


def performance(trades):
    nets = [dec(trade["net_pnl"]) for trade in trades]
    noncash = [trade for trade in trades if trade["side"] != "CASH"]
    profit = sum((max(ZERO, value) for value in nets), ZERO)
    loss = sum((max(ZERO, -value) for value in nets), ZERO)
    pf = ({"status": "FINITE", "value": str(profit / loss)} if loss > 0 else
          {"status": "INFINITE", "value": None} if profit > 0 else
          {"status": "UNDEFINED", "value": None})
    equity = peak = Decimal(500)
    max_drawdown = ZERO
    ruined_at = intratrade_ruined_at = closing_ruined_at = None
    minimum_liquidation_equity = equity
    for index, (trade, value) in enumerate(zip(trades, nets)):
        if trade["side"] != "CASH":
            planned = dec(trade["planned_loss"], "SUMMARY_PLANNED_LOSS_REQUIRED", positive=True)
            mae = dec(trade["mae_r"], "SUMMARY_MAE_REQUIRED", nonnegative=True)
            low_equity = equity - mae * planned
            minimum_liquidation_equity = min(minimum_liquidation_equity, low_equity)
            if intratrade_ruined_at is None and low_equity <= 0:
                intratrade_ruined_at = index
                if ruined_at is None:
                    ruined_at = index
        equity += value
        minimum_liquidation_equity = min(minimum_liquidation_equity, equity)
        peak = max(peak, equity)
        max_drawdown = max(max_drawdown, peak - equity)
        if equity <= 0:
            if closing_ruined_at is None:
                closing_ruined_at = index
            if ruined_at is None:
                ruined_at = index
    return {"event_count": len(trades), "trade_count": len(noncash),
            "cash_event_count": len(trades) - len(noncash), "net": str(sum(nets, ZERO)),
            "gross_profit": str(profit), "gross_loss": str(loss), "pf": pf,
            "wins": sum(value > 0 for value in nets), "losses": sum(value < 0 for value in nets),
            "win_rate": str(Decimal(sum(dec(t["net_pnl"]) > 0 for t in noncash)) / len(noncash)) if noncash else None,
            "win_rate_denominator": "NONCASH_TRADES", "average_net_per_event": str(sum(nets, ZERO) / len(nets)) if nets else None,
            "model_initial_balance": "500", "model_final_equity": str(equity),
            "equity_recognition": "EVENT_EXIT_NET_PNL", "intratrade_margin_certified": False,
            "max_model_drawdown": str(max_drawdown), "nominal_ruin": ruined_at is not None,
            "intratrade_ruin": intratrade_ruined_at is not None,
            "intratrade_ruin_event_index": intratrade_ruined_at,
            "closing_balance_ruin": closing_ruined_at is not None,
            "closing_balance_ruin_event_index": closing_ruined_at,
            "minimum_model_liquidation_equity": str(minimum_liquidation_equity),
            "intratrade_low_semantics": "PRIOR_EXIT_BALANCE_MINUS_HELD_MODEL_MAE_NO_EXACT_INTRABAR_DRAWDOWN",
            "nominal_ruin_event_index": ruined_at, "fixed_risk_arithmetic_after_ruin_is_not_feasible_capital": ruined_at is not None,
            "stopped_count": sum(bool(t["stopped"]) for t in trades),
            "gap_stop_count": sum(bool(t["gap_fill"]) for t in trades),
            "loss_exceeding_planned_count": sum(bool(t["realized_loss_exceeds_planned"]) for t in trades)}


def path_statistics(trades):
    held = [trade for trade in trades if trade["side"] != "CASH"]
    stopped = [trade for trade in held if trade["stopped"]]
    stopped_lower = median([dec(t["mfe_lower_r"], nonnegative=True) for t in stopped])
    stopped_upper = median([dec(t["mfe_upper_r"], nonnegative=True) for t in stopped])
    overall_mae = median([dec(t["mae_r"], nonnegative=True) for t in held])
    conclusive = (stopped_upper is not None and overall_mae is not None
                  and stopped_upper < Decimal("0.25") and overall_mae >= ONE)
    return {"held_count": len(held), "stopped_count": len(stopped),
            "median_stopped_lower_mfe_r": str(stopped_lower) if stopped_lower is not None else None,
            "median_stopped_upper_mfe_r": str(stopped_upper) if stopped_upper is not None else None,
            "median_overall_mae_r": str(overall_mae) if overall_mae is not None else None,
            "conclusive_entry_invalid": conclusive,
            "stop_order_ambiguous_count": sum(bool(t["stop_bar_order_ambiguous"]) for t in held),
            "reach_rates": {str(level): {
                "guaranteed": str(Decimal(sum(dec(t["mfe_lower_r"]) >= level for t in held)) / len(held)) if held else None,
                "possible_upper": str(Decimal(sum(dec(t["mfe_upper_r"]) >= level for t in held)) / len(held)) if held else None}
                for level in REACH_LEVELS}}


def summarize_events(results):
    """Frozen B gates only; a pass still leaves C and all trading gates closed."""
    require(isinstance(results, list) and len(results) > 0, "NONEMPTY_EVENT_RESULTS_REQUIRED")
    require(len({item["event_id"] for item in results}) == len(results), "DUPLICATE_EVENT_ID")
    dates = [item["release_date"] for item in results]
    require(dates == sorted(dates) and len(set(dates)) == len(dates), "CHRONOLOGICAL_UNIQUE_RELEASES_REQUIRED")
    for item in results:
        require(item.get("identity") == IDENTITY, "RESULT_IDENTITY")
        require(item["phase"] == phase_for(item["year"]) and int(item["release_date"][:4]) == item["year"], "RESULT_PHASE")
        for scenario in CASES:
            for control in CONTROLS:
                trade = item["cases"][scenario][control]
                require(trade["event_id"] == item["event_id"] and trade["scenario"] == scenario, "CONTROL_EVENT_IDENTITY")
    cases = {}
    for scenario in CASES:
        cases[scenario] = {}
        for control in CONTROLS:
            trades = [item["cases"][scenario][control] for item in results]
            stats = performance(trades)
            stats["phases"] = {phase: performance([trade for item, trade in zip(results, trades) if item["phase"] == phase])
                               for phase in PHASES}
            stats["years"] = {str(year): performance([trade for item, trade in zip(results, trades) if item["year"] == year])
                              for year in range(2018, 2026)}
            stats["path"] = path_statistics(trades)
            cases[scenario][control] = stats
    stops = []
    for scenario, minimum in (("base", Decimal("1.20")), ("stress", Decimal("1.10"))):
        pf = cases[scenario]["Q"]["pf"]
        if pf["status"] != "FINITE":
            stops.append(f"{scenario.upper()}_PF_NOT_FINITE")
        elif dec(pf["value"]) < minimum:
            stops.append(f"{scenario.upper()}_PF_BELOW_FROZEN_FLOOR")
    stress_q = cases["stress"]["Q"]
    for phase in PHASES:
        if dec(stress_q["phases"][phase]["net"]) <= 0:
            stops.append("STRESS_PHASE_NET_NONPOSITIVE_" + phase)
    baseline_pfs = {name: cases["stress"][name]["pf"] for name in ("BUY", "SELL", "TREND")}
    pf_advantage = None
    strongest_pf_control = None
    if any(pf["status"] != "FINITE" for pf in baseline_pfs.values()) or stress_q["pf"]["status"] != "FINITE":
        stops.append("BASELINE_PF_COMPARISON_NOT_FINITE")
    else:
        strongest_pf_control = max(baseline_pfs, key=lambda name: dec(baseline_pfs[name]["value"]))
        pf_advantage = dec(stress_q["pf"]["value"]) - dec(baseline_pfs[strongest_pf_control]["value"])
        if pf_advantage < Decimal("0.05"):
            stops.append("STRESS_PF_BASELINE_ADVANTAGE_BELOW_0_05")
    strongest_net_control = max(("BUY", "SELL", "TREND"), key=lambda name: dec(cases["stress"][name]["net"]))
    mean_advantage = (dec(stress_q["net"]) - dec(cases["stress"][strongest_net_control]["net"])) / len(results)
    if mean_advantage < Decimal("0.50"):
        stops.append("STRESS_MEAN_NET_ADVANTAGE_BELOW_0_02_BUDGET_R")
    q_nets = [dec(item["cases"]["stress"]["Q"]["net_pnl"]) for item in results]
    trim_count = (len(q_nets) + 19) // 20
    trimmed_net = sum(sorted(q_nets, reverse=True)[trim_count:], ZERO)
    if trimmed_net <= 0:
        stops.append("TOP_FIVE_PERCENT_TRIM_NET_NONPOSITIVE")
    for scenario in CASES:
        if cases[scenario]["Q"]["nominal_ruin"]:
            stops.append(scenario.upper() + "_NOMINAL_MODEL_RUIN")
        if cases[scenario]["Q"]["path"]["conclusive_entry_invalid"]:
            stops.append(scenario.upper() + "_CONCLUSIVE_ENTRY_INVALID")
    return {"identity": IDENTITY, "preregistration_sha256": PREREG_SHA256,
            "status": "STOP_FROZEN_PATH_DIAGNOSTIC" if stops else "PASS_CONDITIONAL_B_ONLY_C_REQUIRED",
            "stage_b_passed": not stops, "stopping_conditions": stops, "event_count": len(results),
            "cases": cases, "baseline_comparison": {
                "strongest_stress_pf_control": strongest_pf_control,
                "stress_pf_advantage": str(pf_advantage) if pf_advantage is not None else None,
                "strongest_stress_net_control": strongest_net_control,
                "stress_average_net_advantage_per_event": str(mean_advantage),
                "required_average_advantage": "0.50"},
            "top_five_percent_trim": {"removed_count": trim_count, "remaining_stress_q_net": str(trimmed_net)},
            "stage_c": "NOT_RUN", "accepted_edge": False, "conditional_only": True,
            "entry_invalid_rule": "EITHER_COST_Q_STOPPED_UPPER_MFE_MEDIAN_LT_0_25_AND_OVERALL_MAE_MEDIAN_GE_1",
            "historical_execution_certified": False, "trading_authorized": False}
