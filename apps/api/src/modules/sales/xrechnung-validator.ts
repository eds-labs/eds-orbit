import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";

export const XRECHNUNG_PROFILE_VERSION = "3.0.2";
export const XRECHNUNG_VALIDATOR_VERSION = "1.6.3";
export const XRECHNUNG_RULES_RELEASE = "2026-08-31";

const jarDigest =
  "799e64befca97d4080e03608c80b85dd5a5ecc5f4ae4f35d1116ec2855b9a7c9";
const rulesDigest =
  "c09485901cca18765575e7bafdcb1ddfa6892801ad310bf1a9a299a4f5614bef";
const maxXmlBytes = 256 * 1024;
const maxReportBytes = 2 * 1024 * 1024;
const maxProcessCount = 2;
const execute = promisify(execFile);
const digest = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");
let activeProcesses = 0;

export class XRechnungValidatorUnavailable extends Error {
  constructor() {
    super("XRECHNUNG_VALIDATOR_UNAVAILABLE");
    this.name = "XRechnungValidatorUnavailable";
  }
}

export type XRechnungIssue = {
  code: string;
  severity: "error" | "warning";
  message: string;
};

type ValidationResult = {
  accepted: boolean;
  issues: XRechnungIssue[];
};

function localPath(variable: string): string {
  const value = process.env[variable];
  if (!value || !isAbsolute(value) || value.startsWith("\\\\"))
    throw new XRechnungValidatorUnavailable();
  return value;
}

async function boundedRead(file: string, limit: number) {
  const info = await stat(file);
  if (!info.isFile() || info.size > limit)
    throw new XRechnungValidatorUnavailable();
  const bytes = await readFile(file);
  if (bytes.length > limit) throw new XRechnungValidatorUnavailable();
  return bytes;
}

async function pinRules(root: string) {
  const entries = new Map<string, string>();
  let total = 0;
  async function visit(directory: string, prefix: string, depth: number) {
    if (depth > 12) throw new XRechnungValidatorUnavailable();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      const key = prefix + entry.name;
      if (entry.isDirectory()) {
        await visit(file, key + "/", depth + 1);
      } else {
        if (!entry.isFile() || entries.size >= 97)
          throw new XRechnungValidatorUnavailable();
        const bytes = await boundedRead(file, 8 * 1024 * 1024 - total);
        total += bytes.length;
        entries.set(key, digest(bytes));
      }
    }
  }
  await visit(root, "", 0);
  const manifest = [...entries.keys()]
    .sort()
    .map((key) => `${key}\t${entries.get(key)}\n`)
    .join("");
  if (digest(manifest) !== rulesDigest)
    throw new XRechnungValidatorUnavailable();
}

function reportText(value: string) {
  const entities: Record<string, string> = {
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    quot: '"',
  };
  return value
    .replace(
      /&#(x[\da-f]+|\d+);|&(amp|apos|gt|lt|quot);/giu,
      (_match, numeric, named) => {
        if (named) return entities[named];
        const codePoint = numeric.startsWith("x")
          ? Number.parseInt(numeric.slice(1), 16)
          : Number(numeric);
        return codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : "\uFFFD";
      },
    )
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 400);
}

