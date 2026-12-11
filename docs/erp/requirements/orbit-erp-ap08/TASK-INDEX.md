# AP08 — Task-Index

Version 2.0: Jede Zeile ist ein eigener Durchlauf. Studio-Zuordnung: [STUDIO-INDEX.md](STUDIO-INDEX.md). Abhängigkeiten sind fachliche Gates.
Ein laufender Teil-AP wird zuerst beendet.

| ID | Ergebnis | Vorgänger | Bereich |
| --- | --- | --- | --- |
| [AP08.00](tasks/AP08.00-repo-delta.md) | Repo-Delta und Ausführungsgrundlage | — | Start |
| [AP08.01](tasks/AP08.01-auftragsliste.md) | Vollständige Auftragsliste | AP08.00 | Kern |
| [AP08.02](tasks/AP08.02-akte-schnellansicht.md) | Auftragsakte und Schnellansicht | AP08.01 | Kern |
| [AP08.03](tasks/AP08.03-arbeitsansichten.md) | Persönliche Arbeitsansichten und Studio-Profile | AP08.01, AP08.02 | Kern |
| [AP08.04](tasks/AP08.04-direktauftrag.md) | Auftragsentwurf ohne Pflichtangebot | AP08.02 | Kern |
| [AP08.05](tasks/AP08.05-belegeditor.md) | Gemeinsamer Positionseditor | AP08.04 | Kern |
| [AP08.06](tasks/AP08.06-kontextwechsel.md) | Mehrere Vorgänge und Anlage im Kontext | AP08.05 | Kern |
| [AP08.07](tasks/AP08.07-einheiten.md) | Exakte Verkaufs- und Basismengen | AP08.05 | Kern |
| [AP08.08](tasks/AP08.08-angebote.md) | Angebot bis angenommener Auftrag | AP08.05, AP08.07 | Kern |
| [AP08.09](tasks/AP08.09-auftragsfreigabe.md) | Freigabe und Auftragsbestätigung | AP08.04, AP08.07, AP08.08 | Kern |
| [AP08.10](tasks/AP08.10-auftragsaenderung.md) | Auftragsänderung und Teilstorno | AP08.09 | Kern |
| [AP08.11](tasks/AP08.11-reservierungen.md) | Reservierungen ändern und freigeben | AP08.09, AP08.10 | Kern |
| [AP08.12](tasks/AP08.12-teillieferung.md) | Teil- und Restlieferung im Assistenten | AP08.11 | Kern |
| [AP08.13](tasks/AP08.13-stapelaktionen.md) | Eine Lieferung als sichere Stapelaktion | AP08.12 | Kern |
| [AP08.14](tasks/AP08.14-sammellieferung.md) | Kompatible Aufträge gemeinsam liefern | AP08.12 | Kern |
| [AP08.15](tasks/AP08.15-rueckstaende.md) | Rückstände und Bestandszuteilung | AP08.11, AP08.12 | Kern |
| [AP08.16](tasks/AP08.16-beschaffung-direktversand.md) | Beschaffungs- und Direktversandübergabe | AP08.15 | Kern |
| [AP08.17](tasks/AP08.17-rechnungszuordnungen.md) | Historische Rechnungszuordnungen erweitern | AP08.12, AP08.14 | Kern |
| [AP08.18](tasks/AP08.18-teilrechnungsentwurf.md) | Teilrechnung als bearbeitbarer Entwurf | AP08.17 | Kern |
| [AP08.19](tasks/AP08.19-rechnung-ausstellen.md) | Rechnung festschreiben und übergeben | AP08.18 | Kern |
| [AP08.20](tasks/AP08.20-sammelrechnung.md) | Mehrere Lieferungen gemeinsam abrechnen | AP08.19 | Kern |
| [AP08.21](tasks/AP08.21-leistungen.md) | Dienstleistung ohne Lager und Lieferschein | AP08.07, AP08.19 | Kern |
| [AP08.21a](tasks/AP08.21a-direktverkauf.md) | Direktverkauf mit optionaler Bestandsführung | AP08.12, AP08.19, AP08.21 | Kern |
| [AP08.22](tasks/AP08.22-zahlungen.md) | Offene Posten und Teilzahlungen | AP08.19 | Kern |
| [AP08.23](tasks/AP08.23-anzahlungen.md) | Anzahlungsanforderung und Zahlungseingang | AP08.22 | Kern |
| [AP08.24](tasks/AP08.24-schlussrechnung.md) | Anzahlung in der Schlussrechnung verrechnen | AP08.23 | Kern |
| [AP08.25](tasks/AP08.25-rechnungskorrektur.md) | Korrektur auch bezahlter Rechnungen | AP08.19, AP08.22 | Kern |
| [AP08.26](tasks/AP08.26-teilretoure.md) | Positionen teilweise retournieren | AP08.12 | Kern |
| [AP08.27](tasks/AP08.27-retoureneingang.md) | Retoureneingang, Prüfung und Disposition | AP08.26 | Kern |
| [AP08.28](tasks/AP08.28-ersatzlieferung.md) | Ersatzlieferung aus geprüftem Fall | AP08.27, AP08.12 | Kern |
| [AP08.29](tasks/AP08.29-rueckerstattung.md) | Guthaben und Rückerstattung verfolgen | AP08.25 | Kern |
| [AP08.30](tasks/AP08.30-belegfluss.md) | Grafischer Belegfluss mit Positionsbezug | AP08.14, AP08.20, AP08.25, AP08.26 | Kern |
| [AP08.31](tasks/AP08.31-verkaufscockpit.md) | Handlungsorientiertes Verkaufscockpit | AP08.15, AP08.22 | Kern |
| [AP08.32](tasks/AP08.32-kundenakte.md) | Kundenbezogene Verkaufsübersicht | AP08.02, AP08.03, AP08.22 | Kern |
| [AP08.33](tasks/AP08.33-prozessprofile.md) | Versionierte Verkaufsprozessprofile | AP08.09, AP08.12, AP08.21, AP08.23, AP08.21a | Kern |
| [AP08.34](tasks/AP08.34-freigaberegel.md) | Eine konkrete kaufmännische Freigaberegel | AP08.33 | Kern |
| [AP08.35](tasks/AP08.35-folgeautomatik.md) | Eine automatische Folgeaktion | AP08.33, AP08.12 | Kern |
| [AP08.36](tasks/AP08.36-dokumentausgabe-versand.md) | Belegausgabe und dokumentierter Versand | AP08.09, AP08.19 | Kern |
| [AP08.37](tasks/AP08.37-e-rechnung.md) | Ein E-Rechnungsprofil vollständig exportieren | AP08.19, AP08.25 | Erweiterung |
| [AP08.38](tasks/AP08.38-commerce-import.md) | Idempotenter Orbit-Commerce-Auftragsimport | AP08.04, AP08.09 | Erweiterung |
| [AP08.39](tasks/AP08.39-commerce-reservierung.md) | Reservierungsübergabe und Wiederabgleich | AP08.38, AP08.11 | Erweiterung |
| [AP08.40](tasks/AP08.40-vertreter.md) | Vertreter- und Provisionsreferenz einfrieren | AP08.09, AP08.25 | Erweiterung |
| [AP08.41](tasks/AP08.41-mcp-lesen.md) | Begrenzte Sales-Lesefunktionen für MCP | AP08.01, AP08.02, AP08.30, AP08.31 | Kern |
| [AP08.42](tasks/AP08.42-mcp-vorschlaege.md) | Zwei Sales-Aktionen als MCP-Vorschläge | AP08.41, AP08.04, AP08.12 | Kern |
| [AP08.43](tasks/AP08.43-wiederkehrend.md) | Wiederkehrender Auftragsentwurf | AP08.04, AP08.33 | Erweiterung |
| [AP08.44](tasks/AP08.44-meilenstein.md) | Eine freigegebene Projektleistung abrechnen | AP08.21, AP08.24, AP08.33 | Erweiterung |
| [AP08.45](tasks/AP08.45-gesamtabnahme.md) | Zusammenhängende Kernabnahme | Alle Kern-APs 00–36 einschließlich 21a, 41–42 | Abnahme |

Paket-Scope-IDs sind Planidentitäten. Vorhandene Katalog-IDs in den Tasks
sind Bezüge, keine Behauptung vollständiger Abdeckung. Den aktualisierten
Katalog führt Codex in AP08.00 zusammen.
