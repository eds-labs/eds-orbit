# EDS Orbit – SEO Intelligence Platform

## Master-Umsetzungsplan und autonomer Entwicklungsauftrag

**Repository:** eds-labs/eds-orbit

**Ziel:** Erweiterung des bestehenden SEO-Moduls zu einer umfassenden, mandantenfähigen, KI-gestützten SEO-Plattform.

## 1. Strategisches Ziel

EDS Orbit soll zukünftig den vollständigen SEO-Optimierungsprozess abbilden:

- SEO-Daten erfassen
- Neue Keywords recherchieren
- Marktpotenziale erkennen
- Wettbewerber analysieren
- Rankings überwachen
- Optimierungsmaßnahmen ableiten
- Content strategisch planen
- CMS-Entwürfe vorbereiten
- Maßnahmen über das Projektmanagement steuern
- Erfolg und Conversions messen
- Neue Optimierungsmöglichkeiten erkennen

Die Plattform soll sowohl eigenständig als SEO-Modul als auch im Zusammenspiel mit den bestehenden Orbit-Modulen eingesetzt werden können.

FamilyPlan dient als möglicher späterer Pilot, darf jedoch keine projektspezifischen Sonderimplementierungen verursachen.

---

## 2. Arbeitsweise für Codex

Die Umsetzung erfolgt in genau vier eigenständigen Arbeitspaketen:

- SEO-AP01 – Fundament & Keyword Intelligence
- SEO-AP02 – Research & Competitive Intelligence
- SEO-AP03 – Strategy & Automation
- SEO-AP04 – Advanced SEO & AI Visibility

Jedes Arbeitspaket ist als zusammenhängender Entwicklungsauftrag vollständig abzuarbeiten.

Interne Teilaufgaben, Meilensteine und Subagenten dürfen eigenständig organisiert werden. Es sollen daraus jedoch keine zusätzlichen Arbeitspakete entstehen, die der Auftraggeber einzeln starten oder freigeben muss.

### Autonome Arbeitsweise

Codex soll:

1. Vor Beginn den aktuellen Stand des Repositorys analysieren.
2. Bestehende Architekturentscheidungen, Skills, AGENTS.md-Dateien, Entwicklungsrichtlinien und Modulkonventionen berücksichtigen.
3. Vorhandene Funktionen identifizieren und bevorzugt erweitern.
4. Eine interne Implementierungsplanung erstellen.
5. Geeignete Aufgaben selbstständig an Subagenten delegieren, sofern verfügbar.
6. Abhängigkeiten zwischen den Teilaufgaben koordinieren.
7. Datenbank, Backend, Frontend, Worker und MCP vollständig umsetzen.
8. Automatisierte Tests entwickeln und ausführen.
9. Fehler selbstständig analysieren und beheben.
10. Die Implementierung gegen die Anforderungen prüfen.
11. Dokumentation und Projektstatus aktualisieren.
12. Einen abschließenden Abnahmebericht erstellen.

Der Hauptagent übernimmt die Verantwortung für Architektur, Integration, Datenmodell, Migrationen und Gesamtqualität.

Subagenten dürfen unabhängig arbeiten, sofern keine konkurrierenden Änderungen an denselben zentralen Dateien oder Datenbankmodellen entstehen.

### Entscheidungen

Technische Detailentscheidungen sollen selbstständig getroffen und dokumentiert werden.

Rückfragen sind nur erforderlich, wenn:

- Eine irreversible oder destruktive Änderung notwendig wäre.
- Produktive Zugangsdaten oder externe Berechtigungen benötigt werden.
- Kostenpflichtige Live-Abfragen nicht durch eine bestehende Freigabe gedeckt sind.
- Eine wesentliche Architekturentscheidung außerhalb dieses Auftrags erforderlich wird.
- Ein rechtlicher oder vertraglicher Blocker vorliegt.

Fehlende externe Zugangsdaten dürfen die lokale Implementierung nicht unnötig blockieren. In diesem Fall sind vollständige Provider-Adapter mit synthetischen Testdaten und nachvollziehbarem Live-Abnahmebedarf bereitzustellen.

Keine nicht implementierten Funktionen durch vorgetäuschte Live-Daten ersetzen.

---

## 3. Bestehende Implementierungen

Vorhandene Funktionen sind ausdrücklich weiterzuverwenden.

Insbesondere:

- apps/api/src/modules/seo/
- apps/web/src/modules/seo/
- packages/db/prisma/schema.prisma
- Bestehende SEO-Provider-Registry
- Google Search Console
- Matomo-Integration
- SEO Intelligence Worker
- Bestehende technische Audit-Engine
- Bestehende Empfehlungsregeln
- SEO-Berichte
- CMS und Content-Mapping
- Nativer Agent cms.blog_seo
- Configured Agents
- Projektmanagement und Aufgabenverwaltung
- Zentrale Integrationsverwaltung
- Credential Vault
- Modul- und Lizenzverwaltung
- Scheduler und Worker-Infrastruktur
- Freigabeprozesse
- Benachrichtigungssystem
- Orbit Studio
- Layoutprofile
- Individuelle Tabellenansichten
- Modulare Dashboards
- MCP Gateway

Die vorhandenen SEO-Datenmodelle und Schnittstellen sind möglichst kompatibel zu erhalten.

Keine parallelen Implementierungen bestehender Plattformfunktionen entwickeln.

