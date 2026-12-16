# EDS Orbit – Native Analytics

## 1. Zielsetzung

Entwicklung eines eigenständigen, mandantenfähigen Analytics-Moduls innerhalb von EDS Orbit unter der Bezeichnung **Orbit Analytics**.

Das Modul soll die aktuell genutzten Matomo-Funktionen durch eine native Implementierung ersetzen und eine zentrale Analytics-Datenbasis für folgende Module bereitstellen:

- SEO
- Marketing
- Social Media
- Ads
- CMS
- CRM
- E-Commerce
- ERP
- KI-Agenten

Matomo bleibt während der Entwicklung und Migration parallel in Betrieb und soll langfristig als optionaler externer Analytics-Provider unterstützt werden.

## 2. Übergreifende Anforderungen

- Bestehende Orbit-Architektur und Repository-Skills beachten.
- Eigenständiges Modul mit separater Lizenzierbarkeit.
- Konsequente Mandantentrennung nach Organisation, Projekt und Website/App.
- Bestehendes Rollen- und Berechtigungssystem verwenden.
- Integration in Orbit Studio und den Dashboard Designer.
- Einheitliche REST-API und MCP-Schnittstelle.
- Keine direkte Übernahme von Matomo-Quellcode.
- Keine unnötigen Abhängigkeiten zwischen den Fachmodulen.
- Datenschutz und Datensicherheit von Beginn an berücksichtigen.
- Deutsche und englische Benutzeroberfläche.
- Bestehende Funktionen dürfen nicht beeinträchtigt werden.

Vor Beginn ist eine vollständige Repository-Analyse durchzuführen. Insbesondere sind die bestehenden Matomo-Anbindungen, Datenmodelle, Importprozesse, SEO-Auswertungen, MCP-Tools und Dashboard-Komponenten zu erfassen.

# AP01 – Analytics Core und Tracking-Infrastruktur

## Ziel

Aufbau der technischen Grundlage für die eigenständige Erfassung und Verarbeitung von Analytics-Daten.

## Umsetzung

### Modul und Datenbank

- Registrierung des Moduls `analytics`.
- Modulberechtigungen und Lizenzierung.
- Verwaltung mehrerer Websites und Apps pro Projekt.
- Eindeutige öffentliche Tracking-IDs.
- Separate PostgreSQL-Analytics-Datenbank.
- Datenmodelle für Events, Sessions, Besucherkennungen, Kampagnen, Ziele und aggregierte Statistiken.
- Partitionierung, Indizes und konfigurierbare Aufbewahrungsfristen.

### Tracking Collector

Eigenständiger Service, der unabhängig von der Orbit-Hauptanwendung betrieben und aktualisiert werden kann.

- Öffentliche Tracking-Endpunkte.
- Batch-Verarbeitung.
- Persistente Event-Pufferung und Wiederholungsmechanismen.
- Validierung und Deduplizierung.
- Rate Limiting.
- Bot- und Spam-Erkennung.
- Domain-Allowlist.
- Healthchecks und Monitoring.
- Schutz vor manipulierten oder übergroßen Requests.

Der Collector muss auch bei einem temporären Ausfall des Orbit-Core weiterhin Daten erfassen können, sofern seine eigene Infrastruktur verfügbar ist.

### Tracking SDK

Leichtgewichtiges JavaScript-SDK für externe Websites.

- Automatische Seitenaufrufe.
- Unterstützung von Single Page Applications.
- Benutzerdefinierte Events.
- Externe Link-Klicks.
- Referrer.
- UTM-Kampagnen.
- Geräte- und Browserinformationen.
- Consent-Steuerung.
- Cookieless-Modus.
- Ausschluss interner Zugriffe.

Zusätzlich eine dokumentierte Server-Tracking-API für Backend-Systeme und spätere native App-SDKs bereitstellen.

### Datenschutz

- IP-Anonymisierung vor dauerhafter Speicherung.
- Keine unnötige Speicherung personenbezogener Daten.
- Filterung sensibler URL-Parameter.
- Konfigurierbare Consent-Anforderungen.
- Keine verdeckte Fingerprinting-Identifikation.
- Automatische Datenlöschung entsprechend der Aufbewahrungsrichtlinien.

## Abnahme

Eine externe Testwebsite kann Events an Orbit senden. Die Events werden zuverlässig, dedupliziert und mandantengetrennt gespeichert. Der Collector funktioniert auch bei gestopptem Orbit-Core.

# AP02 – Analytics Engine und Benutzeroberfläche

## Ziel

Bereitstellung der grundlegenden Analytics-Funktionen, die aktuell über Matomo genutzt werden.

## Analytics Engine

Implementierung folgender Funktionen:

- Seitenaufrufe
- Sitzungen
- Eindeutige Besucher, soweit technisch zuverlässig messbar
- Besuchsdauer
- Absprungrate
- Einstiegsseiten
- Ausstiegsseiten
- Besucherquellen
- Suchmaschinen
- Referrer
- Länder und Regionen
- Geräte
- Browser und Betriebssysteme
- Kampagnen und UTM-Parameter
- Benutzerdefinierte Events
- Echtzeitstatistiken

