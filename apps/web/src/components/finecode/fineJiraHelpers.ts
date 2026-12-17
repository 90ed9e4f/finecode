import type {
  FineJiraBugRound,
  FineJiraInboxItem,
  FineJiraIssueDetail,
  FineJiraProjectFeatureProfile,
  FineJiraRoundStepId,
  FineJiraTaskCategory,
  FineJiraTaskSummary,
  FineJiraWorkflowKind,
} from "@t3tools/contracts";

export const JIRA_TASK_CATEGORIES: ReadonlyArray<{
  readonly id: FineJiraTaskCategory;
  readonly prefix: string;
  readonly branchPrefix: string;
}> = [
  { id: "feature", prefix: "[功能]", branchPrefix: "feat/" },
  { id: "refactor", prefix: "[重构]", branchPrefix: "refactor/" },
  { id: "enhancement", prefix: "[优化]", branchPrefix: "perf/" },
  { id: "spike", prefix: "[调研]", branchPrefix: "spike/" },
  { id: "experiment", prefix: "[实验]", branchPrefix: "exp/" },
];

export function extractJiraIssueKey(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const browseMatch = trimmed.match(/\/browse\/([A-Z][A-Z0-9_]+-\d+)/i);
  if (browseMatch?.[1]) return browseMatch[1].toUpperCase();
  const directMatch = trimmed.match(/^([A-Z][A-Z0-9_]+-\d+)$/i);
  return directMatch?.[1] ? directMatch[1].toUpperCase() : null;
}

export function formatStructuredFeatureTitle(input: {
  readonly category: FineJiraTaskCategory;
  readonly topic: string;
  readonly content: string;
}): string {
  const meta =
    JIRA_TASK_CATEGORIES.find((c) => c.id === input.category) ?? JIRA_TASK_CATEGORIES[0]!;
  const cleanContent = input.content.trim();
  if (!cleanContent) return "";
  if (/^\[(?:功能|重构|优化|调研|实验)\]\s*/.test(cleanContent)) {
    return cleanContent;
  }
  const cleanTopic = input.topic.trim();
  return cleanTopic
    ? `${meta.prefix} ${cleanTopic}：${cleanContent}`
    : `${meta.prefix} ${cleanContent}`;
}

export type JiraQueueBucket = "attention" | "new_or_bounce" | "running" | "waiting_qa";

export function getLatestJiraRound(
  rounds: ReadonlyArray<FineJiraBugRound> | undefined,
): FineJiraBugRound | null {
  if (!rounds || rounds.length === 0) return null;
  return rounds[rounds.length - 1] ?? null;
}

export function isWorkJiraAccountId(accountId: string | null | undefined): boolean {
  return Boolean(accountId && (accountId === "jira-work" || accountId.endsWith("-work")));
}

export function isBugJiraAccountId(accountId: string | null | undefined): boolean {
  return Boolean(
    accountId &&
    (accountId === "jira-bug" || accountId.endsWith("-bug") || accountId.endsWith("-test")),
  );
}

export function resolveJiraWorkflowKind(input: {
  readonly round?: Pick<FineJiraBugRound, "workflowKind" | "baseBranch"> | null | undefined;
  readonly item?: Pick<FineJiraInboxItem, "workflowKind" | "accountId"> | null | undefined;
  readonly accountId?: string | null | undefined;
}): FineJiraWorkflowKind {
  if (input.round?.workflowKind) return input.round.workflowKind;
  if (input.item?.workflowKind) return input.item.workflowKind;
  if (input.round?.baseBranch === "feature") return "feature";
  const accountId = input.item?.accountId ?? input.accountId;
  if (isWorkJiraAccountId(accountId)) return "feature";
  return "bug";
}

export function isJiraIssueReopened(
  item: Pick<FineJiraInboxItem, "rounds" | "isUnread" | "statusCategory">,
): boolean {
  const latest = getLatestJiraRound(item.rounds);
  if (!latest) return false;
  if (latest.status === "archived" || latest.status === "completed") {
    return item.isUnread || item.statusCategory !== "done";
  }
  return latest.trigger === "reopened";
}