/** KoSIT's pinned VARL report uses these fixed tags for machine-readable state. */
function readReport(
  report: string,
  xml: string,
  kind: "Invoice" | "CreditNote",
) {
  const expectedHash = createHash("sha256").update(xml).digest("base64");
  const expectedEngine = `KoSIT Validator ${XRECHNUNG_VALIDATOR_VERSION}`;
  const expectedScenario = `EN16931 XRechnung (UBL ${kind})`;
  const valid =
    /^<\?xml[^?]*\?>\s*<rep:report\b[^>]*\bvalid="(true|false)"[^>]*>/u.exec(
      report,
    )?.[1];
  if (
    !valid ||
    !report.includes(`<rep:hashValue>${expectedHash}</rep:hashValue>`) ||
    !report.includes(
      `<rep:engine><rep:name>${expectedEngine}</rep:name></rep:engine>`,
    ) ||
    !report.includes(
      `<rep:scenarioMatched><s:scenario><s:name>${expectedScenario}</s:name>`,
    ) ||
    !report.endsWith("</rep:report>")
  )
    throw new XRechnungValidatorUnavailable();
  const decision = /<rep:assessment><rep:(accept|reject)>/u.exec(report)?.[1];
  if (decision !== (valid === "true" ? "accept" : "reject"))
    throw new XRechnungValidatorUnavailable();

  const issues: XRechnungIssue[] = [];
  const diagnostics = report.slice(0, report.indexOf("<rep:assessment>"));
  for (const message of diagnostics.matchAll(
    /<rep:message\b([^>]*)>([^<]*)<\/rep:message>/gu,
  )) {
    const code = /\bcode="([A-Za-z0-9._:-]{1,80})"/u.exec(message[1])?.[1];
    const level = /\blevel="([^"]+)"/u.exec(message[1])?.[1];
    const severity =
      level === "error" || level === "fatal" ? "error" : "warning";
    issues.push({
      code: code ?? "KOSIT_SCHEMA",
      severity,
      message:
        reportText(message[2]) || "The validator reported a document issue.",
    });
    if (issues.length === 30) break;
  }
  if (
    decision === "reject" &&
    !issues.some((issue) => issue.severity === "error")
  ) {
    issues.unshift({
      code: "KOSIT_REJECTED",
      severity: "error",
      message: "The official validator rejected this document.",
    });
  }
  return { accepted: decision === "accept", issues };
}

/** The local pilot passes only its own generated UBL through the KoSIT CLI. */
export async function validateXRechnung(
  xml: string,
): Promise<ValidationResult> {
  const kind = /^<\?xml[^?]*\?>\s*<ubl:(Invoice|CreditNote)\s/u.exec(
    xml,
  )?.[1] as "Invoice" | "CreditNote" | undefined;
  if (
    !kind ||
    Buffer.byteLength(xml) > maxXmlBytes ||
    /<!DOCTYPE|<!ENTITY|<\?/u.test(xml.slice(xml.indexOf("?>") + 2))
  ) {
    return {
      accepted: false,
      issues: [
        {
          code: "XR_XML_INPUT",
          severity: "error",
          message:
            "The generated document is outside the local UBL validation limits.",
        },
      ],
    };
  }
  if (activeProcesses >= maxProcessCount)
    throw new XRechnungValidatorUnavailable();
  activeProcesses++;
  let directory: string | undefined;
  try {
    const java = localPath("ORBIT_XRECHNUNG_JAVA");
    const jar = localPath("ORBIT_XRECHNUNG_VALIDATOR_JAR");
    const rules = localPath("ORBIT_XRECHNUNG_RULES_DIR");
    const [jarBytes] = await Promise.all([
      boundedRead(jar, 32 * 1024 * 1024),
      pinRules(rules),
    ]);
    if (digest(jarBytes) !== jarDigest)
      throw new XRechnungValidatorUnavailable();
    directory = await mkdtemp(join(tmpdir(), "orbit-xrechnung-"));
    await writeFile(join(directory, "document.xml"), xml, { mode: 0o600 });
    try {
      await execute(
        java,
        [
          "-Xmx192m",
          "-Djavax.xml.accessExternalDTD=",
          "-Djavax.xml.accessExternalSchema=file",
          "-Djavax.xml.accessExternalStylesheet=file",
          "-jar",
          jar,
          "-s",
          join(rules, "scenarios.xml"),
          "-r",
          rules,
          "-o",
          directory,
          "document.xml",
        ],
        {
          cwd: directory,
          env: { LANG: "C.UTF-8", TZ: "UTC", NODE_ENV: "production" },
          timeout: 25_000,
          killSignal: "SIGKILL",
          maxBuffer: 256 * 1024,
        },
      );
    } catch (error) {
      // The pinned CLI returns 1 for an ordinary rejection. The report still
      // has to match this exact input, engine and profile before using it.
      if ((error as { code?: unknown }).code !== 1) throw error;
    }
    const report = await boundedRead(
      join(directory, "document-report.xml"),
      maxReportBytes,
    );
    return readReport(report.toString("utf8"), xml, kind);
  } catch {
    // The local path, document text and Java exception are internal details.
    throw new XRechnungValidatorUnavailable();
  } finally {
    activeProcesses--;
    if (directory) {
      try {
        await rm(directory, { recursive: true, force: true });
      } catch {
        throw new XRechnungValidatorUnavailable();
      }
    }
  }
}
