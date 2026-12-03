import importlib.util
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock
import unittest

spec = importlib.util.spec_from_file_location('readonly_us30', Path(__file__).parents[1] / 'scripts/fetch-us30-broker-evidence-readonly.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ReadOnlyCollectorTests(unittest.TestCase):
    def setUp(self):
        self.directory = str(Path('qm-us30-reconcile-fixture').resolve())
        self.request = {'terminalPath': str(Path(self.directory) / 'terminal64.exe'),
                        'login': '123', 'password': 'NOT_A_REAL_PASSWORD', 'server': 'FIXTURE',
                        'targets': [{'positionId': '10', 'storedAccountMatches': True}]}
        self.mt5 = MagicMock()
        self.mt5.ACCOUNT_TRADE_MODE_REAL = 2
        self.mt5.initialize.return_value = True
        self.mt5.terminal_info.return_value = SimpleNamespace(data_path=self.directory, trade_allowed=False)
        self.mt5.account_info.return_value = SimpleNamespace(login=123, server='FIXTURE', trade_mode=2,
                                                          currency='USD', margin_mode=2)
        self.mt5.last_error.return_value = (-1, 'private diagnostic must never be exposed')
        self.mt5.history_deals_get.return_value = None
        self.mt5.history_orders_get.return_value = ()
        self.mt5.positions_get.return_value = ()

    def test_native_error_stays_error_and_no_trading_calls_are_used(self):
        result = module.collect(self.mt5, self.request)
        self.assertEqual(result['rows'][0]['nativeDealsStatus'], 'ERROR')
        self.assertNotIn('private diagnostic', str(result))
        self.assertNotIn('NOT_A_REAL_PASSWORD', str(result))
        self.mt5.order_send.assert_not_called()
        self.mt5.order_check.assert_not_called()
        self.mt5.history_deals_get.assert_called_once_with(position=10)
        self.mt5.shutdown.assert_called_once()

    def test_mismatched_account_blocks_history_queries(self):
        self.mt5.account_info.return_value.login = 124
        self.assertEqual(module.collect(self.mt5, self.request)['status'], 'ACCOUNT_IDENTITY_MISMATCH')
        self.mt5.history_deals_get.assert_not_called()

    def test_nonisolated_terminal_blocks_history_queries(self):
        self.mt5.terminal_info.return_value.data_path = str(Path('normal-terminal').resolve())
        self.assertEqual(module.collect(self.mt5, self.request)['status'], 'AUDIT_TERMINAL_ISOLATION_FAILED')
        self.mt5.history_deals_get.assert_not_called()

    def test_algo_enabled_blocks_history_queries(self):
        self.mt5.terminal_info.return_value.trade_allowed = True
        self.assertEqual(module.collect(self.mt5, self.request)['status'], 'AUDIT_TERMINAL_ALGO_TRADING_NOT_DISABLED')
        self.mt5.history_deals_get.assert_not_called()

    def test_empty_history_is_unattested_not_zero_trade_confirmation(self):
        self.mt5.history_deals_get.return_value = ()
        self.assertEqual(module.collect(self.mt5, self.request)['rows'][0]['nativeDealsStatus'], 'EMPTY_UNATTESTED')


if __name__ == '__main__':
    unittest.main()