export function classifyJiraQueueBucket(item: FineJiraInboxItem): JiraQueueBucket {
  const latest = getLatestJiraRound(item.rounds);
  if (!latest) return "new_or_bounce";
  if (latest.status === "paused" || latest.status === "failed" || latest.gate !== null) {
    return "attention";
  }
  if (latest.status === "running" || latest.status === "pending") {
    return "running";
  }
  if (item.isUnread) {
    return "new_or_bounce";
  }
  return "waiting_qa";
}

export function countCompletedRoundSteps(round: FineJiraBugRound): number {
  return round.steps.filter((s) => s.status === "done" || s.status === "skipped").length;
}

export function formatWorklogHoursCompact(seconds: number): string {
  const hours = Math.round((Math.max(0, seconds) / 3600) * 10) / 10;
  return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
}

export function stripJiraInlineAttachmentTokens(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\(jira-attachment:\/\/[^)]+\)/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function buildJiraRoundThreadTitle(
  issueKey: string,
  summary: string,
  isReopened: boolean,
): string {
  const cleanSummary = summary.replace(/\s+/g, " ").trim().slice(0, 42);
  return isReopened ? `${issueKey} 测试打回：${cleanSummary}` : `${issueKey} ${cleanSummary}`;
}

const JIRA_ROUND_STEP_IDS: ReadonlyArray<FineJiraRoundStepId> = [
  "worktree",
  "reproduce",
  "fix",
  "verify",
  "report",
  "scan",
  "check_release",
  "merge_push",
  "transition",
  "cleanup",
];

const FEATURE_ROUND_STEP_IDS: ReadonlyArray<FineJiraRoundStepId> = [
  "worktree",
  "feature_design",
  "dev_doc",
  "implement",
  "verify",
  "user_doc",
  "scan",
  "confirm_merge",
  "check_feature",
  "merge_push",
  "transition",
  "cleanup",
];

export function getJiraRoundStepIds(
  workflowKind: FineJiraWorkflowKind = "bug",
): ReadonlyArray<FineJiraRoundStepId> {
  return workflowKind === "feature" ? FEATURE_ROUND_STEP_IDS : JIRA_ROUND_STEP_IDS;
}

export function parsePastedJiraSearchUrl(
  input: string,
): { readonly origin: string; readonly jql: string } | null {
  const trimmed = input.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    const jql = parsed.searchParams.get("jql")?.trim();
    if (!jql) return null;
    return { origin: parsed.origin, jql };
  } catch {
    return null;
  }
}

export function buildPluginBugJql(pluginId: string | null | undefined): string {
  const trimmedId = pluginId?.trim();
  const pluginClause = trimmedId ? ` AND 插件ID ~ ${trimmedId}` : "";
  return `project = POB AND status = POB-插件BUG修复 AND priority in (非常紧急, 紧急, 一般紧急)${pluginClause} AND assignee in (currentUser())`;
}

export function buildFeatureJql(parentIssueKey?: string | null): string {
  const cleanParent = extractJiraIssueKey(parentIssueKey);
  if (cleanParent) {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- JQL query expression
    return `parent = ${cleanParent} AND assignee in (currentUser()) AND statusCategory != Done ORDER BY updated DESC`;
  }
  // oxlint-disable-next-line t3code/no-untranslated-copy -- JQL query expression
  return "assignee in (currentUser()) AND statusCategory != Done ORDER BY updated DESC";
}

export type PriorityTone = "critical" | "high" | "medium" | "low";

export function classifyJiraPriority(priority: string | null | undefined): PriorityTone {
  const text = (priority ?? "").trim().toLowerCase();
  if (
    text.includes("非常紧急") ||
    text.includes("blocker") ||
    text.includes("highest") ||
    text.includes("critical") ||
    text === "p0"
  ) {
    return "critical";
  }
  if (text.includes("紧急") && !text.includes("一般")) {
    return "high";
  }
  if (text === "high" || text === "p1") return "high";
  if (text.includes("一般紧急") || text === "medium" || text === "p2") return "medium";
  return "low";
}

