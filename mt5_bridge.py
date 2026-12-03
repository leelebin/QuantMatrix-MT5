"""
MT5 Bridge - Python bridge for direct MetaTrader 5 connection
Communicates with Node.js via stdin/stdout JSON-line protocol
"""

import sys
import json
import traceback
import os
import math
import hashlib
import secrets
from datetime import datetime, timedelta, timezone

try:
    import MetaTrader5 as mt5
except ImportError:
    print(json.dumps({
        "id": "init",
        "success": False,
        "error": "MetaTrader5 package not installed. Run: pip install MetaTrader5"
    }), flush=True)
    sys.exit(1)


entry_session_id = secrets.token_hex(16)


def get_filling_mode(symbol):
    """Auto-detect the supported filling mode for a symbol/broker.
    Checks symbol_info.filling_mode bitmask and returns the first supported type.
    """
    info = mt5.symbol_info(symbol)
    if info is None:
        return mt5.ORDER_FILLING_IOC  # fallback

    filling = info.filling_mode
    # Bit 1 = FOK, Bit 2 = IOC, Bit 4 = RETURN (broker-dependent)
    if filling & 1:
        return mt5.ORDER_FILLING_FOK
    if filling & 2:
        return mt5.ORDER_FILLING_IOC
    # RETURN is the most permissive - works on most brokers as fallback
    return mt5.ORDER_FILLING_RETURN


# Timeframe mapping from string to MT5 constants
TIMEFRAME_MAP = {
    "1m": mt5.TIMEFRAME_M1,
    "5m": mt5.TIMEFRAME_M5,
    "15m": mt5.TIMEFRAME_M15,
    "30m": mt5.TIMEFRAME_M30,
    "1h": mt5.TIMEFRAME_H1,
    "2h": mt5.TIMEFRAME_H2,
    "4h": mt5.TIMEFRAME_H4,
    "6h": mt5.TIMEFRAME_H6,
    "8h": mt5.TIMEFRAME_H8,
    "12h": mt5.TIMEFRAME_H12,
    "1d": mt5.TIMEFRAME_D1,
    "1w": mt5.TIMEFRAME_W1,
    "1mn": mt5.TIMEFRAME_MN1,
}

TIMEFRAME_ALIASES = {
    "M1": "1m",
    "M5": "5m",
    "M15": "15m",
    "M30": "30m",
    "H1": "1h",
    "H2": "2h",
    "H4": "4h",
    "H6": "6h",
    "H8": "8h",
    "H12": "12h",
    "D1": "1d",
    "W1": "1w",
    "MN1": "1mn",
}

TIMEFRAME_TO_SECONDS = {
    "1m": 60,
    "5m": 5 * 60,
    "15m": 15 * 60,
    "30m": 30 * 60,
    "1h": 60 * 60,
    "2h": 2 * 60 * 60,
    "4h": 4 * 60 * 60,
    "6h": 6 * 60 * 60,
    "8h": 8 * 60 * 60,
    "12h": 12 * 60 * 60,
    "1d": 24 * 60 * 60,
    "1w": 7 * 24 * 60 * 60,
}

# Large minute-range requests can fail with `(-2, "Terminal: Invalid params")`
# on some terminals/brokers. We chunk those requests into smaller date windows
# and stitch the series back together so intraday backtests remain stable.
CHUNKED_RANGE_DAYS_BY_TIMEFRAME = {
    "1m": 30,
    "5m": 30,
    "15m": 180,
}

try:
    STALE_TICK_THRESHOLD_SECONDS = max(0, int(os.getenv("MT5_STALE_TICK_THRESHOLD_SECONDS", "900")))
except ValueError:
    STALE_TICK_THRESHOLD_SECONDS = 900

ACCOUNT_TRADE_MODE_NAMES = {
    getattr(mt5, "ACCOUNT_TRADE_MODE_DEMO", 0): "DEMO",
    getattr(mt5, "ACCOUNT_TRADE_MODE_CONTEST", 1): "CONTEST",
    getattr(mt5, "ACCOUNT_TRADE_MODE_REAL", 2): "REAL",
}

ACCOUNT_MARGIN_MODE_NAMES = {
    getattr(mt5, "ACCOUNT_MARGIN_MODE_RETAIL_NETTING", 0): "RETAIL_NETTING",
    getattr(mt5, "ACCOUNT_MARGIN_MODE_EXCHANGE", 1): "EXCHANGE",
    getattr(mt5, "ACCOUNT_MARGIN_MODE_RETAIL_HEDGING", 2): "RETAIL_HEDGING",
}

SYMBOL_TRADE_MODE_NAMES = {
    getattr(mt5, "SYMBOL_TRADE_MODE_DISABLED", 0): "DISABLED",
    getattr(mt5, "SYMBOL_TRADE_MODE_LONGONLY", 1): "LONGONLY",
    getattr(mt5, "SYMBOL_TRADE_MODE_SHORTONLY", 2): "SHORTONLY",
    getattr(mt5, "SYMBOL_TRADE_MODE_CLOSEONLY", 3): "CLOSEONLY",
    getattr(mt5, "SYMBOL_TRADE_MODE_FULL", 4): "FULL",
}

TRADE_RETCODE_NAMES = {
    getattr(mt5, "TRADE_RETCODE_REQUOTE", 10004): "REQUOTE",
    getattr(mt5, "TRADE_RETCODE_REJECT", 10006): "REJECT",
    getattr(mt5, "TRADE_RETCODE_CANCEL", 10007): "CANCEL",
    getattr(mt5, "TRADE_RETCODE_PLACED", 10008): "PLACED",
    getattr(mt5, "TRADE_RETCODE_DONE", 10009): "DONE",
    getattr(mt5, "TRADE_RETCODE_DONE_PARTIAL", 10010): "DONE_PARTIAL",
    getattr(mt5, "TRADE_RETCODE_ERROR", 10011): "ERROR",
    getattr(mt5, "TRADE_RETCODE_TIMEOUT", 10012): "TIMEOUT",
    getattr(mt5, "TRADE_RETCODE_INVALID", 10013): "INVALID",
    getattr(mt5, "TRADE_RETCODE_INVALID_VOLUME", 10014): "INVALID_VOLUME",
    getattr(mt5, "TRADE_RETCODE_INVALID_PRICE", 10015): "INVALID_PRICE",
    getattr(mt5, "TRADE_RETCODE_INVALID_STOPS", 10016): "INVALID_STOPS",
    getattr(mt5, "TRADE_RETCODE_TRADE_DISABLED", 10017): "TRADE_DISABLED",
    getattr(mt5, "TRADE_RETCODE_MARKET_CLOSED", 10018): "MARKET_CLOSED",
    getattr(mt5, "TRADE_RETCODE_NO_MONEY", 10019): "NO_MONEY",
    getattr(mt5, "TRADE_RETCODE_PRICE_CHANGED", 10020): "PRICE_CHANGED",
    getattr(mt5, "TRADE_RETCODE_PRICE_OFF", 10021): "PRICE_OFF",
    getattr(mt5, "TRADE_RETCODE_INVALID_EXPIRATION", 10022): "INVALID_EXPIRATION",
    getattr(mt5, "TRADE_RETCODE_ORDER_CHANGED", 10023): "ORDER_CHANGED",
    getattr(mt5, "TRADE_RETCODE_TOO_MANY_REQUESTS", 10024): "TOO_MANY_REQUESTS",
    getattr(mt5, "TRADE_RETCODE_NO_CHANGES", 10025): "NO_CHANGES",
    getattr(mt5, "TRADE_RETCODE_SERVER_DISABLES_AT", 10026): "SERVER_DISABLES_AT",
    getattr(mt5, "TRADE_RETCODE_CLIENT_DISABLES_AT", 10027): "CLIENT_DISABLES_AT",
    getattr(mt5, "TRADE_RETCODE_LOCKED", 10028): "LOCKED",
    getattr(mt5, "TRADE_RETCODE_FROZEN", 10029): "FROZEN",
    getattr(mt5, "TRADE_RETCODE_INVALID_FILL", 10030): "INVALID_FILL",
    getattr(mt5, "TRADE_RETCODE_CONNECTION", 10031): "CONNECTION",
    getattr(mt5, "TRADE_RETCODE_ONLY_REAL", 10032): "ONLY_REAL",
    getattr(mt5, "TRADE_RETCODE_LIMIT_ORDERS", 10033): "LIMIT_ORDERS",
    getattr(mt5, "TRADE_RETCODE_LIMIT_VOLUME", 10034): "LIMIT_VOLUME",
}
if 0 not in TRADE_RETCODE_NAMES:
    TRADE_RETCODE_NAMES[0] = "CHECK_OK"
# If MetaTrader5 already exposes a retcode 0 name, keep that mapping intact.

DEAL_ENTRY_NAMES = {
    getattr(mt5, "DEAL_ENTRY_IN", 0): "IN",
    getattr(mt5, "DEAL_ENTRY_OUT", 1): "OUT",
    getattr(mt5, "DEAL_ENTRY_INOUT", 2): "INOUT",
    getattr(mt5, "DEAL_ENTRY_OUT_BY", 3): "OUT_BY",
}

DEAL_REASON_NAMES = {
    getattr(mt5, "DEAL_REASON_CLIENT", 0): "CLIENT",
    getattr(mt5, "DEAL_REASON_MOBILE", 1): "MOBILE",
    getattr(mt5, "DEAL_REASON_WEB", 2): "WEB",
    getattr(mt5, "DEAL_REASON_EXPERT", 3): "EXPERT",
    getattr(mt5, "DEAL_REASON_SL", 4): "SL",
    getattr(mt5, "DEAL_REASON_TP", 5): "TP",
    getattr(mt5, "DEAL_REASON_SO", 6): "STOP_OUT",
    getattr(mt5, "DEAL_REASON_ROLLOVER", 7): "ROLLOVER",
    getattr(mt5, "DEAL_REASON_VMARGIN", 8): "VMARGIN",
    getattr(mt5, "DEAL_REASON_SPLIT", 9): "SPLIT",
}

