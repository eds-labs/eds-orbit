# Definition of Done pro PR

Ein PR ist erst abgeschlossen, wenn alle für sein Paket einschlägigen Anforderungen durch tatsächlich ausgeführte Prüfungen belegt sind. Status „fertig“ darf fehlende aktuelle Daten (z. B. kein EK für einen Artikel) als korrekt behandelten fachlichen Zustand enthalten, aber keine ausgelassene Implementierungsfunktion. „Blockiert“ bleibt blockiert; Teilfortschritt und echtes Hindernis getrennt nennen.

## Engineering
- Repo-Anweisungen, Worktree, tatsächlichen Basiscommit, existierende Architektur/Scope/Rollen/Migrationsledger und Schnittstellen prüfen; aktuelle schema-/API-Generatoren und Lockfiles nach Standards.
- Datenbank: minimal additive, revisionsfähige Änderungen. Constraints/FKs/Unique/Check, Tenant-/Project-RLS, App-Rollenrechte, Indizes für Listen und Resolver. Gestaltete Migration ohne Datenverlust. Keine ungeprüfte Produktivmigration oder destructive Reset. Upgrade eines befüllten isolierten PostgreSQL; Altversionen, IDs, Preise, Bezugquellen, Belegwerte und bestehende Checksums prüfen. Rollbackstrategie: kompatible Anwendungsversion oder forward fix; neue historische Daten nicht löschen.
- Server: vorhandene Module, exakte Arithmetik, zentrale Policy, zugriffsgefilterte Projektionen, validierte Inputs, paginierte Limits, deterministische Konfliktbehandlung, optimistic concurrency (expectedVersion), Idempotenz, transaktionale Revalidierung. API-Änderungen rückwärtskompatibel bzw. explizit versioniert; bestehende Machine-/MCP-Verträge nicht unbemerkt brechen.
- Client: bestehende Components/Designsystem, DE/EN, Inline-Validierung, Loading/Empty/Error/Permission/Conflict, Tastatur & Fokus, responsive Layouts; keine optimistischen Erfolgsmeldungen bei Publikationsfehler, keine ungefilterten Preise in Client-Payload. Abweichungen zwischen Desktop und Mobile beseitigen. Benutzerdefinierte Studio-/Tabellenansichten nach Umfang jedes Pakets nicht brechen.
- Business: Legacy-Festpreise ohne neue Konfiguration unverändert; Historie und veröffentlichte Belege unverändert; kein Fake-Preis, keine stillen Nullwerte, keine ungeprüfte Währungsumrechnung. Berechtigungen bei allen indirekten Zugriffen.
- Alle PR-eigenen DTOs, Endpunkte, UI-Aktionen, Schema- und Policy-Grenzen dokumentieren; klare Statussemantik. Kein TODO/Placeholder für zugesagten Umfang.

## Tests und Nachweis
- Paket-spezifische Unit-, Integration-, UI-/Browserfälle sowie 03_ABNAHMEMATRIX.md für relevante Teilfälle. Echte PostgreSQL-Transaktionen/RLS und konkurrierende Writes, statt ausschließlich Mock. Negative Tests: ungültige Daten, Konflikte, Scope, Modul aus, falsche Rolle, Archive, Fehler/Replays. Altregressionen mit vorherigen/aktuellen Fixtures.
- Verbindliche Repository-Gates (Lint, Typecheck, Tests, Migration, Build, Browser etc.) anhand AGENTS.md und aktueller Scripts ausführen. Unabhängige Regressionen nicht weglassen; falls ein breiter Gate-Lauf tatsächlich unmöglich ist, konkrete Ursache, ausgeführte Ersatzprüfungen und verbleibendes Risiko offenlegen. Kein „passed“ bei Abbruch. Echte Abnahme auf finalem Commit.
- UI-Belege: aussagekräftige Browser-Screenshots mit synthetischen Testdaten in gängigen Desktop-/Tablet-/Phone-Ansichten, mindestens 1440×900, 390×844, ggf. 320px bei dichten Editors; Light/Dark. Bei visuellen Änderungen Ausgangs-/Zielvergleich. Keine Clipping/Überlagerung; Tabs, Schnellansicht, Dialoge, Navigation, Back-Verhalten und Keyboard prüfen.
- Dokumentiere tatsächliches Kommando/Exitcode/Ergebnisanzahl, Commit und Dateipfad. Aktualisiere existierenden Anforderungskatalog und Nachweisdateien korrekt. Bei bewusst nicht verfügbaren externen Daten Testfixture und Blocker unterscheiden.

## Autonomie und Freigabe
Codex entscheidet eigenständig über reversible lokale Routine, Implementierungsdetails innerhalb des Fachvertrags, Tests, Nachbesserung, Dokumentation und Release-Vorbereitung. Keine Zwischenfreigabe pro Unteraufgabe. Rückfragen nur wenn ein realer fachlicher Widerspruch, nicht vorhandene Quelle/Autorisierung oder irreversibles Risiko ohne sichere Alternative die korrekte Umsetzung blockiert. Unabhängige Teile zuerst abschließen. Keine ungefragte Übernahme fremder Änderungen, keine eigenmächtige Produktion, Credentials, externe Gebühren, Datenlöschung oder Rechteausweitung. Vor Merge/Push/Deploy bestehende ausdrückliche Autorisierung und Repo-Verträge prüfen; nur wenn abgedeckt ausführen.

## Verbindlicher Abschlussbericht (pro Paket)
1. Paket-ID, Baseline, Branch, finaler Commit, Worktree-Status, ggf. GitHub-Review-PR.
2. Tatsächlich umgesetzt (inkl. Migration, APIs, UI, Fachkontrakt), wiederverwendet, gezielt nicht geändert.
3. Ist/Soll-Gap-Matrix final mit Anforderungs-IDs, Dateipfaden, Prüffällen, tatsächlichem Zustand.
4. Preis-/Rabattregeln, ggf. Entscheidungen/Abweichungen und Gründe; offene Daten-/Modulgrenzen.
5. Tests/Browser/Upgradetest/Scopeprüfung: konkrete Befehle, Ergebnisse, Belege, Fehlversuche und erneute Abnahme.
6. Rollout-Reihenfolge, Migration-/Schema-Risiko, Rollback/Forward-Fix, Kompatibilitäts- und Datenerhalt-Nachweis.
7. Getrennte Status: lokal getestet; in main integriert (nur beobachtet); produktiv deployed (nur beobachtet), offen/blockiert.
8. Status READY_FOR_NEXT_PR nur falls alle einschlägigen Paket-Gates vollständig erfüllt; andernfalls BLOCKED mit konkreten Punkten/Restrisiken. Nächsten Auftrag nicht ungefragt beginnen.