---

# SEO-AP01 – Fundament & Keyword Intelligence

## Ziel

Aufbau der vollständigen technischen und fachlichen Grundlage für die erweiterte SEO-Plattform.

Nach Abschluss soll Orbit eigenständig relevante Keywords recherchieren, verwalten und anhand verfügbarer Marktdaten bewerten können.

## A. Repository-Audit und Architektur

Den tatsächlichen Implementierungsstand vollständig analysieren und dokumentieren.

Prüfen:

- Datenbankmodelle
- API und Backend
- Frontend
- Worker
- MCP
- Agenten-Capabilities
- Lizenzierung
- Mandantentrennung
- Provider-Architektur
- Bestehende Integrationen
- Tests
- Datenschutz und Datenaufbewahrung

Eine verbindliche Architektur für sämtliche vier Arbeitspakete definieren.

Bestehende SEO-Funktionen dürfen nicht durch neue, inkompatible Implementierungen ersetzt werden.

## B. Provider-Architektur

Die vorhandene SEO-Provider-Registry um getrennte Capability-Verträge erweitern.

Vorgesehene Fähigkeiten:

- Search Performance
- Keyword Research
- Keyword Metrics
- Keyword Trends
- SERP Analysis
- Rank Tracking
- Competitor Intelligence
- Backlink Intelligence
- AI Search Visibility

Provider müssen austauschbar sein.

Die Anwendung darf nicht fest von einem einzelnen externen Anbieter abhängig werden.

### Vorgesehene Provider

- Google Search Console als vorhandener Provider
- DataForSEO als bevorzugter erster externer Datenprovider
- Google Ads API als optionale Ergänzung
- Google Trends als optionale Ergänzung bei geeignetem offiziellem Zugang

Vor der Implementierung die aktuelle offizielle Provider-Dokumentation prüfen.

Dabei insbesondere verifizieren:

- API-Funktionen
- Authentifizierung
- Preise
- Rate-Limits
- Nutzungsbedingungen
- Datenqualität
- Datenaufbewahrung
- SaaS-Nutzung
- Weitergabe und kommerzielle Nutzung der Daten

Weitere Provider sollen später ohne grundlegende Änderungen am SEO-Modul ergänzt werden können.

Google Ads und Google Trends dürfen keine zwingenden Abhängigkeiten für die Fertigstellung des Arbeitspakets darstellen.

## C. API-Kostenkontrolle

Eine zentrale SEO-Kostenkontrolle auf Basis vorhandener Orbit-Plattformmechanismen aufbauen.

Funktionen:

- Organisationsbudgets
- Projektbudgets
- Optionale Website-Budgets
- Monatliche Verbrauchslimits
- Kosten je Provider
- Kosten je Capability
- Geschätzte Abfragekosten
- Budgetreservierung vor externen Abfragen
- Abrechnung tatsächlicher Kosten, sofern verfügbar
- Kennzeichnung nicht abschließend bestätigter Kosten
- Verbrauchshistorie
- Rate-Limits
- Caching
- Deduplizierung identischer Anfragen
- Kostenbewusste Retry-Mechanismen
- Warnungen bei Budgetüberschreitungen

Nebenläufige Worker dürfen gemeinsam kein freigegebenes Budget überschreiten.

Neue kostenpflichtige Integrationen sind standardmäßig deaktiviert.

Unterstützung für kundeneigene Provider-Zugangsdaten vorsehen. Zentral bereitgestellte Orbit-Datenkontingente erst aktivieren, wenn die vertraglichen Voraussetzungen erfüllt sind.

## D. Zentrale Keyword-Verwaltung

Eine vollständig projekt- und websitebezogene Keyword-Verwaltung entwickeln.

Unterstützte Daten:

- Keyword
- Land und Sprache
- Zielmarkt
- Ziel-Website
- Zugeordnete Landingpages
- Primäres und sekundäres Keyword
- Themencluster
- Suchintention
- Geschäftliche Relevanz
- Priorität
- Zielposition
- Status
- Tags
- Suchvolumen
- Historische Suchvolumina
- CPC
- Anzeigenwettbewerb
- Organische Keyword-Schwierigkeit
- Search-Console-Kennzahlen
- Externe Ranking-Messungen
- Datenquelle
- Datenaktualität
- Datenqualität

Strategische Keyword-Stammdaten und historische Messdaten getrennt speichern.

Unterscheiden zwischen:

- Entdeckten Keywords
- Strategisch ausgewählten Keywords
- Aktiv überwachten Keywords

Aktiv überwachte Keywords bilden die Grundlage für das spätere Rank-Tracking.

Search-Console-Suchanfragen dürfen nicht unter Umgehung der vorhandenen Datenschutz- und Retention-Regeln dauerhaft gespeichert werden.

## E. Keyword Research

Keyword-Recherche anhand von:

- Einzelnen Keywords
- Mehreren Ausgangskeywords
- Websites
- Landingpages
- Wettbewerber-Websites, soweit der Provider dies unterstützt
- Vorhandenen Search-Console-Daten

Ergebnisse:

- Verwandte Keywords
- Keyword-Ideen
- Suchvolumen
- Historische Suchtrends
- CPC
- Anzeigenwettbewerb
- Organische Schwierigkeit
- Suchintention, sofern verfügbar
- Länder- und Sprachfilter

