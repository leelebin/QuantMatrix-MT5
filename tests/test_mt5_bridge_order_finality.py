"""Read-only contract tests. MetaTrader5 is a fake module; no terminal/process starts."""
import hashlib
import importlib.util
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, call, patch


class OrderFinalityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        stub = SimpleNamespace(**{f"TIMEFRAME_{name}": i for i, name in enumerate(
            ['M1', 'M5', 'M15', 'M30', 'H1', 'H2', 'H4', 'H6', 'H8', 'H12', 'D1', 'W1', 'MN1'])})
        spec = importlib.util.spec_from_file_location('order_finality_mock_bridge',
            Path(__file__).resolve().parents[1] / 'mt5_bridge.py')
        cls.bridge = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {'MetaTrader5': stub}):
            spec.loader.exec_module(cls.bridge)

    def setUp(self):
        self.account = SimpleNamespace(login=12345, server='Unit-Server', trade_mode=2, margin_mode=2)
        key = 'acct_' + hashlib.sha256(b'unit-server|12345|REAL').hexdigest()[:20]
        self.expected = {'version': 'mt5_close_ownership_v1', 'positionId': '7001', 'accountKey': key,
                         'account': {'login': '12345', 'server': 'Unit-Server', 'tradeMode': 2},
                         'symbol': 'US30.test', 'type': 'BUY', 'volume': 0.5}
        self.order = SimpleNamespace(ticket=8002, position_id=7001, position_by_id=0, symbol='US30.test',
                                     type=1, state=4, volume_initial=0.2, volume_current=0)
        self.bridge.mt5.account_info = Mock(return_value=self.account)
        self.bridge.mt5.orders_get = Mock(return_value=())
        self.bridge.mt5.history_orders_get = Mock(return_value=(self.order,))
        for name in ['initialize', 'login', 'shutdown', 'order_send', 'positions_get', 'history_deals_get']:
            setattr(self.bridge.mt5, name, Mock(side_effect=AssertionError('Forbidden mutation/unrelated query')))

    def tearDown(self):
        for name in ['initialize', 'login', 'shutdown', 'order_send', 'positions_get', 'history_deals_get']:
            getattr(self.bridge.mt5, name).assert_not_called()

    def query(self, **params):
        return self.bridge.handle_get_order_finality({
            'orderId': '8002', 'expectedOwnership': self.expected, **params})

    def assert_failure(self, result, code=None):
        self.assertFalse(result['success'])
        self.assertFalse(result['details']['terminal'])
        self.assertTrue(result['details']['readOnly'])
        self.assertNotIn('orderSendAttempted', result['details'])
        if code:
            self.assertEqual(result['code'], code)

    def test_exact_read_calls_are_account_bracketed_and_active_rechecked(self):
        calls = Mock()
        for name in ['account_info', 'orders_get', 'history_orders_get']:
            calls.attach_mock(getattr(self.bridge.mt5, name), name)
        result = self.query()
        self.assertTrue(result['success'])
        self.assertTrue(result['result']['terminal'])
        self.assertEqual(calls.mock_calls, [call.account_info(), call.orders_get(ticket=8002),
                                          call.history_orders_get(ticket=8002), call.orders_get(ticket=8002),
                                          call.account_info()])
        self.assertIs(self.bridge.HANDLERS['getOrderFinality'], self.bridge.handle_get_order_finality)

    def test_official_terminal_states_require_history_and_absent_active_order(self):
        for state, name in [(2, 'CANCELED'), (4, 'FILLED'), (5, 'REJECTED'), (6, 'EXPIRED')]:
            with self.subTest(state=state):
                self.order.state = state
                self.order.volume_current = 0 if state == 4 else 0.1
                result = self.query()['result']
                self.assertTrue(result['terminal'])
                self.assertEqual(result['history'][0]['stateName'], name)

    def test_partial_requested_unknown_states_never_terminal(self):
        for state in [0, 1, 3, 7, 8, 9, 99]:
            with self.subTest(state=state):
                self.order.state = state
                result = self.query()['result']
                self.assertFalse(result['terminal'])
                self.assertEqual(result['reasonCode'], 'ORDER_FINALITY_HISTORY_NOT_TERMINAL')

    def test_empty_history_is_successful_unresolved_not_assumed_rejected(self):
        self.bridge.mt5.history_orders_get.return_value = ()
        result = self.query()
        self.assertTrue(result['success'])
        self.assertFalse(result['result']['terminal'])
        self.assertEqual(result['result']['reasonCode'], 'ORDER_FINALITY_ORDER_NOT_FOUND')

    def test_active_in_either_snapshot_defeats_terminal_history(self):
        for rows in [((self.order,), ()), ((), (self.order,))]:
            with self.subTest(rows=rows):
                self.bridge.mt5.orders_get.side_effect = rows
                result = self.query()['result']
                self.assertFalse(result['terminal'])
                self.assertEqual(result['reasonCode'], 'ORDER_FINALITY_ACTIVE_ORDER_PRESENT')

    def test_none_and_exception_are_not_successful_empty_queries(self):
        for name, code in [('orders_get', 'ORDER_FINALITY_ACTIVE_QUERY_UNAVAILABLE'),
                           ('history_orders_get', 'ORDER_FINALITY_HISTORY_QUERY_UNAVAILABLE')]:
            for unavailable in [None, RuntimeError('private exception text')]:
                with self.subTest(name=name, unavailable=type(unavailable).__name__):
                    loader = getattr(self.bridge.mt5, name)
                    loader.side_effect = unavailable if isinstance(unavailable, Exception) else None
                    loader.return_value = unavailable
                    result = self.query()
                    self.assert_failure(result, code)
                    self.assertNotIn('private exception text', str(result))
                    loader.side_effect = None
                    loader.return_value = () if name == 'orders_get' else (self.order,)

    def test_failure_in_second_active_query_does_not_return_terminal(self):
        self.bridge.mt5.orders_get.side_effect = [(), None]
        self.assert_failure(self.query(), 'ORDER_FINALITY_ACTIVE_QUERY_UNAVAILABLE')

    def test_duplicates_and_invalid_query_shapes_are_ambiguous(self):
        for rows in [(self.order, self.order), {}, 'not rows']:
            with self.subTest(rows=rows):
                self.bridge.mt5.history_orders_get.return_value = rows
                self.assert_failure(self.query(), 'ORDER_FINALITY_QUERY_AMBIGUOUS')

    def test_wrong_order_position_symbol_direction_close_by_never_terminal(self):
        for field, value in [('ticket', 9999), ('position_id', 9999), ('position_id', 0),
                             ('symbol', 'OTHER'), ('type', 0), ('type', 8), ('position_by_id', 123)]:
            with self.subTest(field=field, value=value):
                old = getattr(self.order, field)
                setattr(self.order, field, value)
                self.assert_failure(self.query(), 'ORDER_FINALITY_ORDER_IDENTITY_MISMATCH')
                setattr(self.order, field, old)

    def test_missing_malformed_or_contradictory_volume_and_state(self):
        for field, value in [('state', None), ('state', True), ('volume_initial', None),
                             ('volume_initial', float('nan')), ('volume_current', float('inf')),
                             ('volume_initial', 0), ('volume_current', 0.3), ('volume_current', -0.1),
                             ('volume_current', 0.1)]:
            with self.subTest(field=field, value=value):
                old = getattr(self.order, field)
                setattr(self.order, field, value)
                self.assert_failure(self.query(), 'ORDER_FINALITY_ORDER_FIELDS_INVALID')
                setattr(self.order, field, old)

    def test_account_switch_before_and_after_reads_fails(self):
        other = SimpleNamespace(login=99999, server='Unit-Server', trade_mode=2, margin_mode=2)
        for observations in [[other], [self.account, other]]:
            with self.subTest(observations=len(observations)):
                self.bridge.mt5.account_info.side_effect = observations
                self.assert_failure(self.query(), 'ORDER_FINALITY_ACCOUNT_MISMATCH')

    def test_missing_account_or_nonhedging_or_native_account_exception_fails(self):
        self.account.margin_mode = 0
        self.assert_failure(self.query(), 'ORDER_FINALITY_ACCOUNT_MISMATCH')
        self.bridge.mt5.account_info.return_value = None
        self.assert_failure(self.query(), 'ORDER_FINALITY_ACCOUNT_UNAVAILABLE')
        self.bridge.mt5.account_info.side_effect = RuntimeError('private native failure')
        result = self.query()
        self.assert_failure(result, 'ORDER_FINALITY_QUERY_UNAVAILABLE')
        self.assertNotIn('private native failure', str(result))

    def test_missing_order_id_never_searches_other_orders_to_clear_unknown_intent(self):
        for order_id in [None, '', 0, True, 0.1, '0', '008002', '-1']:
            with self.subTest(order_id=order_id):
                self.assert_failure(self.query(orderId=order_id), 'ORDER_FINALITY_ORDER_ID_REQUIRED')
        self.bridge.mt5.orders_get.assert_not_called()
        self.bridge.mt5.history_orders_get.assert_not_called()

    def test_missing_or_changed_proof_does_not_rebind_current_account(self):
        for expected in [None, {}, {**self.expected, 'accountKey': 'acct_wrong'},
                         {**self.expected, 'volume': True}, {**self.expected, 'type': 'OTHER'}]:
            with self.subTest(expected=expected):
                self.assert_failure(self.query(expectedOwnership=expected), 'ORDER_FINALITY_OWNERSHIP_REQUIRED')
        self.bridge.mt5.account_info.assert_not_called()

    def test_sell_position_matches_only_buy_closing_order(self):
        self.expected['type'] = 'SELL'
        self.order.type = 0
        result = self.query()['result']
        self.assertTrue(result['terminal'])
        self.assertEqual(result['history'][0]['type'], 'BUY')


if __name__ == '__main__':
    unittest.main()