DEAL_TYPE_NAMES = {
    getattr(mt5, "DEAL_TYPE_BUY", 0): "BUY",
    getattr(mt5, "DEAL_TYPE_SELL", 1): "SELL",
    getattr(mt5, "DEAL_TYPE_BALANCE", 2): "BALANCE",
    getattr(mt5, "DEAL_TYPE_CREDIT", 3): "CREDIT",
    getattr(mt5, "DEAL_TYPE_CHARGE", 4): "CHARGE",
    getattr(mt5, "DEAL_TYPE_CORRECTION", 5): "CORRECTION",
    getattr(mt5, "DEAL_TYPE_BONUS", 6): "BONUS",
    getattr(mt5, "DEAL_TYPE_COMMISSION", 7): "COMMISSION",
    getattr(mt5, "DEAL_TYPE_COMMISSION_DAILY", 8): "COMMISSION_DAILY",
    getattr(mt5, "DEAL_TYPE_COMMISSION_MONTHLY", 9): "COMMISSION_MONTHLY",
    getattr(mt5, "DEAL_TYPE_COMMISSION_AGENT_DAILY", 10): "COMMISSION_AGENT_DAILY",
    getattr(mt5, "DEAL_TYPE_COMMISSION_AGENT_MONTHLY", 11): "COMMISSION_AGENT_MONTHLY",
    getattr(mt5, "DEAL_TYPE_INTEREST", 12): "INTEREST",
    getattr(mt5, "DEAL_TYPE_BUY_CANCELED", 13): "BUY_CANCELED",
    getattr(mt5, "DEAL_TYPE_SELL_CANCELED", 14): "SELL_CANCELED",
}

ORDER_TYPE_NAMES = {
    getattr(mt5, "ORDER_TYPE_BUY", 0): "BUY",
    getattr(mt5, "ORDER_TYPE_SELL", 1): "SELL",
    getattr(mt5, "ORDER_TYPE_BUY_LIMIT", 2): "BUY_LIMIT",
    getattr(mt5, "ORDER_TYPE_SELL_LIMIT", 3): "SELL_LIMIT",
    getattr(mt5, "ORDER_TYPE_BUY_STOP", 4): "BUY_STOP",
    getattr(mt5, "ORDER_TYPE_SELL_STOP", 5): "SELL_STOP",
    getattr(mt5, "ORDER_TYPE_BUY_STOP_LIMIT", 6): "BUY_STOP_LIMIT",
    getattr(mt5, "ORDER_TYPE_SELL_STOP_LIMIT", 7): "SELL_STOP_LIMIT",
    getattr(mt5, "ORDER_TYPE_CLOSE_BY", 8): "CLOSE_BY",
}


def parse_datetime(value, default_value):
    if not value:
        return default_value

    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (ValueError, AttributeError, TypeError):
        try:
            return datetime.fromtimestamp(int(value) / 1000, tz=timezone.utc)
        except (ValueError, TypeError):
            return default_value


def normalize_timeframe_key(value):
    raw = str(value or "1h").strip()
    if not raw:
        return "1h"

    lowered = raw.lower()
    if lowered in TIMEFRAME_MAP:
        return lowered

    return TIMEFRAME_ALIASES.get(raw.upper(), lowered)


def timeframe_step_delta(timeframe_str):
    seconds = TIMEFRAME_TO_SECONDS.get(timeframe_str)
    return timedelta(seconds=seconds) if seconds else timedelta(minutes=1)


def should_chunk_range(timeframe_str, dt_from, dt_to):
    chunk_days = CHUNKED_RANGE_DAYS_BY_TIMEFRAME.get(timeframe_str)
    if not chunk_days:
        return False
    return (dt_to - dt_from) > timedelta(days=chunk_days)


def is_success_last_error(error):
    """MT5 sometimes returns no rates while last_error is `(1, "Success")`.
    Treat that as an empty history window, not as a bridge failure.
    """
    if not error:
        return True

    if isinstance(error, (tuple, list)) and len(error) > 0:
        try:
            code = int(error[0])
            if code in (0, 1):
                return True
        except (TypeError, ValueError):
            pass

        if len(error) > 1 and str(error[1]).strip().lower() == "success":
            return True

    return str(error).strip().lower() == "success"


def estimate_range_bar_count(timeframe_str, dt_from, dt_to, requested_limit):
    timeframe_seconds = TIMEFRAME_TO_SECONDS.get(timeframe_str, 60)
    seconds = max(0, int((dt_to - dt_from).total_seconds()))
    estimated = int(seconds / timeframe_seconds) + 10
    return max(int(requested_limit or 0), estimated, 1)


def filter_rates_by_datetime(rates, dt_from, dt_to):
    if rates is None:
        return None

    filtered = []
    for rate in rates:
        rate_time = datetime.fromtimestamp(int(rate[0]), tz=timezone.utc)
        if dt_from <= rate_time < dt_to:
            filtered.append(rate)
    return filtered


def copy_rates_from_range_fallback(symbol, tf, dt_from, dt_to, timeframe_str, limit):
    fallback_limit = estimate_range_bar_count(timeframe_str, dt_from, dt_to, limit)
    rates = mt5.copy_rates_from(symbol, tf, dt_to, fallback_limit)
    if rates is None:
        return None, mt5.last_error()
    return filter_rates_by_datetime(rates, dt_from, dt_to), None


def copy_rates_range_chunked(symbol, tf, dt_from, dt_to, timeframe_str):
    chunk_days = CHUNKED_RANGE_DAYS_BY_TIMEFRAME.get(timeframe_str)
    if not chunk_days:
        return None, None

    cursor = dt_from
    chunk_delta = timedelta(days=chunk_days)
    step_delta = timeframe_step_delta(timeframe_str)
    seen_timestamps = set()
    all_rates = []

    while cursor < dt_to:
        chunk_end = min(cursor + chunk_delta, dt_to)
        chunk_rates = mt5.copy_rates_range(symbol, tf, cursor, chunk_end)
        if chunk_rates is None:
            error = mt5.last_error()
            if is_success_last_error(error):
                cursor = chunk_end + step_delta
                continue
            return None, error

        if len(chunk_rates) > 0:
            for rate in chunk_rates:
                timestamp = int(rate[0])
                if timestamp in seen_timestamps:
                    continue
                seen_timestamps.add(timestamp)
                all_rates.append(rate)

            last_chunk_time = datetime.fromtimestamp(int(chunk_rates[-1][0]), tz=timezone.utc)
            cursor = max(last_chunk_time + step_delta, chunk_end + step_delta)
        else:
            cursor = chunk_end + step_delta

    return all_rates, None


def sort_deals(deals):
    return sorted(
        deals or [],
        key=lambda deal: (getattr(deal, "time_msc", 0), getattr(deal, "ticket", 0))
    )


def serialize_deal(deal):
    if deal is None:
        return None

    deal_type = getattr(deal, "type", None)
    entry = getattr(deal, "entry", None)
    reason = getattr(deal, "reason", None)

    return {
        "id": str(deal.ticket),
        "orderId": str(deal.order),
        "positionId": str(deal.position_id),
        "symbol": deal.symbol,
        "type": deal_type,
        "typeName": DEAL_TYPE_NAMES.get(deal_type, str(deal_type) if deal_type is not None else None),
        "volume": deal.volume,
        "price": deal.price,
        "profit": deal.profit,
        "swap": deal.swap,
        "commission": deal.commission,
        "fee": getattr(deal, "fee", None),
        "magic": getattr(deal, "magic", None),
        "comment": deal.comment,
        "entry": entry,
        "entryName": DEAL_ENTRY_NAMES.get(entry, str(entry) if entry is not None else None),
        "reason": reason,
        "reasonName": DEAL_REASON_NAMES.get(reason, str(reason) if reason is not None else None),
        "time": datetime.fromtimestamp(deal.time, tz=timezone.utc).isoformat(),
        "timeDomain": "MT5_BROKER_EPOCH_RENDERED_LABEL_NOT_VERIFIED_UTC",
        "timeMsc": getattr(deal, "time_msc", None),
    }


def error_response(message, code=None, details=None):
    response = {"success": False, "error": message}
    if code is not None:
        response["code"] = int(code)
        response["codeName"] = TRADE_RETCODE_NAMES.get(code, str(code))
    if details is not None:
        response["details"] = details
    return response


def get_tick_age_seconds(tick):
    if tick is None:
        return None

    tick_time = datetime.fromtimestamp(tick.time, tz=timezone.utc)
    return max(0, int((datetime.now(timezone.utc) - tick_time).total_seconds()))


def serialize_tick(tick):
    if tick is None:
        return None

    tick_time = datetime.fromtimestamp(tick.time, tz=timezone.utc)
    return {
        "bid": tick.bid,
        "ask": tick.ask,
        "last": tick.last,
        "time": tick_time.isoformat(),
        "timeMsc": getattr(tick, "time_msc", 0),
        "ageSeconds": get_tick_age_seconds(tick),
    }


def serialize_symbol_info(symbol_info, tick=None):
    if symbol_info is None:
        return None

    return {
        "symbol": symbol_info.name,
        "path": getattr(symbol_info, "path", None),
        "visible": symbol_info.visible,
        "tradeMode": symbol_info.trade_mode,
        "tradeModeName": SYMBOL_TRADE_MODE_NAMES.get(symbol_info.trade_mode, str(symbol_info.trade_mode)),
        "spread": symbol_info.spread,
        "digits": symbol_info.digits,
        "point": symbol_info.point,
        "stopsLevel": symbol_info.trade_stops_level,
        "freezeLevel": symbol_info.trade_freeze_level,
        "volumeMin": symbol_info.volume_min,
        "volumeMax": symbol_info.volume_max,
        "volumeStep": symbol_info.volume_step,
        "tradeTickSize": getattr(symbol_info, "trade_tick_size", None),
        "tradeTickValue": getattr(symbol_info, "trade_tick_value", None),
        "tradeTickValueProfit": getattr(symbol_info, "trade_tick_value_profit", None),
        "tradeTickValueLoss": getattr(symbol_info, "trade_tick_value_loss", None),
        "tradeContractSize": getattr(symbol_info, "trade_contract_size", None),
        "currencyBase": getattr(symbol_info, "currency_base", None),
        "currencyProfit": getattr(symbol_info, "currency_profit", None),
        "currencyMargin": getattr(symbol_info, "currency_margin", None),
        "sessionDeals": getattr(symbol_info, "session_deals", None),
        "sessionBuyOrders": getattr(symbol_info, "session_buy_orders", None),
        "sessionSellOrders": getattr(symbol_info, "session_sell_orders", None),
        "tick": serialize_tick(tick),
    }


def serialize_order_request(request):
    if request is None:
        return None

    if hasattr(request, "_asdict"):
        return request._asdict()
    if isinstance(request, dict):
        return request
    return str(request)


def ensure_symbol_ready(symbol):
    symbol_info = mt5.symbol_info(symbol)
    if symbol_info is None:
        return None, None, error_response(f"Symbol {symbol} not found")
    if not symbol_info.visible and not mt5.symbol_select(symbol, True):
        return None, None, error_response(f"Failed to select symbol {symbol}")

    symbol_info = mt5.symbol_info(symbol)
    tick = mt5.symbol_info_tick(symbol)
    if tick is None:
        return None, None, error_response(f"Failed to get price for {symbol}: {mt5.last_error()}")

    return symbol_info, tick, None