Ausgewählte Ergebnisse müssen direkt in die Keyword-Verwaltung übernommen werden können.

Google-Ads-Anzeigenwettbewerb und organische SEO-Schwierigkeit strikt voneinander trennen.

## F. Trends und Potenzialanalyse

Implementierung eines nachvollziehbaren Opportunity-Scores.

Berücksichtigen:

- Suchvolumen
- Suchtrend
- Bestehende Sichtbarkeit
- Organische Schwierigkeit
- Suchintention
- Geschäftliche Relevanz
- Priorität
- Datenqualität

Der Score muss erklärbar, versioniert und reproduzierbar sein.

Fehlende Daten dürfen nicht durch erfundene Werte ersetzt werden. Unvollständige Scores müssen entsprechend gekennzeichnet sein.

Zusätzlich:

- Saisonale Entwicklungen
- Wachsende Themen
- Rückläufige Themen
- Kurzfristige Optimierungschancen
- Keywords mit hohem Geschäftspotenzial

## G. Frontend und Navigation

Bestehende SEO-Navigation schrittweise in eine gruppierte Baumstruktur überführen.

Neue Ansichten:

- SEO-Dashboard
- Keyword Research
- Keyword-Verwaltung
- Trends und Potenziale
- Provider-Einstellungen
- Kosten und Verbrauch

Bestehende Ansichten und Routen kompatibel erhalten.

Keyword-Verwaltung nach den bestehenden Orbit-Bedienkonzepten gestalten:

- Themencluster-Baum, zunächst mit manuellen Gruppen
- Individuell konfigurierbare Spalten
- Gespeicherte Ansichten
- Filter und Sortierung
- CSV-Import und Export
- Massenbearbeitung
- Schnellansicht
- Detailansicht
- Favoriten
- Geeignete Orbit-Studio-Registrierungen

Vorhandene Plattformkomponenten verwenden.

## H. MCP und Agenten

Alle wesentlichen Funktionen für Keyword-Verwaltung, Recherche, Trends und Potenzialanalyse als geeignete MCP- und Agenten-Capabilities bereitstellen.

Lesende Datenbankabfragen, kostenpflichtige externe Abfragen und schreibende Aktionen klar unterscheiden.

Bestehende Berechtigungs-, Budget- und Freigabeprozesse anwenden.

## Abnahme SEO-AP01

Das Arbeitspaket gilt als abgeschlossen, wenn:

- Die Gesamtarchitektur dokumentiert ist.
- Das erweiterbare Datenmodell vorhanden ist.
- Bestehende SEO-Funktionen weiterhin funktionieren.
- Keyword-Verwaltung vollständig nutzbar ist.
- DataForSEO als erster externer Adapter implementiert und lokal getestet ist.
- Keyword-Recherche und Übernahme funktionieren.
- Historische Suchvolumina und Trends dargestellt werden.
- Opportunity-Scores nachvollziehbar sind.
- Kostenlimits technisch durchgesetzt werden.
- Frontend und MCP vollständig integriert sind.
- Mandantentrennung, Berechtigungen und Retention getestet sind.
- Die relevanten automatisierten Tests erfolgreich sind.

Fehlende Live-Provider-Abnahmen separat dokumentieren.

---

# SEO-AP02 – Research & Competitive Intelligence

## Voraussetzung

SEO-AP01 ist vollständig implementiert und technisch abgenommen.

## Ziel

Orbit soll die eigene Sichtbarkeit, relevante Wettbewerber und konkrete Optimierungsmöglichkeiten kontinuierlich analysieren können.

## A. Rank-Tracking

Kontinuierliche Überwachung ausgewählter Keywords.

Funktionen:

- Tägliche und wöchentliche Messungen
- Individuelle Tracking-Intervalle
- Länder
- Standorte
- Sprachen
- Desktop und Mobile
- Suchmaschinenkontext
- Definierte Ranking-Tiefe
- Tatsächlich rankende URL
- Ranking-Verlauf
- Ranking-Gewinne und Verluste
- Wettbewerber-Rankings
- SERP-Features
- Top-3-, Top-10-, Top-20- und Top-100-Auswertungen
- Benachrichtigungen bei relevanten Veränderungen

Search-Console-Durchschnittspositionen und externe SERP-Messungen getrennt speichern und auswerten.

Eine nicht innerhalb der abgefragten Ranking-Tiefe gefundene Website darf nicht als Position null dargestellt werden.

Messungen dürfen nur über geeignete autorisierte Datenprovider erfolgen.

## B. Wettbewerbsanalyse

Pro Website mehrere Wettbewerber verwalten.

Funktionen:

- Manuelle Wettbewerber-Verwaltung
- Automatische Identifikation möglicher organischer Wettbewerber
- Wettbewerber-Keywords
- Erfolgreiche Landingpages
- Keyword-Gaps
- Content-Gaps
- Vergleich eigener Rankings
- Sichtbarkeitsentwicklung
- Gemeinsame und exklusive Keywords
- Wettbewerber je Zielmarkt

Automatisch erkannte Wettbewerber zunächst als Vorschlag behandeln.

Historische Vergleiche müssen auf konsistenten Messbedingungen basieren.

## C. SERP Intelligence

Suchergebnisse für relevante Keywords analysieren.

Unterstützung für:

