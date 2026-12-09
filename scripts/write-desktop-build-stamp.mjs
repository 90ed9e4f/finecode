import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const scriptDir = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const repoRoot = NodePath.resolve(scriptDir, "..");
const desktopDistDir = NodePath.join(repoRoot, "apps/desktop/dist-electron");
const stampPath = NodePath.join(desktopDistDir, ".build-ready.json");

NodeFS.mkdirSync(desktopDistDir, { recursive: true });

const payload = JSON.stringify(
  {
    buildId: NodeCrypto.randomUUID(),
    builtAt: new Date().toISOString(),
  },
  null,
  2,
);

const tempPath = `${stampPath}.tmp.${process.pid}`;
NodeFS.writeFileSync(tempPath, `${payload}\n`, "utf8");
NodeFS.renameSync(tempPath, stampPath);