def is_tick_stale(tick):
    tick_age = get_tick_age_seconds(tick)
    return (
        STALE_TICK_THRESHOLD_SECONDS > 0
        and tick_age is not None
        and tick_age > STALE_TICK_THRESHOLD_SECONDS
    )


def build_market_closed_result(symbol_info, tick, request=None, message="Market closed"):
    return {
        "allowed": False,
        "retcode": getattr(mt5, "TRADE_RETCODE_MARKET_CLOSED", 10018),
        "retcodeName": "MARKET_CLOSED",
        "comment": message,
        "symbolInfo": serialize_symbol_info(symbol_info, tick),
        "request": serialize_order_request(request),
    }


def build_market_closed_error(symbol_info, tick, request=None, message="Market closed"):
    return error_response(
        message,
        code=getattr(mt5, "TRADE_RETCODE_MARKET_CLOSED", 10018),
        details={
            "reason": "stale_tick",
            "tickAgeSeconds": get_tick_age_seconds(tick),
            "symbolInfo": serialize_symbol_info(symbol_info, tick),
            "request": serialize_order_request(request),
        },
    )


def normalize_stops(symbol_info, order_type, price, sl, tp):
    digits = symbol_info.digits
    point = symbol_info.point
    spread = symbol_info.spread * point
    min_stop_dist = max(symbol_info.trade_stops_level * point * 3, spread * 5, point * 50)

    if sl != 0:
        if order_type == "BUY" and (price - sl) < min_stop_dist:
            sl = round(price - min_stop_dist, digits)
        elif order_type == "SELL" and (sl - price) < min_stop_dist:
            sl = round(price + min_stop_dist, digits)

    if tp != 0:
        if order_type == "BUY" and (tp - price) < min_stop_dist:
            tp = round(price + min_stop_dist * 2, digits)
        elif order_type == "SELL" and (price - tp) < min_stop_dist:
            tp = round(price - min_stop_dist * 2, digits)

    return sl, tp


def build_market_order_request(symbol, order_type, volume, sl=0.0, tp=0.0, comment="", position_id=None):
    symbol_info, tick, error = ensure_symbol_ready(symbol)
    if error:
        return None, None, None, error

    if order_type == "BUY":
        mt5_type = mt5.ORDER_TYPE_BUY
        price = tick.ask
    else:
        mt5_type = mt5.ORDER_TYPE_SELL
        price = tick.bid

    request = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": symbol,
        "volume": volume,
        "type": mt5_type,
        "price": price,
        "deviation": 20,
        "magic": 202400,
        "comment": comment,
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": get_filling_mode(symbol),
    }

    if position_id is not None:
        request["position"] = int(position_id)
    else:
        normalized_sl, normalized_tp = normalize_stops(symbol_info, order_type, price, sl, tp)
        request["sl"] = normalized_sl
        request["tp"] = normalized_tp

    return request, symbol_info, tick, None


def is_check_retcode_ok(retcode):
    """True when MqlTradeCheckResult.retcode means 'can send'."""
    if retcode is None:
        return False

    ok_codes = {
        0,
        getattr(mt5, "TRADE_RETCODE_DONE", 10009),
        getattr(mt5, "TRADE_RETCODE_PLACED", 10008),
    }
    return retcode in ok_codes


def serialize_trade_check(check_result, symbol_info=None, tick=None):
    retcode = getattr(check_result, "retcode", None)

    return {
        "allowed": is_check_retcode_ok(retcode),
        "retcode": retcode,
        "retcodeName": TRADE_RETCODE_NAMES.get(retcode, str(retcode) if retcode is not None else None),
        "comment": getattr(check_result, "comment", None),
        "balance": getattr(check_result, "balance", None),
        "equity": getattr(check_result, "equity", None),
        "profit": getattr(check_result, "profit", None),
        "margin": getattr(check_result, "margin", None),
        "freeMargin": getattr(check_result, "margin_free", None),
        "marginLevel": getattr(check_result, "margin_level", None),
        "symbolInfo": serialize_symbol_info(symbol_info, tick),
        "request": serialize_order_request(getattr(check_result, "request", None)),
    }


class DealHistoryUnavailable(RuntimeError):
    """A failed broker query is not a successful empty deal inventory."""


def query_deal_history(*args, **kwargs):
    try:
        deals = mt5.history_deals_get(*args, **kwargs)
    except Exception:
        # Native diagnostics may contain private terminal/account information.
        raise DealHistoryUnavailable("BROKER_DEAL_HISTORY_UNAVAILABLE") from None
    if deals is None:
        raise DealHistoryUnavailable("BROKER_DEAL_HISTORY_UNAVAILABLE")
    return sort_deals(deals)


def get_order_deals(order_ticket):
    """Deals produced by one order ticket.

    MT5 build 5.0.6231 rejects history_deals_get(ticket=<order ticket>) with
    (-2, 'Invalid params') because `ticket` there selects a deal ticket. Resolve
    the order's position from order history, query that position's deals and
    keep only the rows whose DEAL_ORDER equals the requested order. When the
    order has no position (or is not in history yet) fall back to a time-range
    query filtered the same way. A failed deal query still raises
    DealHistoryUnavailable; an order with no fills returns an empty list.
    """
    ticket = int(order_ticket)
    position_id = 0
    dt_from = datetime(2020, 1, 1, tzinfo=timezone.utc)
    try:
        orders = mt5.history_orders_get(ticket=ticket)
    except Exception:
        orders = None
    for order in orders or ():
        if int(getattr(order, "ticket", 0) or 0) != ticket:
            continue
        position_id = int(getattr(order, "position_id", 0) or 0)
        setup = getattr(order, "time_setup", None)
        if isinstance(setup, (int, float)) and setup > 0:
            dt_from = datetime.fromtimestamp(int(setup), tz=timezone.utc) - timedelta(days=2)
        break
    if position_id > 0:
        deals = query_deal_history(position=position_id)
    else:
        deals = query_deal_history(dt_from, datetime.now(timezone.utc) + timedelta(days=2))
    return sort_deals([d for d in deals if int(getattr(d, "order", 0) or 0) == ticket])


def get_position_deals(position_id):
    return query_deal_history(position=int(position_id))


def handle_connect(params):
    """Initialize MT5 connection with broker credentials"""
    global entry_session_id
    entry_session_id = secrets.token_hex(16)
    login = int(params["login"])
    password = str(params["password"])
    server = str(params["server"])
    path = params.get("path")

    init_params = {
        "login": login,
        "password": password,
        "server": server,
    }
    if path:
        init_params["path"] = path

    if not mt5.initialize(**init_params):
        error = mt5.last_error()
        return {"success": False, "error": f"MT5 initialize failed: {error}"}

    if not mt5.login(login=login, password=password, server=server):
        error = mt5.last_error()
        mt5.shutdown()
        return {"success": False, "error": f"MT5 login failed for {login}@{server}: {error}"}

    info = mt5.account_info()
    if info is None:
        error = mt5.last_error()
        mt5.shutdown()
        return {"success": False, "error": f"MT5 connected but account info is unavailable: {error}"}

    return {"success": True, "result": True}


def handle_disconnect(_params):
    """Shutdown MT5 connection"""
    global entry_session_id
    entry_session_id = secrets.token_hex(16)
    mt5.shutdown()
    return {"success": True, "result": True}


def handle_get_account_info(_params):
    """Get account information"""
    info = mt5.account_info()
    if info is None:
        return {"success": False, "error": f"Failed to get account info: {mt5.last_error()}"}

    trade_mode_name = ACCOUNT_TRADE_MODE_NAMES.get(info.trade_mode, str(info.trade_mode))
    margin_mode = getattr(info, "margin_mode", None)
    margin_mode_name = ACCOUNT_MARGIN_MODE_NAMES.get(margin_mode, str(margin_mode) if margin_mode is not None else None)

    return {"success": True, "result": {
        "bridgeSessionId": entry_session_id,
        "balance": info.balance,
        "equity": info.equity,
        "currency": info.currency,
        "leverage": info.leverage,
        "margin": info.margin,
        "freeMargin": info.margin_free,
        "profit": info.profit,
        "login": info.login,
        "server": info.server,
        "name": info.name,
        "tradeAllowed": info.trade_allowed,
        "tradeMode": info.trade_mode,
        "tradeModeName": trade_mode_name,
        "marginMode": margin_mode,
        "marginModeName": margin_mode_name,
        "isHedging": margin_mode_name == "RETAIL_HEDGING",
        "isDemo": trade_mode_name == "DEMO",
        "isContest": trade_mode_name == "CONTEST",
        "isReal": trade_mode_name == "REAL",
        "company": getattr(info, "company", None),
        "tradeExpert": getattr(info, "trade_expert", None),
    }}


def handle_get_positions(_params):
    """Get all open positions"""
    exact = _params.get("positionId")
    positions = mt5.positions_get(ticket=int(exact)) if exact is not None else mt5.positions_get()
    if positions is None:
        if exact is not None:
            return _close_ownership_error("CLOSE_OWNERSHIP_QUERY_UNAVAILABLE")
        if _params.get("requireComplete") is True:
            return {"success": False, "error": "Broker position inventory unavailable", "code": "BROKER_POSITION_INVENTORY_UNAVAILABLE"}
        # No positions or error
        error = mt5.last_error()
        if error[0] != 0:
            return {"success": False, "error": f"Failed to get positions: {error}"}
        return {"success": True, "result": []}

    result = []
    for p in positions:
        result.append({
            "id": str(p.ticket),
            "symbol": p.symbol,
            "type": "BUY" if p.type == mt5.ORDER_TYPE_BUY else "SELL",
            "volume": p.volume,
            "openPrice": p.price_open,
            "stopLoss": p.sl,
            "takeProfit": p.tp,
            "currentPrice": p.price_current,
            "profit": p.profit,
            "swap": p.swap,
            "comment": p.comment,
            "magic": p.magic,
            "time": int(p.time),
        })

    return {"success": True, "result": result}


