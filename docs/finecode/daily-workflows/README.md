# FineCode 日常工作流库（Daily Workflows）

本目录用于集中沉淀日常研发工作流的定义、可视化流程图（SVG + Mermaid）、步骤拆解、人工卡点（HITL）以及与 FineCode 模块能力的映射关系。

- **当前定位**：临时内置于 FineCode 仓库中，与上游 T3 Code 的 `docs/{internals,operations,user}` 完全隔离，便于版本管理、审阅和 Agent 直接读取。
- **目录规范**：每条工作流一个独立子目录（`NN-<slug>/`），统一只放 `workflow.md` 与 `flowchart.svg` 两个文件，便于后续「日常工作流模块」直接加载与内联高亮，也方便日后整目录迁移至 `~/.finecode/daily-workflows/` 或独立 Git 仓库。

## 工作流清单

| 编号 | ID                            | 名称                         | 状态          | 触发方式                                            | 流程图                                                          | 文档                                                        |
| ---- | ----------------------------- | ---------------------------- | ------------- | --------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------- |
| 01   | `jira-bug-automation`         | Jira Bug 任务自动化处理      | `implemented` | Jira 轮询 / 手动启动 / 测试打回（Reopened）         | [flowchart.svg](./01-jira-bug-automation/flowchart.svg)         | [workflow.md](./01-jira-bug-automation/workflow.md)         |
| 02   | `feature-refactor-automation` | 新功能 / 重构研发自动化处理  | `implemented` | 构思确认建单 / 监听指派任务 / 工作日 17:30 静默工时 | [flowchart.svg](./02-feature-refactor-automation/flowchart.svg) | [workflow.md](./02-feature-refactor-automation/workflow.md) |
| 03   | `business-trip-record`        | 出差记录沉淀与工时复盘自动化 | `draft`       | 出差前通知登记 / 出差后总结归档 / 季度年度复盘统计  | [flowchart.svg](./03-business-trip-record/flowchart.svg)        | [workflow.md](./03-business-trip-record/workflow.md)        |

## 状态约定

- `draft`：已记录文字需求并整理出初版流程图，待确认细节。
- `designed`：流程与模块抽象已确认，待在 FineCode 中开发实现。
- `implemented`：已在 FineCode 中落地可用。
- `self-iterating`：已接入自动度量、复盘与自迭代闭环。

## 单条工作流目录结构

```text
NN-<slug>/
├── workflow.md    # YAML Frontmatter + 流程说明 + 嵌入流程图 + 步骤拆解 + 卡点与模块映射
└── flowchart.svg  # 唯一可视化流程图（纯文本矢量，支持 Markdown 预览及未来 UI 内联节点高亮）
```