- Organische Ergebnisse
- Ergebnispositionen
- Domains und URLs
- Relevante SERP-Features
- Ergebnis- und Content-Typen
- Suchintention
- Wettbewerbsdichte
- Zeitliche Veränderungen der Suchergebnisse

Provider-spezifische Daten normalisieren, ohne wichtige Herkunftsinformationen zu verlieren.

## D. Keyword-Clustering und Mapping

Die Keyword-Verwaltung aus AP01 um ein vollständiges Cluster-System erweitern.

Funktionen:

- Manuelle Cluster
- KI-gestützte Clustering-Vorschläge
- Semantische Ähnlichkeit
- SERP-basierte Ähnlichkeit, sofern verfügbar
- Primäre und sekundäre Keywords
- Suchintention
- Cluster-Potenzial
- Zuordnung bestehender Landingpages
- Erkennung fehlender Landingpages
- Erkennung von Themenüberschneidungen
- Grafische Cluster-Darstellung
- Manuelle Korrekturmöglichkeiten

KI-Vorschläge müssen nachvollziehbar bleiben und dürfen bestehende manuelle Zuordnungen nicht ungefragt überschreiben.

## E. Content-Inventar und Landingpages

Ein zentrales, CMS-unabhängiges Inventar bekannter Website-URLs aufbauen.

Quellen:

- Sitemaps
- Bestehende Audit-Engine
- Search Console
- Orbit CMS
- Manuell hinzugefügte URLs
- Weitere geeignete Website-Integrationen

Berücksichtigen:

- Canonical-URLs
- Weiterleitungen
- HTTP-Status
- Sprache
- Hreflang
- Indexierungsstatus
- Seitentyp
- SEO-Titel
- Meta-Description
- Überschriften
- Zugeordnete Keywords
- Themencluster
- Ranking-Entwicklung
- Interne Verlinkung

Vorhandene Audit-Daten und CMS-Zuordnungen bevorzugt wiederverwenden.

Crawler-Sicherheit, SSRF-Schutz, Robots-Regeln und bestehende Crawl-Limits erhalten.

## F. On-Page-Optimierung

Bestehende technische Audit- und Empfehlungsfunktionen erweitern.

Insbesondere:

- Titel- und Meta-Description-Optimierung
- Überschriftenstruktur
- Content-Gaps
- Interne Links
- Schwache CTR
- Hohe Impressionen bei schwachen Rankings
- Veraltete Inhalte
- Fehlende Keyword-Abdeckung
- Potenzielle Keyword-Kannibalisierung
- Internationale SEO
- Hreflang-Probleme
- Technische Auffälligkeiten

Mehrere rankende URLs dürfen nicht automatisch als schädliche Kannibalisierung bewertet werden.

Die vorhandene Empfehlungslogik als Grundlage verwenden und um neue Datenquellen erweitern.

Empfehlungen müssen konkrete Evidenz, Priorität, Datenquelle und nachvollziehbare Begründungen enthalten.

## G. Frontend, MCP und Worker

Vollständig integrieren:

- Rank-Tracking
- Wettbewerber
- SERP-Analyse
- Keyword-Gaps
- Themencluster
- Landingpages
- Erweiterte Empfehlungen
- Technische SEO

Alle erforderlichen Worker, Scheduler, Datenhistorien, Benachrichtigungen und MCP-Capabilities umsetzen.

Vorhandene Kostenkontrolle aus AP01 für sämtliche externen Abfragen verwenden.

## Abnahme SEO-AP02

- Konfigurierbares Rank-Tracking funktioniert.
- Ranking-Messungen werden historisiert.
- Wettbewerber können analysiert und verglichen werden.
- Keyword- und Content-Gaps werden erkannt.
- Cluster und Landingpage-Zuordnungen funktionieren.
- Content-Inventar ist nutzbar.
- Bestehende Audit- und Empfehlungsfunktionen wurden erweitert.
- Frontend, Worker und MCP sind vollständig integriert.
- Kostenlimits, Datenqualität und Mandantentrennung sind getestet.
- Die relevanten automatisierten Tests sind erfolgreich.

---

# SEO-AP03 – Strategy & Automation

## Voraussetzung

SEO-AP01 und SEO-AP02 sind vollständig implementiert und technisch abgenommen.

## Ziel

Orbit soll aus SEO-Daten konkrete Strategien, Content-Empfehlungen und Optimierungsmaßnahmen ableiten und deren Erfolg kontinuierlich überprüfen können.

## A. SEO-Strategie und Ziele

Implementierung messbarer SEO-Ziele auf Ebene von:

- Projekt
- Website
- Zielmarkt
- Keyword
- Themencluster
- Landingpage

Mögliche Ziele:

- Organische Klicks
- Impressionen
- Sichtbarkeit
- Ranking-Positionen
- Top-10-Rankings
- Registrierungen
- Verkäufe
- Abonnements
- Andere definierte Conversion-Ziele

Unterstützung für Zielzeiträume, Ausgangswerte, Zielwerte, Fortschritt und Verantwortlichkeiten.

## B. Content Intelligence

Aus bestehenden SEO-Daten strukturierte Content-Chancen ableiten.

Funktionen:

- Themenrecherche
- Content-Gaps
- Strategische Blogthemen
- Neue Landingpage-Vorschläge
- Content-Refresh-Empfehlungen
- Suchintention
- Zielgruppen
- Primäre und sekundäre Keywords
- Relevante Nutzerfragen
- Interne Linkvorschläge
- Themenpriorisierung
- Redaktionsplanung

