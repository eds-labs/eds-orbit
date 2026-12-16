export function returnHref(base: string, id?: string) {
  return `${base}?${new URLSearchParams({
    view: "returns",
    ...(id && { return: id }),
  })}`;
}

export function shipmentHref(base: string, id: string) {
  return `${base}?${new URLSearchParams({ view: "shipments", shipment: id })}`;
}