export function priorityBadgeClass(priority: string | null | undefined): string {
  switch (classifyJiraPriority(priority)) {
    case "critical":
      return "border-destructive/40 bg-destructive/15 text-destructive-foreground";
    case "high":
      return "border-warning/50 bg-warning/15 text-warning-foreground";
    case "medium":
      return "border-info/40 bg-info/15 text-info-foreground";
    case "low":
      return "border-border bg-muted text-muted-foreground";
  }
}

export interface FeatureTaskDraftFromChat {
  readonly taskCategory: FineJiraTaskCategory;
  readonly topic: string;
  readonly content: string;
  readonly description: string;
}

export interface ConversationMessageSnippet {
  readonly role: "user" | "assistant";
  readonly text: string;
}

function stripConversationNoise(raw: string): string {
  return raw
    .replace(/<t3_code_instructions>[\s\S]*?<\/t3_code_instructions>/gi, "")
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
    .replace(/<runtime_info>[\s\S]*?<\/runtime_info>/gi, "")
    .replace(/<user_request>/gi, "")
    .replace(/<\/user_request>/gi, "")
    .replace(/\r\n/g, "\n")
    .trim();
}

function summarizeBlockForJira(text: string, maxChars: number): string {
  const withoutBigFences = text.replace(/```[\s\S]*?```/g, (block) =>
    block.length > 260 ? "（代码块已省略）" : block,
  );
  const compact = withoutBigFences.replace(/\n{3,}/g, "\n\n").trim();
  if (compact.length <= maxChars) return compact;
  return `${compact.slice(0, maxChars).trimEnd()}…`;
}

function inferFeatureTaskCategory(haystack: string): FineJiraTaskCategory {
  const lower = haystack.toLowerCase();
  if (/(?:重构|解耦|抽离|架构调整|代码拆解|refactor|restructure|decouple)/i.test(lower)) {
    return "refactor";
  }
  if (/(?:临时验证|实验功能|原型验证|灰度验证|poc\b|prototype|experiment)/i.test(lower)) {
    return "experiment";
  }
  if (/(?:调研|可行性|技术选型|方案对比|排查分析|spike\b|research)/i.test(lower)) {
    return "spike";
  }
  if (/(?:性能优化|体验优化|交互优化|提速|精简|改进|优化|enhance|optimiz)/i.test(lower)) {
    return "enhancement";
  }
  return "feature";
}

function isGenericThreadTitle(title: string): boolean {
  const normalized = title.trim().toLowerCase();
  return (
    !normalized ||
    normalized === "new thread" ||
    normalized === "untitled" ||
    normalized === "新会话" ||
    normalized === "未命名会话"
  );
}

const META_CHAT_NOISE_RE =
  /(?:历史\s*codex\s*会话|rollout-\d{4}|\/\.codex\/sessions\/|接力过来|工作流.*怎么配置|右侧面板|自动填值|preview_status|主题词.*前缀|原生表单控件|接入.*工作流)/i;

function isMetaNoiseMessage(text: string): boolean {
  return META_CHAT_NOISE_RE.test(text);
}

function stripParentProjectPrefix(text: string, parentSummary: string | null | undefined): string {
  const trimmed = text.trim();
  if (!trimmed || !parentSummary?.trim()) return trimmed;
  const cleanParent = parentSummary.trim();
  const candidates = new Set<string>([cleanParent]);
  if (cleanParent.length >= 4) {
    // e.g. "指标拆解树" -> also match common short form "指标树"
    candidates.add(`${cleanParent.slice(0, 2)}${cleanParent.slice(-1)}`);
    candidates.add(cleanParent.slice(0, 2));
  }
  const ordered = [...candidates]
    .filter((c) => c.length >= 2)
    .toSorted((a, b) => b.length - a.length);
  for (const prefix of ordered) {
    if (trimmed.startsWith(prefix) && trimmed.length > prefix.length + 1) {
      return trimmed
        .slice(prefix.length)
        .replace(/^[-_\s·:：]+/, "")
        .trim();
    }
  }
  return trimmed;
}