Versionierte Content-Briefings entwickeln.

Ein Briefing soll enthalten:

- Thema und Ziel
- Suchintention
- Zielgruppe
- Relevante Keywords
- Datenquellen
- Wettbewerber-Erkenntnisse
- Vorgeschlagene Artikelstruktur
- Überschriften
- SEO-Titel
- Meta-Description
- Interne Links
- Relevante Fragen
- Conversion-Ziel
- Erfolgskriterien

## C. CMS-Integration

Bestehendes Orbit CMS und den vorhandenen Blog-SEO-Agenten erweitern.

Keine zweite CMS- oder Blog-Agenten-Implementierung entwickeln.

Funktionen:

- Content-Briefing an CMS übergeben
- CMS-Entwürfe vorbereiten
- Bestehende Inhalte überarbeiten
- SEO-Metadaten aktualisieren
- Mehrsprachige Inhalte berücksichtigen
- Themencluster zuordnen
- Veröffentlichungsplanung
- Content-Duplikate erkennen
- Erfolg veröffentlichter Inhalte messen

Veröffentlichungen erfolgen ausschließlich über die vorhandenen Freigabeprozesse.

Das SEO-Modul muss auch ohne aktiviertes CMS vollständig für Analyse und Strategie nutzbar bleiben.

## D. SEO-Analytics und Conversions

Bestehende Google-Search-Console- und Matomo-Integrationen erweitern.

Unterstützte Auswertungen:

- Organischer Traffic
- Landingpage-Performance
- Registrierungen
- Download-Klicks
- Verkäufe
- Abonnements
- Conversion-Raten
- Content-Performance
- Geschäftlich definierte Ziele
- Kostenlose Online-Tools und andere Conversion-Einstiegspunkte

Wiederverwendbare Goal-Mappings entwickeln.

Unterschiedliche Zeitzonen, Aggregationszeiträume, Attributionsmodelle und Datenabdeckungen berücksichtigen.

Google-Klicks und Matomo-Besuche getrennt ausweisen.

Keine personenbezogene Zuordnung einzelner organischer Suchanfragen zu Kunden behaupten, sofern die Datenquellen dies nicht ermöglichen.

Eine spätere native Orbit-Analytics-Lösung muss über einen geeigneten Adapter integrierbar sein.

## E. Maßnahmenverwaltung und Erfolgskontrolle

Eine zentrale SEO-Maßnahmenhistorie bereitstellen.

Erfassen:

- Durchgeführte Optimierungen
- Content-Veröffentlichungen
- Content-Aktualisierungen
- Technische Verbesserungen
- Änderungen an Meta-Daten
- Interne Verlinkungen
- Zugehörige Keywords
- Betroffene Landingpages
- Verantwortliche
- Zeitpunkt
- Ausgangsmessung
- Erwartete Wirkung
- Nachfolgende Messungen

Bestehendes Projektmanagement und vorhandene SEO-Empfehlungen integrieren.

Workflows:

Empfehlung → Maßnahme → Aufgabe → Umsetzung → Messung → Bewertung

Vorher-Nachher-Vergleiche mit geeigneten Vergleichszeiträumen ermöglichen.

Beobachtete Veränderungen nicht automatisch als kausale Wirkung einer einzelnen Maßnahme interpretieren.

## F. Agenten und Automatisierungen

Die bestehende Configured-Agents-Plattform sowie den Marketing Agent und den Blog-SEO-Agenten erweitern.

Automatisierbare Workflows:

- Tägliche SEO-Zusammenfassungen
- Wöchentliche SEO-Berichte
- Monatliche Strategieanalysen
- Ranking-Verlust-Warnungen
- Neue Keyword-Chancen
- Wettbewerber-Veränderungen
- Technische SEO-Warnungen
- Content-Empfehlungen
- Überarbeitung bestehender Landingpages
- Erstellung von Content-Briefings
- Vorbereitung von CMS-Entwürfen
- Vorschläge für Projektmanagement-Aufgaben
- Erfolgskontrolle abgeschlossener Maßnahmen

Regelbasierte Analysen bevorzugen, wenn keine KI notwendig ist.

KI für Interpretation, Strategie und redaktionelle Vorschläge verwenden.

Automatisierungen müssen individuelle Intervalle, Budgets, Berechtigungen, Freigaben und Datenqualität berücksichtigen.

Doppelte Empfehlungen und wiederholte identische Aufgaben vermeiden.

Fehlgeschlagene Provider-Verbindungen über die bestehende Operations- und Benachrichtigungsinfrastruktur sichtbar machen.

## G. Dashboard und Berichte

SEO-Dashboard um folgende Widgets erweitern:

- Organische Performance
- Conversion-Entwicklung
- SEO-Ziele
- Größte Keyword-Chancen
- Ranking-Veränderungen
- Wettbewerber-Entwicklung
- Content-Pipeline
- Offene SEO-Maßnahmen
- Abgeschlossene Optimierungen
- Technische Probleme
- Datenaktualität
- Provider-Verbrauch

Widgets sollen für die modulare Dashboard-Architektur registriert werden und bei vorhandener Plattformunterstützung auch im globalen Dashboard verwendet werden können.

Keine eigene parallele Dashboard-Designer-Lösung entwickeln.

## H. MCP

