(function initQuantMatrixI18n(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QuantMatrixI18n = factory(root);
  }
}(typeof self !== 'undefined' ? self : this, function createQuantMatrixI18n(root) {
  const DEFAULT_LANGUAGE = 'zh-CN';
  const FALLBACK_LANGUAGE = 'en-US';
  const STORAGE_KEY = 'quantmatrixLanguage';

  const TECHNICAL_TERMS = Object.freeze({
    symbolCustom: {
      label: 'SymbolCustom',
      zh: '按单个 symbol 定制的策略配置。它有自己的参数、开关、风控配置和回测入口，和普通 Strategy assignment 分开管理。',
    },
    paperEnabled: {
      label: 'paperEnabled',
      zh: '是否允许这个策略或 SymbolCustom 在 paper/demo 环境运行。它不会代表真实 live 交易。',
    },
    liveEnabled: {
      label: 'liveEnabled',
      zh: '是否允许这个策略或 SymbolCustom 进入 live 候选范围。实际 live 还会经过 allowLive、isPrimaryLive 和安全门检查。',
    },
    allowLive: {
      label: 'allowLive',
      zh: 'live 交易的额外确认开关。通常和 liveEnabled、isPrimaryLive 同时满足时才允许进入 live 执行链路。',
    },
    isPrimaryLive: {
      label: 'isPrimaryLive',
      zh: '同一 symbol 多个 SymbolCustom 里，标记哪个是 live 主策略，避免多个 custom 策略同时抢同一 live 入口。',
    },
    strategyScope: {
      label: 'Strategy Scope',
      zh: 'Batch 回测时选择策略来源和组合范围，例如已启用 assignment、全部策略组合，或 paperEnabled 的 SymbolCustom。',
    },
    runModel: {
      label: 'Run Model',
      zh: 'Batch 回测的账户模拟方式。Shared Portfolio 会让多个策略共用一个账户余额。',
    },
    sharedPortfolioSimulation: {
      label: 'Shared Portfolio Simulation',
      zh: '共享账户回测。所有组合按时间顺序竞争同一个 balance，新仓按当时账户资金计算仓位。',
    },
    independentSleeveAggregation: {
      label: 'Independent Sleeve Aggregation',
      zh: '独立袖套聚合。每个组合像拥有自己的初始资金，最后再汇总结果，不是真实共用账户。',
    },
    directionControl: {
      label: 'Direction Control',
      zh: '开仓后的方向审计层，用来记录原始方向 thesis 是否恶化。当前只审计，不会改 SL、平仓或影响盈亏。',
    },
    auditOnly: {
      label: 'Audit Only',
      zh: '只记录分析事件和 summary，不执行真实保护动作，不改变 exit price、P/L、balance 或 equity。',
    },
    breakeven: {
      label: 'BE / Breakeven',
      zh: '保本逻辑。通常表示价格到达一定浮盈后，把 SL 移到接近 entry 的位置来保护本金。',
    },
    trailingSl: {
      label: 'Trailing SL',
      zh: '移动止损。随着行情向有利方向发展而逐步移动 SL，用来锁定部分利润或降低风险。',
    },
    rMultiple: {
      label: 'R / R-multiple',
      zh: '用初始风险距离衡量盈亏。例如 +1R 表示赚到一倍初始风险，-1R 表示亏掉一倍初始风险。',
    },
    equity: {
      label: 'Equity',
      zh: '账户净值，包含已平仓余额和当前持仓的浮动盈亏。',
    },
    balance: {
      label: 'Balance',
      zh: '账户余额，只反映已平仓后的资金，不包含当前持仓浮动盈亏。',
    },
    drawdown: {
      label: 'Drawdown',
      zh: '从资金高点回落的幅度，用来衡量账户承受的回撤风险。',
    },
    ruinThreshold: {
      label: 'Ruin Threshold',
      zh: 'Batch shared portfolio 的破产阈值。账户 equity 跌到该值时停止继续模拟。',
    },
    timeframe: {
      label: 'Timeframe',
      zh: 'K 线周期，例如 1m、5m、15m、1h。不同角色的 timeframe 会影响信号和过滤条件。',
    },
    setupTf: {
      label: 'Setup TF',
      zh: '用于识别大结构或 setup 条件的周期。',
    },
    entryTf: {
      label: 'Entry TF',
      zh: '用于寻找入场触发点的周期。',
    },
    higherTf: {
      label: 'Higher TF',
      zh: '用于判断更高一级趋势或过滤环境的周期。',
    },
  });

  const TRANSLATIONS = Object.freeze({
    'Dashboard': '仪表盘',
    'Positions': '持仓',
    'Trades': '交易',
    'Paper Trading': 'Paper 交易',
    'Strategies': '策略',
    'SymbolCustom Manager': 'SymbolCustom 管理',
    'Backtest': '回测',
    'Optimizer': '优化器',
    'Diagnostics': '诊断',
    'Settings': '设置',
    'Logout': '退出登录',
    'Disconnected': '未连接',
    'Connected': '已连接',
    'Connecting...': '连接中...',
    'Balance': 'Balance 余额',
    'Equity': 'Equity 净值',
    'Open Positions': '当前持仓',
    'Today P/L': '今日 P/L',
    'Live Trading Status': 'Live 交易状态',
    'Paper Trading Status': 'Paper 交易状态',
    'Start Live Trading': '启动 Live 交易',
    'Stop Trading': '停止交易',
    'Start Paper Trading': '启动 Paper 交易',
    'Stop Paper Trading': '停止 Paper 交易',
    'MT5 Connection': 'MT5 连接',
    'Account Mode': '账户模式',
    'Live Runtime Enabled': 'Live Runtime 已启用',
    'Live Trading Allowed': '允许 Live 交易',
    'Live MT5 Config': 'Live MT5 配置',
    'Live Account': 'Live 账户',
    'Live Validation': 'Live 校验',
    'Risk Profile': '风险配置',
    'Live Trading Loop': 'Live 交易循环',
    'Live Position Monitor': 'Live 持仓监控',
    'Live Active Assignments': 'Live 启用组合',
    'Live Active Symbols': 'Live 启用 Symbol',
    'Daily Loss': '日内亏损',
    'Max Drawdown': 'Max Drawdown 最大回撤',
    'WS Clients': 'WS 客户端',
    'Status': '状态',
    'Paper Account': 'Paper 账户',
    'Paper MT5 Path': 'Paper MT5 路径',
    'Paper Validation': 'Paper 校验',
    'Runtime': 'Runtime',
    'Open Paper Positions': 'Paper 当前持仓',
    'Today Paper Trades': 'Paper 今日交易',
    'All-Time Trades': '累计交易',
    'All-Time Win Rate': '累计胜率',
    'All-Time Profit': '累计利润',
    'Daily Report Scheduler': '日报调度器',
    'Open Paper Trading Workspace': '打开 Paper 工作台',
    'Symbol Playbook Analytics': 'Symbol Playbook 分析',
    'Since': '起始日期',
    'Scope': '范围',
    'Refresh': '刷新',
    'Overview CSV': 'Overview CSV',
    'Setup CSV': 'Setup CSV',
    'BE CSV': 'BE CSV',
    'Recommendations CSV': 'Recommendations CSV',
    'Loading analytics...': '正在加载分析...',
    'Overview': '概览',
    'Setup Performance': 'Setup 表现',
    'BE Analysis': 'BE 分析',
    'Recommendations': '建议',
    'Recent Signals': '最近信号',
    'No signals yet': '暂无信号',
    'No open positions': '暂无持仓',
    'Total Trades': '总交易数',
    'Win Rate': '胜率',
    'Total Profit': '总利润',
    'Avg Profit': '平均利润',
    'Trade Filters': '交易筛选',
    'Reset': '重置',
    'Apply': '应用',
    'Source / Scope': '来源 / 范围',
    'Symbol': 'Symbol',
    'Strategy': 'Strategy',
    'All Strategies': '全部 Strategy',
    'Status': '状态',
    'All Statuses': '全部状态',
    'Closed': '已关闭',
    'Open': '打开',
    'Start Date': '开始日期',
    'End Date': '结束日期',
    'Unified Trade History': '统一交易历史',
    'Export CSV': '导出 CSV',
    'Sync With MT5': '同步 MT5',
    'Execution Audit': '执行审计',
    'No execution events yet': '暂无执行事件',
    'Paper Trading Control': 'Paper 交易控制',
    'Started At': '启动时间',
    'Paper Trading Report': 'Paper 交易报告',
    'Report Date (optional)': '报告日期（可选）',
    'Generate Paper Report': '生成 Paper 报告',
    'Clear Date': '清空日期',
    'Paper Trades': 'Paper 交易数',
    'Paper Win Rate': 'Paper 胜率',
    'Paper Profit': 'Paper 利润',
    'Paper Avg P/L': 'Paper 平均 P/L',
    'Paper Trade Log': 'Paper 交易日志',
    'Strategy Runtime': 'Strategy Runtime',
    'Paper Runtime Matrix': 'Paper Runtime 矩阵',
    'Save Paper Runtime': '保存 Paper Runtime',
    'Parameters Library': '参数库',
    'Enabled': '已启用',
    'Disabled': '已关闭',
    'News Blackout': '新闻避让',
    'Trading Strategies': '交易策略',
    'Loading strategies...': '正在加载策略...',
    'Symbols': 'Symbols',
    'SymbolCustoms': 'SymbolCustoms',
    'No SymbolCustoms': '暂无 SymbolCustom',
    'Report': '报告',
    'Refresh Report': '刷新报告',
    'Create': '创建',
    'Load Defaults': '加载默认',
    'Run Backtest': '运行回测',
    'Initial Balance': '初始资金',
    'Initial Balance (USD)': '初始资金 (USD)',
    'Historical Candles': '历史 K 线',
    'Use provider': '使用 provider',
    'Select a SymbolCustom': '请选择 SymbolCustom',
    'Optimizer Stub': '优化器 Stub',
    'Run Optimizer Stub': '运行优化器 Stub',
    'Safety Audit': '安全审计',
    'Run Safety Audit': '运行安全审计',
    'Safety audit not run': '尚未运行安全审计',
    'Editor': '编辑器',
    'Sync Parameters From Logic': '从 Logic 同步参数',
    'Save': '保存',
    'Duplicate': '复制',
    'Delete': '删除',
    'Description': '描述',
    'Hypothesis': '假设',
    'Direction Control Audit': 'Direction Control Audit 审计',
    'Backtest Mode': '回测模式',
    'Single': '单次',
    'Batch': 'Batch 批量',
    'Run Backtest': '运行回测',
    'Standard Strategy': '标准 Strategy',
    'All Strategies (compare)': '全部 Strategy（对比）',
    'Timeframe': 'Timeframe 周期',
    'Use Symbol Default': '使用 Symbol 默认',
    'Parameter Source': '参数来源',
    'Default': '默认',
    'Optimized': '优化参数',
    'Loading parameter source...': '正在加载参数来源...',
    'Strategy Parameters': '策略参数',
    'Result': '结果',
    'History View': '历史视图',
    'Viewing a saved backtest result.': '正在查看已保存的回测结果。',
    'Back to Current Run': '返回当前运行',
    'Run a backtest to see results': '运行回测后查看结果',
    'Backtest Chart': '回测图表',
    'Run a single backtest to load chart data': '运行单次回测后加载图表数据',
    'Selected Trade': '选中的交易',
    'Trade Events': '交易事件',
    'Copy AI Report': '复制 AI 报告',
    'Download MD': '下载 MD',
    'Download JSON': '下载 JSON',
    'Download CSV': '下载 CSV',
    'No trades yet': '暂无交易',
    'Equity Curve': 'Equity 曲线',
    'Backtest History': '回测历史',
    'No previous backtests': '暂无历史回测',
    'Run Batch Backtest': '运行 Batch 回测',
    'Ruin Threshold (USD)': 'Ruin Threshold (USD)',
    'Strategy Scope': 'Strategy Scope 策略范围',
    'Enabled + Assigned Only': '仅已启用 + 已分配',
    'All Strategies x All Symbols': '全部 Strategy x 全部 Symbol',
    'Paper-enabled SymbolCustoms': 'paperEnabled=true 的 SymbolCustom',
    'Run Model': 'Run Model 运行模型',
    'Independent Sleeve Aggregation': 'Independent Sleeve Aggregation',
    'Shared Portfolio Simulation': 'Shared Portfolio Simulation',
    'Timeframe Mode': 'Timeframe 模式',
    'Use Strategy Default': '使用 Strategy 默认',
    'Forced Timeframe': '强制 Timeframe',
    'Refresh History': '刷新历史',
    'Job Overview': '任务概览',
    'Portfolio Summary - Independent Sleeve Aggregation': '组合汇总 - Independent Sleeve Aggregation',
    'Result Filters': '结果筛选',
    'Trades >=': '交易数 >=',
    'All Results': '全部结果',
    'By Strategy': '按 Strategy',
    'By Symbol': '按 Symbol',
    'Tuning Report': '调参报告',
    'Copy Text': '复制文本',
    'Copy Markdown': '复制 Markdown',
    'Download TXT': '下载 TXT',
    'Batch History': 'Batch 历史',
    'No batch jobs yet': '暂无 Batch 任务',
    'Child Backtest Detail': '子回测详情',
    'Close': '关闭',
    'Waiting for child backtest detail': '等待子回测详情',
    'Decision Audit - Diagnostics': '决策审计 - 诊断',
    'Apply Filters': '应用筛选',
    'Clear': '清空',
    'No diagnostic events yet. Start live or paper trading to populate.': '暂无诊断事件。启动 live 或 paper 交易后会产生数据。',
    "Today's Stopped Strategies": '今日已停止 Strategy',
    'No strategies stopped today': '今天没有被停止的 Strategy',
    'No data': '暂无数据',
    'Loading runtime matrix...': '正在加载 Runtime 矩阵...',
    'Loading parameter library...': '正在加载参数库...',
    'No batch results yet': '暂无 Batch 结果',
    'No strategy summary yet': '暂无 Strategy 汇总',
    'No symbol summary yet': '暂无 Symbol 汇总',
    'No report yet': '暂无报告',
    'Active': '运行中',
    'Stopped': '已停止',
    'Running': '运行中',
    'Yes': '是',
    'No': '否',
    'Not configured': '未配置',
    'Completed': '已完成',
    'No Trades': '无交易',
    'Insufficient Data': '数据不足',
    'Error': '错误',
    'Metric': '指标',
    'Value': '值',
    'Triggered Trades': '触发交易数',
    'Trigger Rate': '触发率',
    'AUDIT ONLY': 'AUDIT ONLY 仅审计',
    'Direction Control Events': 'Direction Control 事件',
    'Time': '时间',
    'Action': '动作',
    'Score': '分数',
    'Reasons': '原因',
    'Would Have Action': 'Would Have Action',
    'Enable Direction Control Audit': '启用 Direction Control Audit',
    'Mode': '模式',
    'Schema Version': 'Schema Version',
    'Trigger Rules': '触发规则',
    'Min Bars After Entry': '开仓后最少 K 线数',
    'Cooldown Bars': '冷却 K 线数',
    'First Trigger Only': '只记录首次触发',
    'Trigger Mode': 'Trigger Mode',
    'Trigger Score': 'Trigger Score',
    'Required Categories': 'Required Categories',
    'Checks': '检查项',
    'Promotion Criteria': 'Promotion Criteria',
    'Enabled': '启用',
    'Category': 'Category',
    'Critical': 'Critical',
    'Threshold R': 'Threshold R',
    'Min Favourable R': 'Min Favourable R',
    'Current R Threshold': 'Current R Threshold',
    'Use Closed Bar Only': '只使用已收盘 K 线',
    'Allow Repaint Signal': '允许重绘信号',
    'Max Signal Age Bars': '最大信号年龄 K 线数',
    'Structure Break': 'Structure Break',
    'Adverse R': 'Adverse R',
    'Failed Follow Through': 'Failed Follow Through',
    'Opposing Signal': 'Opposing Signal',
    'EMA Invalidation': 'EMA Invalidation',
    'Higher Trend Flip': 'Higher Trend Flip',
    'Buffer ATR': 'Buffer ATR',
    'Entry Thesis Levels': 'Entry Thesis Levels',
    'Confirm By Close': '按收盘价确认',
    'Lookback Bars': '回看 K 线数',
    'Type': 'Type',
    'Fallback Type': 'Fallback Type',
    'EMA Period': 'EMA 周期',
    'Backtest Scope': '回测范围',
    'Selected SymbolCustom': '选定的 SymbolCustom',
    'All for Current Symbol (0)': '当前 Symbol 的全部（0）',
    'All Backtestable SymbolCustoms (0)': '全部可回测 SymbolCustom（0）',
    'All for Current Symbol': '当前 Symbol 的全部',
    'All Backtestable SymbolCustoms': '全部可回测 SymbolCustom',
    'Select a symbol to load SymbolCustom records.': '请选择 Symbol 以加载 SymbolCustom 记录。',
    'Loading SymbolCustom records for': '正在加载以下 Symbol 的 SymbolCustom 记录：',
    'No SymbolCustom selected': '未选择 SymbolCustom',
    'No backtest-ready SymbolCustom': '没有可运行回测的 SymbolCustom',
    'No backtestable SymbolCustom records match this scope.': '没有符合此范围的可回测 SymbolCustom 记录。',
    'Ready to queue': '已准备加入队列：',
    'eligible SymbolCustom backtest': '个符合条件的 SymbolCustom 回测',
    'eligible SymbolCustom backtests': '个符合条件的 SymbolCustom 回测',
    'Queue Backtest': '加入回测队列',
    'Queueing...': '正在加入队列...',
    'Backtest Queue': '回测队列',
    'No queued backtests': '暂无排队中的回测',
    'No queued or recent SymbolCustom backtests': '暂无排队中或最近完成的 SymbolCustom 回测',
    'Idle': '空闲',
    'Queued': '已排队',
    'Cancel': '取消',
    'Stop': '停止',
    'Stopping...': '正在停止...',
    'Cancel Waiting': '取消等待任务',
    'Cancelled': '已取消',
    'Edit in SymbolCustom Manager': '在 SymbolCustom 管理器中编辑',
    'Run Preset Comparison': '运行预设对比',
    'Validate Best Candidate': '验证最佳候选',
    'Runtime Parity Audits': '运行时一致性审计',
    'Read-only comparison of runtime signals against historical replay. This panel never sends or modifies orders.': '只读对比运行时信号与历史回放；此面板绝不会发送或修改订单。',
    'Open Backtest or click Refresh to load parity audits': '打开回测页面或点击刷新以加载一致性审计。',
    'Loading parity audits...': '正在加载一致性审计...',
    'No actionable runtime signals have been audited yet': '尚无已审计的可执行运行时信号',
    'Loading audit detail...': '正在加载审计详情...',
    'Direction': '方向',
    'Latency': '延迟',
    'Mismatch': '不一致项',
    'Audit': '审计',
    'Field': '字段',
    'Runtime': '运行时',
    'Replay': '回放',
    'Date': '日期',
    'Source': '来源',
    'Logic': '逻辑',
    'Strategy / Custom': '策略 / 自定义',
    'Trades': '交易数',
    'Return': '收益率',
    'Loading older backtests...': '正在加载更早的回测...',
    'Loading backtest history...': '正在加载回测历史...',
    'Retry': '重试',
    'Loaded': '已加载',
    'of': '共',
    'Group': '组',
    'Scroll down to load older records': '向下滚动以加载更早记录',
    'All records loaded': '已加载全部记录',
    'Candle Data Diagnostics': 'K 线数据诊断',
    'Data coverage': '数据覆盖情况',
    'Raw candle window loaded': '已加载原始 K 线窗口',
    'Current window:': '当前窗口：',
    'Candles': 'K 线数',
    'Actual coverage:': '实际覆盖：',
    'Missing after fetch:': '拉取后缺失：',
    'Fetched this run:': '本次拉取：',
    'Timing:': '耗时：',
    'Loading raw candle window...': '正在加载原始 K 线窗口...',
    'No candle exists inside that tiny window. Keeping the current chart and snapping back to the nearest loaded candles.': '该极小窗口内没有 K 线；将保留当前图表并回到最近已加载的 K 线。',
    'Loading complete raw candle history...': '正在加载完整原始 K 线历史...',
    'Raw candles loaded': '已加载原始 K 线',
    'Display': '显示',
    'Preset': '预设',
    'Simulation:': '模拟：',
    'Time:': '时间：',
    'Snapshot:': '快照：',
    'Research identity:': '研究身份：',
    'Cost Scenarios': '成本情景',
    'Performance Diagnostics': '性能诊断',
    'Fetch': '拉取',
    'Cache': '缓存',
    'Snapshot': '快照',
    'Simulation': '模拟',
    'Persist': '持久化',
    'Chart': '图表',
    'Report': '报告',
    'Total': '总计',
    'Workers': '工作线程',
    'Peak memory estimate': '峰值内存估算',
    'Preparing SymbolCustom request': '正在准备 SymbolCustom 请求',
    'Collecting symbol, date range, parameters, and cost model.': '正在收集 Symbol、日期范围、参数与成本模型。',
    'Resolving historical candles': '正在解析历史 K 线',
    'Loading entry/setup timeframe candles for the selected window.': '正在加载所选窗口的入场/设定周期 K 线。',
    'Building strategy context': '正在构建策略上下文',
    'Preparing candle histories and SymbolCustom runtime state.': '正在准备 K 线历史与 SymbolCustom 运行时状态。',
    'Simulating trades': '正在模拟交易',
    'Walking candles, signals, exits, risk rules, and equity curve.': '正在遍历 K 线、信号、退出、风控规则与 Equity 曲线。',
    'Finalizing result': '正在完成结果',
    'Calculating metrics, trade details, chart snapshot, and storage payload.': '正在计算指标、交易详情、图表快照与存储负载。',
    'Still running': '仍在运行',
    'Large M1/M5 SymbolCustom windows can take several minutes; waiting for the server response.': '较大的 M1/M5 SymbolCustom 窗口可能需要数分钟；正在等待服务器响应。',
    'Preparing backtest request': '正在准备回测请求',
    'Collecting symbol, strategy, timeframe, and parameters.': '正在收集 Symbol、策略、周期与参数。',
    'Loading candles': '正在加载 K 线',
    'Request sent; the server is resolving historical candles.': '请求已发送；服务器正在解析历史 K 线。',
    'Calculating indicators': '正在计算指标',
    'Building indicator state and strategy context.': '正在构建指标状态与策略上下文。',
    'Walking candles, entries, exits, and equity curve.': '正在遍历 K 线、入场、退出与 Equity 曲线。',
    'Calculating metrics and preparing the chart payload.': '正在计算指标并准备图表负载。',
    'The server is still working; the result will render as soon as it returns.': '服务器仍在处理；返回结果后将立即显示。',
    'Rejected research identity.': '已拒绝的研究身份。',
    'This entry is available for historical replay and an adjust-versus-archive decision only. It is not evidence of edge or Paper/Live readiness.': '此条目仅可用于历史回放以及调整或归档决策，不构成优势、Paper 或 Live 就绪的证据。',
    '[Rejected Research]': '[已拒绝研究]',
    '[Permanent Reject]': '[永久拒绝]',
  });

  const STATUS_TRANSLATIONS = Object.freeze({
    queued: '排队中',
    running: '运行中',
    cancelling: '正在停止',
    cancelled: '已取消',
    completed: '已完成',
    failed: '失败',
    pending: '待处理',
    valid: '有效',
    verified: '已验证',
    unverified: '未验证',
    legacy_partial: '旧版部分证据',
    invalid_data: '数据无效',
    calendar_unverified: '日历未验证',
    corrupt: '数据损坏',
    archive_deferred: '待归档',
    matched: '一致',
    mismatched: '不一致',
    error: '错误',
    missing_runtime_signal: '缺少运行时信号',
    provider_unavailable: '数据提供方不可用',
    sealed: '已封存',
    passed: '通过',
    holdout_passed: '留出集通过',
    holdout_failed: '留出集失败',
    validation_complete: '验证完成',
    no_eligible_candidate: '没有合格候选',
    identity_changed: '研究身份已变更',
    draft: '草稿',
    paper_testing: 'Paper 测试中',
    validated: '已验证',
    archived: '已归档',
    disabled: '已关闭',
    blocked: '已阻止',
    unregistered: '未注册',
    'placeholder-only': '仅占位',
    unavailable: '不可用',
    legacy: '旧版',
    no_trades: '无交易',
    insufficient_data: '数据不足',
    parameter_spike: '参数尖峰',
    stable: '稳定',
  });

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const reverseTranslations = Object.freeze(Object.entries(TRANSLATIONS).reduce((acc, [en, zh]) => {
    acc[zh] = en;
    return acc;
  }, {}));

  function normalizeLanguage(language) {
    return language === FALLBACK_LANGUAGE ? FALLBACK_LANGUAGE : DEFAULT_LANGUAGE;
  }

  function getStoredLanguage() {
    try {
      if (root && root.localStorage) {
        return normalizeLanguage(root.localStorage.getItem(STORAGE_KEY));
      }
    } catch (_) {
      // Ignore storage failures in private or restricted contexts.
    }
    return DEFAULT_LANGUAGE;
  }

  let activeLanguage = getStoredLanguage();
  let observer = null;
  let observerPaused = false;

  function setLanguage(language) {
    activeLanguage = normalizeLanguage(language);
    try {
      if (root && root.localStorage) {
        root.localStorage.setItem(STORAGE_KEY, activeLanguage);
      }
    } catch (_) {
      // Storage is optional.
    }
    const doc = root && root.document;
    if (doc && doc.documentElement) {
      doc.documentElement.lang = activeLanguage;
    }
    return activeLanguage;
  }

  function translateText(value, language = activeLanguage) {
    const text = String(value == null ? '' : value);
    if (language === FALLBACK_LANGUAGE) {
      return reverseTranslations[text] || text;
    }
    return TRANSLATIONS[text] || text;
  }

  function translateStatus(value, language = activeLanguage, options = {}) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return raw;
    if (normalizeLanguage(language) === FALLBACK_LANGUAGE) return raw;
    const translated = STATUS_TRANSLATIONS[raw.toLowerCase()];
    if (!translated) return raw;
    return options.includeCode === false ? translated : translated + '（' + raw + '）';
  }

  function preserveWhitespaceTranslate(text, language = activeLanguage) {
    const source = String(text == null ? '' : text);
    const leading = source.match(/^\s*/)[0];
    const trailing = source.match(/\s*$/)[0];
    const trimmed = source.trim();
    if (!trimmed) return source;
    const translated = translateText(trimmed, language);
    return translated === trimmed ? source : leading + translated + trailing;
  }

  function getTechnicalTerm(key) {
    return TECHNICAL_TERMS[key] || null;
  }

  function getTechnicalTooltip(key, language = activeLanguage) {
    const term = getTechnicalTerm(key);
    if (!term) return '';
    if (language === FALLBACK_LANGUAGE) return term.en || term.zh || '';
    return term.zh || term.en || '';
  }

  function technicalTerm(key, label) {
    const term = getTechnicalTerm(key);
    const display = label || (term && term.label) || key;
    const tooltip = getTechnicalTooltip(key);
    if (!term || !tooltip) return escapeHtml(display);
    return '<span class="qm-term" data-tech-term="' + escapeHtml(key) + '">'
      + '<span class="qm-term-label">' + escapeHtml(display) + '</span>'
      + '<span class="qm-help" tabindex="0" aria-label="' + escapeHtml(tooltip) + '" data-tooltip="' + escapeHtml(tooltip) + '">?</span>'
      + '</span>';
  }

  function shouldSkipNode(node) {
    if (!node) return true;
    const element = node.nodeType === 1 ? node : node.parentElement;
    if (!element) return true;
    return Boolean(element.closest('script,style,textarea,pre,code,[data-i18n-skip]'));
  }

  function translateAttributes(element, language) {
    ['title', 'aria-label', 'placeholder'].forEach((attr) => {
      if (!element.hasAttribute || !element.hasAttribute(attr)) return;
      const current = element.getAttribute(attr);
      const translated = translateText(current, language);
      if (translated !== current) element.setAttribute(attr, translated);
    });
  }

  function applyStaticTranslations(targetRoot, options = {}) {
    const doc = root && root.document;
    const target = targetRoot || (doc && doc.body);
    if (!target) return;
    const language = normalizeLanguage(options.language || activeLanguage);
    observerPaused = true;

    if (target.nodeType === 3 && !shouldSkipNode(target)) {
      const translated = preserveWhitespaceTranslate(target.nodeValue, language);
      if (translated !== target.nodeValue) target.nodeValue = translated;
    } else if (target.nodeType === 1) {
      translateAttributes(target, language);
      const walker = (target.ownerDocument || doc).createTreeWalker(target, 4, {
        acceptNode(node) {
          return shouldSkipNode(node) ? 2 : 1;
        },
      });
      const textNodes = [];
      while (walker.nextNode()) textNodes.push(walker.currentNode);
      textNodes.forEach((node) => {
        const translated = preserveWhitespaceTranslate(node.nodeValue, language);
        if (translated !== node.nodeValue) node.nodeValue = translated;
      });
      target.querySelectorAll && target.querySelectorAll('[title],[aria-label],[placeholder]').forEach((element) => {
        if (!shouldSkipNode(element)) translateAttributes(element, language);
      });
    }

    decorateTechnicalTermTooltips(target, { language });
    observerPaused = false;
  }

  function createHelpElement(doc, key, language) {
    const tooltip = getTechnicalTooltip(key, language);
    if (!tooltip) return null;
    const help = doc.createElement('span');
    help.className = 'qm-help';
    help.tabIndex = 0;
    help.textContent = '?';
    help.setAttribute('aria-label', tooltip);
    help.setAttribute('data-tooltip', tooltip);
    return help;
  }

  function decorateTechnicalTermTooltips(targetRoot, options = {}) {
    const doc = root && root.document;
    const target = targetRoot || (doc && doc.body);
    if (!target || !target.querySelectorAll) return;
    const language = normalizeLanguage(options.language || activeLanguage);
    target.querySelectorAll('[data-tech-term]').forEach((element) => {
      if (element.getAttribute('data-tech-term-decorated') === 'true') {
        const existing = Array.from(element.children || []).find((child) => child.classList && child.classList.contains('qm-help'));
        const key = element.getAttribute('data-tech-term');
        const tooltip = getTechnicalTooltip(key, language);
        if (existing && tooltip) {
          existing.setAttribute('aria-label', tooltip);
          existing.setAttribute('data-tooltip', tooltip);
        }
        return;
      }
      const key = element.getAttribute('data-tech-term');
      const help = createHelpElement(element.ownerDocument || doc, key, language);
      if (!help) return;
      element.appendChild(help);
      element.setAttribute('data-tech-term-decorated', 'true');
    });
  }

  function init(options = {}) {
    const doc = root && root.document;
    if (!doc) return;
    const language = setLanguage(options.language || getStoredLanguage());
    const selectId = options.languageSelectId || 'qmLanguageSelect';
    const select = doc.getElementById(selectId);
    if (select) {
      select.value = language;
      select.addEventListener('change', () => {
        setLanguage(select.value);
        applyStaticTranslations(doc.body);
      });
    }
    applyStaticTranslations(doc.body);

    const ObserverCtor = root && root.MutationObserver;
    if (!ObserverCtor) return;
    if (observer) observer.disconnect();
    observer = new ObserverCtor((mutations) => {
      if (observerPaused) return;
      mutations.forEach((mutation) => {
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType === 1 || node.nodeType === 3) applyStaticTranslations(node);
        });
        if (mutation.type === 'characterData') applyStaticTranslations(mutation.target);
      });
    });
    observer.observe(doc.body, { childList: true, subtree: true, characterData: true });
  }

  return {
    DEFAULT_LANGUAGE,
    FALLBACK_LANGUAGE,
    STORAGE_KEY,
    TECHNICAL_TERMS,
    TRANSLATIONS,
    STATUS_TRANSLATIONS,
    escapeHtml,
    normalizeLanguage,
    translateText,
    translateStatus,
    getTechnicalTerm,
    getTechnicalTooltip,
    technicalTerm,
    applyStaticTranslations,
    decorateTechnicalTermTooltips,
    setLanguage,
    init,
  };
}));
