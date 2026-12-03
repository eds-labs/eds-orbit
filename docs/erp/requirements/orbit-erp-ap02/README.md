# EDS Orbit ERP - AP02: Kunden, Lieferanten und Beschaffung

**Umsetzungspaket für Codex | 02.12.2026**

Geprüfte Repo-Referenz: `18a184d9216a13a57cf86d168a0dcaf573dbaea4` (AP01.4d). AP01 läuft parallel. Der bei Ausführung aktuelle `main` und die Repo-Regeln sind verbindlich, nicht dieser Snapshot.

## Start in zwei Schritten

1. ZIP entpacken, z. B. in einen lokalen Ordner `orbit-erp-ap02`. Den Ordner Codex zugänglich machen (im Workspace oder neben dem Repository). Nicht blind über vorhandene Repo-Dateien entpacken.
2. Neuen Codex-Thread mit Zugriff auf `eds-labs/eds-orbit` starten und den kompletten Inhalt von `START-TASK.md` als Auftrag verwenden. Wenn nötig den tatsächlichen Pfad zum entpackten Ordner ergänzen.

Codex arbeitet selbstständig bis zur lokalen Gesamtabnahme, mit separatem Worktree, kleinen Commits, persistentem Status und klaren Abhängigkeiten. Bei einem isolierten Blocker werden unabhängige Teilaufgaben weiterbearbeitet. Keine automatische Veröffentlichung.

## Inhalt und Reihenfolge

| Paket | Umfang | Primäre Katalog-IDs |
|---|---|---:|
| AP02.1 | Gemeinsamer Geschäftspartnerstamm | 27 |
| AP02.2 | Kundenverwaltung | 23 |
| AP02.3 | Lieferantenverwaltung und Purchasing-Grenze | 11 |
| AP02.4 | Zahlungs-, Liefer- und Konditionsstammdaten | 28 |
| AP02.5 | Bezugsquellen und Lieferantenartikel | 22 |
| AP02.6 | Beschaffungsprozesse | 7 |
| AP02.7 | Lieferantendaten und Schnittstellen | 9 |
| AP02.8 | Geschäftspartnerakte und Integrationen | 30 |
| AP02.9 | Gesamtabnahme und Übergabe | 0 |
| Gesamt | AP02-Katalogabdeckung | 157 |

- `START-TASK.md`: einziger Startprompt, Ablauf, Blocker- und Fortsetzungsregeln.
- `ARCHITEKTUR-UND-GATES.md`: verbindliche Leitplanken für alle neun Tasks, vorgeschlagene Purchasing-Entscheidung, Testmatrix und Abnahme.
- `AP02-MANIFEST.json`: eindeutige Primärzuordnung aller 157 Katalog-IDs inklusive Abhängigkeitshinweisen. Eine ID hat genau einen verantwortlichen Task; Querschnittstests bleiben erlaubt.
- `FORTSCHRITT-TEMPLATE.md`: Vorlage für den persistenten Status im Codex-Worktree.
- `tasks/01-...` bis `tasks/09-...`: detaillierte Umsetzungsaufträge.
- `validate_plan.py`: lokaler, rein lesender Abgleich des Pakets mit dem aktuellen Requirements-Katalog (Python-Standardbibliothek).

## Wichtige Entscheidungen

Der gemeinsame Partner bleibt `FinanceCounterparty.id` unter CRM-Datenhoheit; die volle CRM-Lizenz ist für begrenzte fachliche Partneroperationen keine Voraussetzung. Die neue Purchasing-Fähigkeit ist als separates, optionales Business-Modul vorgeschlagen, nicht als bereits vorhandene oder genehmigte Produktionslizenz. Codex muss die Entscheidung lokal dokumentieren und gemäß Repo-Regeln prüfen. Fehlt die erforderliche Freigabe, sperrt er nur den davon abhängigen Teil und arbeitet am Rest weiter.

AP02 enthält auch Anforderungen, deren Eigentümer erst in AP03 (Preisfindung), AP04 (Versand), AP05 (gemeinsame ERP-Funktionen), AP06 (Commerce) oder AP07 (Service, Vertreter, Auswertungen) vervollständigt werden. AP02 bereitet reale Schnittstellen und vorhandene Projektionen vor. Es ersetzt keine späteren Module und markiert unvollständige Anforderungen nicht als erfüllt.

## Quellen im Repository

- `docs/erp/requirements/requirements.json`, `work-packages.json`, `implementation-status.json`
- `docs/erp/requirements/module-ownership.md`, `implementation-plan.md`, `ap01-3-manufacturers-brands.md`
- `docs/adr/0030-modular-architecture-licensing.md`, `docs/architecture/MODULE_DEPENDENCIES.md`
- `AGENTS.md` und `.agentic/` sowie `.agents/skills/`

Dieses ZIP ist eine Aufgaben- und Planungsgrundlage, kein implementiertes ERP und kein Nachweis ausgeführter Repo-Tests. Die Referenz-ID-Zuordnung wurde geprüft; die Codex-Umsetzung und Laufzeitabnahme stehen aus.
