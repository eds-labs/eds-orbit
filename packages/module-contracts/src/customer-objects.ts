export type CustomerObjectKind = "document" | "offer" | "shipment" | "return";
export type CustomerTarget = {
  kind: CustomerObjectKind;
  id: string;
  companyId: string;
  title: string;
};
export type CustomerObject =
  | {
      kind: "document";
      title: string;
      version: number;
      fileId: string;
      sha256: string;
    }
  | {
      kind: "offer";
      title: string;
      version: number;
      current: boolean;
      acceptedAt: Date | null;
      currency: string;
      contentLanguage?: string;
      recipient: unknown;
      lines: unknown[];
    }
  | {
      kind: "shipment";
      title: string;
      status: string;
      trackingNumber: string | null;
      returnShipment: boolean;
      events: unknown[];
    }
  | { kind: "return"; title: string; status: string; message: string };
