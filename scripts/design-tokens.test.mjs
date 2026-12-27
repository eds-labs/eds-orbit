import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  reconcileTokenFiles,
  renderTokenFiles,
  validateDeclarations,
  validatePrimitiveDimensions,
} from "./design-tokens.ts";

describe("Orbit design token generation", () => {
  it("renders deterministic outputs with the existing responsive boundaries", async () => {
    const files = await renderTokenFiles();

    expect(await renderTokenFiles()).toEqual(files);
    expect(Object.keys(files)).toEqual([
      "appearance.generated.css",
      "foundation.generated.css",
      "tailwind.generated.css",
      "responsive.generated.css",
      "responsive.generated.cjs",
      "tokens.generated.ts",
    ]);
    expect(files["tailwind.generated.css"]).toContain(
      "--radius-lg: var(--radius);",
    );
    expect(files["responsive.generated.css"]).toContain(
      "@media (max-width: 900px), print",
    );
    expect(files["responsive.generated.css"]).toContain(
      "@container (min-width: 32rem) and (max-width: 48.999rem)",
    );
    for (const name of ["responsive.generated.cjs", "tokens.generated.ts"]) {
      expect(files[name]).toContain("(min-width: 761px)");
      expect(files[name]).toContain("(max-width: 31.999rem)");
    }
  });

  it("rejects invalid units and invalid alias graphs", () => {
    expect(() =>
      validatePrimitiveDimensions({ space: { small: "4dp" } }),
    ).toThrow("Invalid design token value for space.small");
    expect(() =>
      validatePrimitiveDimensions({ duration: { fast: "120px" } }),
    ).toThrow("Invalid design token value for duration.fast");
    expect(() =>
      validateDeclarations([["--ods-sample", "var(--ods-missing)"]]),
    ).toThrow("Unknown design token reference: --ods-missing");
    expect(() =>
      validateDeclarations([
        ["--ods-a", "var(--ods-b)"],
        ["--ods-b", "var(--ods-a)"],
      ]),
    ).toThrow("Circular design token reference");
    expect(() =>
      validateDeclarations([
        ["--ods-a", "4px"],
        ["--ods-a", "8px"],
      ]),
    ).toThrow("Duplicate generated design token");
  });

  it("reports missing and edited outputs without changing them", async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-design-tokens-"));
    const files = await renderTokenFiles();
    try {
      expect(await reconcileTokenFiles(directory, files, "check")).toEqual(
        Object.keys(files),
      );
      expect(await readdir(directory)).toEqual([]);
      expect(await reconcileTokenFiles(directory, files, "generate")).toEqual(
        Object.keys(files),
      );

      const edited = "tokens.generated.ts";
      const missing = "responsive.generated.css";
      const editedPath = join(directory, edited);
      await writeFile(editedPath, `${files[edited]}// Manual edit.\n`);
      await rm(join(directory, missing));

      expect(await reconcileTokenFiles(directory, files, "check")).toEqual([
        missing,
        edited,
      ]);
      expect(await readFile(editedPath, "utf8")).toContain("// Manual edit.");
      expect(await readdir(directory)).not.toContain(missing);

      expect(await reconcileTokenFiles(directory, files, "generate")).toEqual([
        missing,
        edited,
      ]);
      expect(await reconcileTokenFiles(directory, files, "check")).toEqual([]);
      expect(await reconcileTokenFiles(directory, files, "generate")).toEqual(
        [],
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
