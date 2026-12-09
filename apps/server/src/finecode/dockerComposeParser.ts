import type {
  FineDockerConfig,
  FineDockerServiceRuntime,
  FineHostParseComposeResult,
} from "@t3tools/contracts";
import * as Yaml from "yaml";

function dirName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").replace(/\/+$/, "");
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return ".";
  if (idx === 0) return "/";
  return normalized.slice(0, idx);
}

function baseName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").replace(/\/+$/, "");
  const idx = normalized.lastIndexOf("/");
  return idx < 0 ? normalized : normalized.slice(idx + 1);
}

function resolveRelativePath(baseDir: string, relative: string): string {
  const cleanRel = relative.replace(/\\/g, "/");
  if (cleanRel.startsWith("/")) return cleanRel;
  const parts = baseDir.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  for (const seg of cleanRel.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (parts.length > 1) parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join("/") || "/";
}

export const DEFAULT_FINE_DOCKER_CONFIG: FineDockerConfig = {
  composeFilePath: "",
  composeProjectName: "",
  sharedInfraComposePath: "",
  finebiServiceName: "finebi",
  finebiContainerName: "",
  finebiImage: "",
  webrootVolumeName: "",
  containerWebrootPath: "/usr/local/tomcat/webapps/webroot",
  aiServiceName: "ai",
  aiContainerName: "",
  aiHealthUrl: "",
  aiImage: "",
  parserServiceName: "parser",
  parserContainerName: "",
  parserHealthUrl: "",
  parserImage: "",
  doraCallbackAddress: "http://finebi:8080/webroot/decision",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function extractHostPort(
  portsValue: unknown,
  preferredContainerPorts: ReadonlyArray<number>,
): string {
  if (!Array.isArray(portsValue)) return "";

  const candidates: Array<{ readonly hostPort: string; readonly containerPort: number }> = [];

  for (const item of portsValue) {
    if (typeof item === "string") {
      const cleaned = item.split("/")[0]?.trim() ?? "";
      const parts = cleaned.split(":");
      if (parts.length === 2) {
        const hostPort = parts[0]!.trim();
        const containerPort = Number.parseInt(parts[1]!.trim(), 10);
        if (/^\d+$/.test(hostPort) && Number.isFinite(containerPort)) {
          candidates.push({ hostPort, containerPort });
        }
      } else if (parts.length >= 3) {
        const hostPort = parts[parts.length - 2]!.trim();
        const containerPort = Number.parseInt(parts[parts.length - 1]!.trim(), 10);
        if (/^\d+$/.test(hostPort) && Number.isFinite(containerPort)) {
          candidates.push({ hostPort, containerPort });
        }
      }
    } else if (isRecord(item)) {
      const published = String(item["published"] ?? "").trim();
      const target = Number(item["target"] ?? Number.NaN);
      if (/^\d+$/.test(published) && Number.isFinite(target)) {
        candidates.push({ hostPort: published, containerPort: target });
      }
    }
  }

  for (const preferred of preferredContainerPorts) {
    const match = candidates.find((c) => c.containerPort === preferred);
    if (match) return match.hostPort;
  }
  return candidates[0]?.hostPort ?? "";
}

function resolveWebrootMount(
  volumesValue: unknown,
  topVolumes: Record<string, unknown>,
  composeProjectName: string,
  composeDir: string,
): { readonly volumeName: string; readonly containerWebrootPath: string } {
  const fallback = {
    volumeName: "",
    containerWebrootPath: "/usr/local/tomcat/webapps/webroot",
  };
  if (!Array.isArray(volumesValue)) return fallback;

  for (const entry of volumesValue) {
    let source = "";
    let target = "";
    if (typeof entry === "string") {
      const parts = entry.split(":");
      if (parts.length >= 2) {
        source = parts[0]!.trim();
        target = parts[1]!.trim();
      }
    } else if (isRecord(entry)) {
      source = asString(entry["source"]);
      target = asString(entry["target"]);
    }

    if (!target || !target.toLowerCase().includes("webroot")) continue;

    if (source.startsWith("/") || source.startsWith("./") || source.startsWith("../")) {
      return {
        volumeName: resolveRelativePath(composeDir, source),
        containerWebrootPath: target,
      };
    }

    const declared = topVolumes[source];
    if (isRecord(declared)) {
      const explicitName = asString(declared["name"]);
      if (explicitName) {
        return { volumeName: explicitName, containerWebrootPath: target };
      }
      if (declared["external"] === true) {
        return { volumeName: source, containerWebrootPath: target };
      }
    }

    return {
      volumeName: composeProjectName ? `${composeProjectName}_${source}` : source,
      containerWebrootPath: target,
    };
  }

  return fallback;
}

export interface ParsedComposeDocument {
  readonly result: FineHostParseComposeResult;
  readonly candidateSharedInfraPath: string | null;
}

export function parseComposeDocument(
  rawText: string,
  composeFilePath: string,
): ParsedComposeDocument {
  const parsed: unknown = Yaml.parse(rawText);
  if (!isRecord(parsed) || !isRecord(parsed["services"])) {
    throw new Error("Compose 文件缺少 services 字段或格式无效。");
  }

  const composeDir = dirName(composeFilePath);
  const composeProjectName = asString(parsed["name"]) || baseName(composeDir);
  const services = parsed["services"];
  const topVolumes = isRecord(parsed["volumes"]) ? parsed["volumes"] : {};
  const topNetworks = isRecord(parsed["networks"]) ? parsed["networks"] : {};
  const detectedServices = Object.keys(services);

  const findServiceKey = (
    exactNames: ReadonlyArray<string>,
    predicate: (key: string, image: string) => boolean,
  ): string => {
    for (const exact of exactNames) {
      if (exact in services) return exact;
    }
    for (const [key, rawSvc] of Object.entries(services)) {
      const image = isRecord(rawSvc) ? asString(rawSvc["image"]).toLowerCase() : "";
      if (predicate(key.toLowerCase(), image)) return key;
    }
    return "";
  };

  const finebiKey = findServiceKey(
    ["finebi", "bi", "tomcat"],
    (key, image) =>
      (key.includes("finebi") || image.includes("finebi")) &&
      !key.includes("ai") &&
      !key.includes("parser") &&
      !image.includes("fine-ai") &&
      !image.includes("parser"),
  );
  const aiKey = findServiceKey(
    ["ai", "fine-ai", "dora-ai"],
    (key, image) =>
      (key === "ai" || key.endsWith("-ai") || image.includes("fine-ai")) &&
      !key.includes("parser") &&
      !image.includes("parser"),
  );
  const parserKey = findServiceKey(
    ["parser", "fine-chat-bi-parser", "dora-parser"],
    (key, image) => key.includes("parser") || image.includes("parser"),
  );

  const finebiSvc = finebiKey && isRecord(services[finebiKey]) ? services[finebiKey] : null;
  const aiSvc = aiKey && isRecord(services[aiKey]) ? services[aiKey] : null;
  const parserSvc = parserKey && isRecord(services[parserKey]) ? services[parserKey] : null;

  const finebiHostPort = finebiSvc ? extractHostPort(finebiSvc["ports"], [8080, 37799]) : "";
  const aiHostPort = aiSvc ? extractHostPort(aiSvc["ports"], [7666]) : "";
  const parserHostPort = parserSvc ? extractHostPort(parserSvc["ports"], [8666]) : "";

  const webrootMount = finebiSvc
    ? resolveWebrootMount(finebiSvc["volumes"], topVolumes, composeProjectName, composeDir)
    : { volumeName: "", containerWebrootPath: "/usr/local/tomcat/webapps/webroot" };

  const finebiServiceName = finebiKey || "finebi";
  const finebiContainerName = finebiSvc
    ? asString(finebiSvc["container_name"]) || `${composeProjectName}-${finebiServiceName}-1`
    : "";
  const aiContainerName = aiSvc
    ? asString(aiSvc["container_name"]) || `${composeProjectName}-${aiKey}-1`
    : "";
  const parserContainerName = parserSvc
    ? asString(parserSvc["container_name"]) || `${composeProjectName}-${parserKey}-1`
    : "";

  const serverUrl = finebiHostPort
    ? `http://localhost:${finebiHostPort}/webroot/decision`
    : "http://localhost:8080/webroot/decision";
  const aiHealthUrl = aiHostPort ? `http://localhost:${aiHostPort}/v1/alive` : "";
  const parserHealthUrl = parserHostPort ? `http://localhost:${parserHostPort}/api/v1/alive` : "";

  const usesSharedNetwork = Object.entries(topNetworks).some(([netKey, rawNet]) => {
    const netName = isRecord(rawNet) ? asString(rawNet["name"]) : "";
    const isExternal = isRecord(rawNet) && Boolean(rawNet["external"]);
    return (
      isExternal ||
      netKey === "shared-data" ||
      netName === "finebi-data" ||
      netKey === "finebi-data"
    );
  });

  const candidateSharedInfraPath = usesSharedNetwork
    ? resolveRelativePath(composeDir, "../local-infra/compose.yaml")
    : null;

  const suggestedName = finebiHostPort
    ? `${composeProjectName} (:${finebiHostPort})`
    : composeProjectName;

  const docker: FineDockerConfig = {
    composeFilePath,
    composeProjectName,
    sharedInfraComposePath: "",
    finebiServiceName,
    finebiContainerName,
    finebiImage: finebiSvc ? asString(finebiSvc["image"]) : "",
    webrootVolumeName: webrootMount.volumeName,
    containerWebrootPath: webrootMount.containerWebrootPath,
    aiServiceName: aiKey,
    aiContainerName,
    aiHealthUrl,
    aiImage: aiSvc ? asString(aiSvc["image"]) : "",
    parserServiceName: parserKey,
    parserContainerName,
    parserHealthUrl,
    parserImage: parserSvc ? asString(parserSvc["image"]) : "",
    doraCallbackAddress: `http://${finebiServiceName}:8080/webroot/decision`,
  };

  return {
    result: {
      suggestedName,
      serverUrl,
      docker,
      detectedServices,
    },
    candidateSharedInfraPath,
  };
}

export function updateComposeImages(
  rawText: string,
  updates: {
    readonly aiServiceName?: string | undefined;
    readonly aiImage?: string | undefined;
    readonly parserServiceName?: string | undefined;
    readonly parserImage?: string | undefined;
  },
): { readonly content: string; readonly updatedServices: ReadonlyArray<string> } {
  const trimmedStart = rawText.trimStart();
  const updatedServices: string[] = [];

  if (trimmedStart.startsWith("{")) {
    const parsed: unknown = Yaml.parse(rawText);
    if (!isRecord(parsed) || !isRecord(parsed["services"])) {
      throw new Error("Compose JSON 文件缺少 services 字段。");
    }
    const services = parsed["services"];

    if (updates.aiServiceName && updates.aiImage) {
      const svc = services[updates.aiServiceName];
      if (!isRecord(svc)) {
        throw new Error(`Compose 文件中未找到 AI 服务 '${updates.aiServiceName}'。`);
      }
      svc["image"] = updates.aiImage;
      updatedServices.push(updates.aiServiceName);
    }

    if (updates.parserServiceName && updates.parserImage) {
      const svc = services[updates.parserServiceName];
      if (!isRecord(svc)) {
        throw new Error(`Compose 文件中未找到 Parser 服务 '${updates.parserServiceName}'。`);
      }
      svc["image"] = updates.parserImage;
      updatedServices.push(updates.parserServiceName);
    }

    return {
      content: `${JSON.stringify(parsed, null, 2)}\n`,
      updatedServices,
    };
  }

  const doc = Yaml.parseDocument(rawText);
  if (updates.aiServiceName && updates.aiImage) {
    if (!doc.hasIn(["services", updates.aiServiceName])) {
      throw new Error(`Compose 文件中未找到 AI 服务 '${updates.aiServiceName}'。`);
    }
    doc.setIn(["services", updates.aiServiceName, "image"], updates.aiImage);
    updatedServices.push(updates.aiServiceName);
  }
  if (updates.parserServiceName && updates.parserImage) {
    if (!doc.hasIn(["services", updates.parserServiceName])) {
      throw new Error(`Compose 文件中未找到 Parser 服务 '${updates.parserServiceName}'。`);
    }
    doc.setIn(["services", updates.parserServiceName, "image"], updates.parserImage);
    updatedServices.push(updates.parserServiceName);
  }

  return {
    content: doc.toString(),
    updatedServices,
  };
}

export function parseDockerComposePsOutput(
  stdout: string,
): ReadonlyArray<FineDockerServiceRuntime> {
  const trimmed = stdout.trim();
  if (!trimmed) return [];

  const rawItems: unknown[] = [];
  if (trimmed.startsWith("[")) {
    const parsed: unknown = Yaml.parse(trimmed);
    if (Array.isArray(parsed)) {
      rawItems.push(...parsed);
    }
  } else {
    for (const line of trimmed.split(/\r?\n/)) {
      const clean = line.trim();
      if (!clean) continue;
      try {
        rawItems.push(Yaml.parse(clean));
      } catch {
        // Ignore non-JSON warning lines emitted by docker compose
      }
    }
  }

  const runtimes: FineDockerServiceRuntime[] = [];
  for (const item of rawItems) {
    if (!isRecord(item)) continue;
    const service = asString(item["Service"]) || asString(item["service"]);
    const containerName = asString(item["Name"]) || asString(item["name"]);
    const state = asString(item["State"]) || asString(item["state"]) || "unknown";
    const healthRaw = asString(item["Health"]) || asString(item["health"]);
    const image = asString(item["Image"]) || asString(item["image"]);
    let ports = asString(item["Ports"]) || asString(item["ports"]);
    if (!ports && Array.isArray(item["Publishers"])) {
      const mapped: string[] = [];
      for (const pub of item["Publishers"]) {
        if (!isRecord(pub)) continue;
        const publishedPort = Number(pub["PublishedPort"] ?? 0);
        const targetPort = Number(pub["TargetPort"] ?? 0);
        if (publishedPort > 0 && targetPort > 0) {
          mapped.push(`${publishedPort}->${targetPort}`);
        }
      }
      ports = mapped.join(", ");
    }
    runtimes.push({
      service: service || containerName,
      containerName,
      state,
      health: healthRaw || null,
      image,
      ports,
    });
  }
  return runtimes;
}
