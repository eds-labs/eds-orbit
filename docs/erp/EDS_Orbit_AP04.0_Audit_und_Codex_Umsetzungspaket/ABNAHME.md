# Abnahme- und Regressionskatalog (Testplan, nicht ausgeführt)
Jeder AP enthält seine fachlichen Szenarien; alle verpflichtenden Querschnittstests je betroffenen Owner. Pro Ausführung ID, Seed/Fixture, Commit, Testdatei, Kommando, Ergebnis, Artefakt und offene Abweichung dokumentieren. Keine realen Kundendaten, keine Live-Provider.

| Gate | Test / erwartetes Ergebnis |
|---|---|
| A01 | DB Upgrade aus Main-Vorstand und zusätzlicher Altpositionen-Fixure: stabiler ID/FK/ledger Hash, Summen, keine ungeklärte Zwangszuordnung |
| A02 | RLS / workspace-project: gleiche SKU/Lager-/Seriennummern in zwei Scopes; Liste, Detail, Mutation und FK verhindern Fremdzugriff; priviligierter Worker kein Bypass |
| A03 | Rollen + Lizenz: Inventory ohne Finance/Sales benutzbar soweit native Funktion; Logistics ohne Sales nur zulässige historische Daten; ausgeschaltete Module keine neue Buchung; Calling Role nicht geerbt |
| A04 | Replays: identischer Request + Payload => original receipt; geänderter Payload => Conflict; Lost response Recover, Audit + Outbox einmal |
| A05 | Rennen: last unit, Reservation/Release/Expiry/Delivery, Transit-Empfang, Korrektur/Count; nur gültige Kombination, atomare Rollbacks, fail closed |
| A06 | AP01: SKU/GTIN führende Nullen, exact Unit ratio, variant inheritance, stock/nonstock/service, frozen Set BOM; AP01.7b Länderregel/Recall + Gefahrgutmodus; keine produktive Freigabe aus Fixture |
| A07 | AP02: PO10, receipt4, cancel6; Return2 aus Originalpos und Replacement2 unabhängig, keine erneute normale Öffnung; Reserve schützt Rückgabe |
| A08 | AP08: Zielreserve6, Teil-Lieferung4+2, Auftrag Rest4, zwei Sendungen; Lagerdelta ausschließlich Delivery; Partial-Invoice unaffected; direkte Service-/Nonstock-Zeile ohne physischen Versand |
| A09 | Retoure: origin-linked Label kein Stockdelta; physischer Eingang in inspectionOnHand, release/hold/dispose separat, kumulative Position caps |
| A10 | Warehouse/Location, Transfer, Lot/Serial, FIFO/FEFO, InventoryCount – Summen und eindeutige historische Referenzen, negative Menge nie |
| A11 | Disposition/Valuation: offen vs geliefert, Safety/Min/Max/Multiples, unknown coverage/cost/FX; keine Preis- oder Finance-Engine duplizieren |
| A12 | Versand: Rule boundaries, Gleichstand, DST/UTC effective interval, separate Versandposition, Tarife vs tatsächliche Kosten; manuell/Abholung, Fixture label/reconcile; keine Live-Verbindung |
| A13 | UI/Studio: Lagerbaum/Filter, Quick und Full gleiche Daten, Spalten-/Layoutprofile und Reset/Restore, native protected action bleibt geschützt; UI DE/EN/Mobil 390, desktop, Fehler/Loading/Empty, Tastatur |
| A14 | MCP: lesend scoped + pagination, PII / EK / secret redaction, proposal approval und stale rev, genau einmal native mutation; keine autonomen Fremdbuchungen |
| A15 | Commerce local snapshot per stable ID/baseUnit/revision/asOf; stale/unknown eindeutig; keine externen Channel-IDs/Queues oder Publisher in AP04 |
| A16 | Featuregrenzen: kein WMS runtime, Mobile/Pack/Print-App oder Druckerhardware, kein Carrier Live, keine konkurrierende AP03/AP06 Änderung |

## Finaler Abnahmebericht
- Soll-Ist-Matrix mit neuen konkreten Test-/Code-Evidenzen; alle 120 IDs erhalten.
- Standardlager-funktionale Abnahme separat zu AP06 BLOCKED und WMS/Pack/Mobile deferred.
- Migration und App-Rollback-Rehearsal, unveränderte historical ids, reconciled ledger/quants.
- PostgreSQL-Integration inklusive Rennen, UI-Browser, Build/Typecheck/Lint; fehlender Lauf transparent; keine Pass-Markierung ohne Ausführung.
- PR-Diff, Owner-Konflikte, Lizenzprüfung, Release-/Rollbackhinweise; kein Merge/Deployment aufgrund dieses Plans.
