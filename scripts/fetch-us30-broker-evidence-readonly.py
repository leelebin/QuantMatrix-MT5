"""User-authorized audit only. Credentials arrive on stdin; no trading API calls.

Run only against the newly created, EA-disabled portable audit terminal.
Never import the application's bridge/server or update its ledger.
"""
import hashlib
import json
import math
import os
import sys
from datetime import datetime, timezone


def ref(value):
    return hashlib.sha256(str(value).encode()).hexdigest()[:16]


def finite(value):
    return isinstance(value, (float, int)) and not isinstance(value, bool) and math.isfinite(value)


def collect(mt5, request):
    expected_dir = os.path.normcase(os.path.realpath(os.path.dirname(request['terminalPath'])))
    if not os.path.basename(expected_dir).startswith('qm-us30-reconcile-'):
        raise ValueError('AUDIT_TERMINAL_PATH_REQUIRED')
    initialized = mt5.initialize(request['terminalPath'], login=int(request['login']),
                                 password=request['password'], server=request['server'],
                                 portable=True, timeout=30000)
    if not initialized:
        return {'status': 'INITIALIZE_FAILED', 'errorCode': mt5.last_error()[0]}
    try:
        terminal = mt5.terminal_info()
        account = mt5.account_info()
        if terminal is None or account is None:
            return {'status': 'ACCOUNT_OR_TERMINAL_UNAVAILABLE', 'errorCode': mt5.last_error()[0]}
        if os.path.normcase(os.path.realpath(terminal.data_path)) != expected_dir:
            return {'status': 'AUDIT_TERMINAL_ISOLATION_FAILED'}
        if terminal.trade_allowed:
            return {'status': 'AUDIT_TERMINAL_ALGO_TRADING_NOT_DISABLED'}
        if account.login != int(request['login']) or account.server != request['server']:
            return {'status': 'ACCOUNT_IDENTITY_MISMATCH'}
        if account.trade_mode != mt5.ACCOUNT_TRADE_MODE_REAL:
            return {'status': 'EXPECTED_REAL_ACCOUNT'}
        output = {'status': 'BROKER_EVIDENCE_COLLECTED',
                  'collectedAtUtc': datetime.now(timezone.utc).isoformat(),
                  'accountIdentityVerified': True, 'accountRef': ref(f'{account.server}|{account.login}'),
                  'currency': account.currency, 'marginMode': account.margin_mode,
                  'terminalIsolated': True, 'terminalAlgoTradingEnabled': False,
                  'tradeCalls': 0, 'rows': [], 'instrumentSpecs': {}}
        for target in request['targets']:
            pid = int(target['positionId'])
            deals = mt5.history_deals_get(position=pid)
            error = mt5.last_error()[0]
            orders = mt5.history_orders_get(position=pid)
            order_error = mt5.last_error()[0]
            current = mt5.positions_get(ticket=pid)
            current_error = mt5.last_error()[0]
            row = {'positionRef': ref(pid), 'storedAccountMatches': target['storedAccountMatches'],
                   'nativeDealsStatus': 'ERROR' if deals is None else ('EMPTY_UNATTESTED' if not deals else 'RETURNED'),
                   'nativeDealsErrorCode': error, 'nativeOrdersErrorCode': order_error,
                   'currentPositionQueryErrorCode': current_error,
                   'currentlyOpen': None if current is None else bool(current),
                   'deals': [], 'orders': [], 'rawDealsSha256': None}
            if deals is not None:
                raw = [dict(d._asdict()) for d in deals]
                row['rawDealsSha256'] = hashlib.sha256(json.dumps(raw, sort_keys=True).encode()).hexdigest()
                for deal in deals:
                    row['deals'].append({
                        'dealRef': ref(deal.ticket), 'orderRef': ref(deal.order),
                        'positionRef': ref(deal.position_id), 'positionMatches': deal.position_id == pid,
                        'symbol': deal.symbol, 'type': deal.type, 'entry': deal.entry,
                        'timeRawSeconds': deal.time, 'timeRawMilliseconds': deal.time_msc,
                        'timeLabel': datetime.fromtimestamp(deal.time, timezone.utc).isoformat(),
                        'timeDomain': 'BROKER_EPOCH_RENDERED_LABEL_UTC_NOT_ATTESTED',
                        'volume': deal.volume, 'price': deal.price, 'profit': deal.profit,
                        'commission': deal.commission, 'swap': deal.swap, 'fee': deal.fee,
                        'reason': deal.reason, 'magic': deal.magic,
                        'entryDealMatchesStored': str(deal.ticket) == target.get('entryDealId'),
                        'closeDealMatchesStored': str(deal.ticket) == target.get('closeDealId'),
                        'orderMatchesAudit': str(deal.order) == target.get('orderId')})
                    if deal.symbol not in output['instrumentSpecs']:
                        info = mt5.symbol_info(deal.symbol)
                        output['instrumentSpecs'][deal.symbol] = None if info is None else {
                            k: getattr(info, k, None) for k in ['name', 'point', 'digits', 'trade_contract_size',
                            'trade_tick_size', 'trade_tick_value', 'trade_tick_value_profit', 'trade_tick_value_loss',
                            'volume_min', 'volume_step', 'volume_max', 'currency_base', 'currency_profit',
                            'currency_margin', 'trade_calc_mode']}
            if orders is not None:
                row['orders'] = [{'orderRef': ref(o.ticket), 'positionRef': ref(o.position_id),
                    'type': o.type, 'state': o.state, 'reason': o.reason,
                    'timeSetupRawSeconds': o.time_setup, 'timeDoneRawSeconds': o.time_done,
                    'volumeInitial': o.volume_initial, 'volumeCurrent': o.volume_current,
                    'priceOpen': o.price_open, 'sl': o.sl, 'tp': o.tp, 'symbol': o.symbol}
                    for o in orders]
            output['rows'].append(row)
        return output
    finally:
        mt5.shutdown()


def main():
    import MetaTrader5 as mt5
    request = json.load(sys.stdin)
    try:
        result = collect(mt5, request)
    except Exception as exc:
        # Never print request, exception text or traceback: they may contain secrets.
        result = {'status': 'READ_ONLY_COLLECTION_ERROR', 'errorType': type(exc).__name__}
    print(json.dumps(result, ensure_ascii=True))


if __name__ == '__main__':
    main()
