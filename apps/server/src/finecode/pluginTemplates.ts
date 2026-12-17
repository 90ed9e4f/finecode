import type {
  FineHostLogEntry,
  FinePluginExtensionPoint,
  FinePluginScaffoldInput,
  FinePluginVerifyIssue,
} from "@t3tools/contracts";

function stripCdata(raw: string): string {
  return raw
    .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, "$1")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .trim();
}

function extractXmlTagText(xml: string, tag: string): string | null {
  const regex = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i");
  const match = regex.exec(xml);
  if (!match || match[1] === undefined) return null;
  const cleaned = stripCdata(match[1]);
  return cleaned.length > 0 ? cleaned : null;
}

function deriveCommonPackagePrefix(classNames: ReadonlyArray<string>): string | null {
  const packages = classNames
    .map((cls) => {
      const idx = cls.lastIndexOf(".");
      return idx > 0 ? cls.slice(0, idx) : "";
    })
    .filter((pkg) => pkg.length > 0);

  if (packages.length === 0) return null;
  let prefixParts = packages[0]!.split(".");
  for (const pkg of packages.slice(1)) {
    const parts = pkg.split(".");
    let commonLen = 0;
    while (
      commonLen < prefixParts.length &&
      commonLen < parts.length &&
      prefixParts[commonLen] === parts[commonLen]
    ) {
      commonLen++;
    }
    prefixParts = prefixParts.slice(0, commonLen);
  }
  return prefixParts.length >= 2 ? prefixParts.join(".") : packages[0]!;
}

export function parsePluginXml(xml: string): {
  readonly pluginId: string | null;
  readonly name: string | null;
  readonly version: string | null;
  readonly envVersion: string | null;
  readonly javaPackagePrefix: string | null;
  readonly extensionPoints: ReadonlyArray<FinePluginExtensionPoint>;
} {
  const withoutComments = xml.replace(/<!--[\s\S]*?-->/g, "");
  const pluginId = extractXmlTagText(withoutComments, "id");
  const name = extractXmlTagText(withoutComments, "name");
  const version = extractXmlTagText(withoutComments, "version");
  const envVersion = extractXmlTagText(withoutComments, "env-version");

  const extensionPoints: FinePluginExtensionPoint[] = [];
  const topLevelRegex =
    /<(function-recorder|lifecycle-monitor)\s+[^>]*class\s*=\s*["']([^"']+)["'][^>]*\/?>/gi;
  for (const match of withoutComments.matchAll(topLevelRegex)) {
    extensionPoints.push({
      section: "top-level",
      tag: match[1]!,
      className: match[2]!.trim(),
    });
  }

  const sectionNames = [
    "extra-core",
    "extra-decision",
    "extra-report",
    "extra-chart",
    "extra-platform",
  ];
  for (const section of sectionNames) {
    const secRegex = new RegExp(`<${section}(?:\\s[^>]*)?>([\\s\\S]*?)</${section}>`, "gi");
    for (const secMatch of withoutComments.matchAll(secRegex)) {
      const body = secMatch[1] ?? "";
      const tagRegex = /<([A-Za-z0-9_.-]+)\s+[^>]*class\s*=\s*["']([^"']+)["'][^>]*\/?>/g;
      for (const item of body.matchAll(tagRegex)) {
        extensionPoints.push({
          section,
          tag: item[1]!,
          className: item[2]!.trim(),
        });
      }
    }
  }

  const javaPackagePrefix =
    deriveCommonPackagePrefix(extensionPoints.map((ep) => ep.className)) ??
    (pluginId && pluginId.includes(".") ? pluginId : null);

  return {
    pluginId,
    name,
    version,
    envVersion,
    javaPackagePrefix,
    extensionPoints,
  };
}

function toUnicodePropertiesEscaped(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 127) {
      out += `\\u${code.toString(16).padStart(4, "0")}`;
    } else {
      out += ch;
    }
  }
  return out;
}