def handle_get_orders(_params):
    """Get pending orders"""
    orders = mt5.orders_get()
    if orders is None:
        if _params.get("requireComplete") is True:
            return {"success": False, "error": "Broker order inventory unavailable", "code": "BROKER_ORDER_INVENTORY_UNAVAILABLE"}
        error = mt5.last_error()
        if error[0] != 0:
            return {"success": False, "error": f"Failed to get orders: {error}"}
        return {"success": True, "result": []}

    result = []
    for o in orders:
        result.append({
            "id": str(o.ticket),
            "symbol": o.symbol,
            "type": o.type,
            "typeName": ORDER_TYPE_NAMES.get(o.type, str(o.type)),
            "volume": o.volume_current,
            "openPrice": o.price_open,
            "stopLoss": o.sl,
            "takeProfit": o.tp,
            "currentPrice": o.price_current,
            "comment": o.comment,
            "magic": getattr(o, "magic", None),
        })

    return {"success": True, "result": result}


def _order_finality_failure(code):
    # A read failure says nothing about whether a previous close was submitted.
    return {"success": False, "error": code, "code": code,
            "details": {"readOnly": True, "terminal": False}}


def _valid_ticket(value):
    return ((type(value) is int and value > 0)
            or (type(value) is str and value.isascii()
                and value.isdigit() and not value.startswith("0")))


def _order_finality_expected(params):
    order_id = params.get("orderId")
    expected = params.get("expectedOwnership")
    if not _valid_ticket(order_id):
        raise ValueError("ORDER_FINALITY_ORDER_ID_REQUIRED")
    if (not isinstance(expected, dict) or expected.get("version") != "mt5_close_ownership_v1"
            or type(expected.get("positionId")) is not str or not _valid_ticket(expected["positionId"])
            or expected.get("type") not in ("BUY", "SELL")
            or type(expected.get("symbol")) is not str or not expected["symbol"].strip()
            or type(expected.get("volume")) not in (int, float)
            or not math.isfinite(expected["volume"]) or expected["volume"] <= 0):
        raise ValueError("ORDER_FINALITY_OWNERSHIP_REQUIRED")
    account = expected.get("account")
    if (not isinstance(account, dict) or type(account.get("login")) is not str
            or not _valid_ticket(account["login"]) or type(account.get("server")) is not str
            or not account["server"].strip() or type(account.get("tradeMode")) is not int
            or account["tradeMode"] not in (0, 1, 2)):
        raise ValueError("ORDER_FINALITY_OWNERSHIP_REQUIRED")
    identity = "{}|{}|{}".format(account["server"].strip().lower(), account["login"],
                                 {0: "DEMO", 1: "CONTEST", 2: "REAL"}[account["tradeMode"]])
    account_key = "acct_" + hashlib.sha256(identity.encode("utf-8")).hexdigest()[:20]
    if expected.get("accountKey") != account_key:
        raise ValueError("ORDER_FINALITY_OWNERSHIP_REQUIRED")
    return int(order_id), expected


def _serialize_exact_close_order(order, order_id, expected):
    # Official ORDER_POSITION_ID denotes the position changed by execution;
    # absent/zero position linkage cannot establish this close's finality.
    side = 1 if expected["type"] == "BUY" else 0
    if (type(getattr(order, "ticket", None)) is not int or order.ticket != order_id
            or type(getattr(order, "position_id", None)) is not int
            or str(order.position_id) != expected["positionId"]
            or getattr(order, "symbol", None) != expected["symbol"]
            or type(getattr(order, "type", None)) is not int or order.type != side
            or getattr(order, "position_by_id", 0) != 0):
        raise ValueError("ORDER_FINALITY_ORDER_IDENTITY_MISMATCH")
    state = getattr(order, "state", None)
    initial = getattr(order, "volume_initial", None)
    current = getattr(order, "volume_current", None)
    if (type(state) is not int or type(initial) not in (int, float)
            or not math.isfinite(initial) or initial <= 0
            or type(current) not in (int, float) or not math.isfinite(current) or current < 0
            or current > initial + max(1e-8, initial * 1e-8)):
        raise ValueError("ORDER_FINALITY_ORDER_FIELDS_INVALID")
    names = {getattr(mt5, "ORDER_STATE_" + name, index): name for index, name in enumerate(
        ("STARTED", "PLACED", "CANCELED", "PARTIAL", "FILLED", "REJECTED", "EXPIRED",
         "REQUEST_ADD", "REQUEST_MODIFY", "REQUEST_CANCEL"))}
    state_name = names.get(state, "UNKNOWN")
    if state_name == "FILLED" and current > 1e-8:
        raise ValueError("ORDER_FINALITY_ORDER_FIELDS_INVALID")
    return {"orderId": str(order_id), "positionId": str(order.position_id), "symbol": order.symbol,
            "type": "BUY" if side == 0 else "SELL", "state": state, "stateName": state_name,
            "volumeInitial": initial, "volumeCurrent": current}


def handle_get_order_finality(params):
    """Only reads exact active/history orders, bracketed by the supplied account.

    https://www.mql5.com/en/docs/python_metatrader5/mt5ordersget_py
    https://www.mql5.com/en/docs/python_metatrader5/mt5historyordersget_py
    https://www.mql5.com/en/docs/constants/tradingconstants/orderproperties
    This is not a deal/inventory settlement or an authorization to resend.
    """
    try:
        order_id, expected = _order_finality_expected(params)
        _check_close_account(expected)

        def query(loader, unavailable_code):
            try:
                rows = loader(ticket=order_id)
            except Exception:
                raise ValueError(unavailable_code) from None
            if rows is None:
                raise ValueError(unavailable_code)
            if not isinstance(rows, (tuple, list)) or len(rows) > 1:
                raise ValueError("ORDER_FINALITY_QUERY_AMBIGUOUS")
            return [_serialize_exact_close_order(row, order_id, expected) for row in rows]

        before = query(mt5.orders_get, "ORDER_FINALITY_ACTIVE_QUERY_UNAVAILABLE")
        history = query(mt5.history_orders_get, "ORDER_FINALITY_HISTORY_QUERY_UNAVAILABLE")
        after = query(mt5.orders_get, "ORDER_FINALITY_ACTIVE_QUERY_UNAVAILABLE")
        _check_close_account(expected)
        active = bool(before or after)
        terminal = not active and bool(history) and history[0]["stateName"] in (
            "CANCELED", "FILLED", "REJECTED", "EXPIRED")
        reason = ("ORDER_FINALITY_ACTIVE_ORDER_PRESENT" if active else
                  "ORDER_FINALITY_ORDER_NOT_FOUND" if not history else
                  None if terminal else "ORDER_FINALITY_HISTORY_NOT_TERMINAL")
        return {"success": True, "result": {
            "version": "mt5_exact_close_order_finality_v1", "orderId": str(order_id),
            "positionId": expected["positionId"], "symbol": expected["symbol"],
            "accountKey": expected["accountKey"], "accountVerified": True, "hedgingVerified": True,
            "activeQueryComplete": True, "historyQueryComplete": True,
            "activeBefore": before, "history": history, "activeAfter": after,
            "terminal": terminal, "reasonCode": reason}}
    except Exception as exc:
        code = str(exc)
        if code.startswith("CLOSE_OWNERSHIP_"):
            code = code.replace("CLOSE_OWNERSHIP_", "ORDER_FINALITY_", 1)
        if not code.startswith("ORDER_FINALITY_"):
            code = "ORDER_FINALITY_QUERY_UNAVAILABLE"
        return _order_finality_failure(code)


def _entry_failure(code, attempted=False):
    return {"success": False, "error": code, "code": code, "details": {"orderSendAttempted": attempted}}


def _check_entry_account(authorization):
    if not isinstance(authorization, dict) or authorization.get("version") != "mt5_entry_authorization_v1":
        raise ValueError("ENTRY_AUTHORIZATION_REQUIRED")
    expected = authorization.get("account")
    if (not isinstance(expected, dict) or expected.get("sessionId") != entry_session_id
            or not isinstance(expected.get("login"), str) or not expected["login"].isdigit()
            or int(expected["login"]) <= 0 or not isinstance(expected.get("server"), str)
            or not expected["server"].strip() or type(expected.get("tradeMode")) is not int
            or type(expected.get("marginMode")) is not int
            or expected["marginMode"] not in (0, 1, 2) or not isinstance(expected.get("currency"), str)
            or len(expected["currency"]) != 3):
        raise ValueError("ENTRY_ACCOUNT_UNVERIFIED")
    scope = authorization.get("scope")
    if ((scope == "live" and (expected["tradeMode"] != 2 or expected["marginMode"] != 2))
            or (scope == "paper" and expected["tradeMode"] not in (0, 1))
            or scope not in ("live", "paper")):
        raise ValueError("ENTRY_ACCOUNT_SCOPE_MISMATCH")
    actual = mt5.account_info()
    if (actual is None or str(getattr(actual, "login", "")) != expected["login"]
            or str(getattr(actual, "server", "")).strip().lower() != expected["server"].strip().lower()
            or getattr(actual, "trade_mode", None) != expected["tradeMode"]
            or getattr(actual, "margin_mode", None) != expected["marginMode"]
            or getattr(actual, "currency", None) != expected["currency"]):
        raise ValueError("ENTRY_ACCOUNT_MISMATCH")
    return actual


def _check_entry_deadline(params):
    deadline = params.get("expiresAtMs")
    if type(deadline) is not int or datetime.now(timezone.utc).timestamp() * 1000 >= deadline:
        raise ValueError("ENTRY_COMMAND_EXPIRED")


def _entry_loss(request, authorization, slack=0.0):
    price, sl, tp = request["price"], request["sl"], request["tp"]
    buy = request["type"] == mt5.ORDER_TYPE_BUY
    if (not all(type(x) in (float, int) and math.isfinite(x) and x > 0 for x in (price, sl, tp, request["volume"]))
            or not (sl < price < tp if buy else tp < price < sl)):
        raise ValueError("ENTRY_PROTECTION_INVALID")
    budget = authorization.get("maxLoss")
    if type(budget) not in (int, float) or not math.isfinite(budget) or budget <= 0:
        raise ValueError("ENTRY_RISK_BUDGET_UNVERIFIED")
    profit = mt5.order_calc_profit(request["type"], request["symbol"], request["volume"], price, sl)
    if type(profit) not in (int, float) or not math.isfinite(profit) or profit >= 0:
        raise ValueError("ENTRY_RISK_UNVERIFIED")
    if -profit > budget + slack + max(1e-8, budget * 1e-10):
        raise ValueError("ENTRY_RISK_BUDGET_EXCEEDED")
    return -profit


def _price_on_grid(symbol_info, value):
    """Round a price to the symbol grid the trade server stores stops on."""
    digits = getattr(symbol_info, "digits", None) if symbol_info is not None else None
    if type(digits) is not int or digits < 0 or digits > 10 or type(value) not in (float, int):
        return None
    point = getattr(symbol_info, "point", 0) or 0
    tick = getattr(symbol_info, "trade_tick_size", 0) or 0
    if tick > 0 and point > 0 and tick > point * 1.000001:
        value = round(value / tick) * tick
    return round(value, digits)


