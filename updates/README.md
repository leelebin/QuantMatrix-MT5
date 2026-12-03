# 更新记录（updates）

这里放的是一次性的"更新类" bat：每个只为某次修改运行一次，平时不用。
平时启动仍然用项目根目录的 `start-fast.bat` / `start.bat`。

规则：每天一个日期文件夹（如 `2026-11-30\`），新的更新放进当天的文件夹，并在下面加一行。
这些 bat 已经改好路径，放在这里双击也能正常运行（会自动回到项目根目录）。
运行任何一个之前，先关掉正在运行 QuantMatrix 的窗口。

---

## 2026-11-30

| 顺序 | 文件 | 做了什么 | 状态 |
|---|---|---|---|
| 1 | `finish-live-cleanup.bat` | 实盘下单修复的收尾：归档旧 Pepperstone GBPUSD 持仓 (#315047794)；归档旧的风控状态行；在 `.env` 加入 `TRADING_OPERATOR_USER_IDS`、`RISK_ACCOUNTING_ENTRY_MODE=local_ledger`、`MT5_BROKER_TIMEZONE=Europe/Athens`（备份 `backups\.env.bak-20261130-cleanup`） | 已运行 |
| 2 | `apply-run-mode-and-logs.bat` | SymbolCustom 开关简化为 off / paper / live 一个运行模式（当时 US30 剥头皮=live，XAUUSD EMA50=paper，其余 off）；旧日志移到 `logs\archive`（不删除） | 已运行 |
| 3 | `_cleanup-20261130\apply-cleanup.bat` | 删除旧的经典策略栈：旧策略、旧纸面扫描、旧回测引擎、优化器（92 个文件），Strategies / Optimizer 页面移除；Momentum GBPUSD 实盘开关关掉。所有改动的文件备份在 `_cleanup-20261130\backup` | 已运行 |
|   | `_cleanup-20261130\restore-cleanup.bat` | 撤销第 3 步，从 backup 还原 | 仅需要时用 |
| 4 | `us30-to-paper-and-instruments-fix.bat` | US30_PROBABILITY_RANGE_SCALPER_V1 从 live 改为 paper，spreadPointSize 0.01 → 0.1（Elev8 点值）；重启以加载修正后的 `src\config\instruments.js`（备份 `data\trading\symbol_customs.db.bak-*-us30-to-paper`） | 已运行 |
| 5 | `_archive-strategies-20261130\apply-archive.bat` | 归档 37 个复核没通过的 SymbolCustom 配置（移到 `symbol_customs.archived-20261130.db`），其代码/研究脚本/测试移到 `archive\strategies-20261130`。保留：US30 剥头皮、XAGUSD vol target、XAUUSD M15 squeeze、NAS100 ORM V4。备份在 `_archive-strategies-20261130\backup` | 已运行 |
|   | `_archive-strategies-20261130\restore-archive.bat` | 撤销第 5 步，把 37 个配置和文件放回去 | 仅需要时用 |
| 6 | `apply-telegram-upgrade.bat` | 在 `.env` 打开 Telegram 机器人命令（/status /positions /today /stop，只有你自己的 chat 能用），然后重启。代码部分已经放好（备份 `backups\.env.bak-20261130T110558-telegram`） | 已运行 |
| 7 | `fix-memory-decision-audit.bat` | 修内存暴涨（启动 250MB → 几分钟后 1.6GB，几小时后 4.5GB）：原因是 `data\history\decision_audit.db` 有约 1GB（5 月以来 107 万条旧扫描记录），程序启动后几分钟就把整个文件读进内存。这一步只保留最近 7 天，旧文件移到 `data\history\archive\`（不删除），然后重新启动。新代码以后自动只保留 7 天，并每 30 分钟在 `logs\system.log` 写一行 `[memory]`。改动的代码备份在 `backups\*.bak-20261130-memfix` | 未运行 |
| — | （无 bat，不用重启） | 首页新增「策略状态一览」面板（在 KPI 下方、开单检查上方）：每个启用的策略作用在实盘还是模拟账户、是否真的在运行、品种周期、最近扫描、最近信号、持仓、24 小时内拒单原因；关闭的策略和不属于任何启用策略的持仓也会列出。只改了 `public\index.html`，只读，不动交易逻辑。浏览器刷新即可看到。备份 `backups\index.html.bak-20261130-strategy-board` | 已生效 |
| — | （无 bat，不用重启） | Paper 交易页改版：顶部一句话状态（是否在跑、账户、扫描器）+ 5 个指标（模拟净值/MT5 浮动、持仓分类、启用策略已平仓盈亏、今日已平仓、24h 拒单）+「需要注意」清单（遗留持仓、待对账单、拒单原因按次数排、旧账户历史说明）；新增按策略的表格（最近扫描、持仓、本账户战绩、24h 拒单）；持仓表标出「策略未启用 / 待对账」和 R 倍数；交易记录可切换「当前账户 / 启用策略 / 全部历史」并显示胜率、PF、平均持仓。控制/重置/日报收到页面底部折叠区。只改了 `public\index.html`，只读，不动交易逻辑。备份 `backups\index.html.bak-20261130-paper-desk` | 已生效 |

说明：
- 第 6 步：再运行一次也没关系，它会提示设置已存在、不改 .env，然后重启。
- "状态"是根据电脑上的备份文件判断的。
- 2026-11-30 整理时：这些 bat 从根目录移到这里，只改了文件里的路径（让它们找到项目根目录），功能没变。
- 第 7 步：重启后要在首页重新按一次 Start Paper Trading。以后想保留更多天数，可在 `.env` 加 `DECISION_AUDIT_RETENTION_DAYS=14`。

## 2026-12-01

| 顺序 | 文件 | 做了什么 | 状态 |
|---|---|---|---|
| 1 | `add-experiment-drafts.bat` | 第 3 轮研究里 4 个"接近及格"的策略写成 13 个草稿，全部是 off（不交易）：RSI2 双向日线（US30/NAS100/SPX500/XAU/XAG）、NAS100 开盘 15 分钟顺势、周一跳空回补（US30/NAS100/SPX500）、日线收缩突破（US30/NAS100/SPX500/XAU）。已有配置不动。代码改动备份在 `backups\research-drafts-20261201`，数据库备份 `data\trading\symbol_customs.db.bak-*-experiment-drafts` | 未运行 |

说明：
- 这些都是没通过跨品种标准的实验品，用来在回测页调参数。想上模拟盘，先在回测页确认 2023-06..2026-05 的结果，再把运行模式改成 paper。

## 2026-12-03

| 顺序 | 文件 | 做了什么 | 状态 |
|---|---|---|---|
| 1 | `fix-paper-close-reconciliation.bat` | 修日志刷屏「Close reconciliation pending: BROKER_ENTRY_VOLUME_ANCHOR_UNAVAILABLE」（每 15 分钟约 180 次）。原因：12-02 模拟盘 3 笔 US30 SELL 的止损/止盈价没按品种小数位取整（如 51357.30032579708），券商存成 51357.3，系统认为"保护价不一致"，开仓 1 秒后就自动平掉（亏 0.33 / 0.33 / 0.43 美元）；本地却仍记为持仓，而且平仓记账要求的"入场手数凭证"名字对不上，所以每次同步都失败。修改：① 开单前把止损止盈按券商价格精度取整（模拟盘和实盘都改了，否则实盘每笔单也会被立刻平掉）；② 模拟盘自己的入场成交记录可以作为平仓记账凭证，这 3 笔重启后会自动记为已平仓；③ 11-30 卡在"待对账"的 XAGUSD 单（订单 123107176）也是同一原因，重启后会自动重新核对；④ 同一笔单对不上账时，状态显示为"待对账"，日志每小时最多 1 行并写明是哪一笔。bat 先跑相关测试，再重新启动。代码备份 `backups\paper-close-recon-20261203\` | 已运行（12-03 19:36 由 Claude 用下面的自动版远程执行，测试 58 个全部通过并已重启）|
| — | `run-fix-unattended.bat` | 第 1 步的无人值守版：自动停掉占用 5000 端口的旧程序、跑测试、重启，不需要按键；记录写到 `logs\fix-20261203-run.log` | 已运行 |
| — | `restore-paper-close-fix.bat` | 撤销第 1 步的代码修改（把 7 个文件放回原样） | 仅需要时用 |
| 2 | `apply-backtest-speed-and-chart.bat` | 回测提速 + 回测 K 线图换新。① US30 区间剥头皮策略回测约快 6 倍（1 年 5 分钟线单遍 24.5 秒 → 3.9 秒，三种成本场景合计约 80 秒 → 约 15 秒）：策略原来每根 K 线都重新解析同一套参数并整份深拷贝，现在每套参数只解析一次；逐笔交易和权益曲线与改动前完全一致（哈希比对）。② 回测图表从 Plotly（SVG，最多 1800 根，拖动后整图重画）换成 TradingView Lightweight Charts 5.2.1（canvas），一次画全部原始 K 线（1 年约 7 万根），拖动缩放在本地完成；进出场标记画在成交价上，点标记可选中交易；没有 K 线的时段（周末、休市）自动收起。bat 先跑相关测试再重启。代码备份 `backups\backtest-speed-20261203\` | 待运行 |
| — | `restore-backtest-speed-and-chart.bat` | 撤销第 2 步（放回 `public\index.html` 和 US30 策略文件） | 仅需要时用 |

说明：
- 第 1 步重启后要在首页重新按一次 Start Paper Trading，平仓同步才会运行。
- 改动的文件：`src\utils\brokerSettlementContract.js`、`src\services\paperTradingService.js`、`tradeExecutor.js`、`mt5Service.js`、`riskAccountingJournal.js`、`positionCloseCoordinator.js`、`mt5_bridge.py`；新增测试 `tests\paper-close-entry-anchor-20261203.test.js`。
- 第 2 步改动的文件：`src\symbolCustom\logics\Us30ProbabilityRangeScalperV1.js`、`public\index.html`；新增 `public\js\backtestLwChart.js`、`public\vendor\lightweight-charts-5.2.1.standalone.production.js`、测试 `tests\backtest-lw-chart.test.js`、`tests\us30-probability-range-scalper-parameter-cache.test.js`。重启后浏览器按一次 Ctrl+F5。
