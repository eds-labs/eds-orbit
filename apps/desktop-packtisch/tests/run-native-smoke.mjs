import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const binary = resolve(
  import.meta.dirname,
  "../../../target",
  ...(process.argv[2] ? [process.argv[2]] : []),
  "debug",
  process.platform === "win32" ? "orbit-packtisch.exe" : "orbit-packtisch",
);
const app = spawn(binary, { stdio: ["ignore", "pipe", "pipe"] });
let reported = false;
let output = "";
for (const stream of [app.stdout, app.stderr]) {
  stream.on("data", (chunk) => {
    output += chunk.toString();
    if (output.includes("Packtisch packaged WebView smoke: passed"))
      reported = true;
    process.stdout.write(chunk);
  });
}
const timer = setTimeout(() => {
  console.error("Packtisch WebView smoke timed out");
  app.kill();
  process.exitCode = 1;
}, 30000);
app.once("error", (error) => {
  clearTimeout(timer);
  console.error(error);
  process.exitCode = 1;
});
app.once("close", (code) => {
  clearTimeout(timer);
  if (app.pid) {
    rmSync(join(tmpdir(), "orbit-packtisch-ipc-smoke-" + app.pid), {
      recursive: true,
      force: true,
      maxRetries: 1,
    });
  }
  if (code !== 0 || !reported) process.exitCode = 1;
});