def _same_stop(symbol_info, actual, approved):
    if math.isclose(actual, approved, rel_tol=0, abs_tol=1e-8):
        return True
    rounded = _price_on_grid(symbol_info, approved)
    return rounded is not None and math.isclose(actual, rounded, rel_tol=0, abs_tol=1e-8)


def handle_verify_entry_protection(params):
    try:
        authorization = params.get("entryAuthorization")
        _check_entry_account(authorization)
        position_id = params.get("positionId")
        if not isinstance(position_id, str) or not position_id.isdigit() or int(position_id) <= 0:
            raise ValueError("ENTRY_POSITION_UNVERIFIED")
        positions = mt5.positions_get(ticket=int(position_id))
        if positions is None or len(positions) != 1:
            raise ValueError("ENTRY_POSITION_UNVERIFIED")
        position = positions[0]
        approved = authorization["request"]
        symbol_info = mt5.symbol_info(approved["symbol"])
        # The server keeps SL/TP on the symbol price grid, so an unrounded
        # approved stop (51357.30032579708) is stored as 51357.3. Accept that
        # rounding only; any other difference is still a mismatch.
        if (str(position.ticket) != position_id or position.symbol != approved["symbol"]
                or position.type != approved["type"] or position.magic != 202400
                or not math.isclose(position.volume, params["filledVolume"], rel_tol=1e-6, abs_tol=1e-8)
                or not _same_stop(symbol_info, position.sl, approved["sl"])
                or not _same_stop(symbol_info, position.tp, approved["tp"])):
            raise ValueError("ENTRY_POSITION_PROTECTION_MISMATCH")
        actual = {**approved, "price": position.price_open, "sl": position.sl, "tp": position.tp, "volume": position.volume}
        slack = 0.0
        if not math.isclose(position.sl, approved["sl"], rel_tol=0, abs_tol=1e-8):
            # Allow only the extra loss created by that grid rounding.
            at_approved = mt5.order_calc_profit(approved["type"], approved["symbol"], position.volume,
                                                position.price_open, approved["sl"])
            at_actual = mt5.order_calc_profit(approved["type"], approved["symbol"], position.volume,
                                              position.price_open, position.sl)
            if all(type(x) in (int, float) and math.isfinite(x) for x in (at_approved, at_actual)):
                slack = max(0.0, at_approved - at_actual)
        expected_loss = _entry_loss(actual, authorization, slack)
        _check_entry_account(authorization)
        return {"success": True, "result": {"passed": True, "positionId": position_id,
                "sl": position.sl, "tp": position.tp, "volume": position.volume, "expectedLossAmount": expected_loss}}
    except ValueError as exc:
        return _entry_failure(str(exc), attempted=True)
    except Exception:
        return _entry_failure("ENTRY_POSITION_PROTECTION_UNVERIFIED", attempted=True)


def handle_preflight_order(params):
    """Validate whether a market order is currently tradable without sending it"""
    authorization = params.get("entryAuthorization")
    if authorization is not None:
        try:
            _check_entry_account(authorization)
        except ValueError as exc:
            return _entry_failure(str(exc))
    symbol = params["symbol"]
    order_type = params["type"]
    volume = float(params["volume"])
    sl = float(params.get("sl", 0))
    tp = float(params.get("tp", 0))
    comment = params.get("comment", "")

    request, symbol_info, tick, error = build_market_order_request(
        symbol, order_type, volume, sl, tp, comment
    )
    if error:
        return error

    if is_tick_stale(tick):
        return {"success": True, "result": build_market_closed_result(symbol_info, tick, request)}

    if authorization is not None:
        try:
            expected_loss = _entry_loss(request, authorization)
            _check_entry_account(authorization)
        except ValueError as exc:
            return _entry_failure(str(exc))
        except Exception:
            return _entry_failure("ENTRY_RISK_UNVERIFIED")
    check = mt5.order_check(request)
    if check is None:
        last_error = mt5.last_error()
        return error_response(
            f"Order preflight failed: {last_error}",
            code=last_error[0] if isinstance(last_error, tuple) and len(last_error) > 0 else None,
            details={
                "symbolInfo": serialize_symbol_info(symbol_info, tick),
                "request": serialize_order_request(request),
                "lastError": last_error,
            },
        )

    check_result = serialize_trade_check(check, symbol_info, tick)
    if authorization is not None:
        try:
            _check_entry_account(authorization)
        except ValueError as exc:
            return _entry_failure(str(exc))
        check_result["entryAuthorization"] = {**authorization, "request": request, "expectedLossAmount": expected_loss}
    trade_mode_name = check_result["symbolInfo"]["tradeModeName"] if check_result["symbolInfo"] else "UNKNOWN"
    if trade_mode_name == "DISABLED":
        check_result["allowed"] = False
        check_result["comment"] = "Symbol trading is disabled"
    elif trade_mode_name == "CLOSEONLY":
        check_result["allowed"] = False
        check_result["comment"] = "Symbol is close-only"
    elif trade_mode_name == "LONGONLY" and order_type == "SELL":
        check_result["allowed"] = False
        check_result["comment"] = "Symbol is long-only"
    elif trade_mode_name == "SHORTONLY" and order_type == "BUY":
        check_result["allowed"] = False
        check_result["comment"] = "Symbol is short-only"

    # With `allowed` fixed, retcode=0 only falls through here when the tick is actually stale.
    if not check_result["allowed"] and check_result["retcode"] in (None, 0) and is_tick_stale(tick):
        check_result = build_market_closed_result(symbol_info, tick, request)

    return {"success": True, "result": check_result}


def handle_place_order(params):
    """Place a market order"""
    authorization = params.get("entryAuthorization")
    try:
        _check_entry_deadline(params)
        _check_entry_account(authorization)
    except ValueError as exc:
        return _entry_failure(str(exc))
    symbol = params["symbol"]
    order_type = params["type"]  # "BUY" or "SELL"
    volume = float(params["volume"])
    sl = float(params.get("sl", 0))
    tp = float(params.get("tp", 0))
    comment = params.get("comment", "")
    request, symbol_info, tick, error = build_market_order_request(
        symbol, order_type, volume, sl, tp, comment
    )
    if error:
        return error
    if is_tick_stale(tick):
        return build_market_closed_error(symbol_info, tick, request)

    approved = authorization.get("request")
    try:
        if (not isinstance(approved, dict)
                or any(request.get(key) != approved.get(key) for key in ("symbol", "type", "volume", "sl", "tp", "comment"))):
            return _entry_failure("ENTRY_PROTECTION_CHANGED")
        expected_loss = _entry_loss(request, authorization)
        if authorization["scope"] == "paper" and authorization["account"]["marginMode"] != 2:
            positions = mt5.positions_get(symbol=symbol)
            orders = mt5.orders_get(symbol=symbol)
            if positions is None or orders is None or positions or orders:
                return _entry_failure("PAPER_NETTING_SYMBOL_NOT_FLAT")
        current_account = _check_entry_account(authorization)
        if getattr(current_account, "trade_allowed", None) is not True:
            return _entry_failure("ENTRY_ACCOUNT_TRADING_DISABLED")
        _check_entry_deadline(params)
    except ValueError as exc:
        return _entry_failure(str(exc))
    except Exception:
        return _entry_failure("ENTRY_RISK_UNVERIFIED")
    try:
        result = mt5.order_send(request)
    except Exception:
        return _entry_failure("ENTRY_SUBMISSION_OUTCOME_UNKNOWN", attempted=True)
    if result is None:
        return _entry_failure("ENTRY_SUBMISSION_OUTCOME_UNKNOWN", attempted=True)
    accepted_retcodes = {
        getattr(mt5, "TRADE_RETCODE_PLACED", 10008),
        getattr(mt5, "TRADE_RETCODE_DONE", 10009),
        getattr(mt5, "TRADE_RETCODE_DONE_PARTIAL", 10010),
    }
    if result.retcode not in accepted_retcodes:
        return error_response(
            f"Order failed: retcode={result.retcode}, comment={result.comment}",
            code=result.retcode,
            details={
                "comment": result.comment,
                "symbol": symbol,
                "symbolInfo": serialize_symbol_info(symbol_info, tick),
                "request": serialize_order_request(request),
            },
        )

    history_error = None
    try:
        _check_entry_account(authorization)
        order_deals = get_order_deals(result.order)
        _check_entry_account(authorization)
        order_deals = [d for d in order_deals if d.order == result.order and d.symbol == request["symbol"]
                       and getattr(d, "magic", None) == request["magic"] and d.comment == request["comment"]
                       and d.entry == getattr(mt5, "DEAL_ENTRY_IN", 0) and d.type == request["type"]]
        if (len({d.position_id for d in order_deals}) > 1
                or len({d.ticket for d in order_deals}) != len(order_deals)):
            raise ValueError("ENTRY_DEAL_OWNERSHIP_AMBIGUOUS")
        serialized_entry_deals = [serialize_deal(deal) for deal in order_deals]
    except Exception:
        # Submission was accepted. Never turn a subsequent receipt/query failure
        # into a definitive rejection that might invite another order submission.
        order_deals = []
        serialized_entry_deals = []
        history_error = "BROKER_DEAL_HISTORY_UNAVAILABLE"
    executed_deal = order_deals[-1] if order_deals else None
    # An order ticket is not a position ticket on all MT5 account modes. Leave
    # positionId unknown until an exact deal supplies position_id.
    position_id = getattr(executed_deal, "position_id", None) if executed_deal else None
    reconciled_volume = sum(float(getattr(deal, "volume", 0.0) or 0.0) for deal in order_deals)
    acceptance_status = TRADE_RETCODE_NAMES.get(result.retcode, str(result.retcode))

    return {"success": True, "result": {
        "retcode": int(result.retcode),
        "retcodeName": acceptance_status,
        "brokerAccepted": True,
        "brokerAcceptanceStatus": acceptance_status,
        "sentProtection": {"sl": request["sl"], "tp": request["tp"], "expectedLossAmount": expected_loss},
        "reconciliationPending": not bool(serialized_entry_deals),
        "reconciliationCode": history_error or (None if serialized_entry_deals else "BROKER_ENTRY_DEAL_UNAVAILABLE"),
        "positionId": str(position_id) if position_id else None,
        "orderId": str(result.order),
        "dealId": str(result.deal),
        "requestedVolume": volume,
        "volume": result.volume,
        "executedVolume": reconciled_volume if reconciled_volume > 0 else None,
        "price": result.price,
        "symbolDigits": int(getattr(symbol_info, "digits", 10)),
        "entryDeal": serialize_deal(executed_deal),
        "entryDeals": serialized_entry_deals,
    }}