export function extractFeatureTaskDraftFromConversation(input: {
  readonly threadTitle?: string | null;
  readonly parentIssueSummary?: string | null;
  readonly branch?: string | null;
  readonly worktreePath?: string | null;
  readonly messages: ReadonlyArray<ConversationMessageSnippet>;
  readonly recentTopics?: ReadonlyArray<string>;
}): FeatureTaskDraftFromChat {
  const cleanTitle = (input.threadTitle ?? "").replace(/\s+/g, " ").trim();
  const cleanedMessages = input.messages
    .map((m) => ({ role: m.role, text: stripConversationNoise(m.text) }))
    .filter((m) => m.text.length > 0 && !isMetaNoiseMessage(m.text));
  const userMessages = cleanedMessages.filter((m) => m.role === "user");
  const assistantMessages = cleanedMessages.filter((m) => m.role === "assistant");

  const combinedForCategory = [
    cleanTitle,
    ...userMessages.slice(0, 4).map((m) => m.text.slice(0, 240)),
  ].join("\n");

  let taskCategory = inferFeatureTaskCategory(combinedForCategory);
  let topic = "";
  let content = "";

  // Parse existing `[类型] 主题：具体内容` if the thread title already uses the convention.
  const structuredMatch = cleanTitle.match(
    /^\[(功能|重构|优化|调研|实验)\]\s*(?:([^：:]{1,20})[：:]\s*)?(.+)$/,
  );
  if (structuredMatch) {
    const prefixMap: Record<string, FineJiraTaskCategory> = {
      功能: "feature",
      重构: "refactor",
      优化: "enhancement",
      调研: "spike",
      实验: "experiment",
    };
    const matchedCat = structuredMatch[1] ? prefixMap[structuredMatch[1]] : undefined;
    if (matchedCat) taskCategory = matchedCat;
    if (structuredMatch[2]) topic = structuredMatch[2].trim();
    content = (structuredMatch[3] ?? "").trim();
  } else if (!isGenericThreadTitle(cleanTitle)) {
    // Strip leading Jira key if any (e.g. `PROJ-100 ...`).
    const withoutKey = cleanTitle.replace(/^[A-Z][A-Z0-9_]+-\d+\s*[-:：]?\s*/, "").trim();
    const colonSplit = withoutKey.match(/^([^：:]{2,14})[：:]\s*(.+)$/);
    if (colonSplit?.[1] && colonSplit[2]) {
      topic = colonSplit[1].trim();
      content = colonSplit[2].trim();
    } else {
      content = withoutKey;
    }
  }

  content = stripParentProjectPrefix(content, input.parentIssueSummary)
    .replace(/(?:推进与验收|推进|验收)$/u, "")
    .trim();
  topic = stripParentProjectPrefix(topic, input.parentIssueSummary);

  if (!content && userMessages[0]) {
    const firstLine = userMessages[0].text.split(/\n+/)[0]?.trim() ?? "";
    const firstSentence = firstLine.split(/[。！？!?]/)[0]?.trim() || firstLine;
    content = stripParentProjectPrefix(firstSentence.slice(0, 56).trim(), input.parentIssueSummary);
  }

  if (!topic && input.recentTopics && input.recentTopics.length > 0) {
    const searchSpace = `${cleanTitle}\n${userMessages.map((m) => m.text).join("\n")}`;
    const sortedTopics = [...input.recentTopics].toSorted((a, b) => b.length - a.length);
    const matched = sortedTopics.find((t) => t.trim().length > 0 && searchSpace.includes(t.trim()));
    if (matched) {
      topic = matched.trim();
    }
  }

  const descSections: string[] = [];
  if (userMessages.length > 0) {
    const substantiveUsers = userMessages.filter((m) => m.text.length >= 6).slice(0, 3);
    const chosenUsers = substantiveUsers.length > 0 ? substantiveUsers : userMessages.slice(0, 2);
    descSections.push(
      "## 需求背景与目标",
      ...chosenUsers.map((m) => `- ${summarizeBlockForJira(m.text, 260).replaceAll("\n", "\n  ")}`),
    );
  }

  const latestSubstantiveAssistant = [...assistantMessages]
    .toReversed()
    .find((m) => m.text.length >= 40);
  if (latestSubstantiveAssistant) {
    descSections.push(
      "",
      "## 核心方案",
      summarizeBlockForJira(latestSubstantiveAssistant.text, 550),
    );
  }

  return {
    taskCategory,
    topic,
    content,
    description: descSections.join("\n").trim(),
  };
}

