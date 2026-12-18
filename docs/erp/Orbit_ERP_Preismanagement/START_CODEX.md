# Startauftrag für Codex – Orbit ERP Preismanagement & Kalkulation

Repository: https://github.com/eds-labs/eds-orbit (Standardbranch main)

Auftragsstand: 18.12.2026 · Sprache: Deutsch · Status: vorbereitet, nicht umgesetzt

## Kopierbarer Startprompt

> Lies START_CODEX.md, README.md, 00_FACHVERTRAG.md, 01_REPO_ABGLEICH.md, 02_ABNAHME_UND_RELEASE.md und das vollständige aktuell zu bearbeitende PR-Dokument. Setze ausschließlich **PR01** im bestehenden EDS-Orbit-Repository um, bis es fachlich, technisch und visuell nachweisbar abgeschlossen ist. Prüfe zuerst den tatsächlichen integrierten Stand, vorhandene Implementierungen und Abhängigkeiten. Arbeite alle erforderlichen Schritte inklusive Migrationen, API, Frontend, Berechtigungen, Tests, Dokumentation und Fehlerbehebungen des vollständigen PR eigenständig ab. Nutze das vorhandene Preissystem und die geltenden AGENTS.md-Regeln. Melde dich erst bei einem echten nicht selbst lösbaren Blocker oder mit dem verifizierten Abschlussbericht. Beginne danach nicht ungefragt mit PR02. Ersetze in späteren Aufträgen PR01 durch die jeweils nächste Paket-ID.
>
> Die PR-Nummern bezeichnen fachliche Arbeitspakete (nicht GitHub-PR-Nummern). Lege je Paket bei Bedarf genau einen logischen Feature-Branch bzw. Review-PR nach Repository-Konvention an. Bewahre laufende Änderungen anderer Arbeitspakete. Führe keine unautorisierte Produktionsmigration, Veröffentlichung, Zusammenführung, Kosten auslösende externe Aktion oder Datenänderung durch. Bereits ausdrücklich autorisierte Routinehandlungen gemäß Repository-Regeln dürfen ohne erneute Rückfrage erfolgen.

## Arbeitsauftrag je Paket

1. Prüfe AGENTS.md, Architekturverträge, aktuellen main/HEAD, sauberen Arbeitsbaum, Migrationen, Parallel-Branches (insb. AP03/AP08), relevante Anforderungskataloge und Studio-Registrierungen. Nutze separaten Worktree, wenn erforderlich. Kein blindes Cherry-Picking, kein doppeltes Anlegen derselben Migration.
2. Erstelle eine kurze Ist/Soll-Matrix mit **vorhanden (belegt)**, **teilweise vorhanden**, **fehlt**, **blockiert**. Zu jedem Punkt Dateipfad, Tests und Zielnachweis. Ein vorhandener Tabellenname ist kein Funktionsnachweis. Bereits geprüfte Features nicht neu bauen; Regressionen prüfen.
3. Definiere den fachlichen Datenvertrag; minimal notwendige Änderung der bestehenden Dienste und Persistenz. Keine zweifache Preisautorität. Plane zusätzlich Rechte, APIs, Historie, Navigation und UI; veröffentliche nur autorisierte Daten.
4. Implementiere das gesamte PR-Paket inkrementell in einem zusammenhängenden Worktree/Branch. Routineentscheidungen selbst treffen und dokumentieren; alle eigenen Fehler beheben; Tests wiederholen. Keine Platzhalter als fertig markieren.
5. Führe die Tests des Paketdokuments und gemeinsamen Abnahmevertrags aus. Dokumentiere konkrete Kommandos, Ergebnisse, Screenshot-/Browserbelege und Einschränkungen. Prüfe Upgrade und Rückfall auf einem isolierten, realistischen Datenbestand.
6. Aktualisiere bestehende Anforderungsdokumentation, Nachweise, Statusdateien und API-/Studio-Verträge nach den Repository-Regeln. Ursprüngliche IDs erhalten; offene Teile nicht auf „verified“ setzen.
7. Schließe mit Bericht gemäß 02_ABNAHME_UND_RELEASE.md ab. Liefere den fertigen Branch/Commit bzw. entsprechend vorhandener Autorisierung Review-PR. Lokale Abnahme, Integration und Produktion getrennt belegen. Keine eigenmächtige nächste Paketbearbeitung.

## Folgeaufträge

- PR02: „Setze PR02 aus dem Preismanagement-Paket vollständig selbstständig um. Nutze den tatsächlich integrierten und verifizierten Stand von PR01.“
- PR03 bis PR06 analog. Wenn ein Vorgänger lokal abgenommen, aber noch nicht integriert wurde, stelle sicher, dass dessen tatsächlicher Commit in der Basis enthalten ist. Keine ungeprüfte Annahme über Deployment.
- Wenn ein Vorgänger wirklich blockiert ist: unabhängig ausführbare Teile erledigen, konkrete Abhängigkeit benennen, nicht durch einen unkontrollierten Workaround umgehen.