export function renderVerifyPluginMjs(): string {
  return `#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";

const root = process.cwd();
const errors = [];
const warnings = [];

function findPluginXml(dir, depth = 0) {
  const direct = path.join(dir, "plugin.xml");
  if (fs.existsSync(direct)) return direct;
  if (depth >= 2) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "build") continue;
    const found = findPluginXml(path.join(dir, entry.name), depth + 1);
    if (found) return found;
  }
  return null;
}

function walkJavaFiles(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJavaFiles(full, acc);
    else if (entry.isFile() && entry.name.endsWith(".java")) acc.push(full);
  }
  return acc;
}

const xmlPath = findPluginXml(root);
if (!xmlPath) {
  errors.push("[plugin-xml] plugin.xml not found in workspace.");
} else {
  const xml = fs.readFileSync(xmlPath, "utf8").replace(/<!--[\\s\\S]*?-->/g, "");
  for (const requiredTag of ["id", "name", "version", "env-version"]) {
    if (!new RegExp(\`<\${requiredTag}[\\\\s>]\`, "i").test(xml)) {
      errors.push(\`[plugin-xml] Missing required <\${requiredTag}> in \${path.relative(root, xmlPath)}\`);
    }
  }
  const pluginDir = path.dirname(xmlPath);
  const javaRoot = path.join(pluginDir, "src", "main", "java");
  if (fs.existsSync(javaRoot)) {
    for (const match of xml.matchAll(/class\\s*=\\s*["']([^"']+)["']/g)) {
      const cls = match[1].trim();
      const expectedJava = path.join(javaRoot, ...cls.split(".")) + ".java";
      if (!fs.existsSync(expectedJava) && cls.startsWith("com.")) {
        warnings.push(\`[plugin-xml] Registered class \${cls} not found in src/main/java (may come from dependency jar).\`);
      }
    }
    for (const javaFile of walkJavaFiles(javaRoot)) {
      const src = fs.readFileSync(javaFile, "utf8");
      const rel = path.relative(root, javaFile);
      if (/System\\.(out|err)\\.print/.test(src) || /\\.printStackTrace\\s*\\(/.test(src)) {
        errors.push(\`[logging-redline] \${rel}: Replace System.out/err or printStackTrace with FineLoggerFactory.getLogger().\`);
      }
      if (/@(Visualization|Identifier)\\s*\\([^)]*[\\u4e00-\\u9fff]/.test(src)) {
        warnings.push(\`[i18n-key] \${rel}: Hardcoded Chinese detected in @Visualization/@Identifier; prefer i18n key.\`);
      }
    }
  }
}

for (const w of warnings) console.warn("WARN:", w);
if (errors.length > 0) {
  for (const e of errors) console.error("ERROR:", e);
  process.exit(1);
}
console.log("FineCode plugin static checks passed.");
`;
}

export function renderDefaultT3Json(moduleName: string): string {
  return `${JSON.stringify(
    {
      $schema: "https://t3.codes/schema/t3.json",
      defaultThreadEnvMode: "worktree",
      scripts: [
        {
          name: "插件红线校验",
          command: "node .finecode/checks/verify-plugin.mjs",
          icon: "lint",
          runOnSettle: true,
        },
        {
          name: `构建插件 (${moduleName})`,
          command: "./gradlew build || gradle build",
          icon: "build",
        },
      ],
    },
    null,
    2,
  )}\n`;
}

function toPascalCase(slug: string): string {
  return slug
    .split(/[^a-zA-Z0-9]+/g)
    .filter((s) => s.length > 0)
    .map((s) => s[0]!.toUpperCase() + s.slice(1))
    .join("");
}

