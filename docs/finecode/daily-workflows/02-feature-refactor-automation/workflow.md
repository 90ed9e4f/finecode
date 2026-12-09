---
id: feature-refactor-automation
name: 新功能 / 重构研发自动化处理
status: implemented
version: 2
category: feature
jiraAccount: jira-work
jiraBaseUrl: https://work.example.com
baseBranch: feature
deployTarget: bi.feature
docStorage: repo-dir-and-jira-path-comment
worklogSchedule: "30 17 * * 1-5"
worklogTargetDailyHours: 8
worklogMode: silent-auto
triggers:
  - owner-conception-confirmed
  - assigned-task-poll
  - daily-worklog-cron
diagram: ./flowchart.svg
modules:
  - apps/server/src/finecode/FineJiraService.ts
  - apps/server/src/finecode/FineJiraClient.ts
  - apps/server/src/finecode/FinePluginService.ts
  - apps/server/src/scheduledTasks/ScheduledTaskService.ts
  - apps/web/src/components/finecode/FineJiraRightPanel.tsx
  - packages/contracts/src/finecode.ts
mcpTools:
  - fine_jira_create_meta
  - fine_jira_create_issue
  - fine_jira_list_worklogs
  - fine_jira_add_worklog
  - fine_jira_run_daily_worklog
  - fine_jira_list_tasks
  - fine_jira_get_issue
  - fine_jira_comment
  - fine_jira_upload_attachments
  - fine_jira_transition
  - fine_jira_round_update
  - fine_plugin_verify_and_build
  - fine_plugin_deploy
  - fine_host_logs
---

# 02 · 新功能 / 重构研发自动化流程

面向日常新功能开发与代码重构场景，兼顾**负责人立项视角**与**团队其他成员接单视角**：

- 先口头构思定下方案与分工，**确认要做（或构思完成后）**再在研发工作 Jira（`work.example.com`，区分测试 Bug 库 `jira.example.com`）自动建单，确保后续设计文档、Git 提交、开发验收、复盘量化与每日工时都有统一任务编号关联；
- 同时持续监听 `work.example.com` 流转/指派到当前用户的「新功能 / 重构迭代」任务，命中后直接汇入相同的研发自动化流水线。

## 配套流程图

![新功能 / 重构研发自动化流程图](./flowchart.svg)

---

## 一、项目级绑定与子任务命名规范

### 0. 项目父大任务绑定（Project → Parent Issue）

