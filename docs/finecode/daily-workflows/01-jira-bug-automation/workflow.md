---
id: jira-bug-automation
name: Jira Bug 任务自动化处理
status: implemented
version: 1
category: bugfix
triggers:
  - jira-rule-poll
  - manual-start
  - qa-reopened
baseBranch: release
diagram: ./flowchart.svg
modules:
  - apps/server/src/finecode/FineJiraService.ts
  - apps/server/src/finecode/FinePluginService.ts
  - apps/server/src/finecode/FineDockerService.ts
  - apps/web/src/components/finecode/FineJiraRightPanel.tsx
  - apps/web/src/components/finecode/fineJiraHelpers.ts
  - packages/contracts/src/finecode.ts
mcpTools:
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

# 01 · Jira Bug 自动化处理流程

每张工单按轮次处理。检测到新任务时开始第一轮，测试打回时以同一任务编号开始下一轮。默认从 `release` 创建工作区，特殊情况按工单指定的分支执行。

## 配套流程图

![Jira Bug 处理流程图](./flowchart.svg)

---

## 一、标准流程说明

### 1. 接单并判断是否为 Bug

1. 读取 Jira 描述、附件和最新评论。为本轮创建独立 Git worktree，并在该 worktree 中新建处理会话。会话名称以任务编号开头，例如「BUG-101 修复交叉分析弹窗遮挡」。
2. 按工单步骤复现问题，对照预期行为和当前代码，记录触发条件、实际结果和判断依据。
3. **确认是 Bug**，进入修复。**确认是预期行为或其他非 Bug 情形**，在 Jira 评论中说明依据，按该单可用的工作流流转，成功后直接清理本轮 worktree 并归档会话。暂时无法复现时，记录已验证条件及缺少的信息，待证据补齐后继续判断。

### 2. 修复并在 bi.release 验收

4. 根据根因选择修复方案，完成代码修改和相关回归测试。检查本轮完整差异的代码质量，修正发现的问题并重新验证。
5. 用当前 worktree 构建匹配目标环境的插件包，部署到 `bi.release`。确认页面加载了本次构建，再按工单中的操作顺序实测。验收失败则返回修复，重新构建、部署和验收。
6. 验收通过后，将截图上传至该 Jira 工单，并在评论里把图片嵌入对应场景。写清修复内容、验收环境、操作步骤和实际结果。回读评论，确认图片引用指向本次附件。
7. 使用 OpenCodeReview 在本地扫描本轮改动。发现高危项时，修复后重新扫描；凡是改变已验收代码的修改，都要重新部署并复验受影响场景，使 Jira 结论和截图与最终版本一致。高危项清零后进入合并。

### 3. 合并、推送和流转

8. 按项目提交规范提交本轮修复。合并前检查**本地 `release` 所在工作区**，包括已暂存、未暂存和未跟踪的文件。若工作区不干净，保留现场，把改动清单告知用户，等待用户决定；按决定处理后重新检查。
9. 工作区干净后，先将修复分支合并到**本地 `release`**，再拉取并合并**远程 `release` 的最新改动**。若合并影响本次修复，重新验证受影响场景，再推送 `release`。
10. 推送成功后，将 Jira 工单流转至**待测试验收**并回读状态。流转成功后，清理本轮 worktree，归档本轮会话。推送或流转失败时保留工作现场，从失败步骤恢复。

### 4. 处理测试结果

- **测试通过**：本单验收完成。
- **测试打回**：任务检测流程读取最新测试评论和附件，确认仍有问题的场景。从步骤 1 重新开始，创建新的 worktree 和处理会话，会话名继续以原任务编号开头，例如「BUG-101 测试打回：管理交叉分析仍被遮挡」。本轮验收覆盖打回场景，新的结果和截图追加到原工单，保留上一轮记录。

---

## 二、Mermaid 逻辑图（供 Agent / 文本检索用）

```mermaid
flowchart TD
    T0["检测到新 Jira 任务"] --> S1["1. worktree：创建 worktree 和处理会话<br/>默认从 release 建立，会话名以任务编号开头"]
    S1 --> S2{"2. reproduce：复现后确认是 Bug？"}

    S2 -- "暂时无法复现" --> G_NOREPRO["HITL 暂停<br/>gate = cannot_reproduce"]
    G_NOREPRO -- "补齐线索 / Resume" --> S2

    S2 -- "否（非 Bug）" --> NB["评论说明判断依据，按 Jira 工作流流转"]
    NB --> NB_CLEAN["清理 worktree、归档会话"]

    S2 -- "是" --> S3["3. fix：修复并检查代码质量<br/>按根因选择方案，修正检查发现的问题"]
    S3 --> S4["4. verify：构建并部署到 bi.release<br/>按工单复现步骤进行实机验收"]
    S4 --> D_VERIFY{"实机验收通过？"}
    D_VERIFY -- "否" --> S3

    D_VERIFY -- "是" --> S5["5. report：上传验收截图并在 Jira 评论嵌入引用，回读确认"]
    S5 --> S6["6. scan：用 OpenCodeReview 扫描改动"]
    S6 --> D_SCAN{"发现高危问题？"}
    D_SCAN -- "是（修复高危项；改到已验收代码需复验）" --> S3

    D_SCAN -- "否，进入集成" --> S7{"7. check_release：本地 release 干净？"}
    S7 -- "否" --> G_DIRTY["HITL 暂停，通知你判断<br/>gate = dirty_release（保留现场，列出改动文件）"]
    G_DIRTY -- "按决定处理后复查" --> S7

    S7 -- "是" --> S8["8. merge_push：合并到本地 release → 拉取远程并合并 → 推送 release"]
    S8 --> D_PUSH{"推送成功？"}
    D_PUSH -- "失败" --> G_FAIL["HITL 暂停/失败<br/>gate = push_or_transition_failed"]

    D_PUSH -- "成功" --> S9["9. transition：流转 Jira 至待测试验收并回读状态"]
    S9 --> D_TRANS{"流转成功？"}
    D_TRANS -- "失败" --> G_FAIL
    G_FAIL -- "处理后从失败步骤恢复" --> S8

    D_TRANS -- "流转成功" --> S10["10. cleanup：清理 worktree、归档会话"]
    S10 --> D_QA{"测试验收通过？"}
    D_QA -- "是" --> DONE["验收完成"]
    D_QA -- "否（测试打回）" --> REOPEN["读取最新 Jira 评论，以同一任务编号开启下一轮"]
    REOPEN --> S1
```