export function buildChatSummarizeAndCreateFeatureTaskPrompt(
  profile?: Pick<
    FineJiraProjectFeatureProfile,
    "parentIssueKey" | "parentIssueSummary" | "recentTopics" | "baseBranch" | "docDir"
  > | null,
): string {
  const parentLabel = profile?.parentIssueKey
    ? `${profile.parentIssueKey}${profile.parentIssueSummary ? `（${profile.parentIssueSummary}）` : ""}`
    : null;
  const recentTopics = (profile?.recentTopics ?? []).filter((t) => t.trim().length > 0);
  const lines: string[] = [
    "请基于我们当前会话的完整讨论与代码上下文，帮我总结并准备创建一个 02 号新功能 / 重构 Jira 子任务：",
    "",
    "1. **先给出精简提案让我确认（暂不直接建单）**：",
    "   - 过滤掉历史会话接力元数据、本地路径和无关闲聊，只提炼真正要落地的功能/重构需求；",
    "   - 按标准三段式给出标题：**分类**（`feature` / `refactor` / `enhancement` / `spike` / `experiment`）、**主题词**（2~6 字）、**具体任务内容**（**严格控制在 6~14 字**，去掉「推进/验收/处理」等空泛词），**完整标题 `[类型] 主题：具体任务内容` 严格 ≤ 28 字**（系统硬上限 32 字，超长会被拦截）；",
  ];
  if (parentLabel) {
    lines.push(
      `   - 项目已绑定父任务 **${parentLabel}**，主题词与任务内容**不要重复带父任务或项目名前缀**；`,
    );
  }
  if (recentTopics.length > 0) {
    lines.push(`   - 若语义匹配，优先复用已有主题词：${recentTopics.join("、")}；`);
  }
  lines.push(
    "   - **Jira 描述保持极简（3~5 行以内）**：只写 **1 句话核心目标（≤ 50 字）+ 功能设计文档的 KMS 链接或项目仓库内文档路径**（如 `设计文档：doc/specs/xxx.md`），**不要粘贴大段方案正文或验收清单**。",
    "2. **待我确认（并明确自己开发还是指派同事）后再建单**：",
    "   - 调用 `fine_jira_create_issue` 创建子任务（项目绑定的父任务、子任务类型与文档目录会自动继承，无需手动指定 `accountId`/`projectKey`/`issueType`/`parentKey`；若建单后被公司机器人改派经办人，后端会在数秒内自动指派回指定开发人）；",
    "   - 若由我自己在当前会话继续开发：传 `adoptCurrentThread: true` 立即将当前会话和 worktree 接入 02 号 12 步流水线与每日 17:30 自动工时，随后调用 `fine_jira_round_update` 把已完成步骤标为 `done`，继续补齐剩余步骤；",
    "   - 若指派给同事：传对应同事的 `assigneeUsername` 建单即可。",
  );
  return lines.join("\n");
}

