# Orbit ERP – Umsetzungspaket Preismanagement & Kalkulation

## Ziel
Eine gemeinsame, revisionsfähige Preislogik für Artikelverwaltung, Einkauf, Vertrieb, Geschäftspartner und künftige E-Commerce-Anbindungen. Verkaufspreise können als Festpreis oder aus einer Referenzpreisliste mit Rabatt/Aufschlag berechnet werden. Kunden-, Preislisten- und Rabattgruppen bleiben getrennt. Einkaufspreise und Konditionen gehören zur jeweiligen Lieferanten-Artikel-Beziehung. Artikelpreise sind im Artikel und zentral zugänglich; Belege behalten ihre historischen Werte.

## Reihenfolge

| Paket | Umfang | Abhängigkeit / Abschluss |
|---|---|---|
| PR01 | VK-Preislisten, feste und abgeleitete Preise, Kundengruppen, Artikel- und Kundenrabattgruppen, Pflege | Bestehende Sales-/CRM-Verträge; Datenmodell, UI, Regression |
| PR02 | Lieferanten-EK, Preisstaffeln, Einkaufskonditionen, Kostenbasis | Bestehendes Purchasing und Inventory; PR01-Regeln zu Geld/Einheiten; vollständig nutzbare Quellen |
| PR03 | Zentrale Preisermittlung, Priorität, Kombination, Vererbung und Belegintegration | PR01/02; ein nachvollziehbarer Resolver, explizite Preisentscheidungen |
| PR04 | Artikelansicht Preise & Kalkulation, EK-Basis, Margen, Varianten und Handelssets | PR01–03; Artikel als vollwertiger Pflege-Einstieg |
| PR05 | Zentrale Preisverwaltung, Bulk-Bearbeitung, Preisfreigaben, CSV-Import/Export, Preisänderungsvorschläge | PR01–04; sichere, wiederholbare Arbeitsabläufe |
| PR06 | Orbit Studio, konfigurierbare Spalten, Schnellbearbeitung, Rechte, MCP, End-to-End-Abnahme | PR01–05; produktionsreife Übergabe für den Gesamtumfang |

Jedes Paket ist ein vollständig abgenommenes, eigenständig lieferbares Arbeitspaket. Standardmäßig ein Paket je Codex-Auftrag, keine Zwischenfreigabe bei normalen lokalen Schritten, kein ungefragter Start des nächsten. Funktionalität, UI, Tests und notwendige Rechte werden bereits im jeweils zuständigen Paket geliefert; PR06 vervollständigt die modulübergreifende Integration, nicht die nachträgliche Absicherung.

## Dokumente

- START_CODEX.md – zentraler Start- und Folgeauftrag
- 00_FACHVERTRAG.md – verbindliche fachliche Regeln, Beispiele und Abgrenzungen
- 01_REPO_ABGLEICH.md – vorläufiger Repository-Befund, verpflichtende Gap-Analyse
- 02_ABNAHME_UND_RELEASE.md – gemeinsame Definition of Done, Nachweise und Freigabegrenzen
- PR/PR01_Verkaufspreise_und_Gruppen.md
- PR/PR02_Einkaufspreise_und_Konditionen.md
- PR/PR03_Zentrale_Preisermittlung.md
- PR/PR04_Artikelpreise_und_Kalkulation.md
- PR/PR05_Zentrale_Preisverwaltung.md
- PR/PR06_Studio_Rechte_MCP_Abnahme.md
- 03_ABNAHMEMATRIX.md – gemeinsame mehrstufige Testfälle

Alle Dokumente sind Arbeitsaufträge, keine Belege einer erfolgten Implementierung. Die fachlichen Vertragsdetails (z. B. Prioritätsregeln, Rundung, CSV-Grenzen, idempotente Publikation) konkretisieren die abgestimmte Idee. Änderungsbedarf durch bestehende Verträge vor Implementierung nachvollziehbar benennen; fachliche Konflikte oder Rechteänderungen nicht stillschweigend entscheiden.