export function renderScaffoldFiles(
  input: FinePluginScaffoldInput,
): ReadonlyArray<{ readonly relativePath: string; readonly content: string }> {
  const pkgPath = input.javaPackage.replace(/\./g, "/");
  const prefix = toPascalCase(input.moduleName.replace(/^plugin-/, "")) || "FineCustom";
  const envVersion = input.product === "fdl-5.0" ? "5.0" : "11.0";
  const shortKey = input.moduleName
    .replace(/^plugin-/, "")
    .replace(/[^a-z0-9_]/gi, "_")
    .toLowerCase();
  const localeKeyTitle = `Plugin_${prefix}_Title`;

  const files: Array<{ readonly relativePath: string; readonly content: string }> = [];

  const extraCoreLines: string[] = [];
  const extraDecisionLines: string[] = [];

  if (input.includeLocale) {
    extraCoreLines.push(
      `        <LocaleFinder class="${input.javaPackage}.provider.${prefix}LocaleFinder"/>`,
    );
  }
  if (input.includePersistence !== "none") {
    extraCoreLines.push(
      `        <DBAccessProvider class="${input.javaPackage}.db.${prefix}DBAccessProvider"/>`,
    );
  }

  if (input.template === "bi-chart") {
    extraCoreLines.push(
      `        <CustomComponentProvider class="${input.javaPackage}.provider.${prefix}ChartProvider"/>`,
    );
  } else if (input.template === "bi-open-api") {
    extraCoreLines.push(
      `        <OpenClientAPIProvider class="${input.javaPackage}.provider.${prefix}APIProvider"/>`,
    );
  } else if (input.template === "bi-fullstack") {
    extraDecisionLines.push(
      `        <WebResourceProvider class="${input.javaPackage}.provider.${prefix}WebResourceProvider"/>`,
      `        <ControllerRegisterProvider class="${input.javaPackage}.controller.${prefix}ControllerRegister"/>`,
    );
  } else {
    extraDecisionLines.push(
      `        <ControllerRegisterProvider class="${input.javaPackage}.controller.${prefix}ControllerRegister"/>`,
    );
  }

  const pluginXml = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<plugin>
    <id>${input.pluginId}</id>
    <name><![CDATA[${input.displayName}]]></name>
    <active>yes</active>
    <version>1.0.0</version>
    <env-version>${envVersion}</env-version>
    <jartime>2026-11-30</jartime>
    <vendor>${process.env.FINECODE_PLUGIN_VENDOR?.trim() || "FineCode"}</vendor>
    <description><![CDATA[${input.displayName}]]></description>
    <change-notes><![CDATA[[2026-11-30] 初始化插件工程骨架]]></change-notes>
    <function-recorder class="${input.javaPackage}.provider.${prefix}LifecycleMonitor"/>
    <lifecycle-monitor class="${input.javaPackage}.provider.${prefix}LifecycleMonitor"/>
${extraCoreLines.length > 0 ? `    <extra-core>\n${extraCoreLines.join("\n")}\n    </extra-core>\n` : ""}${extraDecisionLines.length > 0 ? `    <extra-decision>\n${extraDecisionLines.join("\n")}\n    </extra-decision>\n` : ""}</plugin>
`;

  files.push({ relativePath: "plugin.xml", content: pluginXml });

  files.push({
    relativePath: "settings.gradle",
    content: `rootProject.name = '${input.moduleName}'\n`,
  });

  files.push({
    relativePath: "build.gradle",
    content: `plugins {
    id 'java'
}

group = '${input.javaPackage}'
version = '1.0.0'

java {
    sourceCompatibility = JavaVersion.VERSION_1_8
    targetCompatibility = JavaVersion.VERSION_1_8
}

tasks.withType(JavaCompile).configureEach {
    options.encoding = 'UTF-8'
}

tasks.register('packagePlugin', Zip) {
    dependsOn tasks.named('jar')
    archiveFileName = "fine-plugin-${input.pluginId}-\${project.version}.zip"
    destinationDirectory = layout.buildDirectory.dir('distributions')
    from('plugin.xml')
    from(tasks.named('jar'))
}

tasks.named('build') {
    dependsOn tasks.named('packagePlugin')
}
`,
  });

  files.push({
    relativePath: ".gitignore",
    content: `.gradle/\nbuild/\nout/\n.idea/\n*.iml\nnode_modules/\n.DS_Store\n`,
  });

  files.push({
    relativePath: `src/main/java/${pkgPath}/provider/${prefix}LifecycleMonitor.java`,
    content: `package ${input.javaPackage}.provider;

import com.fr.log.FineLoggerFactory;
import com.fr.plugin.context.PluginContext;
import com.fr.plugin.observer.inner.AbstractPluginLifecycleMonitor;
import com.fr.plugin.transform.FunctionRecorder;

@FunctionRecorder
public class ${prefix}LifecycleMonitor extends AbstractPluginLifecycleMonitor {
    @Override
    public void afterRun(PluginContext context) {
        FineLoggerFactory.getLogger().info("[${input.pluginId}] plugin started.");
    }

    @Override
    public void beforeStop(PluginContext context) {
        FineLoggerFactory.getLogger().info("[${input.pluginId}] plugin stopping.");
    }
}
`,
  });

  if (input.includeLocale) {
    files.push({
      relativePath: `src/main/java/${pkgPath}/provider/${prefix}LocaleFinder.java`,
      content: `package ${input.javaPackage}.provider;

import com.fr.stable.fun.impl.AbstractLocaleFinder;

public class ${prefix}LocaleFinder extends AbstractLocaleFinder {
    @Override
    public String find() {
        return "${pkgPath}/locale/LOCALE";
    }
}
`,
    });
    const zhContent = `${localeKeyTitle}=${toUnicodePropertiesEscaped(input.displayName)}\n`;
    files.push({
      relativePath: `src/main/resources/${pkgPath}/locale/LOCALE.properties`,
      content: zhContent,
    });
    files.push({
      relativePath: `src/main/resources/${pkgPath}/locale/LOCALE_zh_CN.properties`,
      content: zhContent,
    });
    files.push({
      relativePath: `src/main/resources/${pkgPath}/locale/LOCALE_en_US.properties`,
      content: `${localeKeyTitle}=${prefix} Plugin\n`,
    });
  }

  if (input.includeConfigClass) {
    files.push({
      relativePath: `src/main/java/${pkgPath}/config/${prefix}Config.java`,
      content: `package ${input.javaPackage}.config;

import com.fr.config.DefaultConfiguration;
import com.fr.config.Identifier;
import com.fr.config.Visualization;
import com.fr.config.holder.Conf;
import com.fr.config.holder.factory.Holders;
import com.fr.stable.StringUtils;

@Visualization(category = "${localeKeyTitle}")
public class ${prefix}Config extends DefaultConfiguration {
    private static volatile ${prefix}Config instance;

    @Identifier(value = "enabled", name = "${localeKeyTitle}")
    private Conf<Boolean> enabled = Holders.simple(true);

    @Identifier(value = "endpoint", name = "${localeKeyTitle}")
    private Conf<String> endpoint = Holders.simple(StringUtils.EMPTY);

    public static ${prefix}Config getInstance() {
        if (instance == null) {
            instance = new ${prefix}Config();
        }
        return instance;
    }

    public boolean isEnabled() {
        return enabled.get();
    }

    public void setEnabled(boolean value) {
        enabled.set(value);
    }

    public String getEndpoint() {
        return endpoint.get();
    }

    public void setEndpoint(String value) {
        endpoint.set(value);
    }
}
`,
    });
  }

  if (input.includePersistence !== "none") {
    files.push({
      relativePath: `src/main/java/${pkgPath}/db/${prefix}DBAccessProvider.java`,
      content: `package ${input.javaPackage}.db;

import com.fr.stable.db.fun.impl.AbstractDBAccessProvider;

public class ${prefix}DBAccessProvider extends AbstractDBAccessProvider {
    @Override
    public Class<?>[] getEntityClasses() {
        return new Class<?>[]{};
    }
}
`,
    });
  }

  if (input.template === "bi-fullstack" || input.template === "backend-spi") {
    files.push({
      relativePath: `src/main/java/${pkgPath}/controller/${prefix}ControllerRegister.java`,
      content: `package ${input.javaPackage}.controller;

import com.fr.decision.fun.impl.AbstractControllerRegisterProvider;

public class ${prefix}ControllerRegister extends AbstractControllerRegisterProvider {
    @Override
    public Class<?>[] getControllers() {
        return new Class<?>[]{${prefix}Controller.class};
    }
}
`,
    });
    files.push({
      relativePath: `src/main/java/${pkgPath}/controller/${prefix}Controller.java`,
      content: `package ${input.javaPackage}.controller;

import com.fr.decision.webservice.Response;
import com.fr.decision.webservice.annotation.LoginStatusChecker;
import com.fr.third.springframework.stereotype.Controller;
import com.fr.third.springframework.web.bind.annotation.RequestMapping;
import com.fr.third.springframework.web.bind.annotation.RequestMethod;
import com.fr.third.springframework.web.bind.annotation.ResponseBody;

@Controller
@RequestMapping("/${shortKey}")
@LoginStatusChecker
public class ${prefix}Controller {
    @RequestMapping(value = "/health", method = RequestMethod.GET)
    @ResponseBody
    public Response health() {
        return Response.ok("ok");
    }
}
`,
    });
  }

  if (input.template === "bi-fullstack") {
    files.push({
      relativePath: `src/main/java/${pkgPath}/provider/${prefix}WebResourceProvider.java`,
      content: `package ${input.javaPackage}.provider;

import com.fr.decision.fun.impl.AbstractWebResourceProvider;
import com.fr.decision.web.MainComponent;
import com.fr.web.struct.Atom;
import com.fr.web.struct.Component;
import com.fr.web.struct.Filter;
import com.fr.web.struct.browser.RequestClient;
import com.fr.web.struct.category.ScriptPath;
import com.fr.web.struct.category.StylePath;

public class ${prefix}WebResourceProvider extends AbstractWebResourceProvider {
    public static final Component PLUGIN_COMPONENT = new Component() {
        @Override
        public ScriptPath script(RequestClient req) {
            return ScriptPath.build("fine-plugin://${input.pluginId}/${pkgPath}/web/dist/index.js");
        }

        @Override
        public StylePath style(RequestClient req) {
            return StylePath.EMPTY;
        }

        @Override
        public Filter filter() {
            return () -> true;
        }
    };

    @Override
    public Atom attach() {
        return MainComponent.KEY;
    }

    @Override
    public Atom atom() {
        return PLUGIN_COMPONENT;
    }
}
`,
    });
    files.push({
      relativePath: "web-code/package.json",
      content: `${JSON.stringify(
        {
          name: `${input.moduleName}-web`,
          private: true,
          scripts: {
            build: "echo 'Configure webpack/rspack build to output into ../src/main/resources'",
          },
        },
        null,
        2,
      )}\n`,
    });
    files.push({
      relativePath: "web-code/src/index.ts",
      content: `// FineUI Model-View-Store entry for ${input.displayName} (${input.pluginId})
// static xtype prefix: bi.${shortKey}.*
export const PLUGIN_XTYPE_PREFIX = "bi.${shortKey}";
`,
    });
  } else if (input.template === "bi-chart") {
    files.push({
      relativePath: `src/main/java/${pkgPath}/provider/${prefix}ChartProvider.java`,
      content: `package ${input.javaPackage}.provider;

import com.finebi.conf.chart.AbstractCustomComponentProvider;

public class ${prefix}ChartProvider extends AbstractCustomComponentProvider {
    @Override
    public String getType() {
        return "${shortKey}_chart";
    }
}
`,
    });
    files.push({
      relativePath: `src/main/resources/${pkgPath}/config/config.json`,
      content: `${JSON.stringify({ chartType: `${shortKey}_chart`, chartStyle: {} }, null, 2)}\n`,
    });
  } else if (input.template === "bi-open-api") {
    files.push({
      relativePath: `src/main/java/${pkgPath}/provider/${prefix}APIProvider.java`,
      content: `package ${input.javaPackage}.provider;

import com.fr.plugin.transform.ExecuteFunctionRecord;
import com.fr.plugin.transform.FunctionRecorder;

@FunctionRecorder
public class ${prefix}APIProvider {
    @ExecuteFunctionRecord
    public String groupName() {
        return "${input.pluginId}";
    }
}
`,
    });
  }

  const agentsMd = `# ${input.displayName} (\`${input.moduleName}\`)

- **插件 ID**：\`${input.pluginId}\`
- **目标平台**：\`${input.product}\`
- **Java 根包**：\`${input.javaPackage}\`

## 架构与研发铁律

1. 修改扩展点或调用底座 API 前，先通过 \`fine_search_knowledge\` 检索确认方法签名与 \`plugin.xml\` 注册 Section。
2. 后端禁止 \`System.out\` / \`printStackTrace\`，统一使用 \`FineLoggerFactory.getLogger()\`。
3. 每次代码变更完成后必须通过 \`node .finecode/checks/verify-plugin.mjs\` 静态门禁，并通过宿主联调面板热部署验证零报错。
`;

  files.push({ relativePath: "AGENTS.md", content: agentsMd });
  files.push({ relativePath: "CLAUDE.md", content: agentsMd });
  files.push({ relativePath: "t3.json", content: renderDefaultT3Json(input.moduleName) });
  files.push({
    relativePath: ".finecode/checks/verify-plugin.mjs",
    content: renderVerifyPluginMjs(),
  });

  return files;
}

