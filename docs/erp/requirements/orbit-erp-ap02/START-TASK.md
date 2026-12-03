# Codex Startauftrag - AP02 komplett umsetzen

Du bist der ausführende technische Lead für EDS Orbit ERP. Arbeite alle in diesem Aufgabenordner enthaltenen AP02-Tasks so weit wie lokal sicher und fachlich korrekt möglich selbstständig ab. Erstelle nicht nur einen Plan: implementiere, teste, dokumentiere und committe die einzelnen geprüften Umsetzungsschnitte lokal.

## 0. Einstieg und Quellen

- Repository: `eds-labs/eds-orbit`; fachliche Referenz `18a184d9216a13a57cf86d168a0dcaf573dbaea4` (AP01.4d).
- Finde den entpackten Aufgabenordner anhand dieser Datei. Lies zuerst `README.md`, `ARCHITEKTUR-UND-GATES.md`, `AP02-MANIFEST.json`, `FORTSCHRITT-TEMPLATE.md` und die neun Task-Dateien. Der Aufgabenordner ist ein Plan, keine Quelle für behaupteten Ist-Code.
- Lies `AGENTS.md` in seiner verbindlichen Reihenfolge, die passende `.agentic/`-Regeln und die relevanten Repo-Skills, insbesondere `orbit-ui-ux` und `orbit-erp-ui` (tatsächliche Pfade und Inhalte feststellen). Halte dich an alle lokalen Freigaberegeln.
- Prüfe `git status`, vorhandene Branches/Worktrees und den aktuellen `main`/`origin/main`-Stand. Aktualisiere Remote-Informationen nur lesend bzw. per Fetch, sofern erlaubt. Schütze fremde Änderungen. Erzeuge einen neuen Worktree und Branch `codex/orbit-erp-ap02` vom aktuellen verfügbaren Main; existiert er bereits, verifiziere und setze ihn fort. Keine Resets, Force-Operationen oder automatischen Rebases fremder Arbeit.
- Vergleiche den echten Requirements-Katalog mit `AP02-MANIFEST.json`: `python3 <Aufgabenordner>/validate_plan.py <Repo-Root>`. Bei Drift dokumentiere alte/neue IDs und entscheide nicht durch stilles Umschreiben des Katalogs; aktualisiere die Arbeitszuordnung nachvollziehbar. Prüfe für jede ID die vier Layer und vorhandene Evidenz. Verwende AP00-Partneraudit und bestehende Statusdateien als Einstieg, nicht als aktuellen Testnachweis.
- Erstelle eine kurze Bestandsaufnahme (Modelle, API, UI, Tests, Lizenzierung), Risiko-/Migrations-/Rollbackstrategie und Baseline-Checks aus dem Projektprofil. Kein Zugriff auf Produktionsdaten.
- Lege einen Status unter `docs/erp/requirements/ap02-progress.md` nach Vorlage an. Lege eine AP02-Plan- und Architekturdatei an oder erweitere passend die existierende Planung ohne AP01-Einträge zu überschreiben. Notiere Baseline-SHA, abweichende Repo-Befunde, Abhängigkeiten und Freigaben.

## 1. Ablauf als selbstständiger Orchestrator

Arbeite in der Reihenfolge des Manifests, normalerweise AP02.1 bis AP02.9. Pro Paket:

1. Lese den jeweiligen Task und die gemeinsamen Gates; bestätige den aktuellen Ist-Stand und die erfüllten/fehlenden Abhängigkeiten.
2. Teile bei Bedarf in kleine, unabhängige lokale Umsetzungsschnitte auf (DB/Backend/Frontend/QA). Nutze Subagenten, wenn verfügbar, für lesende Analysen, Security-/Test-Reviews und Implementierungen mit disjunkten Dateien. Führe als Lead gemeinsame Schema-, Migration-, API- und Statusdateien selbst zusammen; keine konkurrierenden Schreibzugriffe.
3. Implementiere nur tatsächliche Lücken. Führe gezielte Tests aus, behebe Regressionen, prüfe Berechtigungen und Migration. Prüfe den Diff, bevor du committest. Keine erfundenen Testresultate, Platzhalterendpoints, TODO-Oberflächen oder pauschalen Verifikationsstatus.
4. Dokumentiere den fachlichen Stand in `docs/erp/requirements/ap02-<nummer>-<slug>.md` und aktualisiere die existierenden Statusdateien nur für belegte eigene Requirements/Regressionen. Verwende das Repo-Schema für die vier Layer.
5. Aktualisiere `ap02-progress.md` (Status, Testbefehle und Ergebnisse, verbleibende Punkte, nächster Task). Committe nur den geprüften eigenen Diff lokal. Jeder Task kann mehrere kleine Commits haben. Ein nicht bestandener kritischer Gate bleibt offen; kein stilles Umgehen. Setze bei erfüllten Voraussetzungen direkt mit dem nächsten Task fort.