export function buildJiraFeatureAdoptPrompt(
  detail: Pick<FineJiraIssueDetail, "accountId" | "key" | "summary" | "url" | "status">,
  options?: {
    readonly roundNumber?: number;
    readonly baseBranch?: string;
    readonly docDir?: string;
  },
): string {
  const roundNumber = options?.roundNumber ?? 1;
  const baseBranch = options?.baseBranch?.trim() || "feature";
  const docDir = (options?.docDir?.trim() || "docs/features").replace(/\/+$/u, "");
  const issueDocRoot = `${docDir}/${detail.key}`;
  return [
    `当前会话已接入 02 号新功能 / 重构研发自动化流程，关联任务 ${detail.key}（第 ${roundNumber} 轮，基线分支 ${baseBranch}）：`,
    "",
    `- **账号 ID**：${detail.accountId}`,
    `- **单号**：${detail.key}`,
    `- **标题**：${detail.summary}`,
    `- **链接**：${detail.url}`,
    `- **文档落盘目录**：\`${issueDocRoot}/\``,
    "",
    "## 续接执行要求（基于当前会话与现有代码进度）",
    `1. 先盘点当前会话/分支已完成的工作，立即调用 \`fine_jira_round_update\`（\`workflowKind: "feature"\`）将已完成步骤标为 \`done\`，不要重复创建新 worktree 或推倒重做。`,
    `2. 若 Jira 任务尚未进入开发中，先用 \`fine_jira_get_issue\` 查看流转并使用 \`fine_jira_transition\` 自动流转为开发中。`,
    `3. 补齐尚未落盘的文档：功能设计文档 \`${issueDocRoot}/design.md\`、开发文档 \`${issueDocRoot}/dev.md\`，并用 \`fine_jira_comment\` 评论仓库文件路径（只评论路径）。`,
    `4. 继续完成剩余开发/重构、单测与代码质量检查；Git 提交信息关联任务编号 \`${detail.key}\`。`,
    `5. 构建插件并部署到 \`bi.feature\` 实机验收；验收通过后整理使用文档 \`${issueDocRoot}/usage.md\`，上传截图并评论路径与验收结论。`,
    "6. 执行本地 OpenCodeReview 扫描确保高危项清零。",
    `7. **合并前暂停向用户确认**：调用 \`fine_jira_round_update\` 设 \`currentStep: "confirm_merge"\` 与 \`gate.kind = "confirm_merge_feature"\`，确认推送到 \`${baseBranch}\` 或保留实验分支；完成后自动流转 Jira 并归档。`,
  ].join("\n");
}

