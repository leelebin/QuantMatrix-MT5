const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('SymbolCustom persistent backtest queue frontend contract', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

  test('inline application script remains syntactically valid', () => {
    const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
      .map((match) => match[1])
      .filter((script) => script.trim());
    expect(scripts).toHaveLength(1);
    expect(() => new vm.Script(scripts[0], { filename: 'public/index.html:inline.js' })).not.toThrow();
  });

  test('offers all three scopes and submits to the asynchronous job endpoint', () => {
    expect(html).toContain('id="btSymbolCustomScope"');
    expect(html).toContain('<option value="selected">Selected SymbolCustom</option>');
    expect(html).toContain('<option value="current_symbol_all">All for Current Symbol (0)</option>');
    expect(html).toContain('<option value="all">All Backtestable SymbolCustoms (0)</option>');
    expect(html).toContain("api('/api/symbol-customs/backtest-jobs', 'POST', payload)");
    expect(html).toContain("btn.textContent = 'Queueing...'");
  });

  test('renders queue state, subscribes to lifecycle events, and falls back to two-second polling', () => {
    expect(html).toContain('id="btSymbolCustomQueuePanel"');
    expect(html).toContain("case 'symbol_custom_backtest_queued':");
    expect(html).toContain("case 'symbol_custom_backtest_started':");
    expect(html).toContain("case 'symbol_custom_backtest_progress':");
    expect(html).toContain("case 'symbol_custom_backtest_completed':");
    expect(html).toContain("case 'symbol_custom_backtest_failed':");
    expect(html).toContain("case 'symbol_custom_backtest_cancelling':");
    expect(html).toContain("case 'symbol_custom_backtest_cancelled':");
    expect(html).toContain('}, 2000);');
    expect(html).not.toContain('if (wasLoaded && !isSymbolCustomQueueSocketReady())');
    expect(html).toContain('.forEach((job) => processSymbolCustomBacktestTerminal(job))');
  });

  test('offers safe job and group cancellation controls', () => {
    expect(html).toContain('function cancelSymbolCustomBacktestJob(event, jobId, status)');
    expect(html).toContain("'/api/symbol-customs/backtest-jobs/' + encodeURIComponent(jobId) + '/cancel'");
    expect(html).toContain('function cancelSymbolCustomBacktestGroup(event, groupId)');
    expect(html).toContain("'/api/symbol-customs/backtest-jobs/groups/' + encodeURIComponent(groupId) + '/cancel'");
    expect(html).toContain('will not save a partial history result');
    expect(html).toContain("if (data.status !== 'cancelled') scheduleSymbolCustomHistoryRefresh();");
  });

  test.each([true, false])('recovers missed completion from a queue snapshot when socket ready=%s', async (socketReady) => {
    const start = html.indexOf('async function loadSymbolCustomBacktestQueue(options = {})');
    const end = html.indexOf('\nfunction scheduleSymbolCustomHistoryRefresh', start);
    const job = { jobId: 'finished-while-disconnected', status: 'completed', resultBacktestId: 'saved-result' };
    const terminal = jest.fn();
    const context = {
      symbolCustomBacktestQueueLoading: false,
      symbolCustomBacktestQueueState: { loaded: true, recent: [] },
      api: jest.fn().mockResolvedValue({ success: true, queue: { recent: [job] } }),
      renderSymbolCustomBacktestQueue: jest.fn(),
      isSymbolCustomQueueSocketReady: () => socketReady,
      processSymbolCustomBacktestTerminal: terminal,
      syncSymbolCustomBacktestQueuePolling: jest.fn(),
    };
    vm.createContext(context);
    vm.runInContext(html.slice(start, end), context);
    await context.loadSymbolCustomBacktestQueue({ silent: true });
    expect(terminal).toHaveBeenCalledTimes(1);
    expect(terminal).toHaveBeenCalledWith(job);
    await context.loadSymbolCustomBacktestQueue({ silent: true });
    expect(terminal).toHaveBeenCalledTimes(1);
  });

  test('initial queue snapshot does not auto-open previously completed jobs', async () => {
    const start = html.indexOf('async function loadSymbolCustomBacktestQueue(options = {})');
    const end = html.indexOf('\nfunction scheduleSymbolCustomHistoryRefresh', start);
    const terminal = jest.fn();
    const context = {
      symbolCustomBacktestQueueLoading: false,
      symbolCustomBacktestQueueState: { loaded: false, recent: [] },
      api: jest.fn().mockResolvedValue({ success: true, queue: { recent: [{ jobId: 'old-completed' }] } }),
      renderSymbolCustomBacktestQueue: jest.fn(),
      processSymbolCustomBacktestTerminal: terminal,
      syncSymbolCustomBacktestQueuePolling: jest.fn(),
    };
    vm.createContext(context);
    vm.runInContext(html.slice(start, end), context);
    await context.loadSymbolCustomBacktestQueue({ silent: true });
    expect(terminal).not.toHaveBeenCalled();
  });

  test.each([
    [null, false, true],
    ['previous-automatic-result', true, true],
    ['manually-selected-result', false, false],
  ])('follows a finished foreground run with current view %p (auto-opened: %p)', (historyId, autoOpened, shouldFollow) => {
    const start = html.indexOf('function processSymbolCustomBacktestTerminal(data = {})');
    const end = html.indexOf('\nfunction handleSymbolCustomBacktestQueueEvent', start);
    const loadHistory = jest.fn();
    const context = {
      activeHistoricalBacktestId: historyId,
      activeHistoricalBacktestAutoOpened: autoOpened,
      symbolCustomProcessedTerminalJobIds: new Set(),
      symbolCustomForegroundJobIds: new Set(['current-job']),
      scheduleSymbolCustomHistoryRefresh: jest.fn(),
      loadHistoricalSymbolCustomBacktest: loadHistory,
      wsLog: jest.fn(),
      playBacktestCompletionSound: jest.fn(),
    };
    vm.createContext(context);
    vm.runInContext(html.slice(start, end), context);
    context.processSymbolCustomBacktestTerminal({
      jobId: 'current-job', status: 'completed', resultBacktestId: 'new-result',
    });
    expect(context.scheduleSymbolCustomHistoryRefresh).toHaveBeenCalledTimes(1);
    if (shouldFollow) expect(loadHistory).toHaveBeenCalledWith('new-result', { autoOpened: true });
    else expect(loadHistory).not.toHaveBeenCalled();
  });

  test('completion merges the newest history page and does not clear the current chart', () => {
    const runStart = html.indexOf('async function runSymbolCustomBacktestFromBacktestPage()');
    const runEnd = html.slice(runStart + 1).search(/\n(async )?function /) + runStart + 1;
    const runSource = html.slice(runStart, runEnd);
    expect(html).toContain('function refreshSymbolCustomBacktestHistoryFirstPage()');
    expect(html).toContain("body.insertAdjacentHTML('afterbegin', buildBacktestHistoryRowHtml(row))");
    expect(runSource).not.toContain('deactivateHistoricalBacktestView()');
    expect(runSource).not.toContain('resetSingleBacktestChart(');
  });
});