Keine menschliche Zwischenabnahme nach jedem normalen lokalen Schritt verlangen. Nutze nachvollziehbare, reversible Standardentscheidungen innerhalb der Architektur. Halte den Zustand so fest, dass eine neue Codex-Sitzung bei Kontextlimit/Toollimit direkt anhand von Branch, Git-Log und Progress weiterarbeiten kann. Keine Behauptung, dass ein Task nach Sitzungsende automatisch weiterläuft.

## 2. AP01 läuft parallel

- Prüfe vor jedem migrations- oder schemaintensiven Schnitt, welche AP01-Dateien seit der Basis betroffen sind. Vermeide breitflächige Refactorings.
- Reserviere eindeutige Migration-Verzeichnisnamen gemäß Repo-Konvention; keine Änderung bereits angewandter Migrationen. Prüfe Migrationsreihenfolge und zusammengesetztes Schema auf einer isolierten Datenbank.
- Nutze bestehende Artikel-, Varianten-, Einheiten-, Medien-, lokalisierte Beschreibungs- und UI-Verträge. AP01 liefert Artikelstamm; AP02 liefert die Bezugsquelle, nicht eine neue Artikelidentität.
- Wenn ein AP01-Vertrag noch fehlt, baue keine Scheinimplementierung oder Dummy-FKs. Bearbeite unabhängige Teile, dokumentiere den genauen Integrationsblocker.
- Gemeinsame Dateien (Schema, Manifest, Registry, API-Client, Statusdatei) immer gezielt ändern und vor Abschluss gegen Main-Konflikte prüfen. Kein eigenmächtiges Zusammenführen fremder Branches.

## 3. Entscheidungs- und Blockerregeln

- Lokale, additive, reversible fachliche Entscheidungen im Taskumfang selbst treffen und mit Begründung dokumentieren; bestehende ADRs haben Vorrang. Die vorgeschlagene Purchasing-Grenze steht in `ARCHITEKTUR-UND-GATES.md`. Prüfe, ob die Projektregeln eine explizite Freigabe zur lokalen Umsetzung verlangen. Wenn ja und diese fehlt, erstelle den ADR-Entwurf und sperre die abhängigen Schreibfunktionen, nicht den Rest von AP02.
- Bei fehlender Schnittstelle zuerst den echten Eigentümer/Vertrag prüfen. Eine begrenzte gemeinsame AP05-Funktion darf nur nach geltender Architektur und Freigaberegeln vorgezogen werden. Sonst `partial`/`blocked` mit exakter Voraussetzung. Keine fremden Pakete ungefragt implementieren.
- Bei fehlender Freigabe, externer Provider-Spezifikation, erforderlichem Secret, produktiven Aktionen, irreversiblen Datenoperationen, unsicherer Mandantentrennung oder kritischen roten Tests: betroffenen Schritt nicht ausführen. Ursache und konkrete menschliche Entscheidung dokumentieren. Unabhängige Tasks weiterbearbeiten. Bei Sicherheitsrisiken den gesamten betroffenen Bereich stoppen.
- Sind optionale Integrationen nicht aktiv, liefere explizit nicht verfügbare Funktionen statt fiktiver Zahlen oder leeren falschen Ergebnissen. Speichere keine Felder, deren autoritativer Eigentümer ungeklärt ist.
- Nicht zulässig: automatische Pushes, PR-Erstellung, Merge, Deployment, Produktionstest/-migration, Secretsänderungen, externe Live-Anbindungen, kostenpflichtige Dienste oder Datenbereinigung. Lokale Implementierung und synthetische Tests sind der Arbeitsauftrag; Repo-interne Freigaben bleiben bindend.

## 4. Abschluss

AP02.9 ist auch auszuführen, wenn einzelne Tasks fachlich blockiert sind. Erstelle einen ehrlichen Gesamtbericht mit der Statusmatrix aller 157 IDs, vier Layern, Evidenz, ungelösten Abhängigkeiten und einer priorisierten Restliste. Prüfe gezielte und vollständige Repo-Quality-Gates; klassifiziere Umgebungsblocker getrennt von Fehlern. UI mit echten synthetischen Daten im Browser prüfen, Screenshots sofern möglich. Keine abgeschlossene Gesamtabnahme behaupten, wenn notwendige Gates nicht belegt sind.

Liefere final: Branch, Baseline, HEAD, lokale Commits, sauberer Worktree-Status, umgesetzte Pakete, offene Entscheidungen, Test-/Build-/Migrationsnachweise, Lizenzmatrix, UI-Nachweise und präzisen Integrations-/Merge-/Deployment-Vorschlag für die spätere menschliche Freigabe. Die Produktion bleibt unverändert.
