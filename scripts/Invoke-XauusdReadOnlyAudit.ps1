[CmdletBinding()]
param([switch]$CheckOnly, [string]$PythonPath)

$ErrorActionPreference = 'Stop'
# Recognize executables even in clients with a reduced PATHEXT. Process-local only.
if (($env:PATHEXT -split ';') -notcontains '.EXE') { $env:PATHEXT = '.EXE;' + $env:PATHEXT }
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()

# This entry point never elevates, changes identity, registers a task or escapes
# the agent sandbox. A user may run it in their ordinary local PowerShell session.
if ([Environment]::UserName -like 'CodexSandbox*') {
    Write-Output 'BLOCKED_HOST_SESSION_ACCESS_REQUIRED: the current sandbox cannot access the installed user Python/MT5 environment.'
    exit 2
}

$projectRoot = Split-Path -Parent $PSScriptRoot
$desktopName = -join @([char]0x684C, [char]0x9762)
$expectedRoot = [IO.Path]::Combine('C:\Users\lebin\OneDrive', $desktopName, 'claudetrader4\QuantMatrix-MT5-main')
if ([IO.Path]::GetFullPath($projectRoot) -ne [IO.Path]::GetFullPath($expectedRoot)) { throw 'WRONG_PROJECT_ROOT' }
if ($CheckOnly) { Write-Output 'PROJECT_ROOT_CHECK_OK'; exit 0 }
$terminalPath = 'C:\Program Files\MetaTrader 5 Paper\terminal64.exe'
if (-not (Test-Path -LiteralPath $terminalPath -PathType Leaf)) { throw 'PAPER_EXECUTABLE_MISSING' }

$pythonPrefix = @()
if ($PythonPath) {
    if (-not (Test-Path -LiteralPath $PythonPath -PathType Leaf) -or [IO.Path]::GetExtension($PythonPath) -ne '.exe') { throw 'EXPLICIT_PYTHON_EXECUTABLE_REQUIRED' }
    $pythonExecutable = (Resolve-Path -LiteralPath $PythonPath).Path
} else {
    $pythonCommand = Get-Command py.exe -ErrorAction SilentlyContinue
    $pythonPrefix = @('-3')
    if (-not $pythonCommand) {
        $pythonCommand = Get-Command python.exe -ErrorAction SilentlyContinue
        $pythonPrefix = @()
    }
    if (-not $pythonCommand) { throw 'INSTALLED_PYTHON_REQUIRED' }
    $pythonExecutable = $pythonCommand.Source
    # Windows PowerShell 5 cannot wait on/pipe this app execution alias reliably.
    if ($pythonExecutable -like '*\Microsoft\WindowsApps\*') { throw 'WINDOWSAPPS_ALIAS_REQUIRES_EXPLICIT_PYTHON_PATH' }
}
& $pythonExecutable @pythonPrefix -B -c "import MetaTrader5; print('METATRADER5_IMPORT_OK')"
if ($LASTEXITCODE -ne 0) { throw 'EXISTING_METATRADER5_PACKAGE_REQUIRED' }

$runName = 'host-readonly-' + [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$runRoot = Join-Path $projectRoot ('reports\goals\xauusd-m30-profitability-20261102\' + $runName)
New-Item -ItemType Directory -Path $runRoot | Out-Null
$configuration = "[Experts]`r`nEnabled=0`r`nAllowLiveTrading=0`r`nAllowDllImport=0`r`nAccount=1`r`nProfile=1`r`n[StartUp]`r`nExpert=`r`nScript=`r`nShutdownTerminal=0`r`n"
$configurationPath = Join-Path $runRoot 'paper-readonly.ini'
[IO.File]::WriteAllText($configurationPath, $configuration, [Text.Encoding]::ASCII)

function Get-IntendedPaper {
    @(Get-Process -ErrorAction Stop | Where-Object { $_.ProcessName -eq 'terminal64' -and $_.Path -eq $terminalPath })
}

$paper = @(Get-IntendedPaper)
if ($paper.Count -gt 1) { throw 'AMBIGUOUS_PAPER_PROCESSES' }
$started = $false
if ($paper.Count -eq 0) {
    $argument = '/config:"' + $configurationPath + '"'
    Start-Process -FilePath $terminalPath -ArgumentList $argument -WindowStyle Hidden | Out-Null
    $started = $true
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
        Start-Sleep -Milliseconds 500
        $paper = @(Get-IntendedPaper)
    } while ($paper.Count -eq 0 -and [DateTime]::UtcNow -lt $deadline)
}
if ($paper.Count -ne 1) { throw 'PAPER_STARTUP_NOT_OBSERVED' }
$startupReceipt = [ordered]@{
    observedAtUtc = [DateTime]::UtcNow.ToString('o')
    startedIntendedPaper = $started
    configurationSha256 = (Get-FileHash -LiteralPath $configurationPath -Algorithm SHA256).Hash.ToLowerInvariant()
    credentialsSupplied = $false
    accountSwitchRequested = $false
    explicitOrderActions = 0
    safety = 'Collector must verify connected USD demo account and automated trading disabled before valuation.'
}
$startupReceipt | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runRoot 'startup-receipt.json') -Encoding UTF8
$collector = Join-Path $PSScriptRoot 'collect-xauusd-contract-readonly.py'
& $pythonExecutable @pythonPrefix -B $collector --output (Join-Path $runRoot 'contract-receipt.json')
exit $LASTEXITCODE
