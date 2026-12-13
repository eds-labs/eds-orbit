# SEO-AP04 – lokale technische Abnahme

## Umfang und Architektur

AP04 baut auf der lokal abgenommenen AP03-Revision `1118352d` auf. Die Umsetzung
erweitert das vorhandene SEO-Modul, die DataForSEO-Verbindung, die Projektrollen,
die Organisationslizenz und das bestehende Buchungs- und Freigabeverfahren.
Next.js, Fastify, PostgreSQL, Orbit Studio und die Worker-Infrastruktur bleiben
die Basis. Der Eingriff ist lokal als hohes Risiko eingestuft, weil er
mandanteneigene Daten, Lizenzdurchsetzung und abrechenbare Anfragen berührt.

## Backlinks und KI-Sichtbarkeit

Backlinks umfassen Links, verweisende Domains, neue und verlorene Links,
Zielseiten, Ankertexte, Attribute, historische Zeitreihen und einen Vergleich
mit aktiven Wettbewerbern. DataForSEO-Rang und Spam-Schätzung verwenden ihre
jeweils dokumentierte Skala. Befunde priorisieren verlorene Links,
fehlerhafte Zielseiten und mögliche Partner zur manuellen Prüfung.
Quellenabdeckung, Zeitraum und tatsächlich gelieferte Zeilen stehen beim
Befund. Die Software enthält keine Outreach-Aktion.

GEO speichert Fragen mit Gruppen, Markt, Sprache, Website, optionalem
Themencluster und Marken-, Produkt- und Wettbewerberbegriffen. Die Historie zeigt
einzelne Beobachtungen, Nennungen, Quellen, verlinkte eigene Zielseiten
und vergleichbare Zeitreihen. Vergleiche binden Plattform, Frage und
Entitäten, Markt, Sprache, Messmethode und die verfügbare Modellkennung.
Ein fehlender oder unvollständiger Befund erhält einen eigenen Zustand.
Zitationsanteile und GEO-Empfehlungen brauchen mindestens zwei geeignete
Stichproben derselben Vergleichsgruppe. Die Auswertung gilt für diese
beobachteten Antworten.

| Oberflächen | Lokaler Betrieb |
| --- | --- |
| Google AI Mode und AI Overviews | DE auf Deutsch und Englisch, GB und US auf Englisch |
| ChatGPT Search | DE, GB und US auf Englisch |
| Perplexity, Microsoft Copilot und Gemini | In der Plattformliste als nicht unterstützt ausgewiesen |