Alle wesentlichen Strategie-, Content-, Analyse- und Maßnahmenfunktionen über MCP und Configured Agents bereitstellen.

Vorschläge und tatsächliche Ausführungen strikt unterscheiden.

Bestehende Freigabe- und Idempotenzmechanismen verwenden.

## Abnahme SEO-AP03

- SEO-Ziele sind konfigurierbar und messbar.
- Content-Briefings werden datenbasiert erstellt.
- CMS-Entwürfe können vorbereitet werden.
- Bestehende Agenten nutzen SEO-Daten.
- Conversion-Ziele können zugeordnet werden.
- Maßnahmen werden historisiert und ausgewertet.
- Berichte und Warnungen sind automatisierbar.
- Die vollständige Kette von Empfehlung bis Erfolgskontrolle funktioniert.
- Nicht aktivierte Zusatzmodule verursachen keine Funktionsfehler im SEO-Kern.
- Frontend, Worker, Agenten und MCP sind integriert.
- Die relevanten automatisierten Tests sind erfolgreich.

---

# SEO-AP04 – Advanced SEO & AI Visibility

## Voraussetzung

SEO-AP01 bis SEO-AP03 sind vollständig implementiert und technisch abgenommen.

## Ziel

Erweiterung der Plattform um Backlink Intelligence, Generative Engine Optimization und abschließende SaaS- und Produktionsreife.

## A. Backlink Intelligence

Geeignete externe Datenprovider prüfen und über die bestehende Provider-Architektur anbinden.

Funktionen:

- Backlinks erfassen
- Verweisende Domains
- Neue Backlinks
- Verlorene Backlinks
- Ziel-URLs
- Ankertexte
- Linkattribute
- Historische Entwicklung
- Wettbewerber-Backlinks
- Backlink-Gaps
- Potenzielle Kooperationspartner
- Linkbuilding-Chancen
- Priorisierte Empfehlungen

Provider-spezifische Qualitätskennzahlen nachvollziehbar ausweisen.

Keine nicht belegbaren universellen Qualitätswerte erzeugen.

Keine automatisierten Spam-, manipulativen Linkbuilding- oder unautorisierten Outreach-Strategien implementieren.

## B. AI Search Visibility und GEO

Geeignete offizielle Schnittstellen und lizenzierte Datenprovider für folgende Systeme recherchieren:

- ChatGPT Search
- Google AI Overviews
- Google AI Mode
- Perplexity
- Microsoft Copilot
- Weitere relevante KI-Suchsysteme

Nur Systeme mit geeigneter und nachweisbarer Datenbasis als messbar bereitstellen.

Funktionen:

- Relevante Nutzerfragen verwalten
- Prompt-Gruppen
- Themencluster-Zuordnung
- Marken- und Produktnennungen
- Quellenverweise
- Verlinkte Landingpages
- Wettbewerber-Nennungen
- Vergleich der Sichtbarkeit
- Historische Entwicklung
- Inhaltliche Empfehlungen

Messbedingungen dokumentieren:

- Plattform
- Modell oder Produktversion, sofern verfügbar
- Sprache
- Region
- Prompt
- Zeitpunkt
- Datenprovider
- Messmethode
- Anzahl der Stichproben
- Datenqualität

KI-Suchantworten sind variabel. Einzelne Abfragen dürfen nicht als vollständige Nutzerstatistik oder allgemeingültiges Ranking dargestellt werden.

Messungen über generische Modell-APIs und Messungen realer KI-Suchoberflächen müssen eindeutig unterschieden werden.

Nicht verfügbare Plattformen transparent als nicht unterstützt kennzeichnen.

## C. Erweiterte SEO-Strategien

Backlink- und GEO-Daten in die vorhandene SEO Intelligence integrieren.

Erweiterung von:

- Empfehlungen
- Content-Briefings
- Wettbewerbsanalysen
- Opportunity-Scores
- SEO-Zielen
- Agenten-Capabilities
- Automatisierungen
- Maßnahmenverwaltung
- Erfolgskontrolle

Bestehende Empfehlungs- und Strategiemechanismen verwenden.

## D. Lizenzierung und SaaS-Fähigkeit

Die vorhandene Orbit-Modul- und Entitlement-Architektur erweitern.

Vorgesehene Capability-Gruppen:

SEO Basic:

- Search Console
- Technische Audits
- Keyword-Verwaltung
- Basisempfehlungen
- Basisberichte

SEO Professional:

- Keyword Research
- Trends und Potenziale
- Rank-Tracking
- Wettbewerbsanalyse
- Themencluster
- Erweiterte Content Intelligence

SEO Advanced:

- Backlink Intelligence
- AI Search Visibility
- Erweiterte Analysen und Automatisierungen

Die konkreten Produktpreise sind nicht Bestandteil dieses Entwicklungsauftrags.

Lizenzierbare Limits berücksichtigen:

- Websites
- Verwaltete Keywords
- Überwachte Keywords
- Tracking-Intervalle
- Wettbewerber
- Provider-Verbrauch
- GEO-Messungen
- Datenaufbewahrung

Lizenzprüfungen müssen serverseitig für API, Worker, Agenten und MCP erfolgen.

Frontend-Sichtbarkeit allein ist keine ausreichende Zugriffskontrolle.

Bestehende Kompatibilitäts- und interne Lizenzmodi erhalten.

## E. Abschließende Navigation

