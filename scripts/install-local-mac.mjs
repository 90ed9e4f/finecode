import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const repoRoot = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
// oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone local installer script has no Effect runtime.
const arch = NodeOS.arch() === "x64" ? "x64" : "arm64";
const distSubdir = arch === "arm64" ? "mac-arm64" : "mac";
const builtAppPath = NodePath.join(repoRoot, "release", distSubdir, "FineCode.app");
const targetAppPath = "/Applications/FineCode.app";

function run(command, args, options = {}) {
  const result = NodeChildProcess.spawnSync(command, args, {
    cwd: repoRoot,
    stdio: "inherit",
    ...options,
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

console.log(`[install:mac] Building FineCode.app (${arch})...`);
run(process.execPath, [
  "scripts/build-desktop-artifact.ts",
  "--platform",
  "mac",
  "--target",
  "dir",
  "--arch",
  arch,
]);

if (!NodeFS.existsSync(builtAppPath)) {
  console.error(
    `[install:mac] Expected built app bundle at ${builtAppPath}, but it was not found.`,
  );
  process.exit(1);
}

// Gracefully quit any running packaged FineCode instance before replacing the bundle.
NodeChildProcess.spawnSync("osascript", ["-e", 'tell application "FineCode" to quit'], {
  stdio: "ignore",
});

// Give the server and Electron a brief moment to release locks cleanly.
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);

console.log(`[install:mac] Installing to ${targetAppPath}...`);
NodeFS.rmSync(targetAppPath, { recursive: true, force: true });
run("ditto", [builtAppPath, targetAppPath]);

console.log(`[install:mac] Launching ${targetAppPath}...`);
run("open", ["-a", targetAppPath]);
