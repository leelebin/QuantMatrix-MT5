"""Windows launcher smoke tests. CheckOnly never starts MT5 or imports its package."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts' / 'Invoke-XauusdReadOnlyAudit.ps1'
POWERSHELL = Path(os.environ.get('SystemRoot', r'C:\Windows')) / 'System32/WindowsPowerShell/v1.0/powershell.exe'

@unittest.skipUnless(os.name == 'nt' and POWERSHELL.is_file(), 'Windows PowerShell required')
class LauncherRootChecks(unittest.TestCase):
    def run_check(self, script):
        env = dict(os.environ, PATHEXT='.CPL')
        return subprocess.run([str(POWERSHELL), '-NoProfile', '-NonInteractive', '-File', str(script), '-CheckOnly'],
            capture_output=True, timeout=15, env=env, creationflags=subprocess.CREATE_NO_WINDOW)

    def test_real_nonascii_project_root_with_reduced_executable_extensions(self):
        result = self.run_check(SCRIPT)
        self.assertEqual(result.returncode, 0, result.stderr.decode('utf-8', errors='replace'))
        self.assertIn(b'PROJECT_ROOT_CHECK_OK', result.stdout)

    def test_foreign_copy_is_rejected_without_terminal_startup(self):
        with tempfile.TemporaryDirectory(prefix='qm-launcher-check-') as directory:
            target = Path(directory) / 'scripts' / SCRIPT.name
            target.parent.mkdir()
            shutil.copyfile(SCRIPT, target)
            result = self.run_check(target)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b'WRONG_PROJECT_ROOT', result.stderr)

if __name__ == '__main__':
    unittest.main()