function buildJiraFeatureStartPrompt(
  detail: FineJiraIssueDetail,
  summaryFallback?: FineJiraTaskSummary,
  options?: {
    readonly roundNumber?: number;
    readonly baseBranch?: string;
    readonly docDir?: string;
  },
): string {
  const key = detail.key || summaryFallback?.key || "";
  const title = detail.summary || summaryFallback?.summary || "";
  const roundNumber = options?.roundNumber ?? (detail.rounds?.length ?? 0) + 1;
  const baseBranch = options?.baseBranch?.trim() || "feature";
  const docDir = (options?.docDir?.trim() || "docs/features").replace(/\/+$/u, "");
  const issueDocRoot = `${docDir}/${key}`;
  const lines: string[] = [
    `请按 02 号标准新功能 / 重构研发自动化流程处理 ${key}（第 ${roundNumber} 轮，基线分支 ${baseBranch}）：`,
    "",
    `- **账号 ID**：${detail.accountId}`,
    `- **单号**：${key}`,
    `- **标题**：${title}`,
    `- **链接**：${detail.url}`,
    `- **状态**：${detail.status}`,
    `- **文档落盘目录**：\`${issueDocRoot}/\``,
  ];
  if (detail.priority) lines.push(`- **优先级**：${detail.priority}`);
  if (detail.reporter) lines.push(`- **报告人**：${detail.reporter}`);
  if (detail.assignee) lines.push(`- **当前经办人**：${detail.assignee}`);

  if (detail.descriptionMarkdown.trim().length > 0) {
    lines.push("", "## 需求描述", "", detail.descriptionMarkdown.trim());
  }

  if (detail.comments.length > 0) {
    lines.push("", "## 最近评论");
    for (const comment of detail.comments.slice(-5)) {
      const who = comment.author ?? "Unknown";
      lines.push(`- **${who}** (${comment.created.slice(0, 16).replace("T", " ")}):`);
      lines.push(`  ${comment.bodyMarkdown.replaceAll("\n", "\n  ")}`);
    }
  }

  lines.push(
    "",
    "## 执行要求",
    `1. 若 Jira 任务尚未进入开发中，先用 \`fine_jira_get_issue\` 查看流转并使用 \`fine_jira_transition\` 自动流转为开发中。`,
    `2. 编写**功能设计文档**保存至 \`${issueDocRoot}/design.md\`，并用 \`fine_jira_comment\` 评论该仓库文件路径（只需评论路径，勿粘贴整篇正文）。`,
    `3. 编写**开发文档（技术方案）**保存至 \`${issueDocRoot}/dev.md\`，同样用 \`fine_jira_comment\` 评论文件路径。`,
    `4. 完成功能开发 / 重构、补齐单元测试并自检 diff；所有 Git 提交信息均关联任务编号 \`${key}\`。`,
    `5. 构建插件并部署到 \`bi.feature\`，按设计方案与验收标准实机验收（不通过则返回修复并复验）。`,
    `6. 验收通过后整理**使用文档**保存至 \`${issueDocRoot}/usage.md\`，使用 \`fine_jira_upload_attachments\` 上传验收截图，并用 \`fine_jira_comment\` 评论使用文档路径与验收结论。`,
    "7. 本地执行 OpenCodeReview 扫描，高危项必须清零（若改了已验收代码须重新部署 `bi.feature` 复验）。",
    `8. **合并前必须暂停向用户确认**：调用 \`fine_jira_round_update\` 设 \`workflowKind: "feature"\`、\`currentStep: "confirm_merge"\` 与 \`gate: { kind: "confirm_merge_feature", title: "确认是否推送到 ${baseBranch}", detail: "部分实验功能可能不适合合入主线，请确认合入 ${baseBranch} 还是保留实验分支", stepId: "confirm_merge", dirtyFiles: [] }\` 暂停等待用户决定。`,
    `9. 若用户确认合入 \`${baseBranch}\`：先检查本地 \`${baseBranch}\` 工作区（含 staged / unstaged / untracked）。若不干净，保留现场并通过 \`fine_jira_round_update\` 设 \`gate.kind = "dirty_feature"\` 列出改动文件暂停；干净后先合并本地 \`${baseBranch}\`，再拉取并合并远程 \`${baseBranch}\` 并推送。`,
    "10. 推送成功后用 `fine_jira_transition` 自动流转 Jira 任务并回读确认，清理 worktree 并调用 `fine_jira_round_update(archive: true)` 归档以停止后续自动工时登记。",
    '11. 每个关键阶段均调用 `fine_jira_round_update` 更新 `workflowKind: "feature"`、stepUpdates、docPaths、highRiskCount、commitSha 或 experimentBranch。',
  );
  return lines.join("\n");
}