def _check_owned_entry_order(order, order_id, authorization):
    approved = authorization["request"]
    if (str(order.ticket) != str(order_id) or order.symbol != approved["symbol"]
            or order.type != approved["type"] or order.magic != 202400 or order.comment != approved["comment"]
            or not math.isclose(order.volume_initial, approved["volume"], rel_tol=1e-6, abs_tol=1e-8)):
        raise ValueError("ENTRY_ORDER_OWNERSHIP_MISMATCH")
    return order


def handle_get_entry_order_finality(params):
    try:
        authorization = params.get("entryAuthorization")
        _check_entry_account(authorization)
        order_id = int(params["orderId"])
        if order_id <= 0:
            raise ValueError("ENTRY_ORDER_UNVERIFIED")

        def exact(query):
            rows = query(ticket=order_id)
            if rows is None or len(rows) > 1:
                raise ValueError("ENTRY_ORDER_QUERY_UNVERIFIED")
            return _check_owned_entry_order(rows[0], order_id, authorization) if rows else None

        before = exact(mt5.orders_get)
        history = exact(mt5.history_orders_get)
        after = exact(mt5.orders_get)
        _check_entry_account(authorization)
        active = before is not None or after is not None
        terminal = history is not None and not active and history.state in (2, 4, 5, 6)
        return {"success": True, "result": {
            "orderId": str(order_id), "terminal": terminal, "active": active,
            "state": history.state if history is not None else None,
            "sl": getattr(history, "sl", None), "tp": getattr(history, "tp", None),
            "remainingVolume": getattr(history, "volume_current", None),
        }}
    except ValueError as exc:
        return _entry_failure(str(exc))
    except Exception:
        return _entry_failure("ENTRY_ORDER_QUERY_UNVERIFIED")


def handle_find_paper_entry_order(params):
    try:
        authorization = params.get("entryAuthorization")
        _check_entry_account(authorization)
        request = authorization.get("request", {})
        token = request.get("comment", "")
        if (authorization["scope"] != "paper" or not isinstance(token, str)
                or len(token) != 28 or not token.startswith("qmp_")
                or any(char not in "0123456789abcdef" for char in token[4:])):
            raise ValueError("ENTRY_ORDER_INTENT_INVALID")
        start = parse_datetime(params.get("from"), None)
        end = parse_datetime(params.get("to"), None)
        if start is None or end is None or start.tzinfo is None or end.tzinfo is None or start >= end:
            raise ValueError("ENTRY_ORDER_HISTORY_WINDOW_INVALID")
        rows = mt5.history_orders_get(start, end, group=request["symbol"])
        _check_entry_account(authorization)
        if rows is None:
            raise ValueError("ENTRY_ORDER_HISTORY_UNAVAILABLE")
        matched = [order for order in rows if order.comment == token and order.symbol == request["symbol"]]
        if len(matched) > 1:
            raise ValueError("ENTRY_ORDER_IDENTITY_AMBIGUOUS")
        if not matched:
            return {"success": True, "result": {"orderId": None}}
        order = _check_owned_entry_order(matched[0], matched[0].ticket, authorization)
        return {"success": True, "result": {"orderId": str(order.ticket)}}
    except ValueError as exc:
        return _entry_failure(str(exc))
    except Exception:
        return _entry_failure("ENTRY_ORDER_HISTORY_UNAVAILABLE")


def handle_cancel_order(params):
    """Cancel an exact active order and return a verifiable broker receipt."""
    order_id = int(params["orderId"])
    authorization = params.get("entryAuthorization")
    if authorization is not None:
        try:
            _check_entry_account(authorization)
        except ValueError as exc:
            return _entry_failure(str(exc))
    existing = mt5.orders_get(ticket=order_id)
    if authorization is not None:
        try:
            if existing is None or len(existing) > 1:
                return _entry_failure("ENTRY_ORDER_QUERY_UNVERIFIED")
            if existing:
                _check_owned_entry_order(existing[0], order_id, authorization)
            _check_entry_account(authorization)
        except ValueError as exc:
            return _entry_failure(str(exc))
    if existing is not None and len(existing) == 0:
        return {"success": True, "result": {
            "orderId": str(order_id),
            "cancelled": False,
            "alreadyAbsent": True,
            "brokerAccepted": True,
        }}

    request = {
        "action": getattr(mt5, "TRADE_ACTION_REMOVE", 8),
        "order": order_id,
        "comment": "QM-cancel-remainder",
    }
    result = mt5.order_send(request)
    if result is None:
        last_error = mt5.last_error()
        return error_response(
            f"Order cancellation failed: {last_error}",
            code=last_error[0] if isinstance(last_error, tuple) and len(last_error) > 0 else None,
            details={"orderId": str(order_id), "lastError": last_error},
        )

    accepted_retcodes = {
        getattr(mt5, "TRADE_RETCODE_PLACED", 10008),
        getattr(mt5, "TRADE_RETCODE_DONE", 10009),
    }
    if result.retcode not in accepted_retcodes:
        return error_response(
            f"Order cancellation failed: retcode={result.retcode}, comment={result.comment}",
            code=result.retcode,
            details={"orderId": str(order_id), "comment": result.comment},
        )

    return {"success": True, "result": {
        "orderId": str(order_id),
        "cancelled": result.retcode == getattr(mt5, "TRADE_RETCODE_DONE", 10009),
        "alreadyAbsent": False,
        "brokerAccepted": True,
        "retcode": int(result.retcode),
        "retcodeName": TRADE_RETCODE_NAMES.get(result.retcode, str(result.retcode)),
    }}


def _close_ownership_error(code):
    return {"success": False, "error": code, "code": code, "details": {"orderSendAttempted": False}}


def _close_submission_unknown():
    return {"success": False, "error": "Close submission outcome unknown",
            "code": "CLOSE_SUBMISSION_OUTCOME_UNKNOWN", "details": {"orderSendAttempted": True}}


def _check_close_account(expected, margin_mode=2):
    actual = mt5.account_info()
    if actual is None:
        raise ValueError("CLOSE_OWNERSHIP_ACCOUNT_UNAVAILABLE")
    account = expected["account"]
    if (str(getattr(actual, "login", "")) != account["login"]
            or str(getattr(actual, "server", "")).strip().lower() != account["server"].strip().lower()
            or getattr(actual, "trade_mode", None) != account["tradeMode"]
            or getattr(actual, "margin_mode", None) != margin_mode):
        raise ValueError("CLOSE_OWNERSHIP_ACCOUNT_MISMATCH")


def _close_ownership_snapshot(position_id, expected, final=False, for_modify=False):
    """No sends; native failures are sanitized by the caller."""
    version = "mt5_modify_ownership_v1" if for_modify else "mt5_close_ownership_v1"
    if (not isinstance(expected, dict) or expected.get("version") != version
            or expected.get("positionId") != str(position_id) or position_id <= 0
            or expected.get("type") not in ("BUY", "SELL")
            or not isinstance(expected.get("symbol"), str) or not expected["symbol"]
            or type(expected.get("volume")) not in (int, float)
            or not math.isfinite(expected["volume"]) or expected["volume"] <= 0):
        raise ValueError("CLOSE_OWNERSHIP_PROOF_INVALID")
    account = expected.get("account")
    if (not isinstance(account, dict) or not isinstance(account.get("login"), str)
            or not account["login"].isdigit() or int(account["login"]) <= 0
            or not isinstance(account.get("server"), str) or not account["server"].strip()
            or type(account.get("tradeMode")) is not int or account["tradeMode"] not in (0, 1, 2)):
        raise ValueError("CLOSE_OWNERSHIP_ACCOUNT_UNVERIFIED")
    margin_mode = account.get("marginMode") if for_modify else 2
    if type(margin_mode) is not int or margin_mode not in (0, 1, 2):
        raise ValueError("CLOSE_OWNERSHIP_ACCOUNT_UNVERIFIED")
    _check_close_account(expected, margin_mode)
    positions = mt5.positions_get(ticket=position_id)
    if positions is None or len(positions) != 1:
        raise ValueError("CLOSE_OWNERSHIP_POSITION_UNAVAILABLE")
    position = positions[0]
    actual_volume = getattr(position, "volume", None)
    if (str(getattr(position, "ticket", "")) != str(position_id)
            or getattr(position, "symbol", None) != expected["symbol"]
            or getattr(position, "type", None) != (0 if expected["type"] == "BUY" else 1)
            or type(actual_volume) not in (int, float) or not math.isfinite(actual_volume)
            or abs(actual_volume - expected["volume"]) > max(1e-8, expected["volume"] * 1e-8)
            or (expected.get("magic") is not None and getattr(position, "magic", None) != expected["magic"])
            or (expected.get("comment") is not None and getattr(position, "comment", None) != expected["comment"])):
        raise ValueError("CLOSE_OWNERSHIP_POSITION_MISMATCH")
    if final:
        _check_close_account(expected, margin_mode)
    return position