Die SEO-Plattform konsistent strukturieren:

SEO
- Dashboard
- Favoriten
- Recherche
  - Keyword Research
  - Keyword-Verwaltung
  - Trends und Potenziale
  - Themencluster
- Sichtbarkeit
  - Suchperformance
  - Rank-Tracking
  - Wettbewerber
  - Backlinks
  - KI-Sichtbarkeit
- Content
  - Landingpages
  - Content-Strategie
  - Content-Briefings
- Technische SEO
  - Website-Audits
  - Indexierung
  - Sitemaps
- Maßnahmen
  - Empfehlungen
  - SEO-Ziele
  - Erfolgskontrolle
  - Berichte
- Einstellungen

Bestehende zentrale Orbit-Einstellungsstrukturen weiterhin berücksichtigen.

Keine Zugangsdaten außerhalb der zentralen Integrationsverwaltung speichern.

## F. Gesamtabnahme und Qualitätssicherung

Die gesamte SEO-Plattform abschließend prüfen.

Insbesondere:

- Datenbankkonsistenz
- Migrationen
- Mandantentrennung
- Organisationsgrenzen
- Projekt- und Website-Berechtigungen
- Lizenzierung
- Provider-Ausfälle
- Ungültige Zugangsdaten
- API-Quotas
- Kostenlimits
- Nebenläufigkeit
- Job-Retries
- Idempotenz
- Caching
- Datenaufbewahrung
- Datenlöschung
- Audit-Logs
- Freigabeprozesse
- MCP-Berechtigungen
- Agenten-Berechtigungen
- Frontend-Bedienbarkeit
- Responsive Darstellung
- Orbit-Studio-Kompatibilität
- Dashboard-Integration
- Performance bei größeren Datenbeständen
- Rückwärtskompatibilität

Automatisierte End-to-End-Tests für den vollständigen SEO-Prozess erstellen.

Mindestens zwei synthetische, voneinander unabhängige Organisationen sowie mehrere Projekte und Websites für die Mandantenprüfung verwenden.

## Abnahme SEO-AP04

- Backlink Intelligence ist vollständig integriert.
- GEO-Messungen sind für unterstützte Systeme verfügbar.
- Messmethoden und Einschränkungen sind nachvollziehbar.
- Alle vorgesehenen SEO-Capabilities sind lizenzierbar.
- Kostenkontrolle gilt für sämtliche externen Provider.
- Die Navigation ist konsistent.
- Der vollständige SEO-Optimierungskreislauf funktioniert.
- Die Gesamtdokumentation ist vollständig.
- Relevante Unit-, Integrations-, Security- und End-to-End-Tests sind erfolgreich.
- Produktions- und Live-Provider-Abnahmebedarf ist dokumentiert.

---

# 4. Übergreifende technische Anforderungen

Diese Anforderungen gelten verbindlich für alle vier Arbeitspakete.

## Architektur

- Modularer Monolith entsprechend der bestehenden Orbit-Architektur
- Klare fachliche Verantwortlichkeiten
- Keine unnötigen neuen Services
- Keine projektspezifischen Sonderimplementierungen
- Austauschbare Provider
- Versionierte Datenverträge
- Bestehende Plattformservices bevorzugen
- Additive und rückwärtskompatible Migrationen

## Sicherheit

- Vollständige Mandantentrennung
- Bestehende RLS- und Scope-Mechanismen berücksichtigen
- Serverseitige Berechtigungsprüfung
- Verschlüsselte Zugangsdaten
- Sichere externe HTTP-Aufrufe
- SSRF-Schutz
- Rate-Limits
- Audit-Logs
- Schutz vor Prompt Injection durch externe Inhalte
- Keine Zugangsdaten in Logs, Testdaten oder MCP-Ausgaben

## Datenqualität

- Datenquelle angeben
- Messzeitpunkt angeben
- Gültigen Messzeitraum angeben
- Datenaktualität sichtbar machen
- Abdeckung und Einschränkungen dokumentieren
- Fehlende Werte von gemessenen Nullwerten unterscheiden
- Keine erfundenen SEO-Kennzahlen
- KI-generierte Bewertungen von gemessenen Kennzahlen unterscheiden
- Provider-spezifische Kennzahlen nicht unzulässig zusammenführen

## UI und UX

- Bestehendes Orbit-Designsystem verwenden
- Einheitliche Navigation
- Konsistente Listen und Detailansichten
- Individuelle Tabellenspalten
- Gespeicherte Ansichten
- Schnellansichten
- Favoriten
- Orbit Studio
- Layoutprofile
- Modulare Dashboards
- Verständliche Lade-, Fehler- und Leerzustände
- Deutsche und englische Übersetzungen

Neue Plattformfunktionen nicht duplizieren, falls deren Umsetzung zum aktuellen Repository-Stand noch nicht vollständig abgeschlossen ist.

## MCP und Agenten

Jede neue wesentliche Fachfunktion innerhalb desselben Arbeitspakets auch für MCP und geeignete Orbit-Agenten bereitstellen.

Dabei:

- Bestehende Tools kompatibel erhalten
- Lesende und schreibende Aktionen trennen
- Kostenpflichtige Provider-Aktionen gesondert absichern
- Freigaben respektieren
- Idempotenz sicherstellen
- Ausgabegrößen begrenzen
- Pagination verwenden
- Datenherkunft dokumentieren
- Tool-Beschreibungen aktuell halten
- Keine nicht implementierten Fähigkeiten veröffentlichen

