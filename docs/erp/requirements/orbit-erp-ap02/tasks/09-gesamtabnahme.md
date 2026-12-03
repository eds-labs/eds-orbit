# AP02.9 - Gesamtabnahme und Übergabe

**Abhängigkeiten:** AP02.1, AP02.2, AP02.3, AP02.4, AP02.5, AP02.6, AP02.7, AP02.8

Lies und beachte `ARCHITEKTUR-UND-GATES.md` und `START-TASK.md`. Führe alle gemeinsamen Gates aus. Prüfe abhängige Teile einzeln; bei isoliertem Blocker unabhängige Arbeit fortsetzen.

## Primäre Requirements

Keine neuen primären IDs. Review und Evidenzabgleich aller 157 AP02-IDs.

## Ziel
Lokale Gesamtabnahme aller AP02-Tasks, inklusive blockierter Abhängigkeiten. Ehrlicher Status für alle 157 Requirements, sichere Integration mit AP01, Übergabepaket für Review/Merge/Deployment (keine Ausführung).

## Umsetzung
1. Manifest gegen aktuellen Katalog und Statusmatrix abgleichen; jede AP02-ID genau einem verantwortlichen Task zuordnen, Querschnittsevidenz verlinken. Prüfe alle 157 einzeln (DB, Backend, Frontend, Tests). Nach Repo-Enum nur belegte Statuswerte verwenden. Bestehende AP01-/andere ID-Einträge nicht überschreiben. Alle fehlenden Layer mit konkreter Ursache und zuständigem Paket versehen (AP03/04/05/06/07, Architekturfreigabe, externe Provider, Testumgebung).
2. End-to-End-Szenarien in isolierter Umgebung: vorhandener Hersteller wird Kunde+Lieferant; Kunde mit Adressen, Konditionen, Angebot/Invoice-Snapshot; Lieferant mit Quelle/Staffel und freigegebenem Import; Bestellung, Teilwareneingang, Retry, Restmenge, Retoure; sichere Partnerakte und Berechtigungswechsel. Fehlende Provider nur anhand vorhandener/erlaubter Funktionen testen, ansonsten nachvollziehbar blockiert. Keine Live-Verbindungen.
3. Architektur-/Security-Review (ggf. Subagent): Module manifest/registry/catalog/entitlements, kein bidirektionales Data Ownership, keine Cross-Project-Leaks, Rechte auch bei Jobs/Files/Export, keine Lost Updates, keine historische Veränderung, keine implizite Lizenzierung. Erstelle Lizenz-/Berechtigungsmatrix mit tatsächlich getesteten Kombinationen.
4. Migrationsprobelauf und AP01-Integrationscheck gegen aktuellen verfügbaren Main. Prüfe Schema-/Migration-ID-/API-Konflikte und neue AP01-Verträge. Keine eigenmächtigen merges/rebases; sichere lokale Integration in temporärem Worktree nur wenn Repo-Regeln dies erlauben, keine fremde Arbeit überschreiben. Dokumentiere Forward-Recovery, Backup/Restore-Anforderungen für spätere Freigabe, Downtime-/Kompatibilitätsrisiken. Nicht getestete Migrationspfade klar angeben.
5. Gesamttest: relevante Repo-Commands aus Projektprofil/CI, Typecheck, Lint, Architektur, DB-Migration, API-Integration, UI-E2E und Build. Neue UI mit synthetischen Daten in Browser (Liste, Kontextbaum, Spalten, Schnellpane, Vollansicht, Fehlerzustand). Screenshots nur wenn Browser verfügbar; keine UI-Abnahme behaupten, wenn nicht gerendert.
6. MCP-Abgleich: vorhandene ERP-/Partnerwerkzeuge, Tool-Registry, Auth-/Scope-/Permission- und Approval-Mechanismus prüfen; bestehende Werkzeuge nicht brechen. Neue Tools nur für echte implementierte fachliche Operationen und wenn durch Repo-Architektur und Auftrag zugelassen. Bei fehlenden MCP-Verträgen als Follow-up dokumentieren; keine ungeprüften Schreibtools, keine Secrets/Bank-/Kontaktleaks. Keine produktiven Tool-Aufrufe. KI-Funktionen sind nicht automatisch Teil von AP02.
7. Abschlussdatei `docs/erp/requirements/ap02-final-review.md`: Baseline/HEAD, Commits, Ergebnisse pro Task, vierlagige Matrix/Counts, Sicherheits-/Lizenznachweise, geänderte API-Verträge, Screenshots, Migrationen, bekannte Blocker und Restaufgaben nach Priorität/Eigentümer. Status `done_local` nur wenn alle verbindlichen Kriterien des jeweiligen Tasks nachgewiesen; `partial` oder `blocked` sonst. Keine Behauptung, dass alle 157 IDs vollständig umgesetzt seien, nur weil alle zugeordnet wurden.

## Abschlusskriterien
- Jede ID hat belegten Ist-Status und fehlende Layer mit nächster Aktion. Keine offenen kritischen Fehler als erledigt markiert.
- Echte ausgeführte Tests und Ergebnisse, nicht ausgeführte mit Grund und Auswirkungen. Migrations- und Integrationsrisiken mit konkreter Behebung oder Sperre.
- Lokaler Branch/Commit/Worktree-Zustand, geprüfter Diff, separate Übergabe für menschliche Freigabe. Kein Push, Merge, PR oder Deployment durch diesen Auftrag.

## Nachweise / Abschluss

Dokumentiere dieses Paket in `docs/erp/requirements/ap02-9-gesamtabnahme.md` (bei AP02.9 zusätzlich die oben genannte Review-Datei). Aktualisiere die zugehörigen vierlagigen Status-Einträge und `ap02-progress.md`, führe gemeinsame Gates aus und committe den geprüften Diff lokal. Nicht umgesetzte oder nicht verifizierte Layer mit konkretem Blocker/Follow-up versehen.