由于 `work.example.com`（如 `JSD` 项目）里每个插件工程通常已有对应的长期大任务（例如指标拆解树 [FEAT-100](https://work.example.com/browse/FEAT-100)，类型 `新功能`），在 FineCode 中以**项目级配置**完成一次绑定：

- **研发 Jira 站点**：默认 `jira-work`（`https://work.example.com`）
- **绑定父大任务 Key**：例如 `FEAT-100`（自动推导项目 Key `JSD`）
- **默认子任务类型**：优先继承父大任务下**已创建的子任务类型**（若无历史子任务则跳过测试类子任务），默认在父大任务下建子任务（`parent: { key: "FEAT-100" }`），使所有子任务工时自动汇总到父大任务；建单后后台会在 6s / 14s 自动复检经办人，若被公司自动化机器人（`ECO-Modify-Issue`）临时改派给组长，自动重新分配回指定的开发人。
- **默认基线分支与文档目录**：`feature`、`docs/features`

### 0.1 子任务命名与描述规范（解决单层子任务分组与复盘统计）

**统一标题格式（具体任务内容 6~14 字，完整标题建议 ≤ 28 字、系统硬上限 32 字，不重复父任务/项目名）：**

```text
[类型] 主题：具体任务内容
```

- **极简描述约定**：Jira 描述只保留 **1 句话核心目标 + 功能设计文档的 KMS 链接或项目仓库内文档路径**（如 `设计文档：doc/specs/xxx.md`），不粘贴长段方案正文或验收清单。

- **多人拆卡分组约定**：复杂大需求需拆给多人开发时，所有相关子任务**共用同一个「主题词」**（如 `权限管控`），冒号后写各自职责；在 Jira 列表和 FineCode 中按主题词即可聚合成组。
- **5 类标准类型枚举**：

| 标题前缀 | 自动打 Jira Label | 对应分支前缀 | 适用场景                                                      |
| -------- | ----------------- | ------------ | ------------------------------------------------------------- |
| `[功能]` | `feature`         | `feat/`      | 新增业务能力、交互或对外特性                                  |
| `[重构]` | `refactor`        | `refactor/`  | 代码结构重构、架构解耦、技术债治理                            |
| `[优化]` | `enhancement`     | `perf/`      | 性能优化、体验打磨、已有功能小幅增强                          |
| `[调研]` | `spike`           | `spike/`     | 技术预研、方案 POC、可行性验证                                |
| `[实验]` | `experiment`      | `exp/`       | 临时实验验证功能（默认保留实验分支、不急于推 `feature` 主线） |

- **全链路派生命名自动联动**：
  - **FineCode 会话标题**：`<KEY> <子任务标题>`（如 `FEAT-108 [重构] 节点渲染层：抽离布局计算与视图状态`）
  - **Git 分支 / Worktree**：`<分支前缀><key小写>-<简短slug>`（如 `refactor/feat-108-node-renderer`）
  - **Git Commit 信息**：`<type>(<scope>): <摘要> (<KEY>)`
  - **仓库文档目录**：`<docDir>/<KEY>/{design,dev,usage}.md`

---

## 二、标准流程说明

### 1. 双入口启动（负责人立项 / 团队成员监听接单）

- **入口 A（负责人立项）**：
  1. 先口头构思需求、收敛方案并定下分工；**确认要做（或构思完成）后**在 `work.example.com` 自动建单，获取唯一任务编号。
  2. 根据分工决定后续流向：
     - **指派同事开发**：将 Jira 任务指派给对应同事，把构思结论写入任务描述/评论，本人转交跟进；任务流转至同事名下后，由同事侧 FineCode 的监听机制自动接单。
     - **自己开发**：直接进入步骤 3 的研发流水线。
- **入口 B（团队成员监听接单）**：
  - FineCode 轮询监听 `work.example.com` 中指派/流转到当前用户（`currentUser()`）的「新功能 / 重构迭代」任务；检测到新任务后，与入口 A 汇合进入步骤 3。

### 2. feature 隔离开发与 bi.feature 实机验收

3. **创建 `feature` worktree 与新会话**：基于 `feature` 分支创建独立 Git worktree 并开启新会话（会话名以任务编号开头），同时自动将 Jira 状态流转为**开发中 / 进行中**。
4. **编写功能设计文档**：落地到**代码仓库指定目录**，并在 Jira 任务评论中回写该文档的仓库文件路径。
5. **编写开发文档（技术方案）**：明确模块拆分、接口设计与改动边界，落地到**代码仓库指定目录**，并在 Jira 任务评论中回写文件路径。
6. **功能开发与代码质量自检**：实现功能/重构并补齐单测，Git 提交信息关联任务编号，自检本轮完整 diff。
7. **构建部署 `bi.feature` 实机验收**：构建插件包并部署至 `bi.feature` 环境，按设计方案与验收标准逐项实机验证；验收不通过则返回修复，重新构建部署复验。

### 3. 使用文档、质量审查、合入确认与自动流转

8. **整理使用文档**：输出面向用户/测试/实施的使用说明，存放在**代码仓库指定目录**，在 Jira 评论中回写文件路径并附上验收截图。
9. **OpenCodeReview 代码质量审查**：本地执行 OpenCodeReview 静态扫描与质量审查。若发现高危项，修复后重新扫描；凡改动到已验收代码的，须重新部署 `bi.feature` 复验，高危清零后进入合入确认。
10. **人工确认是否推送到 `feature`（HITL）**：
    - 因为部分功能可能是临时验证的实验功能、暂不适合推入主线，合并前必须由用户确认。
    - **不合入（实验分支保留）**：保留当前实验分支不推 `feature` 主线，在 Jira 评论中记录实验分支名，按需流转或归档。
    - **确认合入 `feature`**：进入下一步基线检查。
11. **检查本地 `feature` 并合并推送**：检查本地 `feature` 工作区（含 staged / unstaged / untracked）；若不干净则保留现场并挂起 `dirty_feature` 人工卡点通知用户决策（Stash / 手动处理后复查 / 保持暂停）；干净后先合并本地 `feature`，再拉取并合并远程 `feature` 并推送。
12. **自动流转与收尾**：自动流转 `work.example.com` Jira 任务状态并附验收结论与文档路径，回读确认；清理临时 worktree、归档会话，并将该任务移出后续每日自动工时登记列表。

### 4. 每日 17:30 静默自动工时闭环（工作日 · 合计校准约 8 小时）

- 每个工作日 **17:30** 全自动静默执行（不弹窗打断；仅在 `work.example.com` Cookie 过期或接口失败时触发提醒）：
  1. **汇总当日活跃任务进展**：采集当前用户当天活跃的研发/Bug 任务（基于活跃 worktree、Git 提交记录、会话产出及投入权重）。
  2. **校准当日 8 小时总额与去重**：
     - 先回读当前用户在 `work.example.com` 当天已登记的所有 Worklog 总耗时 `loggedToday`（避免重复记或手工已填叠加超额）；
     - 计算当日剩余待分配工时 `remaining = max(0, 8h - loggedToday)`；
     - 按当日各活跃任务的实际投入权重**归一化拆齐约 8 小时**（如按 `0.5h` 粒度取整，使全天总工时贴近 8h；已转交同事或已归档的任务自动排除）。
  3. **静默写入并回读**：调用 `work.example.com` Worklog 接口登记各任务耗时与工作摘要，并回读校验。
  4. **失败兜底**：若 Cookie 过期或网络失败，保留本次工时草稿并通知用户，续期认证后支持一键补录。

---

## 三、Mermaid 逻辑图（供 Agent / 文本检索用）

```mermaid
flowchart TD
    A0["入口 A（负责人）：口头构思与分工确认"] --> A1["1. create_jira：确认要做后在 work.example.com 自动建单"]
    A1 --> D0{"由谁负责开发？"}
    D0 -- "指派同事" --> H0["指派同事并同步构思（本人转交跟进）"]
    H0 -. "流转至同事" .-> B0

    B0["入口 B（团队成员）：监听到指派给自己的新功能/重构任务"] --> S1
    D0 -- "自己开发" --> S1

    S1["2. worktree：在 feature 建 worktree 与新会话，自动流转 Jira 为开发中"] --> S2["3. feature_design：编写功能设计文档（存仓库指定目录，Jira 评论路径）"]
    S2 --> S3["4. dev_doc：编写开发文档（存仓库指定目录，Jira 评论路径）"]
    S3 --> S4["5. implement：功能开发与代码质量自检（Commit 关联任务编号）"]
    S4 --> S5["6. verify：构建插件并部署到 bi.feature 实机验收"]
    S5 --> D1{"实机验收通过？"}
    D1 -- "否，返修" --> S4

    D1 -- "是" --> S6["7. user_doc：整理使用文档（存仓库指定目录，Jira 评论路径与截图）"]
    S6 --> S7["8. scan：OpenCodeReview 代码质量审查"]
    S7 --> D2{"发现高危问题？"}
    D2 -- "是（修复高危，改已验收代码须复验）" --> S7

    D2 -- "否，高危清零" --> D3{"9. confirm_merge：确认推送到 feature？"}
    D3 -- "否（实验功能）" --> EXP["保留实验分支，不推主线；Jira 评论记录分支名"]

    D3 -- "是，确认合入" --> D4{"10. check_feature：本地 feature 干净？"}
    D4 -- "否" --> G1["HITL 暂停：dirty_feature（保留现场，决策后复查）"]
    G1 --> D4

    D4 -- "是" --> S8["11. merge_push：合并本地 feature → 拉取远程合并并推送"]
    S8 --> S9["12. transition：自动流转 Jira 任务状态并回读确认"]
    S9 --> S10["13. cleanup：清理 worktree、归档会话、停止自动工时"]
    S10 --> END["需求交付完成"]

    subgraph WL["工作日 17:30 静默自动工时闭环（当日合计约 8h）"]
      W1["17:30 定时触发"] --> W2["汇总当日活跃任务 Git 提交与会话权重"]
      W2 --> W3["查询当日已记工时，去重并按权重拆齐约 8h"]
      W3 --> W4["静默写入 work.example.com Worklog 并回读"]
      W4 -. "失败 / Cookie 过期" .-> W5["保留草稿，仅此时提醒续期补录"]
    end
```

---

## 四、步骤拆解与 FineCode 能力规划

| 序号 | Step ID            | 步骤名称                           | 执行方式                  | 现有能力 / 待新增能力                                                                                                                                  |
| ---- | ------------------ | ---------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | `create_jira`      | `work.example.com` 自动建单        | 确定性 API + 确认         | **待新增**：`FineJiraClient.createIssue` / `getCreateMeta` + `fine_jira_create_issue` MCP 工具（复用已有 `jira-work` 账号）                            |
| 2    | `assign_colleague` | 指派同事并交接（可选分支）         | 确定性 API                | 已有 `assignIssue` / `listAssignableUsers` / `addComment`                                                                                              |
| 3    | `trigger_assigned` | 监听指派给当前用户的研发任务       | 定时轮询                  | 复用 `FineJiraService` 项目规则轮询（针对 `jira-work` 配置新功能/重构迭代 JQL 规则）                                                                   |
| 4    | `worktree`         | `feature` 建 worktree & 自动流转   | 确定性 / UI               | 已有 worktree 线程创建 + `fine_jira_transition`                                                                                                        |
| 5    | `feature_design`   | 编写功能设计文档                   | AI Agent + Jira 评论      | 写入项目配置的文档目录，调用 `fine_jira_comment` 回写仓库相对路径                                                                                      |
| 6    | `dev_doc`          | 编写开发文档（技术方案）           | AI Agent + Jira 评论      | 写入项目配置的文档目录，调用 `fine_jira_comment` 回写仓库相对路径                                                                                      |
| 7    | `implement`        | 功能开发与代码质量自检             | AI Agent                  | 强制 Commit Message 关联 `<ISSUE_KEY>`，补齐单测并自检 diff                                                                                            |
| 8    | `verify`           | 构建部署 `bi.feature` 实机验收     | AI Agent + FineCode 工具  | 已有 `fine_plugin_verify_and_build`、`fine_plugin_deploy`、`fine_host_logs`                                                                            |
| 9    | `user_doc`         | 整理使用文档                       | AI Agent + Jira API       | 写入项目配置文档目录；`fine_jira_upload_attachments` 上传截图 + `fine_jira_comment` 评论文档路径与截图                                                 |
| 10   | `scan`             | OpenCodeReview 代码质量审查        | AI Agent + 扫描工具       | 与 01 号共享 OpenCodeReview 扫描与零高危门禁                                                                                                           |
| 11   | `confirm_merge`    | 人工确认是否推送 `feature`         | HITL 决策卡点             | **待新增**：`confirm_merge_branch` 通用卡点（支持「合入推送 `feature`」或「保留实验分支不推主线」）                                                    |
| 12   | `check_feature`    | 检查本地 `feature` 是否干净        | 确定性检查 + HITL         | 与 01 号的 `dirty_release` 统一抽象为 `dirty_base_branch` 卡点                                                                                         |
| 13   | `merge_push`       | 合并并推送 `feature`               | AI Agent / Git            | 本地合并 → 远程拉取合并 → 推送，回填 `commitSha`                                                                                                       |
| 14   | `transition`       | 自动流转 Jira 状态                 | Jira API                  | 已有 `fine_jira_transition`，附带失败兜底卡点                                                                                                          |
| 15   | `cleanup`          | 清理 Worktree 与归档               | 确定性                    | 清理 worktree，停止该任务后续自动工时登记                                                                                                              |
| 16   | `daily_worklog`    | 每日 17:30 静默自动工时（8h 校准） | 定时任务 + API + 失败提醒 | **待新增**：`FineJiraClient.listWorklogs` / `addWorklog` + 每日 8h 归一化分配器 + 接入 `ScheduledTaskService`（`30 17 * * 1-5`）与 Cookie 过期补录草稿 |

---

## 五、沉淀给「日常工作流模块」的通用抽象

1. **多视角双入口触发**：同一工作流模板既支持「发起人主动创建任务并分流」，也支持「执行人通过 Jira 规则轮询自动接单」，直接适配团队多人推广使用 FineCode。
2. **多 Jira 站点按场景绑定**：Bug 流程绑定 `jira-bug`（`jira.example.com`），新功能/重构流程绑定 `jira-work`（`work.example.com`）。
3. **项目级文档目录约定 + 路径评论**：工作流配置项目内文档目录模板（如 `docs/features/{issueKey}/`），产出的设计/开发/使用文档入库版本化管理，Jira 仅评论路径指针，保持单一事实来源。
4. **实验分支逃生舱（`confirm_merge_branch`）**：合并前默认经人工确认，支持将实验性验证功能停留在独立分支而不污染主线。
5. **跨任务每日工时归一化引擎（Daily 8h Budget Sidecar）**：伴随定时任务不孤立看单条任务，而是站在“当前用户一天总计约 8 小时”的全局视角，先扣除当日已记工时，再按活跃任务权重自动拆齐并静默写入，同时在归档/转交时自动解绑。
