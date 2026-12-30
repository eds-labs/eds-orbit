import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { copyFile, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const root = "apps/desktop-packtisch";
const read = (file) => readFileSync(file, "utf8");
const json = (file) => JSON.parse(read(file));
const release = json(join(root, "release.json"));
const base = json(join(root, "src-tauri/tauri.conf.json"));
const config = json(join(root, `src-tauri/tauri.${release.channel}.conf.json`));
const cargo = read(join(root, "src-tauri/Cargo.toml")).match(/^version = "([^"]+)"$/m)?.[1];
const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const { ORBIT_RELEASE_SOURCE, ORBIT_RELEASE_VERSION, ORBIT_RELEASE_CHANNEL, ORBIT_RELEASE_APPLICATION } = process.env;

if (
  release.application !== ORBIT_RELEASE_APPLICATION ||
  release.channel !== ORBIT_RELEASE_CHANNEL ||
  release.version !== ORBIT_RELEASE_VERSION ||
  commit !== ORBIT_RELEASE_SOURCE ||
  release.version !== cargo ||
  release.version !== base.version ||
  release.version !== json(join(root, "package.json")).version ||
  release.build.toString() !== config.bundle.macOS.bundleVersion ||
  release.bundleId !== config.identifier ||
  config.bundle.createUpdaterArtifacts !== false ||
  !/^[0-9]+\.[0-9]+\.[0-9]+-beta\.[1-9][0-9]*$/.test(release.version)
) throw new Error("Release inputs, source and tracked application identity must agree.");

const shortVersion = release.version.split("-", 1)[0];
if (!read(join(root, "src-tauri", config.bundle.macOS.infoPlist))
  .includes(`<key>CFBundleShortVersionString</key>\n\t<string>${shortVersion}</string>`)) {
  throw new Error("The numeric macOS marketing version must match the release.");
}

const build = {
  ORBIT_DESKTOP_CHANNEL: release.channel,
  ORBIT_DESKTOP_COMMIT: commit,
  ORBIT_DESKTOP_BUILD: String(release.build),
};

if (process.argv[2] === "verify") {
  if (process.env.GITHUB_ENV) {
    await writeFile(process.env.GITHUB_ENV, Object.entries(build).map(([key, value]) => `${key}=${value}\n`).join(""), { flag: "a" });
  }
} else if (process.argv[2] === "collect") {
  const platform = process.argv[3];
  const target = platform === "macos-arm64" && process.platform === "darwin" && process.arch === "arm64"
    ? { triple: "aarch64-apple-darwin", bundle: "dmg", extension: "dmg" }
    : platform === "windows-x64" && process.platform === "win32" && process.arch === "x64"
      ? { triple: "x86_64-pc-windows-msvc", bundle: "nsis", extension: "exe" }
      : null;
  if (!target) throw new Error("The requested package must be collected on its native target.");
  const output = join("target", target.triple, "release", "bundle", target.bundle);
  const files = (await readdir(output)).filter((file) => file.endsWith(`.${target.extension}`));
  if (files.length !== 1) throw new Error("Expected exactly one freshly bundled installer.");
  const name = `Orbit-Packtisch-${release.version}-${platform}.${target.extension}`;
  const destination = join("desktop-distribution", name);
  await mkdir("desktop-distribution", { recursive: true });
  await copyFile(join(output, files[0]), destination);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(destination)) hash.update(chunk);
  const sha256 = hash.digest("hex");
  await writeFile("desktop-distribution/SHA256SUMS", `${sha256}  ${name}\n`);
  await writeFile("desktop-distribution/release-manifest.json", JSON.stringify({
    ...release,
    commit,
    platform,
    target: target.triple,
    runner: process.env.ImageOS ?? process.platform,
    workflowRun: process.env.GITHUB_RUN_ID ?? null,
    workflowAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
    tooling: {
      node: process.version,
      rust: execFileSync("rustc", ["--version"], { encoding: "utf8" }).trim(),
      tauriCli: json(join(root, "package.json")).devDependencies["@tauri-apps/cli"],
    },
    artifact: { name, sha256, bytes: (await stat(destination)).size },
    signature: platform === "macos-arm64" ? "ad-hoc" : "unsigned",
    updater: "disabled",
  }, null, 2) + "\n");
  await copyFile("docs/desktop/packtisch-beta-release-notes.md", "desktop-distribution/RELEASE-NOTES.md");
} else {
  throw new Error("Specify verify or collect.");
}
