export const screenshotBrowserArgs = [
  "--disable-gpu",
  "--disable-gpu-compositing",
  "--disable-gpu-rasterization",
  "--force-color-profile=srgb",
];

type RunPlaywright = (args: string[]) => Promise<void>;

export async function runOdsProjects(
  mode: string,
  studioOff: boolean,
  run: RunPlaywright,
) {
  const visual = mode === "visual" || mode === "release" || mode === "review";
  const projects =
    mode === "release"
      ? studioOff
        ? ["visual", "chromium"]
        : ["visual", "chromium", "webkit"]
      : mode === "webkit"
        ? ["webkit"]
        : visual
          ? ["visual"]
          : ["chromium"];
  const args = [
    "-c",
    "playwright.ods.config.ts",
    ...projects.flatMap((project) => ["--project", project]),
    ...(studioOff
      ? ["--grep", "@studio-off"]
      : ["--grep-invert", "@studio-off"]),
  ];
  if (mode === "quick") args.push("--grep", "@quick");
  const checkpoints = process.env.ODS04_CHECKPOINT;
  const checkpoint = checkpoints && `(?:${checkpoints.split(",").join("|")})`;
  if (checkpoint && !studioOff) {
    args.push("--grep", checkpoint);
  } else if (checkpoint) {
    args.splice(
      args.indexOf("--grep"),
      2,
      "--grep",
      `(?=.*@studio-off)(?=.*${checkpoint})`,
    );
  }
  if (mode === "review") {
    if (!process.env.ODS04_REVIEW_DIR)
      throw new Error(
        "Review requires an isolated candidate snapshot directory.",
      );
    if (process.env.ODS04_REVIEW_CAPTURE === "1") {
      args.push("--update-snapshots=all");
    }
  }
  await run(args);
}
