---
id: business-trip-record
name: 出差记录沉淀与工时复盘自动化
status: draft
version: 1
category: trip-support
kmsBaseUrl: https://kms.example.com
jiraAccount: jira-work
jiraBaseUrl: https://work.example.com
worklogTagPrefix: "[出差]"
worklogTargetDailyHours: 8
triggers:
  - pre-trip-notice
  - post-trip-summary
  - periodic-review-analytics
diagram: ./flowchart.svg
modules:
  - apps/server/src/finecode/FineKmsClient.ts
  - apps/server/src/finecode/FineKmsService.ts
  - apps/server/src/finecode/FineJiraClient.ts
  - apps/server/src/finecode/FineJiraService.ts
  - apps/server/src/finecode/fineJiraWorklogPlanner.ts
  - packages/contracts/src/finecode.ts
mcpTools:
  - fine_kms_get_page
  - fine_kms_create_page
  - fine_jira_list_tasks
  - fine_jira_create_issue
  - fine_jira_list_worklogs
  - fine_jira_add_worklog
  - fine_jira_run_daily_worklog
---

# 03 · 出差记录沉淀与工时复盘自动化流程

面向日常客户出差与现场支持场景，打通**出差前登记 → 出差中工时保护 → 出差后 KMS 建页沉淀 → Jira 工时精准归因 → 季度 / 年度工时构成复盘**的完整闭环。

所有工作流（01 Bug 修复、02 新功能/重构、03 客户出差支持及后续工作流）均遵循统一的 Jira Worklog 分类标签与任务归因规则，确保事后进行季度、年度复盘时，可以一键还原工时构成与核心产出。

## 配套流程图

![出差记录与工时复盘流程图](./flowchart.svg)

---

## 一、核心配置绑定（在 FineCode 本地配置，不硬编码进仓库）

在 FineCode 中以**用户级配置**完成一次绑定：

- **KMS 出差记录父页面（`tripParentPageId`）**：当年出差记录汇总父页面（每次出差在其下新建一条独立子页面）。
- **KMS 参考总结模板页（`tripReferencePageId`）**：历史出差记录总结参考页（如 2025 年出差总结，用于对齐章节结构、标题规范与信息维度）。
- **出差 Jira 账号与落单策略**：
  - 默认站点：`jira-work`（研发工作 Jira）。
  - **已选定策略（长期汇总任务）**：在 FineCode 本地配置中绑定一个固定的个人长期任务（如 `[指标拆解] 个人任务记录`），每次出差按最终确认的工作日将工时统一记录到该任务下，并在 Worklog 备注中带 `[出差] <客户名称>：<出差目的/摘要>（KMS: <页面链接>）`，便于全年汇总出差总工时且不产生碎片工单。

---

## 二、标准流程说明

### 1. 出差前登记（Pre-trip）

1. **接收出差信息**：其他人提前通知出差安排后，你将以下信息告知 FineCode：
   - **客户名称**
   - **出差目的**（如需求调研、大客户现场保障、交付攻坚、技术交流等）
   - **预计出差日期 / 天数**（若行程尚不确定，标记为「待最终确认」）
2. **创建出差草稿档案与匹配 Jira 任务**：
   - 在 FineCode 中登记本次出差档案（状态 `planned` / `in_progress`），记录客户名称、目的与预计日期；
   - 根据配置的落单策略，关联已有「出差汇总 Jira 任务」或预先创建/选定本次出差任务。
3. **开启出差期间工时保护**：
   - 出差跨越工作日时，与 02 号工作流的 **17:30 自动工时引擎**联动：识别当前处于「出差中」状态，避免系统误把当日 8 小时全部归入研发杂项兜底单（可先记入出差待校准，或等回程确认最终天数后统一补录校准）。

### 2. 出差后沉淀 KMS 子页面（Post-trip）

