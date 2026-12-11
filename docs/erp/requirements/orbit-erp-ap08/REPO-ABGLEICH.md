# Gezielter Repo-Abgleich — historische Sales-Basis + aktueller Studio-Delta

**Historische Sales-Beobachtung:** 06.12.2026 · `eds-labs/eds-orbit` · main
`5548e51a88443c3e3f56c236587f73241d43d4b4`.

Quellcode, relevante Tests und aktuelle Artefakte wurden gelesen. Keine
Anwendungs-, Test- oder Produktionsausführung. Ältere Statusberichte
wurden als historische Hinweise behandelt. Codex prüft sein aktuelles HEAD erneut.

| Beobachteter Befund | Konsequenz für AP08 | Gepinnte Quelle |
| --- | --- | --- |
| Sales besitzt die Fachlogik; Finance-Sales ist Kompatibilitätsexport. | Vorhandenes Modul erweitern; keine neue Sales-Datenbank oder große Umbenennung. | [Sales](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/api/src/modules/sales/service.ts), [Shim](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/api/src/modules/finance/sales/service.ts) |
| `createOrder` verlangt angenommenes Angebot; `FinanceSaleOrder.offerId` ist Pflicht und eindeutig. | .04 echter Direktentwurf, .09 Freigabe. | [Service](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/api/src/modules/sales/service.ts), [Schema](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/packages/db/prisma/schema.prisma) |
| `salesOverview` liest höchstens 100 Angebote/100 Aufträge samt Einzelunterdaten; `drafts: []`. | .01 echter Listenvertrag statt Browserfilter über Teilmenge. | [Service](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/api/src/modules/sales/service.ts) |
| Sales-/Inventory-Mengen sind ganzzahlig; Finance-Rechnungspositionen besitzen eigene Decimal-Mengen. | .07 Einheiten exakt durch bestehenden Belegpfad; keine beiläufige globale Stock-Migration. | [Schema](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/packages/db/prisma/schema.prisma), [Inventory](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/api/src/modules/inventory/service.ts) |
| Teilreservierung, Teillieferung und Reststorno existieren. Versionierte Zielreservierung/Teilstorno speziell für Sets ausgebaut. | .10–12 verbessern Standardpositionen und Bedienung; Setlogik erhalten. | [Sales](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/api/src/modules/sales/service.ts), [Sets](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/api/src/modules/sales/set-fulfilment.ts) |
| `FinanceIssuedInvoice.deliveryId` ist Pflicht und pro Projekt UNIQUE; `issueDelivery` berechnet die ganze Lieferung. | .17–20 echte Teil-/Mehrfachzuordnung plus kompatibler Backfill; Legacy-Replay muss eindeutig bleiben. | [Schema](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/packages/db/prisma/schema.prisma), [Ausgabe](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/api/src/modules/sales/service.ts) |
| PDF/Hash und separater idempotenter Finance-Handoff existieren. Sales kann ohne aktives Finance ausstellen. | Ausgabe/Buchung/Zahlung trennen; optionale Abhängigkeit bewahren. | [Sales](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/api/src/modules/sales/service.ts), [Finance](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/api/src/modules/finance/contract.ts) |
| Verknüpfte Korrektur wird durch `CREDIT_EXCEEDS_OPEN` auf offenen Betrag begrenzt. | .25 behandelt bezahlte/teilbezahlte Rechnung und Guthaben; .29 echte Erstattung. | [Finance-Invoices](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/api/src/modules/finance/invoices.ts) |
| Eine Retoure pro Ursprungssendung übernimmt alle Positionen; Eingang bucht sofort komplett zurück. | .26/27 Teilzuordnung und ausdrückliche Prüfung/Disposition, auch für alte API-Wege. | [Logistics](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/api/src/modules/logistics/service.ts), [Schema](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/packages/db/prisma/schema.prisma) |
| Direktversand existiert für unberührte Gesamtaufträge ohne Reservierung/Lieferung/Sets. | .16 integriert das Vorhandene; partielle/mischte Direktlieferung ist kein Profilschalter. | [Direct-Fulfilment](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/api/src/modules/sales/direct-fulfillment.ts) |
| Sales-UI rendert Angebots-/Auftragsabschnitte; Einzelakte zeigt vertikale Detailblöcke. | Gezielte Überführung in Variante 1; keine Fachlogik in React neu bauen. | [Sales-UI](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/web/src/modules/sales/sales.tsx), [Record](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/web/src/modules/sales/sales-record.tsx) |
| `RecordWorkspace`, `ConfigurableTable`, `ResizableRecordPane`, `RecordTabs` und Purchasing-Vorbild sind vorhanden. | UI-Bausteine wiederverwenden. | [Shared UI](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/web/src/platform/ui/record-workspace.tsx), [Purchasing](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/web/src/modules/purchasing/purchase-order-workspace.tsx) |
| Kundenhistorie ist mit nativen Sales-Belegen verbunden. | .32 ergänzt Arbeitsansicht/Kennzahlen; kein neuer Kundenstamm. | [Partnerhistorie](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/web/src/modules/crm/partner-sales-history.tsx) |
| Requirements-Arbeitspakete enthalten AP00–AP07, noch kein AP08. | .00 ordnet neue Sales-Scope-IDs und vorhandene Anforderungen ein. | [Arbeitspakete](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/docs/erp/requirements/work-packages.json) |

