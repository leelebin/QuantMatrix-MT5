"""No terminal import/connection: every broker API is a synthetic stub."""
import importlib.util
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


class CloseOwnershipTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        stub = SimpleNamespace(**{f"TIMEFRAME_{name}": i for i, name in enumerate(
            ['M1', 'M5', 'M15', 'M30', 'H1', 'H2', 'H4', 'H6', 'H8', 'H12', 'D1', 'W1', 'MN1'])},
            ORDER_TYPE_BUY=0, ORDER_TYPE_SELL=1, TRADE_ACTION_SLTP=6, TRADE_RETCODE_DONE=10009)
        spec = importlib.util.spec_from_file_location('close_ownership_mock_bridge',
            Path(__file__).resolve().parents[1] / 'mt5_bridge.py')
        cls.bridge = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {'MetaTrader5': stub}):
            spec.loader.exec_module(cls.bridge)

    def setUp(self):
        self.account = SimpleNamespace(login=12345, server='Unit-Server', trade_mode=2, margin_mode=2)
        self.position = SimpleNamespace(ticket=7001, symbol='US30.test', type=0, volume=0.1,
            magic=202400, comment='qm-owned-fixture', sl=98.0, tp=120.0)
        self.expected = {'version': 'mt5_close_ownership_v1', 'positionId': '7001',
            'account': {'login': '12345', 'server': 'Unit-Server', 'tradeMode': 2},
            'symbol': 'US30.test', 'type': 'BUY', 'volume': 0.1,
            'magic': 202400, 'comment': 'qm-owned-fixture'}
        self.bridge.mt5.account_info = Mock(return_value=self.account)
        self.bridge.mt5.positions_get = Mock(return_value=(self.position,))
        self.bridge.mt5.order_send = Mock(return_value=SimpleNamespace(retcode=10009,
            order=8002, deal=9002, volume=0.1, price=100))
        self.bridge.mt5.last_error = Mock(return_value=(-1, 'private exception text'))
        self.patches = [
            patch.object(self.bridge, 'build_market_order_request', return_value=(
                {'position': 7001, 'symbol': 'US30.test', 'type': 1, 'volume': 0.1},
                SimpleNamespace(), SimpleNamespace(), None)),
            patch.object(self.bridge, 'is_tick_stale', return_value=False),
            patch.object(self.bridge, 'get_order_deals', return_value=[]),
        ]
        for p in self.patches:
            p.start()
            self.addCleanup(p.stop)

    def close(self):
        return self.bridge.handle_close_position({'positionId': '7001', 'expectedOwnership': self.expected})

    def partial(self, volume=0.04):
        self.bridge.build_market_order_request.return_value = (
            {'position': 7001, 'symbol': 'US30.test', 'type': 1, 'volume': volume},
            SimpleNamespace(volume_min=0.01, volume_max=10, volume_step=0.01), SimpleNamespace(), None)
        return self.bridge.handle_partial_close_position({'positionId': '7001',
            'volume': volume, 'expectedOwnership': self.expected})

    def test_guarded_partial_uses_same_immediate_account_and_position_checks(self):
        result = self.partial()
        self.assertTrue(result['success'])
        self.assertEqual(self.bridge.mt5.order_send.call_args.args[0]['volume'], 0.04)
        self.assertEqual(result['result']['orderId'], '8002')
        self.assertGreaterEqual(self.bridge.mt5.account_info.call_count, 3)

    def test_guarded_partial_rejects_invalid_or_off_grid_quantity(self):
        for volume in (None, '0.04', True, float('nan'), float('inf'), 0, -0.01, 0.1, 0.2, 0.095, 0.045):
            with self.subTest(volume=volume):
                self.assert_blocked(self.partial(volume))

    def test_guarded_partial_switch_before_send_is_definite_non_submission(self):
        self.bridge.mt5.account_info.side_effect = [self.account,
            SimpleNamespace(login=99999, server='Unit-Server', trade_mode=2, margin_mode=2)]
        self.assert_blocked(self.partial())

    def test_guarded_partial_timeout_is_not_retryable(self):
        self.bridge.mt5.order_send.side_effect = RuntimeError('private synthetic error')
        result = self.partial()
        self.assertEqual(result['code'], 'CLOSE_SUBMISSION_OUTCOME_UNKNOWN')
        self.assertTrue(result['details']['orderSendAttempted'])
        self.assertNotIn('private synthetic error', str(result))

    def assert_blocked(self, result):
        self.assertFalse(result['success'])
        self.assertTrue(result['code'].startswith('CLOSE_OWNERSHIP'))
        self.assertFalse(result['details']['orderSendAttempted'])
        self.bridge.mt5.order_send.assert_not_called()

    def modify(self, **levels):
        expected = {**self.expected, 'version': 'mt5_modify_ownership_v1',
            'account': {**self.expected['account'], 'marginMode': self.account.margin_mode}}
        return self.bridge.handle_modify_position({
            'positionId': '7001', 'expectedOwnership': expected, **levels})

    def test_modify_null_tp_preserves_current_broker_tp(self):
        result = self.modify(sl=99.0, tp=None)
        self.assertTrue(result['success'])
        request = self.bridge.mt5.order_send.call_args.args[0]
        self.assertEqual((request['sl'], request['tp']), (99.0, self.position.tp))

    def test_modify_explicit_zero_clears_only_the_specified_level(self):
        result = self.modify(tp=0)
        self.assertTrue(result['success'])
        request = self.bridge.mt5.order_send.call_args.args[0]
        self.assertEqual((request['sl'], request['tp']), (self.position.sl, 0.0))

    def test_modify_preserves_support_for_an_exact_position_on_netting_account(self):
        self.account.margin_mode = 0
        self.assertTrue(self.modify(sl=99.0)['success'])
        self.bridge.mt5.order_send.assert_called_once()

    def test_modify_account_switch_during_position_lookup_never_sends(self):
        self.bridge.mt5.account_info.side_effect = [self.account,
            SimpleNamespace(login=99999, server='Unit-Server', trade_mode=2, margin_mode=2)]
        self.assert_blocked(self.modify(sl=99.0))

    def test_modify_without_ownership_or_valid_level_never_sends(self):
        for params in ({'positionId': '7001', 'sl': 99.0},
                       {'positionId': '7001', 'sl': float('nan'), 'expectedOwnership': self.expected},
                       {'positionId': '7001', 'tp': None, 'expectedOwnership': self.expected}):
            with self.subTest(params=params):
                result = self.bridge.handle_modify_position(params)
                self.assertFalse(result['success'])
                self.assertFalse(result['details']['orderSendAttempted'])
                self.bridge.mt5.positions_get.assert_not_called()
                self.bridge.mt5.order_send.assert_not_called()

    def test_guarded_close_checks_again_immediately_before_send(self):
        result = self.close()
        self.assertTrue(result['success'])
        self.assertTrue(result['result']['brokerAccepted'])
        self.assertTrue(result['result']['reconciliationPending'])
        self.assertGreaterEqual(self.bridge.mt5.account_info.call_count, 3)
        self.assertEqual(self.bridge.mt5.order_send.call_count, 1)

    def test_switch_after_request_build_never_sends(self):
        self.bridge.mt5.account_info.side_effect = [self.account,
            SimpleNamespace(login=99999, server='Unit-Server', trade_mode=2, margin_mode=2)]
        self.assert_blocked(self.close())

    def test_switch_during_final_position_lookup_never_sends(self):
        self.bridge.mt5.account_info.side_effect = [self.account, self.account,
            SimpleNamespace(login=99999, server='Unit-Server', trade_mode=2, margin_mode=2)]
        self.assert_blocked(self.close())

    def test_rejects_missing_account_or_native_exception_without_private_text(self):
        for unavailable in [None, RuntimeError('private exception text')]:
            with self.subTest(unavailable=type(unavailable).__name__):
                self.bridge.mt5.account_info.side_effect = unavailable if isinstance(unavailable, Exception) else None
                self.bridge.mt5.account_info.return_value = unavailable
                result = self.close()
                self.assert_blocked(result)
                self.assertNotIn('private exception text', str(result))

    def test_rejects_mismatched_identity_fields(self):
        for field, value in [('ticket', 7002), ('symbol', 'OTHER'), ('type', 1),
                             ('volume', 0.2), ('magic', 3), ('comment', 'not-owned')]:
            with self.subTest(field=field):
                other = SimpleNamespace(**vars(self.position))
                setattr(other, field, value)
                self.bridge.mt5.positions_get.return_value = (other,)
                self.assert_blocked(self.close())

    def test_rejects_native_none_empty_and_duplicate_positions(self):
        for positions in [None, (), (self.position, self.position)]:
            with self.subTest(positions=positions is None):
                self.bridge.mt5.positions_get.return_value = positions
                self.assert_blocked(self.close())

    def test_rejects_missing_or_invalid_expected_fields(self):
        for field, value in [('version', 'old'), ('positionId', '7002'), ('type', 'UNKNOWN'),
                             ('volume', None), ('volume', float('nan')), ('volume', True)]:
            with self.subTest(field=field, value=value):
                old = self.expected[field]
                self.expected[field] = value
                self.assert_blocked(self.close())
                self.expected[field] = old

    def test_rejects_netting_account(self):
        self.account.margin_mode = 0
        self.assert_blocked(self.close())

    def test_request_build_rejection_is_known_not_submitted(self):
        self.bridge.build_market_order_request.return_value = (None, None, None,
            {'success': False, 'error': 'fixture build rejection'})
        result = self.close()
        self.assertFalse(result['details']['orderSendAttempted'])
        self.bridge.mt5.order_send.assert_not_called()

    def test_stale_tick_rejection_is_known_not_submitted(self):
        self.bridge.is_tick_stale.return_value = True
        with patch.object(self.bridge, 'build_market_closed_error', return_value={
                'success': False, 'error': 'fixture stale tick'}):
            result = self.close()
        self.assertFalse(result['details']['orderSendAttempted'])
        self.bridge.mt5.order_send.assert_not_called()

    def test_send_exception_is_ambiguous_not_a_retryable_rejection(self):
        self.bridge.mt5.order_send.side_effect = RuntimeError('private exception text')
        result = self.close()
        self.assertFalse(result['success'])
        self.assertEqual(result['code'], 'CLOSE_SUBMISSION_OUTCOME_UNKNOWN')
        self.assertTrue(result['details']['orderSendAttempted'])
        self.assertNotIn('private exception text', str(result))
        self.bridge.mt5.order_send.assert_called_once()


if __name__ == '__main__':
    unittest.main()