Metrikdefinitionen verbindlich dokumentieren. Nicht zuverlässig messbare Werte dürfen nicht durch geschätzte oder irreführende Zahlen ersetzt werden.

### Aggregation

- Stunden- und Tagesaggregation.
- Flexible Zeitraumabfragen.
- Vorperioden- und Vorjahresvergleiche.
- Idempotente Neuberechnung.
- Verarbeitung verspätet eingetroffener Events.
- Anzeige von Datenstand und Datenvollständigkeit.
- Keine unzulässige Addition täglicher Unique-Visitor-Werte.

### Navigation

Analytics
- Dashboard
- Echtzeit
- Besucher
  - Übersicht
  - Länder und Regionen
  - Geräte und Browser
- Verhalten
  - Seitenaufrufe
  - Einstiegsseiten
  - Ausstiegsseiten
  - Events
- Akquisition
  - Suchmaschinen
  - Referrer
  - Social Media
  - Kampagnen
- Conversions
- Berichte
- Verwaltung
  - Websites und Apps
  - Tracking-Code
  - Datenschutz
  - Datenaufbewahrung
  - Datenimporte

### Dashboard

Integration in den bestehenden Orbit Dashboard Designer.

Analytics-Widgets:

- Besucher und Sitzungen
- Seitenaufrufe
- Besucherentwicklung
- Aktive Besucher
- Besuchsdauer
- Absprungrate
- Top-Seiten
- Besucherquellen
- Länder
- Geräte
- Conversions

Widgets sollen auch im globalen Orbit-Dashboard verwendet werden können.

Bestehende Orbit-Studio-Funktionen für Tabellen, Filter, Layoutprofile und individuelle Ansichten wiederverwenden, soweit unterstützt.

## Abnahme

Alle grundlegenden Analytics-Kennzahlen sind über die Oberfläche und die interne API abrufbar. Zeitraumvergleiche und Filter funktionieren korrekt. Aggregationen sind durch reproduzierbare Testdaten fachlich verifiziert.

# AP03 – Conversions und modulübergreifende Integration

## Ziel

Orbit Analytics wird zur zentralen Analytics-Datenquelle für die gesamte Plattform.

### Conversion Tracking

- Konfigurierbare Conversion-Ziele.
- URL-basierte Ziele.
- Event-basierte Ziele.
- Registrierungen.
- Downloads.
- App-Store-Klicks.
- Käufe und Abonnements.
- Conversion-Werte und Währungen.
- Conversion-Raten.
- Einfache mehrstufige Funnels.
- Kampagnenzuordnung.

Serverseitige Conversion-Ereignisse müssen authentifiziert und gegen doppelte Erfassung geschützt werden.

### Provider-Architektur

Einheitliche Analytics-Provider-Schnittstelle implementieren:

- Orbit Native Analytics
- Matomo
- Weitere Provider zukünftig erweiterbar

Fachmodule greifen ausschließlich über diese Schnittstelle auf Analytics-Daten zu.

### SEO-Integration

Bestehende SEO-Funktionen auf die neue Analytics-Provider-Schnittstelle umstellen.

- Organische Sitzungen.
- Landingpage-Performance.
- Organische Conversions.
- Conversion-Raten.
- Kombination mit Google Search Console und DataForSEO.

Search-Console-Klicks und Analytics-Sitzungen müssen weiterhin getrennte Kennzahlen bleiben.

### Marketing, Social und Ads

- Kampagnenbezogene Besucherstatistiken.
- Automatische UTM-Zuordnung.
- Performance veröffentlichter Inhalte.
- Kosten pro Conversion, sofern Kostendaten vorliegen.
- ROAS, sofern Umsatzdaten vorliegen.

### CMS

- Besucherzahlen pro Artikel.
- Besucherquellen.
- Conversion-Performance.
- Analytics-Widgets in der Artikelverwaltung.

### CRM, ERP und E-Commerce

Erweiterbare Schnittstellen für zukünftige Ereignisse vorbereiten:

- Lead erstellt.
- Kunde registriert.
- Bestellung erstellt.
- Zahlung abgeschlossen.
- Abonnement abgeschlossen.
- Warenkorbabbruch.

Keine vollständige Implementierung noch nicht vorhandener Fachprozesse erzwingen.

### MCP

Native Analytics-Tools bereitstellen, unter anderem:

- `analytics_sites_list`
- `analytics_overview`
- `analytics_realtime`
- `analytics_visitors`
- `analytics_pages`
- `analytics_landing_pages`
- `analytics_sources`
- `analytics_campaigns`
- `analytics_events`
- `analytics_goals`
- `analytics_conversions`
- `analytics_funnels`
- `analytics_data_quality`
- `analytics_sync_status`

