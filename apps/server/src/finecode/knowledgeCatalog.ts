import type { FineKnowledgeDomain, FineKnowledgeHit } from "@t3tools/contracts";

export const DEFAULT_HARNESS_GIT_URL = "";

export const SEED_GLOBAL_RULES_MD = `# FineCode 帆软产品插件研发全局基线铁律

1. **严禁盲猜底座 API 与扩展点**：凡涉及帆软平台接口（Provider / SPI / Kit / FineUI 组件），编码前必须先调用 \`fine_search_knowledge\` 或底座洞察技能确认类全限定名、方法签名与 \`plugin.xml\` 注册 Section。
2. **日志与异常红线**：后端严禁使用 \`System.out\` / \`System.err\` 或 \`e.printStackTrace()\`，统一使用 \`FineLoggerFactory.getLogger()\` 记录上下文。
3. **配置与持久化隔离**：系统配置项继承 \`DefaultConfiguration\` 并配合 \`Conf<T>\` + \`Holders\`；业务配置表走 \`finedb\`（\`DBAccessProvider\`），运行流水/埋点日志表走 \`logdb\`（\`MetricRegistry\` / \`AbstractMessage\`），严禁混存。
4. **国际化规范**：\`@Visualization\`、\`@Identifier\` 及前端文案严禁中文硬编码，统一使用国际化 Key 并在 \`LOCALE*.properties\` 中使用 Unicode 转义维护中英文。
5. **交付闭环标准（Definition of Done）**：修改完成后必须执行 \`fine_plugin_verify_and_build\` 通过静态红线门禁与打包校验；绑定了项目调试环境（Docker Compose / 本地 / 远程）时，调用 \`fine_plugin_deploy\` 热更新并调用 \`fine_host_logs\` 确认当前插件包名下零加载报错。
6. **本地 Docker 环境与组件升级规范**：FineCode 已内置 \`finebi-docker-deploy\`（FineBI Docker 编排/克隆/产品 JAR 升级与 SHA-256 验收）、\`dora-local-deploy\`（Dora/FineAI/Parser 部署、共享 PG 与版本升级验收）和 \`finebi-plugin-deploy\`（HTTP SSO 插件安装与原位更新）三套技能，以及 \`fine_docker_status\` / \`fine_docker_deploy\` / \`fine_docker_upgrade_jars\` / \`fine_docker_upgrade_dora\` MCP 工具；执行环境启停、产品 JAR 替换或 Dora 升级前务必遵循先备份、不执行 \`down -v\`、校验哈希与回调匹配的原则。
`;

export const SEED_SCOPED_RULES: ReadonlyArray<{
  readonly fileName: string;
  readonly content: string;
}> = [
  {
    fileName: "plugin-xml.md",
    content: `---
paths:
  - "**/plugin.xml"
---
# plugin.xml 注册规范

- 顶层必须包含 \`<id>\`、\`<name>\`、\`<active>yes</active>\`、\`<version>\`、\`<env-version>\`、\`<jartime>\`、\`<vendor>\`、\`<description>\`、\`<change-notes>\`。
- \`<function-recorder>\` 与 \`<lifecycle-monitor>\` 位于顶层节点，不放入 \`<extra-*>\`。
- \`LocaleFinder\`、\`DBAccessProvider\`、\`CustomComponentProvider\`、\`OpenClientAPIProvider\`、\`FunctionDefineProvider\` 注册在 \`<extra-core>\`。
- \`ControllerRegisterProvider\`、\`WebResourceProvider\`、\`GlobalRequestFilterProvider\`、\`HttpHandlerProvider\`、\`SystemOptionProvider\`、\`DecisionDBAccessProvider\` 注册在 \`<extra-decision>\`。
`,
  },
  {
    fileName: "fineui-frontend.md",
    content: `---
paths:
  - "**/web-code/**/*.{ts,tsx,js,jsx,less}"
  - "**/*-webui/**/*.{ts,tsx,js,jsx,less}"
---
# FineBI / FineUI 前端插件规范

- 组件 \`static xtype\` 必须全局唯一并携带插件专属前缀（如 \`bi.<plugin>.<feature>\`，Model 为 \`bi.model.<plugin>.<feature>\`）。
- Webpack 构建必须将 \`@fui/core\`、\`@fui/materials\`、\`jquery\` 声明为 \`externals\`，禁止打包进插件 bundle。
- 优先通过 \`BI.config('bi.provider.xxx', ...)\` 与 \`point()\` 扩展产品行为，避免直接散落 DOM MutationObserver。
- 自定义组件/图表挂载前必须显式校验宽高与数据空态，数据不满足时渲染友好提示，禁止抛未捕获异常阻塞仪表板。
`,
  },
  {
    fileName: "finedb-logdb.md",
    content: `---
paths:
  - "**/entity/**/*.java"
  - "**/dao/**/*.java"
  - "**/db/**/*.java"
---
# 帆软插件持久层双通道隔离规范

- **配置库 (finedb)**：仅存低频元数据与插件配置实体（继承 \`BaseEntity\`，通过 \`DBAccessProvider\` 注册实体类并使用 \`DAOProvider\` / \`BaseDAO\` 读写），表名必须加插件前缀。
- **日志库 (logdb)**：高频运行流水、审计记录、指标统计必须走 \`logdb\`（定义 \`AbstractMessage\` 子类并通过 \`StableKeyArgsProvider\` / \`MetricRegistry\` 注册），严禁高频写入 \`finedb\` 导致主配置库锁表膨胀。
`,
  },
  {
    fileName: "i18n-locale.md",
    content: `---
paths:
  - "**/*.properties"
  - "**/config/**/*.java"
---
# 插件多语言与配置项规范

- \`LOCALE.properties\` 与 \`LOCALE_zh_CN.properties\` 中的非 ASCII 中文字符必须使用小写 \`\\uXXXX\` Unicode 转义格式。
- 新增配置项使用 \`Holders.simple(...)\` 声明默认值，\`@Identifier\` 的 \`name\` 与 \`description\` 必须绑定对应的国际化 Key。
`,
  },
];