## Studio-Delta am 11.12.2026

Main `799b5db33c5faaab2be438f1d12993ca8eecf4a7` wurde lesend abgeglichen.
[ORBIT_STUDIO.md](https://github.com/eds-labs/eds-orbit/blob/799b5db33c5faaab2be438f1d12993ca8eecf4a7/docs/ORBIT_STUDIO.md)
beschreibt Studio 01–07; der [ERP-Integrationsguide](https://github.com/eds-labs/eds-orbit/blob/799b5db33c5faaab2be438f1d12993ca8eecf4a7/docs/erp/requirements/orbit-studio-07-integration-guide.md)
nennt AP08 ausdrücklich. Das Verzeichnislisting bestätigt die Studio-Registry- und Runtime-Dateien;
unter `docs/erp/requirements/` war kein AP08-Aufgabenordner auf diesem main-Stand sichtbar.
Das sagt nichts über lokale Worktrees aus.

| Befund | AP08-Folge |
| --- | --- |
| Studio 02–03: Layout-Typen Form/Tabs/Tree/Hybrid, native Komponenten und Feldadapter | Standard Variante 1 als registrierte Detail-/Editorlayouts, kein Puck in Fachlogik |
| Studio 04: registrierte Tabellen, persönliche Views, Serverfilter | .01 und alle neuen Belegtabellen über vorhandenen Vertrag |
| Studio 05: Quick-Views, MasterDetailWorkspace, Dirty-Transition | .02/.06 und weitere Quick-Views; gleiche Draft-Instanz |
| Studio 06: Rollen-/Benutzerprofile, Org-Vorlagen, Policies, Resolver | .03 Basisprofile, inkrementell je späterer View erweitern |
| Studio 07: Sales-Kundenliste/-quick/-detail bereits registriert | .32 ergänzt bestehende Views; Table-ID sales.customers beibehalten |
| Guide: Dokumentkopf, native Positionskomponente, geschützte Aktionen | .04–.29 etc. je Fach-AP registrieren, keine Buchungslogik im Designer |

Die Studio-Dokumentation und die Verzeichnisanker wurden geprüft, nicht alle aktuellen Sales-Dateien
oder Testläufe am neuen SHA. Alte Befunde oben sind **historisch** und müssen in AP08.00
gegen den aktuellen Checkout abgeglichen werden. Keine Aussage über Live-Flags oder Deployment.

## Vorhandene Tests und externe Grenzen

Die gelesene
[Sales-Integrationssuite](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/apps/api/tests/sales-operations.integration.test.ts)
enthält Konkurrenz um letzte Bestandsmenge, Tenant-/Modulnegativfälle,
Service ohne Inventory, historische Snapshots und Finance-Replay.
Betroffene Fälle erneut ausführen. Gelesene Testnamen sind kein aktueller PASS.

Im [AP02-Restledger](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/docs/erp/requirements/ap02-remaining.md)
bleiben u. a. AP03-Preise, Vertreter und Commerce-Verträge offen.
Ein Fixture ersetzt deren autoritativen Provider nicht.

[AGENTS.md](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/AGENTS.md) sowie
[orbit-ui-ux](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/.agents/skills/orbit-ui-ux/SKILL.md) und
[orbit-erp-ui](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/.agents/skills/orbit-erp-ui/SKILL.md)
verlangen bestehende Patterns, Rechte, isolierte Datenbank und echte UI-Prüfung.
Die ERP-Skill-Source-Map enthält historische Aussagen; diese sind gegen Code
zu prüfen. Der Paketautor hat diese Skills für die UI-Vorgaben berücksichtigt.

## Befehle und Lieferung

Im geprüften [package.json](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/package.json) existieren
`pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`,
`pnpm test:e2e` und `pnpm api:generate`.
Im Umsetzungscheckout Runtime-Pins und Skripte erneut lesen.
Vor Integrationsprüfungen gilt
`node scripts/test-db-for-worktree.ts` nach dem Repo-Workflow.

Ein Push nach main löst laut AGENTS einen Produktionsdeploy aus;
ein Schemawechsel benötigt außerdem den vorgesehenen Schema-Hash-Prozess.
Paketlieferung, lokale Fertigstellung und produktive Ausführung bleiben getrennt.