Alle Tools müssen bestehende Berechtigungen, Mandantengrenzen und Freigabemechanismen berücksichtigen.

Lesende Auswertungen sollen ohne zusätzliche Freigabe möglich sein, sofern die entsprechende Berechtigung besteht.

## Abnahme

SEO, Marketing und CMS können native Analytics-Daten verwenden. Bestehende Matomo-basierte Auswertungen bleiben funktionsfähig. MCP liefert korrekte, nachvollziehbare Ergebnisse einschließlich Datenstand und Vollständigkeit.

# AP04 – Matomo-Migration und Produktionsfreigabe

## Ziel

Kontrollierter Übergang von Matomo zu Orbit Native Analytics ohne Verlust bestehender Statistiken.

### Matomo-Import

- Bestehende Matomo-Verbindungen wiederverwenden.
- Websites und Ziele zuordnen.
- Historische aggregierte Statistiken importieren.
- Seitenstatistiken übernehmen.
- Besucherquellen übernehmen.
- Kampagnen übernehmen.
- Conversion-Daten übernehmen.
- Wiederholbare und fortsetzbare Importprozesse.
- Importstatus und Fehlerprotokoll.

Historische Daten müssen mit ihrer ursprünglichen Datenquelle und Metrikdefinition gekennzeichnet bleiben. Keine künstliche Rekonstruktion historischer Einzelevents aus aggregierten Daten.

### Parallelbetrieb

Zunächst FamilyPlan als Pilotprojekt verwenden.

- Orbit Tracking zusätzlich zu Matomo integrieren.
- Bestehende Consent-Einstellungen berücksichtigen.
- Beide Systeme mindestens sieben vollständige Tage vergleichen.
- Abweichungen analysieren und dokumentieren.
- Unterschiedliche Messmethoden berücksichtigen.
- Umschaltung des Analytics-Providers pro Website ermöglichen.
- Rückwechsel zu Matomo ermöglichen.

Keine automatische Abschaltung von Matomo.

### Produktionsreife

- Sicherheitsprüfung.
- Mandantentrennung testen.
- Datenschutzprüfung.
- Lasttests.
- Backup und Restore.
- Ausfall- und Wiederanlauftests.
- Datenbankmigrationen prüfen.
- Monitoring und Alarmierung.
- Installations- und Betriebsdokumentation.
- Tracking-SDK-Dokumentation.
- REST- und MCP-Dokumentation.
- Aktualisierung der Orbit-Produktdokumentation.

## Abnahme

Orbit Native Analytics kann nach dokumentiertem Parallelvergleich und ausdrücklicher Freigabe als primärer Analytics-Provider für FamilyPlan aktiviert werden.

# 3. Vorgehensweise für Codex

1. Repository und vorhandene Skills analysieren.
2. Bestehende Matomo-Funktionen vollständig inventarisieren.
3. Architekturentscheidungen und Abhängigkeiten dokumentieren.
4. Die vier Arbeitspakete als einzelne Implementierungsdokumente im Repository hinterlegen.
5. Arbeitspakete in der vorgegebenen Reihenfolge abarbeiten.
6. Unabhängige Teilaufgaben möglichst mit Subagenten parallelisieren.
7. Nach jedem AP automatisierte Tests und fachliche Abnahme durchführen.
8. Bestehende Funktionen durch Regressionstests absichern.
9. Änderungen in nachvollziehbaren Commits dokumentieren.
10. Produktionsdeployment und Provider-Umschaltung separat freigeben lassen.

Bei Architekturproblemen oder fehlenden Abhängigkeiten nicht eigenmächtig bestehende Systeme entfernen oder inkompatibel verändern.

# 4. Nicht Bestandteil dieser Umsetzung

Folgende Funktionen werden bewusst auf spätere Erweiterungen verschoben:

- Heatmaps
- Session Recordings
- Vollständiger Tag Manager
- A/B-Testing
- Erweiterte Multi-Touch-Attribution
- Native iOS- und Android-SDKs
- Predictive Analytics
- ClickHouse-Integration

Die Architektur soll diese Erweiterungen ermöglichen, ohne sie bereits implementieren zu müssen.

# 5. Definition of Done

- Eigenständiges und separat lizenzierbares Analytics-Modul.
- Unabhängig betreibbarer Tracking Collector.
- Funktionsfähiges JavaScript-SDK und Server-Tracking-API.
- Vollständige grundlegende Analytics-Auswertungen.
- Integration in Dashboard Designer und Orbit Studio.
- Native SEO-, Marketing- und CMS-Anbindung.
- Erweiterbare Ads-, CRM-, ERP- und E-Commerce-Schnittstellen.
- Funktionsfähige MCP-Schnittstelle.
- Historischer Matomo-Import.
- Erfolgreicher Parallelbetrieb.
- Dokumentierte Sicherheits-, Datenschutz- und Lasttests.
- Keine Regression bestehender Orbit-Funktionen.