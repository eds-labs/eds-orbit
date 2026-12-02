import { z } from "zod";
import type { RouteContext } from "../../platform/http/routes.ts";
import type { InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import { mediaVersionsView } from "./media-schemas.ts";
import {
  asEffectiveImages,
  listEffectiveMediaVersions,
  listVariantOptionImages,
  resolveVariantMedia,
  setVariantMediaExclusions,
  updateVariantOptionImages,
} from "./variant-media.ts";
import {
  effectiveVariantImagesView,
  effectiveVariantMediaView,
  variantMediaExclusionsInput,
  variantOptionImageInput,
  variantOptionImageView,
} from "./variant-media-schemas.ts";

const uuid = z.uuid().toLowerCase();
export function registerVariantMediaRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const options = base + "/variant-groups/:id/image-options";
  app.get(options, contract(variantOptionImageView), (req) =>
    inModule(auth, req, READ, (tx, s, { id }) =>
      listVariantOptionImages(tx, s, uuid.parse(id)),
    ),
  );
  app.put(
    options,
    contract(variantOptionImageView, { body: variantOptionImageInput }),
    (req) =>
      inModule(auth, req, WRITE, (tx, s, { id }) =>
        updateVariantOptionImages(
          tx,
          s,
          uuid.parse(id),
          variantOptionImageInput.parse(req.body),
        ),
      ),
  );

  for (const kind of ["images", "media"] as const) {
    const path = base + "/articles/:id/effective-" + kind;
    const project =
      kind === "images"
        ? asEffectiveImages
        : (result: Awaited<ReturnType<typeof resolveVariantMedia>>) => result;
    const view =
      kind === "images"
        ? effectiveVariantImagesView
        : effectiveVariantMediaView;
    app.get(path, contract(view), (req) =>
      inModule(auth, req, READ, async (tx, s, { id }) =>
        project(await resolveVariantMedia(tx, s, uuid.parse(id))),
      ),
    );
    app.put(
      path + "/exclusions",
      contract(view, { body: variantMediaExclusionsInput }),
      (req) =>
        inModule(auth, req, WRITE, async (tx, s, { id }) =>
          project(
            await setVariantMediaExclusions(
              tx,
              s,
              uuid.parse(id),
              variantMediaExclusionsInput.parse(req.body),
            ),
          ),
        ),
    );
  }
  app.get(
    base + "/articles/:id/effective-media/:assignmentId/versions",
    contract(mediaVersionsView),
    (req) =>
      inModule(auth, req, READ, async (tx, s, { id }) => ({
        items: await listEffectiveMediaVersions(
          tx,
          s,
          uuid.parse(id),
          uuid.parse((req.params as { assignmentId?: string }).assignmentId),
        ),
      })),
  );
}