4. **确认最终行程与产出**：出差结束后，你告知 FineCode：
   - **最终确认的起止日期与实际出差天数**（以本次最终确认的为准）
   - **本次出差大概做了什么**（现场支持事项、客户核心诉求、交付成果、风险与后续待办）
5. **对齐历史模板生成草稿（HITL 确认）**：
   - 自动读取 KMS 参考页（如 2025 年出差总结）的结构风格与当年父页面下已有子页面的标题格式；
   - 生成结构化的本次出差记录草稿（包含：基本信息、出差目的、日程/工作内容、核心成果与结论、遗留问题与后续跟进、关联 Jira 任务号），供你快速确认或微调。
6. **在 KMS 父页面下自动创建子页面**：
   - 确认后调用 KMS REST API（`POST /rest/api/content`）在当年出差父页面下创建新子页面；
   - 回读校验页面已生效，获取该子页面的永久访问链接。

### 3. Jira 工时精准校准与统一复盘闭环

7. **按最终确认日期逐日补录/校准 Jira 工时**：
   - 遍历本次出差覆盖的实际工作日，逐日查询 `work.example.com` 当天已登记工时 `loggedToday`（去重保护，避免重复记或叠加超额）；
   - 按 `remaining = max(0, 8h - loggedToday)` 写入对应的出差 Jira 任务；
   - Worklog 备注统一格式：`[出差] <客户名称>：<核心工作摘要>（KMS: <页面链接>）`，并按需在 Jira 任务评论区挂载本次出差摘要与 KMS 链接。
   - 若遇到 KMS PAT 或 Jira Cookie 过期导致写入失败，自动保留草稿与待补录清单，认证续期后支持一键重试。
8. **归档并汇入季度 / 年度工时构成复盘**：
   - 本次出差档案标记为 `completed`；
   - 季度、年度复盘时，结合 Jira 全量 Worklog（按统一标签 `[开发/新功能]`、`[开发/重构]`、`[开发/缺陷]`、`[评估/调研]`、`[出差]` 等）与 KMS 出差子页面列表，自动输出**工时构成占比分析、客户支持投入统计与复盘素材**。

---

## 三、Mermaid 逻辑图（供 Agent / 文本检索用）

```mermaid
flowchart TD
    T0["出差前：告知客户名称、出差目的、预计天数（可待定）"] --> S1["1. register_trip：登记出差档案（planned / in_progress）"]
    S1 --> D1{"2. match_jira：出差 Jira 任务已绑定？"}
    D1 -- "否" --> S2["查找/新建出差 Jira 任务（汇总单或单次子任务）"]
    S2 --> S3
    D1 -- "是" --> S3["3. worklog_guard：开启出差期 17:30 自动工时保护"]
    S3 --> H1["HITL 等待：出差结束并回传最终天数与工作内容"]
    H1 --> S4["4. finalize_trip：确认最终起止日期、实际天数与产出"]

    S4 --> S5["5. fetch_template：读取 KMS 2025 参考页与当年父页规范"]
    S5 --> S6["6. draft_record：按参考模板生成结构化出差记录草稿"]
    S6 --> D2{"7. confirm_draft：人工审核草稿确认？"}
    D2 -- "需修改" --> S6_EDIT["补充细节或微调章节"] --> S6

    D2 -- "确认发布" --> S7["8. create_kms_page：在 KMS 父页面下创建本次出差子页面并回读链接"]
    S7 --> S8["9. sync_worklog：按最终确认工作日逐日校准补录 Jira 工时（含 KMS 链接）"]
    S8 --> D3{"KMS 建页与工时写入成功？"}
    D3 -- "失败（PAT/Cookie 过期）" --> G1["HITL 暂停：保留草稿，续期后一键重试"] --> S7
    D3 -- "成功" --> DONE["10. archive：本次出差记录与工时归档完成"]

    subgraph REV["跨工作流统一工时构成与季度 / 年度复盘闭环"]
      R1["统一 Worklog 分类标签（新功能 / 重构 / 缺陷 / 调研 / 出差）"] --> R2["汇总 Jira Worklog 计算各维度工时占比"]
      R2 --> R3["关联 KMS 出差子页面汇总客户与现场产出"]
      R3 --> R4["生成季度 / 年度复盘分析报告"]
    end
```

