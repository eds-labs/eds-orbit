import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";

const sourceDirectories = [
  "apps/web/src/",
  "packages/design-system/src/",
  "apps/desktop-packtisch/src/",
];
const generatedTokenOutputs = new Set([
  "platform/design-tokens/appearance.generated.css",
  "platform/design-tokens/foundation.generated.css",
  "platform/design-tokens/responsive.generated.cjs",
  "platform/design-tokens/responsive.generated.css",
  "platform/design-tokens/tokens.generated.ts",
  "tokens/appearance.generated.css",
  "tokens/foundation.generated.css",
  "tokens/tailwind.generated.css",
  "tokens/responsive.generated.cjs",
  "tokens/responsive.generated.css",
  "tokens/tokens.generated.ts",
]);
const maxBuffer = 128 * 1024 * 1024;
const shaPattern = /^[a-f0-9]{40}$/i;

export interface ComparisonRef {
  ref: string | null;
  diagnostic: boolean;
}

export function comparisonRef(
  env: NodeJS.ProcessEnv,
  readEvent: (path: string) => unknown,
): ComparisonRef {
  if (env.GITHUB_ACTIONS !== "true") {
    return { ref: "refs/remotes/origin/main", diagnostic: false };
  }

  const mainPush =
    env.GITHUB_EVENT_NAME === "push" && env.GITHUB_REF === "refs/heads/main";
  const pullRequest = env.GITHUB_EVENT_NAME === "pull_request";
  if (!mainPush && !pullRequest) return { ref: null, diagnostic: true };

  if (!env.GITHUB_EVENT_PATH)
    throw new Error("Missing GitHub event payload for the design gate.");
  const event = readEvent(env.GITHUB_EVENT_PATH) as {
    before?: unknown;
    pull_request?: { base?: { sha?: unknown } };
  } | null;
  const sha = mainPush ? event?.before : event?.pull_request?.base?.sha;
  if (typeof sha !== "string" || !shaPattern.test(sha) || /^0+$/.test(sha)) {
    throw new Error(
      "Missing previous commit SHA in the GitHub event for the design gate.",
    );
  }
  return { ref: sha, diagnostic: false };
}

function included(path: string) {
  const sourceDirectory = sourceDirectories.find((directory) =>
    path.startsWith(directory),
  );
  if (!sourceDirectory) return false;
  const relative = path.slice(sourceDirectory.length);
  if (
    generatedTokenOutputs.has(relative) ||
    relative
      .split("/")
      .some((part) => part === "__tests__" || part === "__fixtures__")
  ) {
    return false;
  }
  return (
    /\.(?:css|tsx?|jsx?|mjs|cjs)$/.test(relative) &&
    !/\.(?:d|test|spec)\.(?:css|tsx?|jsx?|mjs|cjs)$/.test(relative)
  );
}

function decode(source: Buffer) {
  return new TextDecoder("utf-8", { fatal: true }).decode(source);
}

export class DesignRepository {
  readonly root: string;

  constructor(directory = process.cwd()) {
    this.root = realpathSync(
      execFileSync("git", ["rev-parse", "--show-toplevel"], {
        cwd: directory,
        encoding: "utf8",
      }).trim(),
    );
  }

  private git(args: string[], input?: string): Buffer {
    return execFileSync("git", args, {
      cwd: this.root,
      maxBuffer,
      input,
      stdio: ["pipe", "pipe", "pipe"],
    });
  }

  resolveCommit(ref: string) {
    try {
      return this.git([
        "rev-parse",
        "--verify",
        "--end-of-options",
        `${ref}^{commit}`,
      ])
        .toString()
        .trim();
    } catch {
      throw new Error(
        `Design gate reference ${ref} is unavailable. Integrate the current main history and retry.`,
      );
    }
  }

  requireAncestor(sha: string, descendant = "HEAD") {
    try {
      this.git(["merge-base", "--is-ancestor", sha, descendant]);
    } catch {
      throw new Error(
        `Design gate reference ${sha} is outside the integrated history of ${descendant}.`,
      );
    }
  }

  json(path: string): unknown | undefined {
    let source: Buffer;
    try {
      source = readFileSync(resolve(this.root, path));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    return this.parseJson(source, path);
  }

  historicJson(sha: string, path: string): unknown | undefined {
    const item = this.git(["ls-tree", "-z", sha, "--", path]);
    if (item.length === 0) return undefined;
    if (!/^100\d+ blob /.test(item.toString())) {
      throw new Error(
        `Expected a regular design policy file at ${sha}:${path}.`,
      );
    }
    return this.parseJson(
      this.git(["show", `${sha}:${path}`]),
      `${sha}:${path}`,
    );
  }

  private parseJson(source: Buffer, label: string): unknown {
    try {
      return JSON.parse(decode(source));
    } catch {
      throw new Error(`Invalid JSON in ${label}.`);
    }
  }

  workingSources() {
    const paths = new Set(
      this.git([
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        ...sourceDirectories,
      ])
        .toString()
        .split("\0")
        .filter(included),
    );
    const files = new Map<string, string>();
    for (const path of [...paths].sort()) {
      const absolute = resolve(this.root, path);
      try {
        if (
          !lstatSync(absolute).isFile() ||
          !realpathSync(absolute).startsWith(this.root + sep)
        )
          continue;
        files.set(path, decode(readFileSync(absolute)));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          throw new Error(`Unable to read design source ${path}.`, {
            cause: error,
          });
        }
      }
    }
    return files;
  }

  historicSources(sha: string) {
    const entries = this.git([
      "ls-tree",
      "-r",
      "-z",
      sha,
      "--",
      ...sourceDirectories,
    ])
      .toString()
      .split("\0")
      .flatMap((entry) => {
        const match = /^100\d+ blob ([a-f0-9]+)\t([\s\S]+)$/.exec(entry);
        return match && included(match[2])
          ? [{ oid: match[1], path: match[2] }]
          : [];
      });
    if (entries.length === 0)
      throw new Error(`Calibration revision ${sha} has no Orbit web source.`);

    const blobs = this.git(
      ["cat-file", "--batch"],
      entries.map(({ oid }) => oid).join("\n") + "\n",
    );
    const files = new Map<string, string>();
    let cursor = 0;
    for (const { oid, path } of entries) {
      const end = blobs.indexOf(10, cursor);
      const header = blobs.subarray(cursor, end).toString();
      const match = /^([a-f0-9]+) blob (\d+)$/.exec(header);
      if (end < 0 || !match || match[1] !== oid) {
        throw new Error(`Unable to read calibration source ${sha}:${path}.`);
      }
      const size = Number(match[2]);
      cursor = end + 1;
      if (blobs[cursor + size] !== 10)
        throw new Error(`Incomplete Git object for ${sha}:${path}.`);
      files.set(path, decode(blobs.subarray(cursor, cursor + size)));
      cursor += size + 1;
    }
    return files;
  }
}