Die Providerentscheidung, Capture-Methoden, Preisgrenzen und Primärquellen
stehen im [Providerdokument](../PROVIDERS.md#ap04-provider-decision). Pro
Freigabe ist genau eine begrenzte Abfrage vorgesehen. Die Grenzen liegen bei
100 Backlink-Zeilen, 180 Tagen für Backlink-Historie und einer GEO-Stichprobe.
Der GEO-Verlauf betrachtet höchstens 120 gespeicherte Beobachtungen je Frage.
Die Dienstoberflächen unterscheiden verfügbare und unbekannte Informationen.

## Integration in Orbit

| Bereich | Ergebnis |
| --- | --- |
| Navigation | Dashboard, Favoriten, Recherche, Sichtbarkeit, Content, Technische SEO, Maßnahmen und Einstellungen. Bestehende Deep Links bleiben aufrufbar. Die neuen Ansichten und Statusmeldungen sind deutsch und englisch verfügbar. |
| Strategie | Erweiterte Befunde verknüpfen ihre Quelle mit Priorität und regelbasiertem Opportunity-Score. Die Anlage einer Maßnahme ist idempotent. Eine Vorbefüllung kann als normaler versionierter Content-Brief gespeichert werden. |
| Wirkung | `referring_domains` nutzt den letzten geeigneten Tageswert innerhalb des Vergleichsfensters. `ai_citation_share` verwendet vergleichbare Antworten zu einer gespeicherten Frage. Fehlende Messwerte bleiben offen. |
| Automatisierung | `advanced_insights` verwendet den Strategiebericht-Worker `seo_strategy` für gespeicherte Befunde. Sie erzeugt keinen bezahlten Providerlauf. Requests teilen sich `seo_keyword_research` mit AP01 und AP02. |
| Lizenz | Basic, Professional und Advanced werden serverseitig anhand der aktiven Projektrollen und Organisationslizenz geprüft. Alte signierte SEO-Lizenzen behalten Professional und der interne Kompatibilitätsmodus bleibt verfügbar. Die acht im [Lizenzdokument](../LICENSING.md#ap04-tiers-and-limits) beschriebenen Limits gelten in ihrem jeweiligen Scope. |
| API | 14 Operationen auf zwölf URLs, einschließlich Mandantentarif, GEO-Fragen und Historie, Backlinks, Kostenvoranschlag, Recherche und Folgeaktionen. [API-Übersicht](../API.md#ap04--backlinks-ai-search-and-capability-tiers) |
| Agenten und MCP | Sieben lesende Tools liefern abgeleitete Link- und GEO-Evidenz, Recherche- und Messzustände sowie Briefingvorlagen. Vier Vorschläge decken Forschung, Fragen und Maßnahmen ab. Kostenpflichtige Vorschläge brauchen W1-Freigabe und explizite Spend-Einwilligung. [Tool- und Freigabevertrag](../MCP.md#ap04-capabilities) |
| Studio | Alle zwölf vorhandenen SEO-Widgets wurden im regulären Projekt-Dashboard geprüft. Die neuen Belege sind in der SEO-Navigation und in ihren Strategie-Workflows sichtbar. |

## Schema, Rechte und Rücknahme

| Migration | Inhalt |
| --- | --- |
| `202612130008_seo_advanced_visibility` | `SeoGeoPrompt` mit erzwungener RLS und zusammengesetzten Website- und Cluster-Referenzen. GEO-Verbrauch in `SeoKeywordBudgetMonth` und zusätzlicher Index im Recherche-Ledger. |
| `202612130009_seo_advanced_strategy` | Projekt- und Website-gebundene optionale GEO-Referenz des Ziels. Eindeutiger Quellenbezug für die idempotente Anlage strategischer Maßnahmen. |

Die Migrationen wurden auf der isolierten lokalen Testdatenbank angewandt.
Das Anwendungs-Role-Grant für GEO-Fragen umfasst Lesen, Einfügen und Ändern.
Fragen bleiben bei Archivierung als Referenz für freigegebene Historien
erhalten. Provider-Evidenz wird nach der wirksamen Lizenz- und Featurefrist
ausgeblendet und durch den Retention-Worker bereinigt. Abrechnungsdaten bleiben
für die vorgesehene Ledger-Frist verfügbar. Projektlöschung nutzt den
bestehenden Kaskadenpfad.

Der unabhängige Review hat vier relevante Autorisierungs- und Datenpfade
korrigiert. Vor dem Lesen oder Übernehmen gespeicherter Recherche wird die
aktuelle Lizenzfrist angewandt. Nach einem Downgrade gelten die aktuellen
Rechte auch für geplante Auswertungen, gespeicherte Strategie-Messwerte und
freigegebene CMS-Work-Orders. Ein verzögerter Ranking-Import prüft vor der
Projektion Actor, Lizenz und Frist. Websiteweite Strategie-Messwerte werden
auch bei einer Maßnahme mit Landingpage korrekt als Website-Messung protokolliert.

Provider-Transport nutzt feste Endpunkte, sperrt Weiterleitungen und
begrenzt Zeit und Datenmenge. In der Freigabe und erneut vor dem Versand
werden Website, Quelle, Prompt-Version, Preis und Verbindung gebunden.
Die Projekt- und Organisationssperren schützen vor doppelter Übermittlung
und konkurrierendem Budgetverbrauch. Unklare Abrechnungsbelege behalten die
Kostenreservierung. Bekannt abgelehnte Anfragen und neue Zahlungen bleiben
im Verlauf nachvollziehbar. Zugangsdaten bleiben in der zentralen Verbindung.
Agenten lesen abgeleitete Kennzahlen und geprüfte Links zur eigenen Website.
[Security-Details](../SECURITY.md#ap04-protected-admission-and-evidence)

Beim Rollback zuerst neue Provider-Zulassungen stoppen und laufende Belege
abrechnen oder im Klärungsstatus halten. Danach die vorherigen Web-, API- und
Worker-Versionen wiederherstellen. Additive Schemaänderungen und Kostenbelege
bleiben für die Abrechnung verfügbar. [Deployment und Rollback](../DEPLOYMENT.md#ap04)

## Lokales Prüfergebnis

| Prüfung | Ergebnis |
| --- | --- |
| Implementierungsrevision | `884d5ea6` auf `codex/orbit-seo-ap04` |
| Relevante automatisierte Tests | 433 bestanden in 49 Testdateien. |
| Chromium und WebKit | 34 Chromium-Tests für AP01–AP04 und vier AP04-WebKit-Tests auf dem optimierten Web-Build. Die AP04-Ansichten wurden zwischen 320 und 2560 Pixeln geprüft. |
| Nativer Browserlauf | Authentifizierter Chromium-Lauf über Next, Fastify und isoliertes PostgreSQL. GEO-Frage nach Neuladen erhalten, Backlink-Belege sichtbar und kostenpflichtige Abfrage bei unkonfiguriertem Provider gesperrt. Alle zwölf Studio-Widgets sichtbar. |
| Prozess und Isolation | Zwei unabhängige synthetische Organisationen mit mehreren Projekten und Websites. Backlink-Freigabe, gemessener Beleg, bestehende Maßnahme und versionierter Brief. Zwei konkurrierende GEO-Aufträge über zwei Projekte lassen genau eine Provider-Stichprobe innerhalb des Organisationslimits zu. |
| Betrieb und Umfang | Fehlerstatus, Quota, unklarer Beleg und Reservierung mit synthetischen Providerantworten. Eine API-Historie mit 2.500 zusätzlichen Belegen prüft begrenzte, stabile Seiten an einem späten Offset. |
| Zugriff | RLS- und Zugriffs-Matrix, aktuelle Tierrechte, MCP-Zustimmung, Agenten-Capability, Provider- und Kostenrollen. 14 neue native Zugriffsentscheidungen ohne Änderungen an der vorhandenen Matrix. |
| Build und Konfiguration | Repository-Lint, Typecheck, Produktionsbuild und Coolify/PVE-Prüfung. |

## Offene externe Abnahmen

Für die produktive Abnahme sind ein genehmigter Rollout mit den beiden
Migrationen, ein freigegebener DataForSEO-Vertrag, autorisierte abrechenbare
Stichproben für die vorgesehenen Oberflächen und Märkte, ein Abgleich mit den
Provider-Rechnungsbelegen sowie die erneute Live-MCP-Zustimmung erforderlich.
Live-CMS-, Modell- und Analytics-Prüfungen folgen den bestehenden
AP01–AP03-Abnahmen. Dieses Paket wurde lokal umgesetzt. Produktion blieb
auf ihrem bisherigen Stand und es wurden keine bezahlten Provider-Aufrufe
ausgeführt. AP04 ist das letzte Paket des Masterplans.