## Tests

Je Arbeitspaket relevante Tests erstellen und ausführen:

- Unit-Tests
- Integrationstests
- Datenbanktests
- RLS- und Mandantentests
- Provider-Contract-Tests
- Worker-Tests
- Budget- und Nebenläufigkeitstests
- MCP-Tests
- Agenten-Capability-Tests
- Frontend-Tests
- End-to-End-Tests
- Regressionstests

Bestehende Repository-Prüfungen verwenden.

Fehlschlagende Tests analysieren und beheben. Bereits vorbestehende Fehler anhand eines nachvollziehbaren Baseline-Vergleichs dokumentieren.

Keine Tests entfernen oder abschwächen, um eine erfolgreiche Abnahme vorzutäuschen.

---

# 5. Dokumentation und Fortschrittsverwaltung

Unter docs/seo/ eine zentrale, fortlaufend gepflegte Dokumentation erstellen beziehungsweise vorhandene SEO-Dokumentation sinnvoll erweitern.

Vorgesehene Struktur:

- MASTER_PLAN.md
- ARCHITECTURE.md
- DATA_MODEL.md
- PROVIDERS.md
- API.md
- MCP.md
- AUTOMATION.md
- LICENSING.md
- SECURITY.md
- DEPLOYMENT.md
- REQUIREMENTS.json
- STATUS.json
- ACCEPTANCE.json
- CHANGELOG.md
- evidence/SEO_AP01.md
- evidence/SEO_AP02.md
- evidence/SEO_AP03.md
- evidence/SEO_AP04.md

Bestehende Dokumentation nicht unnötig duplizieren.

Die maschinenlesbare Anforderungsmatrix enthält mindestens:

- Anforderungs-ID
- Zugehöriges Arbeitspaket
- Beschreibung
- Abhängigkeiten
- Datenbankstatus
- Backendstatus
- Frontendstatus
- Workerstatus
- MCP-Status
- Teststatus
- Implementierungsstatus
- Nachweise
- Bekannte Einschränkungen

Statuswerte:

- planned
- in_progress
- implemented
- verified
- blocked
- not_applicable

Codex pflegt diese Dateien während der Umsetzung selbstständig.

Sie dienen auch der Wiederaufnahme der Arbeit nach Kontextwechseln oder Unterbrechungen.

---

# 6. Abschluss eines Arbeitspakets

Jedes Arbeitspaket wird in einem eigenen Arbeitsbranch vollständig umgesetzt.

Am Ende sind erforderlich:

1. Vollständige Implementierung des Arbeitspakets.
2. Eigenständiges Code-Review.
3. Sicherheits- und Architekturprüfung.
4. Ausführung der relevanten Tests.
5. Behebung gefundener Fehler.
6. Aktualisierung der Dokumentation.
7. Aktualisierung der Anforderungsmatrix.
8. Dokumentation von Migrationen und Konfiguration.
9. Rollback-Hinweise.
10. Zusammenhängender Abnahmebericht.
11. Sauberer Git-Arbeitsstand mit nachvollziehbaren Commits.

Der Abnahmebericht enthält:

- Implementierte Funktionen
- Erweiterte bestehende Funktionen
- Neue Datenbankmodelle
- Migrationen
- Neue API-Endpunkte
- MCP-Tools
- Agenten-Capabilities
- Worker und Automatisierungen
- Frontend-Ansichten
- Tests und Testergebnisse
- Sicherheitsprüfungen
- Bekannte Einschränkungen
- Offene externe Abnahmen
- Commit-Referenz
- Voraussetzungen für das nächste Arbeitspaket

Ein Arbeitspaket darf nicht als vollständig verifiziert bezeichnet werden, wenn verpflichtende Abnahmekriterien noch nicht erfüllt sind.

Keine eigenmächtigen produktiven Migrationen, Deployments, kostenpflichtigen Live-Abfragen oder Aktivierungen neuer externer Provider.

Nach Abschluss des beauftragten Arbeitspakets anhalten und den Abnahmebericht vorlegen.

Das nächste Arbeitspaket wird erst nach Freigabe des vorherigen begonnen.

---

# 7. Startauftrag

Beginne mit SEO-AP01 – Fundament & Keyword Intelligence.

Analysiere zunächst den aktuellen Repository-Stand und berücksichtige sämtliche Änderungen, die seit Erstellung dieses Masterplans erfolgt sind.

Übernimm den Masterplan in die Repository-Dokumentation und erstelle eine interne maschinenlesbare Anforderungs- und Implementierungsübersicht für alle vier Arbeitspakete.

Setze anschließend SEO-AP01 vollständig und möglichst autonom um.

Verwende geeignete Subagenten für Architektur, Provider-Recherche, Backend, Frontend, MCP, Tests und Security-Review.

Organisiere interne Teilaufgaben selbstständig. Warte nicht nach jedem internen Meilenstein auf eine Bestätigung.

Arbeite bis zur vollständigen lokalen Implementierung und technischen Abnahme des gesamten Arbeitspakets.

SEO-AP02 bis SEO-AP04 zunächst ausschließlich in der Gesamtarchitektur und Abhängigkeitsplanung berücksichtigen.

Noch keine fachliche Implementierung der nachfolgenden Arbeitspakete beginnen.