export function runInProcessPluginChecks(input: {
  readonly pluginXmlRelativePath: string | null;
  readonly pluginXmlContent: string | null;
  readonly javaFiles: ReadonlyArray<{ readonly relativePath: string; readonly content: string }>;
  readonly javaSourceRootExists: boolean;
  readonly javaClassExists: (className: string) => boolean;
}): ReadonlyArray<FinePluginVerifyIssue> {
  const issues: FinePluginVerifyIssue[] = [];

  if (!input.pluginXmlRelativePath || input.pluginXmlContent === null) {
    issues.push({
      severity: "error",
      rule: "plugin-xml-missing",
      file: "plugin.xml",
      message: "未找到 plugin.xml 清单文件。",
    });
    return issues;
  }

  const cleanedXml = input.pluginXmlContent.replace(/<!--[\s\S]*?-->/g, "");
  for (const tag of ["id", "name", "version", "env-version"]) {
    if (!new RegExp(`<${tag}[\\s>]`, "i").test(cleanedXml)) {
      issues.push({
        severity: "error",
        rule: "plugin-xml-required-tag",
        file: input.pluginXmlRelativePath,
        message: `plugin.xml 缺少必填标签 <${tag}>。`,
      });
    }
  }

  if (input.javaSourceRootExists) {
    for (const match of cleanedXml.matchAll(/class\s*=\s*["']([^"']+)["']/g)) {
      const cls = match[1]!.trim();
      if (cls.startsWith("com.") && !input.javaClassExists(cls)) {
        issues.push({
          severity: "warning",
          rule: "plugin-xml-class-check",
          file: input.pluginXmlRelativePath,
          message: `注册类 ${cls} 未在当前模块 src/main/java 中找到（请确认是否来自依赖 jar 或类名拼写错误）。`,
        });
      }
    }
  }

  for (const file of input.javaFiles) {
    if (
      /System\.(out|err)\.print/.test(file.content) ||
      /\.printStackTrace\s*\(/.test(file.content)
    ) {
      issues.push({
        severity: "error",
        rule: "logging-redline",
        file: file.relativePath,
        message:
          "禁止使用 System.out/err 或 printStackTrace()，请改用 FineLoggerFactory.getLogger()。",
      });
    }
    if (/@(Visualization|Identifier)\s*\([^)]*[\u4e00-\u9fff]/.test(file.content)) {
      issues.push({
        severity: "warning",
        rule: "i18n-hardcoded-chinese",
        file: file.relativePath,
        message: "@Visualization / @Identifier 中检测到中文硬编码，建议使用国际化 Key。",
      });
    }
  }

  return issues;
}

const LOG_HEADER_REGEX =
  /^(\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:[.,]\d{3})?)\s+(?:[^\s]+\s+)?(ERROR|WARN|INFO|SEVERE)\b(.*)$/i;

