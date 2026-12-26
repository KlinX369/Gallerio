const { spawn } = require("node:child_process");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const npmCli = process.env.npm_execpath;
const npmCommand = npmCli ? process.execPath : (process.platform === "win32" ? "npm.cmd" : "npm");
const npmPrefixArgs = npmCli ? [npmCli] : [];
const children = [];
const backend = spawn(npmCommand, [...npmPrefixArgs, "--prefix", "backend", "run", "start"], { cwd: root, stdio: "inherit", shell: false });
children.push(backend);

let stopping = false;
function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (!child.killed) child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(exitCode), 250).unref();
}

backend.on("exit", code => {
  if (!stopping) {
    console.error(`Backend exited unexpectedly (exit code ${code ?? "unknown"}).`);
    stop(code || 1);
  }
});

async function waitForBackend() {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    try {
      const response = await fetch("http://127.0.0.1:5000/api/health");
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error("Backend did not become ready within 150 seconds");
}

waitForBackend().then(() => {
  const frontend = spawn(npmCommand, [...npmPrefixArgs, "--prefix", "frontend", "run", "dev", "--", "--host", "127.0.0.1"], { cwd: root, stdio: "inherit", shell: false });
  children.push(frontend);
  frontend.on("exit", code => {
    if (!stopping) stop(code || 1);
  });
}).catch(error => {
  console.error(error.message);
  stop(1);
});

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