export const SEED_SKILLS: ReadonlyArray<{
  readonly name: string;
  readonly content: string;
}> = [
  {
    name: "finecode-plugin-navigator",
    content: `---
name: finecode-plugin-navigator
description: 帆软插件任务前置规划器（同时支持新建插件与指标树等存量大插件迭代）。在开始复杂特性开发或跨层缺陷排查前激活，先调用知识库检索底座扩展点与当前工程结构，再输出带真实类引用的分步方案。
---
# 帆软插件任务前置导航流程

1. 调用 \`fine_plugin_inspect\` 获取当前插件工程的 \`plugin.xml\` 已注册扩展点、包名前缀与前端工程目录。
2. 提取需求中的底座能力关键词，调用 \`fine_search_knowledge\` 查询匹配的 Provider 接口、常用平台 API 与 FineUI 前端扩展钩子。
3. 若涉及 FineBI 7.0 内部计算/联动链路，结合底座源码调用链确认输入输出契约。
4. 先向开发者输出简明改动清单（涉及的扩展点、前后端 DTO 变更、兼容风险），确认后再执行编码、\`fine_plugin_verify_and_build\` 与 \`fine_plugin_deploy\` 闭环。
`,
  },
];

export const BUILTIN_KNOWLEDGE_ITEMS: ReadonlyArray<FineKnowledgeHit> = [
  {
    domain: "extension",
    title: "CustomComponentProvider (AbstractCustomComponentProvider)",
    subtitle: "section: extra-core | FineBI 自定义仪表板组件/图表注册核心接口",
    snippet:
      '<extra-core><CustomComponentProvider class="com.finebi.plugin.xxx.CustomChartProvider"/></extra-core>：继承 AbstractCustomComponentProvider，实现 getType()、config()、getPreviewPageHTML()、previewClient()，配合 AssembleComponent 加载 fine-plugin:// 静态资源。',
  },
  {
    domain: "extension",
    title: "WebResourceProvider (AbstractWebResourceProvider)",
    subtitle: "section: extra-decision | 向决策平台/BI指定页面注入前端 JS/CSS 资源",
    snippet:
      '<extra-decision><WebResourceProvider class="com.finebi.plugin.xxx.WebResource"/></extra-decision>：attach() 指定目标挂载页（如 MainComponent.KEY、DocEditComponent.KEY、ModelComponent.KEY），atom() 返回自定义 Component.KEY。',
  },
  {
    domain: "extension",
    title: "ControllerRegisterProvider",
    subtitle:
      "section: extra-decision | 注册自定义 Spring MVC Controller HTTP 路由 (674+ 插件使用)",
    snippet:
      '<extra-decision><ControllerRegisterProvider class="com.fr.plugin.xxx.MyControllerRegister"/></extra-decision>：getControllers() 返回标注 @RequestMapping / @LoginStatusChecker 的 Controller 类数组。',
  },
  {
    domain: "extension",
    title: "DBAccessProvider & DecisionDBAccessProvider",
    subtitle: "section: extra-core / extra-decision | finedb 配置库自定义 Hibernate 实体表注册",
    snippet:
      '<extra-core><DBAccessProvider class="com.fr.plugin.xxx.MyDBAccessProvider"/></extra-core>：getEntityClasses() 返回继承 BaseEntity 的实体类；仅用于低频配置数据，高频流水请改用 logdb。',
  },
  {
    domain: "extension",
    title: "OpenClientAPIProvider (AbstractAPICallerProvider)",
    subtitle: "section: extra-core | FineBI 开放平台新增标准 HTTP API 端点",
    snippet:
      '<extra-core><OpenClientAPIProvider class="com.finebi.plugin.xxx.MyAPIProvider"/></extra-core>：三层结构：AbstractAPICallerProvider (registerCallers) -> AbstractAPILoader (path/RequestType) -> AbstractAPICaller (call)。',
  },
  {
    domain: "extension",
    title: "GlobalRequestFilterProvider / EmbedRequestFilterProvider",
    subtitle: "section: extra-decision | 全局请求鉴权、SSO 单点拦截与过滤器",
    snippet:
      '<extra-decision><GlobalRequestFilterProvider class="com.fr.plugin.xxx.MyAuthFilter"/></extra-decision>：实现拦截匹配规则与 doFilter 逻辑。',
  },
  {
    domain: "extension",
    title: "LocaleFinder (AbstractLocaleFinder)",
    subtitle: "section: extra-core | 插件多语言国际化资源包注册 (731+ 插件使用)",
    snippet:
      '<extra-core><LocaleFinder class="com.fr.plugin.xxx.PluginLocaleFinder"/></extra-core>：find() 返回类路径下 locale/LOCALE（不含 .properties 后缀）。',
  },
  {
    domain: "extension",
    title: "FunctionDefineProvider / AbstractFunction",
    subtitle: "section: extra-core | 自定义报表与 BI 公式函数扩展",
    snippet:
      "继承 AbstractFunction 实现 run(Object[] args)，通过 FunctionGroup 或 FunctionDefineProvider 注册并在 plugin.xml 声明 function-recorder。",
  },
  {
    domain: "extension",
    title: "SystemOptionProvider",
    subtitle: "section: extra-decision | 在管理系统侧边栏注册插件专属管理配置页面",
    snippet:
      '<extra-decision><SystemOptionProvider class="com.fr.plugin.xxx.MySystemOption"/></extra-decision>：指定父菜单节点、权限项与前端入口 xtype。',
  },
  {
    domain: "api",
    title: "DefaultConfiguration + Conf<T> + Holders.simple",
    subtitle: "com.fr.config.DefaultConfiguration | 插件标准系统配置持久化 (1,046+ 插件调用)",
    snippet:
      '@Visualization(category = "Plugin-Config_Title") 继承 DefaultConfiguration；字段使用 @Identifier 配合 private Conf<String> endpoint = Holders.simple(StringUtils.EMPTY); 通过 MarketConfig / ConfigurationContext 读取单例。',
  },
  {
    domain: "api",
    title: "FineLoggerFactory.getLogger()",
    subtitle: "com.fr.log.FineLoggerFactory | 帆软标准日志接口 (19,500+ 调用)",
    snippet:
      "FineLoggerFactory.getLogger().info/warn/error(...)：日志自动写入 webroot/logs/fanruan.log，支持按插件包名前缀在 FineCode 联调中心靶向捕获异常堆栈。",
  },
  {
    domain: "api",
    title: "UserService.getInstance() & LoginService.getInstance()",
    subtitle:
      "com.fr.decision.webservice.v10.user.UserService / login.LoginService | 用户与登录态服务",
    snippet:
      "UserService.getInstance().getUserByUserName(username) 查询决策用户；LoginService.getInstance().login(req, res, username) 签发登录令牌。",
  },
  {
    domain: "api",
    title: "QueryFactory.create() & RestrictionFactory.eq()",
    subtitle: "com.fr.data.dao / com.fr.stable.db | finedb 标准条件查询构造器",
    snippet:
      'QueryCondition condition = QueryFactory.create().addRestriction(RestrictionFactory.eq("tenantId", id)); 配合 DAO 执行分页或列表查询。',
  },
  {
    domain: "frontend",
    title: "FineUI @model / @store / @shortcut 组件三件套",
    subtitle: "@fui/core | FineBI 复杂插件前端工程标准状态与视图架构",
    snippet:
      "@model() 定义 state/computed/actions (static xtype = 'bi.model.<plugin>.xxx')；@shortcut() @store(MyModel) 继承 BI.Widget 定义 render()，使用 bi.vtape / bi.htape / bi.left_right_vertical_adapt 布局。",
  },
  {
    domain: "frontend",
    title: "BI.config(providerKey, fn) 与 point() 方法钩子拦截",
    subtitle: "@fui/core | 无侵入扩展 FineBI 原生组件、菜单、常量与 Model 行为",
    snippet:
      "import { config, point } from '@fui/core'; config('bi.provider.xxx', (p) => p.inject(...)); point('bi.model.xxx', 'actionName', { after() { ... } });",
  },
  {
    domain: "frontend",
    title: "BIPlugin.init(render) 自定义图表与画布组件协议",
    subtitle: "FineBI 自定义组件数据映射与配置面板读取协议",
    snippet:
      "new BIPlugin().init((data, config, saveSession, closeSession, extension) => { ... })；数据按列存储于 data.dataModels[0].colData[colIdx][rowIdx]，字段映射位于 data.dataMapping。",
  },
];