export function parseFilteredHostLogEntries(
  rawLogContent: string,
  packageFilter: string,
  maxEntries: number,
): ReadonlyArray<FineHostLogEntry> {
  const lines = rawLogContent.split(/\r?\n/);
  const blocks: Array<{
    readonly timestamp: string;
    readonly level: string;
    readonly summary: string;
    readonly lines: string[];
  }> = [];

  let current: {
    timestamp: string;
    level: string;
    summary: string;
    lines: string[];
  } | null = null;

  for (const line of lines) {
    const header = LOG_HEADER_REGEX.exec(line);
    if (header) {
      if (current) blocks.push(current);
      current = {
        timestamp: header[1]!,
        level: header[2]!.toUpperCase(),
        summary: header[3]!.trim().slice(0, 240),
        lines: [line],
      };
    } else if (current) {
      if (current.lines.length < 60) {
        current.lines.push(line);
      }
    }
  }
  if (current) blocks.push(current);

  const normalizedFilter = packageFilter.trim().toLowerCase();
  const matched = blocks.filter((block) => {
    const full = block.lines.join("\n").toLowerCase();
    if (normalizedFilter.length > 0) {
      return full.includes(normalizedFilter);
    }
    return block.level === "ERROR" || block.level === "SEVERE";
  });

  const cap = Math.max(1, Math.min(maxEntries, 50));
  return matched
    .slice(-cap)
    .toReversed()
    .map((block) => ({
      timestamp: block.timestamp,
      level: block.level,
      summary: block.summary,
      stackTrace: block.lines.join("\n").slice(0, 4_000),
    }));
}
