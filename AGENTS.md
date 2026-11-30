# QuantMatrix Codex Rules

本文件适用于正式 QuantMatrix 项目：

```text
C:\Users\lebin\OneDrive\桌面\claudetrader4\QuantMatrix-MT5-main
```

`D:\trade\QuantMatrix-MT5-mainV1` 是旧快照，不得作为当前实现事实或修改目标。`.claude/worktrees`、`.git/worktrees` 也不是正式项目根目录。

## 每次任务开始

涉及 QuantMatrix、自动化交易、策略、风险、回测、MT5、执行、SymbolCustom、数据或运行维护时，开始工作前必须：

1. 确认当前 workspace 位于上述 C 盘正式项目内；如果打开了其他 QuantMatrix 副本，立即停止并报告实际路径。
2. 读取知识库的 `AGENTS.md`、`00_HOME.md`、`wiki/status.md` 和 `wiki/architecture/developer-task-router.md`。
3. 从任务提取 3 到 8 个领域关键词，运行知识库检索。
4. 打开最相关的 3 到 8 个 Wiki 页面，然后读取当前源码和测试。
5. 在工作更新或最终回答中列出实际参考过的 Wiki 相对路径。

知识库：

```text
E:\ssd for codex\QuantMatrix_MT5_LLM_Wiki
```

首选检索命令：

```powershell
& "C:\Users\lebin\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" "E:\ssd for codex\QuantMatrix_MT5_LLM_Wiki\tools\search_wiki.py" "<领域关键词>" --limit 8
```

如果该 Python 路径不可用，可使用环境中的 `python` 或 `py -3` 执行同一脚本。

## 事实优先级

1. 当前 C 盘源码、测试和运行配置。
2. 可复现的测试、回测、模拟盘和日志证据。
3. Wiki 中标为 `active` 且来源仍有效的页面。
4. 外部资料摘要。
5. README、旧 D 盘副本和聊天记忆。

Wiki 与源码冲突时，以当前源码为事实并更新 Wiki。知识库状态为 `NOT READY` 时，页面只用于导航，不得把旧结论当成当前实现。

## 修改纪律

- 保留用户现有未提交改动；不得重置、覆盖或清理不属于当前任务的文件。
- 不读取或写入 `.env` 密钥，不把账户、Token 或密码写入 Wiki。
- `data`、`logs`、`coverage`、`node_modules`、`.claude` 和 Git 内部目录不进入知识库。
- 未经用户明确批准，不进行真实下单、平仓、改单或账户权限操作。
- 不只依赖 README；修改前检查当前调用方、配置、模型和测试。
- 策略改动同时检查参数、assignment、playbook、cadence、backtest、paper、live 和退出管理。
- 风险或执行改动同时检查 live、paper、manual/debug、recovery、position monitor、ledger 和 Python bridge。

## 知识回写与完成定义

策略规则、调度、风险闸门、执行合同、bridge、数据语义、回测假设、SymbolCustom、故障处理或运行流程发生变化时，必须更新对应 Wiki 和 `wiki/log.md`。

确认知识页已经与源码同步后运行：

```powershell
& "C:\Users\lebin\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" "E:\ssd for codex\QuantMatrix_MT5_LLM_Wiki\tools\doctor.py" --refresh
```

只有相关项目测试通过且 doctor 输出 `Status: READY`，才算任务与知识库同步完成。不要在 Wiki 尚未复核时提前接受新的源码快照。