---

## 四、步骤拆解与 FineCode 能力规划

| 序号 | Step ID            | 步骤名称                        | 执行方式             | 现有能力 / 待新增能力                                                                                                                 |
| ---- | ------------------ | ------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `register_trip`    | 出差前登记档案                  | AI Agent + 本地存储  | **待新增**：出差档案轻量存储（记录客户、目的、预计/实际日期、状态、关联 Jira Key 与 KMS Page ID）                                     |
| 2    | `match_jira`       | 绑定 / 创建出差 Jira 任务       | Jira API             | 复用 `fine_jira_list_tasks` / `fine_jira_create_issue`，新增用户级「出差默认 Jira 任务 / 父任务」配置                                 |
| 3    | `worklog_guard`    | 出差期间 17:30 工时保护         | 定时任务联动         | **待扩展**：在 `fineJiraWorklogPlanner.ts` 接入出差日历/状态判断，并补充 `[出差]` 标准工时分类标签                                    |
| 4    | `finalize_trip`    | 出差后确认最终天数与工作摘要    | HITL 对话确认        | 以用户最终回传的起止日期/天数为准，自动展开实际工作日清单（剔除法定节假日/周末或按实际加班调整）                                      |
| 5    | `fetch_template`   | 读取 KMS 参考模板与父页结构     | KMS CLI / REST API   | 可直接调用本地 KMS 技能脚本（`~/.agents/skills/kms/scripts/kms_cli.py`，优先 Storage XHTML 格式）；后续也可封装为 `fine_kms_get_page` |
| 6    | `draft_record`     | 生成结构化出差记录草稿          | AI Agent + HITL      | 对齐历史总结页模板（目标 + 基础信息表 + 每日 Info 宏块 + TODO）输出 Storage XHTML 草稿，供用户审阅确认                                |
| 7    | `create_kms_page`  | 在 KMS 父页面下新建本次出差页面 | KMS CLI / REST API   | 调用 `kms_cli.py page create --space <SPACE> --parent-id <PARENT_ID> --body-format storage --no-toc --yes`，并同步更新父页年度汇总表  |
| 8    | `sync_worklog`     | 按最终工作日补录/校准 Jira 工时 | Jira API（幂等追加） | 复用 `fine_jira_list_worklogs` / `fine_jira_add_worklog`（带 `started` 日期与 `skipIfLoggedToday`），备注附客户名与 KMS 链接          |
| 9    | `review_analytics` | 季度 / 年度工时构成复盘统计     | 跨工作流聚合（规划） | 后续统一汇总 01/02/03 及更多工作流的 Jira Worklog 与 KMS 记录，生成多维工时构成与产出复盘视图                                         |

---

## 五、沉淀给「日常工作流模块」的通用抽象

1. **不确定时长任务的两阶段模型（Planned → Finalized）**：出差、专项攻坚等任务在启动时往往天数未定，需先登记占位并做工时保护，待结束后以最终确认的日期清单统一校准补录。
2. **KMS 模板对齐与父页挂载原语**：支持「参考页（模仿格式） + 父页（挂载落点）」二元组，让 Agent 在写任何定期/事件型 KMS 文档时都能保持个人历史风格一致。
3. **全局统一工时标签体系（Cross-Workflow Worklog Taxonomy）**：所有工作流共享一套规范的 Worklog 分类前缀（如 `[开发/新功能]`、`[开发/重构]`、`[开发/缺陷]`、`[评估/调研]`、`[出差]`、`[开发/支持]`），把零散的日常工时沉淀为可直接做季度、年度复盘的数据资产。
