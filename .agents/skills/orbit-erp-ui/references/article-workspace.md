# Inventory article workspace

This is the approved design target. Consult the [source map](source-map.md) for the checked implementation and [data contracts](data-contracts.md) for the required domain behavior.

## Article list and quick details

- Place the category tree immediately to the right of the global sidebar. Include category search and the entries **All articles** (*Alle Artikel*) and **Uncategorized** (*Ohne Kategorie*). A parent category includes its descendants by default. Label that behavior visibly and offer a way to include or exclude descendants.
- Treat category and stock location as independent filters. A change to one keeps the other in effect. Apply both through the authorized list contract. Define whether each row represents a master record or a stock position and what each category count measures. If the list returns master records, specify how the location filter treats articles with no stock position.
- Put the article table above the height-adjustable quick-detail pane. Keep the selected record's identity visible above the tabs, including the location when the selected row represents stock at a location.
- Use the planned tabs **Overview**, **Master data**, **Stock**, **Stock booking** and **Categories** (*Übersicht*, *Stammdaten*, *Bestände*, *Bestandsbuchung*, *Kategorien*). Gate each tab and action by its supporting contract and the member's permissions. Keep the booking action and draft distinct from master-data editing.
- Provide a clearly labeled **Open article details** action. Return to the same list context using the [shared selection and editing rules](../../orbit-ui-ux/SKILL.md#compose-business-record-workspaces).
- Offer EAN as an optional column once the field and the list query contract support it. Use the shared personal table controls for column visibility, order, sizing, sort and reset.

## Full article editor

Replace the category tree in the same context slot with **Article sections** (*Artikelbereiche*). Keep the article header and full editor to the right. The section labels below describe the approved structure. Open a functional section once its required fields, reads, writes and permissions are available.

| Section | Subsections or scope |
| --- | --- |
| General (*Allgemein*) | Basic information, Identifiers, Dimensions & weight |
| Prices (*Preise*) | Use the supported pricing contract |
| Stock & logistics (*Bestand & Logistik*) | Use the supported stock and logistics contracts |
| Purchasing (*Einkauf*) | Use the supported purchasing contract |
| Media & text (*Medien & Texte*) | Description, Images |
| Categories (*Kategorien*) | Category assignments |
| Sales channels (*Verkaufskanäle*) | Future extension |

On narrow screens, expose the category chooser above the list and the article-section chooser above the full editor. Follow the [shared focus, tab and mobile rules](../../orbit-ui-ux/SKILL.md#compose-for-narrow-screens).

## Mockup references

The approved mockups use example data. The original source files are currently unavailable. Match these names when the original files can be added to the skill's asset directory.

- `article-list-quick-edit.png`
- `article-list-columns-booking.png`
- `article-details-left-tree.png`