export function buildJiraIssueStartPrompt(
  detail: FineJiraIssueDetail,
  summaryFallback?: FineJiraTaskSummary,
  options?: {
    readonly roundNumber?: number;
    readonly baseBranch?: string;
    readonly isReopened?: boolean;
    readonly workflowKind?: FineJiraWorkflowKind;
    readonly docDir?: string;
  },
): string {
  const workflowKind =
    options?.workflowKind ??
    resolveJiraWorkflowKind({
      accountId: detail.accountId,
      round: detail.rounds?.[detail.rounds.length - 1],
    });
  if (workflowKind === "feature") {
    return buildJiraFeatureStartPrompt(detail, summaryFallback, {
      ...(options?.roundNumber !== undefined ? { roundNumber: options.roundNumber } : {}),
      ...(options?.baseBranch !== undefined ? { baseBranch: options.baseBranch } : {}),
      ...(options?.docDir !== undefined ? { docDir: options.docDir } : {}),
    });
  }

  const key = detail.key || summaryFallback?.key || "";
  const title = detail.summary || summaryFallback?.summary || "";
  const roundNumber = options?.roundNumber ?? (detail.rounds?.length ?? 0) + 1;
  const baseBranch = options?.baseBranch?.trim() || "release";
  const isReopened = options?.isReopened ?? roundNumber > 1;
  const lines: string[] = [
    isReopened
      ? `请按标准 Jira Bug 自动化流程处理 ${key}（第 ${roundNumber} 轮 · 测试打回，基线分支 ${baseBranch}）：`
      : `请按标准 Jira Bug 自动化流程处理 ${key}（第 ${roundNumber} 轮，基线分支 ${baseBranch}）：`,
    "",
    `- **账号 ID**：${detail.accountId}`,
    `- **单号**：${key}`,
    `- **标题**：${title}`,
    `- **链接**：${detail.url}`,
    `- **状态**：${detail.status}`,
  ];
  if (detail.priority) lines.push(`- **优先级**：${detail.priority}`);
  if (detail.pluginId) lines.push(`- **插件 ID**：${detail.pluginId}`);
  if (detail.reporter) lines.push(`- **报告人**：${detail.reporter}`);
  if (detail.assignee) lines.push(`- **当前经办人**：${detail.assignee}`);

  if (detail.descriptionMarkdown.trim().length > 0) {
    lines.push("", "## 问题描述", "", detail.descriptionMarkdown.trim());
  }

  if (detail.attachments.length > 0) {
    lines.push("", "## 现有附件");
    for (const att of detail.attachments.slice(0, 10)) {
      lines.push(`- ${att.filename} (id: ${att.id}, ${att.mimeType})`);
    }
  }

  if (detail.comments.length > 0) {
    lines.push("", "## 最近评论");
    for (const comment of detail.comments.slice(-5)) {
      const who = comment.author ?? "Unknown";
      lines.push(`- **${who}** (${comment.created.slice(0, 16).replace("T", " ")}):`);
      lines.push(`  ${comment.bodyMarkdown.replaceAll("\n", "\n  ")}`);
    }
  }

  lines.push(
    "",
    "## 执行要求",
    `1. 复现并确认是否为 Bug（非 Bug 则说明依据评论并流转；无法复现则通过 \`fine_jira_round_update\` 设 \`gate.kind = "cannot_reproduce"\` 暂停）。`,
    "2. 确认 Bug 后修复、补测试并自检 diff，构建部署到 `bi.release` 按工单步骤实机验收。",
    "3. 验收通过后用 `fine_jira_upload_attachments` 上传验收截图并用 `fine_jira_comment` 写清结论、步骤与图片引用，回读确认。",
    "4. 本地执行 OpenCodeReview 扫描，高危项必须清零（若改了已验收代码需重新部署复验并同步更新 Jira）。",
    `5. 合并前检查本地 \`${baseBranch}\` 工作区（含 staged / unstaged / untracked）。若不干净，保留现场并通过 \`fine_jira_round_update\` 设 \`gate.kind = "dirty_release"\` 列出改动文件暂停等待用户决定。`,
    `6. 本地 \`${baseBranch}\` 干净后先合并本地 \`${baseBranch}\`，再拉取并合并远程 \`${baseBranch}\`，推送成功后用 \`fine_jira_transition\` 流转至待测试验收并回读状态。`,
    "7. 每个关键阶段调用 `fine_jira_round_update` 更新进度与产物（stepUpdates / commentId / attachmentNames / highRiskCount / commitSha / archive）。",
  );
  return lines.join("\n");
}
