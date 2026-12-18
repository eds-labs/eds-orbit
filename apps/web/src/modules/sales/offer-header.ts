import type { SalesOfferDetailMeta } from "../../../../../packages/schemas/src/sales-offer-list";

type OfferHeader = Pick<
  SalesOfferDetailMeta,
  "id" | "orderId" | "status" | "validThrough" | "revisions"
>;

export function mayRevise(offer: OfferHeader) {
  return (
    offer.revisions[0]?.id === offer.id &&
    !["accepted", "superseded"].includes(offer.status)
  );
}

export function mayOpenOfferDraft(offer: OfferHeader, write: boolean) {
  return write && offer.status === "draft" && !offer.orderId && mayRevise(offer);
}

type HeaderPlan = {
  primary: "latest" | "linked" | "edit" | "release" | "accept" | "order" | null;
  blocker?: "superseded" | "expired" | "rejected" | "readOnly" | "unverified";
};

/** The saved revision is authoritative. A draft can still be marked draft
 * after its UTC expiry date, when the release endpoint will refuse it. */
export function offerHeaderPlan(
  offer: OfferHeader,
  write: boolean,
  today: string,
): HeaderPlan {
  const latest = offer.revisions[0]?.id;
  if (offer.orderId) return { primary: "linked" };
  if (latest && latest !== offer.id)
    return { primary: "latest", blocker: "superseded" };
  if (!latest || offer.status === "superseded")
    return { primary: null, blocker: "unverified" };
  if (!write) return { primary: null, blocker: "readOnly" };
  if (offer.status === "accepted") return { primary: "order" };
  if (offer.status === "rejected")
    return { primary: "edit", blocker: "rejected" };
  if (
    offer.status === "expired" ||
    (offer.validThrough && offer.validThrough < today)
  )
    return { primary: "edit", blocker: "expired" };
  return { primary: offer.status === "draft" ? "release" : "accept" };
}