def execute_position_close(position_id, volume=None, comment="close", reject_full_close=False, expected_ownership=None):
    # Find the position
    if expected_ownership is not None:
        try:
            position = _close_ownership_snapshot(position_id, expected_ownership)
        except Exception as exc:
            code = str(exc) if str(exc).startswith("CLOSE_OWNERSHIP_") else "CLOSE_OWNERSHIP_QUERY_UNAVAILABLE"
            return _close_ownership_error(code)
    else:
        positions = mt5.positions_get(ticket=position_id)
        if positions is None or len(positions) == 0:
            return {"success": False, "error": f"Position {position_id} not found"}
        position = positions[0]
    symbol = position.symbol
    current_volume = float(position.volume)
    close_volume = current_volume if volume is None else float(volume)

    if close_volume <= 0:
        return {"success": False, "error": "Close volume must be positive"}
    if reject_full_close and close_volume >= current_volume:
        return {"success": False, "error": f"Partial close volume must be less than open volume {current_volume}"}
    if close_volume > current_volume:
        return {"success": False, "error": f"Close volume {close_volume} exceeds open volume {current_volume}"}

    close_type = "SELL" if position.type == mt5.ORDER_TYPE_BUY else "BUY"
    request, symbol_info, tick, error = build_market_order_request(
        symbol, close_type, close_volume, 0, 0, comment, position_id=position_id
    )
    if error:
        if expected_ownership is not None:
            error = {**error, "details": {**(error.get("details") or {}), "orderSendAttempted": False}}
        return error
    if is_tick_stale(tick):
        error = build_market_closed_error(symbol_info, tick, request)
        if expected_ownership is not None:
            error = {**error, "details": {**(error.get("details") or {}), "orderSendAttempted": False}}
        return error

    if expected_ownership is not None and reject_full_close:
        minimum = getattr(symbol_info, "volume_min", None)
        maximum = getattr(symbol_info, "volume_max", None)
        step = getattr(symbol_info, "volume_step", None)
        if any(type(value) not in (int, float) or not math.isfinite(value) or value <= 0
               for value in (minimum, maximum, step)):
            return _close_ownership_error("CLOSE_OWNERSHIP_PARTIAL_GRID_UNAVAILABLE")
        remainder = current_volume - close_volume
        tolerance = max(1e-8, current_volume * 1e-8)
        if (close_volume < minimum - tolerance or close_volume > maximum + tolerance
                or remainder < minimum - tolerance
                or abs(close_volume / step - round(close_volume / step)) > 1e-7
                or abs(remainder / step - round(remainder / step)) > 1e-7):
            return _close_ownership_error("CLOSE_OWNERSHIP_PARTIAL_GRID_INVALID")

    if expected_ownership is not None:
        try:
            _close_ownership_snapshot(position_id, expected_ownership, final=True)
            if (request.get("position") != position_id or request.get("symbol") != symbol
                    or request.get("type") != (1 if position.type == 0 else 0)
                    or request.get("volume") != close_volume):
                return _close_ownership_error("CLOSE_OWNERSHIP_REQUEST_MISMATCH")
        except Exception as exc:
            code = str(exc) if str(exc).startswith("CLOSE_OWNERSHIP_") else "CLOSE_OWNERSHIP_QUERY_UNAVAILABLE"
            return _close_ownership_error(code)
    try:
        result = mt5.order_send(request)
    except Exception:
        return _close_submission_unknown()
    if result is None:
        if expected_ownership is not None:
            return _close_submission_unknown()
        last_error = mt5.last_error()
        return error_response(
            f"Close failed: {last_error}",
            code=last_error[0] if isinstance(last_error, tuple) and len(last_error) > 0 else None,
            details={
                "symbol": symbol,
                "symbolInfo": serialize_symbol_info(symbol_info, tick),
                "request": serialize_order_request(request),
                "lastError": last_error,
            },
        )
    if result.retcode not in {
        getattr(mt5, "TRADE_RETCODE_PLACED", 10008),
        getattr(mt5, "TRADE_RETCODE_DONE", 10009),
        getattr(mt5, "TRADE_RETCODE_DONE_PARTIAL", 10010),
    }:
        # A rejection with no native order, deal or executed volume can be
        # released only after the caller independently rechecks ownership.
        rejected_without_effect = (
            expected_ownership is not None and not reject_full_close
            and result.retcode in {10004, 10006, 10013, 10014, 10015, 10016,
                                   10017, 10018, 10019, 10020, 10021, 10030}
            and getattr(result, "order", None) == 0
            and getattr(result, "deal", None) == 0
            and getattr(result, "volume", None) == 0
        )
        return error_response(
            f"Close failed: retcode={result.retcode}, comment={result.comment}",
            code=result.retcode,
            details={
                "orderSendAttempted": True,
                "closeOutcome": "DEFINITE_REJECTED" if rejected_without_effect else "AMBIGUOUS",
                "comment": result.comment,
                "symbol": symbol,
                "symbolInfo": serialize_symbol_info(symbol_info, tick),
                "request": serialize_order_request(request),
            },
        )

    history_error = None
    serialized_close_deal = None
    try:
        order_deals = get_order_deals(result.order)
        for deal in reversed(order_deals):
            if (str(getattr(deal, "position_id", "")) == str(position_id)
                    and getattr(deal, "symbol", None) == symbol
                    and getattr(deal, "entry", None) == getattr(mt5, "DEAL_ENTRY_OUT", 1)):
                serialized_close_deal = serialize_deal(deal)
                break
    except Exception:
        history_error = "BROKER_DEAL_HISTORY_UNAVAILABLE"

    return {"success": True, "result": {
        "retcode": int(result.retcode),
        "retcodeName": TRADE_RETCODE_NAMES.get(result.retcode, str(result.retcode)),
        "brokerAccepted": True,
        "reconciliationPending": serialized_close_deal is None or result.retcode != getattr(mt5, "TRADE_RETCODE_DONE", 10009),
        "reconciliationCode": history_error or (None if serialized_close_deal else "BROKER_EXIT_DEAL_UNAVAILABLE"),
        "positionId": str(position_id),
        "orderId": str(result.order),
        "dealId": str(result.deal),
        "volume": result.volume,
        "price": result.price,
        "closeDeal": serialized_close_deal,
    }}


def handle_close_position(params):
    """Close an open position"""
    position_id = int(params["positionId"])
    if "expectedOwnership" in params and not isinstance(params["expectedOwnership"], dict):
        return _close_ownership_error("CLOSE_OWNERSHIP_PROOF_INVALID")
    return execute_position_close(position_id, expected_ownership=params.get("expectedOwnership"))


def handle_partial_close_position(params):
    """Partially close an open position"""
    position_id = int(params["positionId"])
    if "expectedOwnership" in params:
        if not isinstance(params["expectedOwnership"], dict):
            return _close_ownership_error("CLOSE_OWNERSHIP_PROOF_INVALID")
        value = params.get("volume")
        if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
            return _close_ownership_error("CLOSE_OWNERSHIP_PARTIAL_VOLUME_INVALID")
        expected_volume = params["expectedOwnership"].get("volume")
        if type(expected_volume) not in (int, float) or not math.isfinite(expected_volume) or value >= expected_volume:
            return _close_ownership_error("CLOSE_OWNERSHIP_PARTIAL_VOLUME_INVALID")
    volume = float(params["volume"])
    return execute_position_close(position_id, volume=volume, comment="partial_close", reject_full_close=True,
                                  expected_ownership=params.get("expectedOwnership"))


def handle_modify_position(params):
    """Apply specified protective levels to a verified position."""
    if not _valid_ticket(params.get("positionId")):
        return _close_ownership_error("MODIFY_POSITION_ID_INVALID")
    position_id = int(params["positionId"])
    expected = params.get("expectedOwnership")
    if not isinstance(expected, dict):
        return _close_ownership_error("MODIFY_OWNERSHIP_REQUIRED")

    levels = {}
    for key in ("sl", "tp"):
        value = params.get(key)
        if value is None:
            continue
        try:
            if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
                return _close_ownership_error("MODIFY_PROTECTIVE_LEVEL_INVALID")
        except OverflowError:
            return _close_ownership_error("MODIFY_PROTECTIVE_LEVEL_INVALID")
        levels[key] = float(value)
    if not levels:
        return _close_ownership_error("MODIFY_PROTECTIVE_LEVEL_REQUIRED")

    try:
        position = _close_ownership_snapshot(position_id, expected, final=True, for_modify=True)
    except Exception as exc:
        code = str(exc) if str(exc).startswith("CLOSE_OWNERSHIP_") else "CLOSE_OWNERSHIP_QUERY_UNAVAILABLE"
        return _close_ownership_error(code)

    request = {
        "action": mt5.TRADE_ACTION_SLTP,
        "symbol": position.symbol,
        "position": position_id,
        "sl": levels["sl"] if "sl" in levels else getattr(position, "sl", None),
        "tp": levels["tp"] if "tp" in levels else getattr(position, "tp", None),
    }
    if any(type(request[key]) not in (int, float) or not math.isfinite(request[key]) or request[key] < 0
           for key in ("sl", "tp")):
        return _close_ownership_error("MODIFY_BROKER_PROTECTIVE_LEVEL_UNVERIFIED")

    result = mt5.order_send(request)
    if result is None:
        return {"success": False, "error": f"Modify failed: {mt5.last_error()}"}
    if result.retcode != mt5.TRADE_RETCODE_DONE:
        return {"success": False, "error": f"Modify failed: retcode={result.retcode}, comment={result.comment}"}

    return {"success": True, "result": True}