function tokenizeQuery(query: string): ReadonlyArray<string> {
  const lowered = query.toLowerCase().trim();
  if (!lowered) return [];
  const rawTokens = lowered.split(/[\s,.;:/\\|()[\]{}<>"'`_-]+/g).filter((t) => t.length > 0);
  // Keep 2-char CJK bigrams so Chinese phrases like "指标树配置" match partial terms like "配置".
  const cjkBigrams: string[] = [];
  const cjkRuns = lowered.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const run of cjkRuns) {
    for (let i = 0; i < run.length - 1; i++) {
      cjkBigrams.push(run.slice(i, i + 2));
    }
  }
  return [...new Set([...rawTokens, ...cjkBigrams])];
}

export function scoreKnowledgeItems(
  items: ReadonlyArray<FineKnowledgeHit>,
  query: string,
  domain: FineKnowledgeDomain,
  limit: number,
): ReadonlyArray<FineKnowledgeHit> {
  const tokens = tokenizeQuery(query);
  const loweredQuery = query.toLowerCase().trim();
  const scored: Array<{ readonly item: FineKnowledgeHit; readonly score: number }> = [];

  for (const item of items) {
    if (domain !== "all" && item.domain !== domain) continue;
    const titleLower = item.title.toLowerCase();
    const subtitleLower = item.subtitle.toLowerCase();
    const snippetLower = item.snippet.toLowerCase();

    let score = 0;
    if (titleLower.includes(loweredQuery)) score += 12;
    if (subtitleLower.includes(loweredQuery)) score += 6;
    if (snippetLower.includes(loweredQuery)) score += 4;

    for (const token of tokens) {
      if (titleLower.includes(token)) score += 5;
      if (subtitleLower.includes(token)) score += 2.5;
      if (snippetLower.includes(token)) score += 1.5;
    }

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  return scored
    .toSorted((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(limit, 25)))
    .map((entry) => entry.item);
}

/** Parses simple RFC-4180 CSV rows so synced plugin-forge CSV catalogs can be searched without Python. */
export function parseCsvRecords(content: string): ReadonlyArray<Readonly<Record<string, string>>> {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\n") {
      currentRow.push(currentField.replace(/\r$/, ""));
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.replace(/\r$/, ""));
    rows.push(currentRow);
  }

  const header = rows[0];
  if (!header || header.length === 0) return [];
  const records: Array<Record<string, string>> = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r]!;
    if (row.length === 1 && row[0] === "") continue;
    const record: Record<string, string> = {};
    for (let c = 0; c < header.length; c++) {
      const key = header[c]?.trim();
      if (key) record[key] = row[c] ?? "";
    }
    records.push(record);
  }
  return records;
}