---

## 三、FineCode 10 步流水线与人工卡点映射

| 序号 | Step ID         | 步骤名称                     | 执行方式                 | 核心工具 / 产物                                                                            |
| ---- | --------------- | ---------------------------- | ------------------------ | ------------------------------------------------------------------------------------------ |
| 1    | `worktree`      | 创建 Worktree 与线程         | 确定性 / FineCode UI     | `startRound` + `buildJiraIssueStartPrompt`                                                 |
| 2    | `reproduce`     | 复现与定性                   | AI Agent（可触发 HITL）  | `fine_jira_get_issue` / `cannot_reproduce`                                                 |
| 3    | `fix`           | 修复与补测                   | AI Agent                 | 代码修改 + 回归测试 + diff 自检                                                            |
| 4    | `verify`        | 部署 `bi.release` 并实机验收 | AI Agent + FineCode 工具 | `fine_plugin_verify_and_build`、`fine_plugin_deploy`、`fine_host_logs`                     |
| 5    | `report`        | 上传截图与评论留证           | AI Agent + Jira API      | `fine_jira_upload_attachments`、`fine_jira_comment`（回填 `attachmentNames`、`commentId`） |
| 6    | `scan`          | OpenCodeReview 扫描          | AI Agent + 扫描工具      | 本地扫描并回填 `highRiskCount`（须为 `0`）                                                 |
| 7    | `check_release` | 检查本地基线分支             | 确定性检查 + HITL        | 检查 staged / unstaged / untracked，不干净挂起 `dirty_release`                             |
| 8    | `merge_push`    | 合并并推送基线分支           | AI Agent / Git           | 合并本地 & 远程 `release` 并推送，回填 `commitSha`                                         |
| 9    | `transition`    | 流转 Jira 至待测             | Jira API                 | `fine_jira_transition` 并回读，失败挂起 `push_or_transition_failed`                        |
| 10   | `cleanup`       | 清理 Worktree 与归档         | 确定性 / Agent           | 清理 worktree，`fine_jira_round_update(archive: true)`                                     |

### 人工卡点（Human Gates）

| Gate Kind                   | 触发条件                              | 支持的恢复动作                                                         |
| --------------------------- | ------------------------------------- | ---------------------------------------------------------------------- |
| `cannot_reproduce`          | 暂时无法复现或缺少关键信息            | 补齐信息后 **Resume**                                                  |
| `dirty_release`             | 本地 `release` 存在未提交改动         | **Stash & continue**（`git stash -u`）/ **Re-check** / **Keep paused** |
| `push_or_transition_failed` | Git 推送冲突或 Jira 认证过期/流转失败 | 跳转 **Jira sites** 或处理冲突后 **Retry failed step**                 |
| `manual_confirm`            | 需人工确认的通用卡点                  | 确认后 **Resume**                                                      |

### 现有 FineCode 代码位置

- 契约与状态模型：`packages/contracts/src/finecode.ts`
- 后端服务：`apps/server/src/finecode/FineJiraService.ts`、`FineJiraClient.ts`
- MCP 工具：`apps/server/src/mcp/toolkits/finecode/tools.ts`、`handlers.ts`
- 前端面板与队列分类：`apps/web/src/components/finecode/FineJiraRightPanel.tsx`、`fineJiraHelpers.ts`

---

## 四、提炼给「日常工作流模块」的通用原语

1. **多轮次实例模型（Run / Round）**：同一业务对象可经历多轮执行（首次 / 打回重做），完整保留每轮记录与产物。
2. **统一步骤状态机（Step State Machine）**：`todo` → `running` → `done | paused | failed | skipped`，挂接结构化产物与耗时。
3. **标准人工卡点协议（Human Gate）**：Agent 主动挂起并输出上下文（如 `dirtyFiles`），UI 提供决策按钮并向对应线程回灌恢复指令。
4. **队列分桶视图（Queue Buckets）**：按 `待处理卡点` → `打回/新单` → `进行中` → `等待外部验收` 聚焦注意力。
5. **自迭代观测点**：后续可统计步骤耗时、打回率（`roundNumber > 1`）、Gate 触发频次，驱动 Prompt / 工具链 / 流程节点的自动优化。