def handle_get_candles(params):
    """Get historical candles"""
    symbol = params["symbol"]
    requested_timeframe = params.get("timeframe", "1h")
    timeframe_str = normalize_timeframe_key(requested_timeframe)
    limit = int(params.get("limit", 500))
    start_time = params.get("startTime")
    end_time = params.get("endTime")
    closed_only = params.get("closedOnly", False)
    if not isinstance(closed_only, bool):
        return {"success": False, "error": "Candle closedOnly must be a boolean"}
    try:
        start_position = int(params.get("startPosition", 0))
    except (TypeError, ValueError):
        return {"success": False, "error": "Candle startPosition must be a non-negative integer"}
    if start_position < 0:
        return {"success": False, "error": "Candle startPosition must be a non-negative integer"}

    tf = TIMEFRAME_MAP.get(timeframe_str)
    if tf is None:
        return {"success": False, "error": f"Unknown timeframe: {requested_timeframe}"}

    # Ensure symbol is selected
    symbol_info = mt5.symbol_info(symbol)
    if symbol_info is None:
        return {"success": False, "error": f"Symbol {symbol} not found"}
    if not symbol_info.visible:
        mt5.symbol_select(symbol, True)

    uses_time_query = bool(start_time)
    if start_time and end_time:
        try:
            dt_from = datetime.fromisoformat(start_time.replace("Z", "+00:00"))
        except (ValueError, AttributeError):
            dt_from = datetime.fromtimestamp(int(start_time) / 1000, tz=timezone.utc)

        try:
            dt_to = datetime.fromisoformat(end_time.replace("Z", "+00:00"))
        except (ValueError, AttributeError):
            dt_to = datetime.fromtimestamp(int(end_time) / 1000, tz=timezone.utc)

        range_error = None
        if should_chunk_range(timeframe_str, dt_from, dt_to):
            rates, chunk_error = copy_rates_range_chunked(symbol, tf, dt_from, dt_to, timeframe_str)
            if rates is None:
                range_error = chunk_error
        else:
            rates = mt5.copy_rates_range(symbol, tf, dt_from, dt_to)
            if rates is None:
                error = mt5.last_error()
                if (
                    error
                    and len(error) > 0
                    and int(error[0]) == -2
                    and timeframe_str in CHUNKED_RANGE_DAYS_BY_TIMEFRAME
                ):
                    rates, chunk_error = copy_rates_range_chunked(symbol, tf, dt_from, dt_to, timeframe_str)
                    if rates is None:
                        range_error = chunk_error
                else:
                    range_error = error

        if rates is None or len(rates) == 0:
            fallback_rates, fallback_error = copy_rates_from_range_fallback(
                symbol,
                tf,
                dt_from,
                dt_to,
                timeframe_str,
                limit,
            )
            if fallback_rates is not None and len(fallback_rates) > 0:
                rates = fallback_rates
            elif range_error is not None and not is_success_last_error(range_error):
                return {"success": False, "error": f"Failed to get candles for {symbol}: {range_error}"}
            elif fallback_error is not None and not is_success_last_error(fallback_error):
                return {"success": False, "error": f"Failed to get candles for {symbol}: {fallback_error}"}
            else:
                rates = []

    elif start_time:
        # copy_rates_from returns candles at/before the requested time, so keep this
        # path only for backward-looking fetches used by live analysis.
        try:
            dt = datetime.fromisoformat(start_time.replace("Z", "+00:00"))
        except (ValueError, AttributeError):
            dt = datetime.fromtimestamp(int(start_time) / 1000, tz=timezone.utc)

        rates = mt5.copy_rates_from(symbol, tf, dt, limit)
    else:
        effective_start_position = max(start_position, 1) if closed_only else start_position
        rates = mt5.copy_rates_from_pos(symbol, tf, effective_start_position, limit)

    if rates is None:
        error = mt5.last_error()
        if is_success_last_error(error):
            rates = []
        else:
            return {"success": False, "error": f"Failed to get candles for {symbol}: {error}"}

    if closed_only and uses_time_query:
        latest_closed_rates = mt5.copy_rates_from_pos(symbol, tf, 1, 1)
        if latest_closed_rates is None or len(latest_closed_rates) == 0:
            error = mt5.last_error()
            return {
                "success": False,
                "error": (
                    f"Failed to resolve latest closed candle for {symbol} {timeframe_str} "
                    f"from MT5 position=1: {error}"
                ),
            }

        latest_closed_timestamp = int(latest_closed_rates[-1][0])
        timeframe_seconds = TIMEFRAME_TO_SECONDS.get(timeframe_str)
        latest_rates = mt5.copy_rates_from_pos(symbol, tf, 0, 1) if end_time and timeframe_seconds else None
        if latest_rates is not None and len(latest_rates) > 0:
            latest_timestamp = int(latest_rates[-1][0])
            # During a market closure, position zero can still be the final
            # completed bar. Keep it once its full UTC interval has elapsed.
            if (
                latest_timestamp > latest_closed_timestamp
                and latest_timestamp + timeframe_seconds <= datetime.now(timezone.utc).timestamp()
            ):
                latest_closed_timestamp = latest_timestamp
        rates = [rate for rate in rates if int(rate[0]) <= latest_closed_timestamp]

    if len(rates) > limit:
        rates = rates[-limit:]

    if len(rates) == 0:
        return {"success": True, "result": []}

    candles = []
    for r in rates:
        candles.append({
            "time": datetime.fromtimestamp(r[0], tz=timezone.utc).isoformat(),
            "sourceEpoch": int(r[0]),
            "sourceEpochUnit": "seconds",
            "open": float(r[1]),
            "high": float(r[2]),
            "low": float(r[3]),
            "close": float(r[4]),
            "tickVolume": int(r[5]),
            "spread": int(r[6]),
            "volume": int(r[7]),
        })

    return {"success": True, "result": candles}


def handle_get_price(params):
    """Get current price for a symbol"""
    symbol = params["symbol"]

    # Ensure symbol is selected
    symbol_info = mt5.symbol_info(symbol)
    if symbol_info is None:
        return {"success": False, "error": f"Symbol {symbol} not found"}
    if not symbol_info.visible:
        mt5.symbol_select(symbol, True)

    tick = mt5.symbol_info_tick(symbol)
    if tick is None:
        return {"success": False, "error": f"Failed to get price for {symbol}: {mt5.last_error()}"}

    return {"success": True, "result": {
        "bid": tick.bid,
        "ask": tick.ask,
        "last": tick.last,
        "time": datetime.fromtimestamp(tick.time, tz=timezone.utc).isoformat(),
    }}


def handle_get_symbol_info(params):
    """Look up a single broker symbol by its name.

    Returns the serialized symbol_info if the broker recognises the name
    (even when not yet visible in Market Watch), otherwise returns a
    null-valued result. Does NOT auto-select the symbol — used by the
    alias resolver to test candidate names cheaply before committing.
    """
    symbol = params["symbol"]
    info = mt5.symbol_info(symbol)
    if info is None:
        return {"success": True, "result": None}

    return {"success": True, "result": serialize_symbol_info(info)}


def handle_calculate_order_profit(params):
    """Estimate P/L for a hypothetical order using MT5's broker-side contract rules."""
    symbol = params["symbol"]
    order_type = str(params["type"]).upper()
    volume = float(params.get("volume", 1.0))
    open_price = float(params["openPrice"])
    close_price = float(params["closePrice"])

    if order_type not in ("BUY", "SELL"):
        return {"success": False, "error": f"Unsupported order type: {order_type}"}

    symbol_info, tick, error = ensure_symbol_ready(symbol)
    if error:
        return error

    mt5_order_type = mt5.ORDER_TYPE_BUY if order_type == "BUY" else mt5.ORDER_TYPE_SELL
    profit = mt5.order_calc_profit(mt5_order_type, symbol, volume, open_price, close_price)
    if profit is None:
        last_error = mt5.last_error()
        return error_response(
            f"order_calc_profit failed: {last_error}",
            code=last_error[0] if isinstance(last_error, tuple) and len(last_error) > 0 else None,
            details={
                "symbol": symbol,
                "type": order_type,
                "volume": volume,
                "openPrice": open_price,
                "closePrice": close_price,
                "symbolInfo": serialize_symbol_info(symbol_info, tick),
                "lastError": last_error,
            },
        )

    return {
        "success": True,
        "result": {
            "symbol": symbol,
            "type": order_type,
            "volume": volume,
            "openPrice": open_price,
            "closePrice": close_price,
            "profit": float(profit),
            "symbolInfo": serialize_symbol_info(symbol_info, tick),
        },
    }


def handle_list_symbols(params):
    """List broker symbols, optionally filtered by group pattern.

    Used by the alias resolver's discovery fallback when explicit
    candidate names do not match. The 'group' param is forwarded to
    mt5.symbols_get(group=...), so standard MT5 wildcard syntax applies
    (e.g. "*BTC*,*ETH*"). Without a group, all broker symbols are
    returned — which can be large; callers should prefer a group.
    """
    group = params.get("group")
    limit = int(params.get("limit", 5000))

    try:
        if group:
            raw = mt5.symbols_get(group=group)
        else:
            raw = mt5.symbols_get()
    except Exception as exc:  # pragma: no cover - defensive
        return {"success": False, "error": f"symbols_get failed: {exc}"}

    if raw is None:
        error = mt5.last_error()
        if error and error[0] != 0:
            return {"success": False, "error": f"symbols_get error: {error}"}
        raw = []

    names = []
    for info in list(raw)[:limit]:
        names.append({
            "symbol": info.name,
            "path": getattr(info, "path", None),
            "tradeMode": info.trade_mode,
            "tradeModeName": SYMBOL_TRADE_MODE_NAMES.get(info.trade_mode, str(info.trade_mode)),
            "visible": info.visible,
            "digits": info.digits,
        })

    return {"success": True, "result": names}


def handle_get_deals(params):
    """Get deal history"""
    start_time = params.get("startTime")
    end_time = params.get("endTime")
    ticket = params.get("ticket")
    position_id = params.get("positionId")

    dt_from = parse_datetime(start_time, datetime(2020, 1, 1, tzinfo=timezone.utc))
    dt_to = parse_datetime(end_time, datetime.now(timezone.utc))

    try:
        if ticket:
            deals = get_order_deals(ticket)
        elif position_id:
            deals = get_position_deals(position_id)
        else:
            deals = query_deal_history(dt_from, dt_to)
    except DealHistoryUnavailable:
        return {"success": False, "error": "Broker deal history unavailable",
                "codeName": "BROKER_DEAL_HISTORY_UNAVAILABLE"}

    result = []
    exact_identity_lookup = bool(ticket or position_id)
    for d in sort_deals(deals):
        if not exact_identity_lookup:
            deal_time = datetime.fromtimestamp(d.time, tz=timezone.utc)
            if deal_time < dt_from or deal_time > dt_to:
                continue
        result.append(serialize_deal(d))

    return {"success": True, "result": result}


# Command dispatcher
HANDLERS = {
    "connect": handle_connect,
    "disconnect": handle_disconnect,
    "getAccountInfo": handle_get_account_info,
    "getPositions": handle_get_positions,
    "getOrders": handle_get_orders,
    "getOrderFinality": handle_get_order_finality,
    "preflightOrder": handle_preflight_order,
    "placeOrder": handle_place_order,
    "verifyEntryProtection": handle_verify_entry_protection,
    "getEntryOrderFinality": handle_get_entry_order_finality,
    "findHistoricalPaperEntryOrder": handle_find_paper_entry_order,
    "cancelOrder": handle_cancel_order,
    "closePosition": handle_close_position,
    "partialClosePosition": handle_partial_close_position,
    "modifyPosition": handle_modify_position,
    "getCandles": handle_get_candles,
    "getPrice": handle_get_price,
    "getDeals": handle_get_deals,
    "getSymbolInfo": handle_get_symbol_info,
    "calculateOrderProfit": handle_calculate_order_profit,
    "listSymbols": handle_list_symbols,
}


def main():
    """Main loop: read JSON commands from stdin, execute, write results to stdout"""
    # Signal ready
    print(json.dumps({"id": "ready", "success": True, "result": "MT5 bridge ready"}), flush=True)

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue

        try:
            cmd = json.loads(line)
        except json.JSONDecodeError as e:
            print(json.dumps({"id": None, "success": False, "error": f"Invalid JSON: {e}"}), flush=True)
            continue

        cmd_id = cmd.get("id")
        method = cmd.get("method")
        params = cmd.get("params", {})

        handler = HANDLERS.get(method)
        if not handler:
            print(json.dumps({"id": cmd_id, "success": False, "error": f"Unknown method: {method}"}), flush=True)
            continue

        try:
            response = handler(params)
            response["id"] = cmd_id
            print(json.dumps(response), flush=True)
        except Exception as e:
            traceback.print_exc(file=sys.stderr)
            print(json.dumps({"id": cmd_id, "success": False, "error": str(e)}), flush=True)


if __name__ == "__main__":
    main()
