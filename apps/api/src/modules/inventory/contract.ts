/** Public stock operations; each authorizes inventory scope and preserves project transaction atomicity. */
export {
  createStockItem,
  moveStock,
  listItems,
  itemReference,
  reservationReplay,
  applyStockDelta,
} from "./service.ts";
export { active } from "./gate.ts";
