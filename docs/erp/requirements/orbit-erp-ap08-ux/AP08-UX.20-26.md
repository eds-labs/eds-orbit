# AP08-UX — Fortsetzung 20–26: Durchgängige Belegworkflows und Belegausgabe

**EDS Orbit ERP · Version 1.0 · 20.12.2026**
**Repository:** `eds-labs/eds-orbit` · Branch: `main`
**Status:** Arbeitsauftrag zur Umsetzung; dieses Dokument ändert weder Code noch Daten.
**Ziel:** Aus Angeboten, Aufträgen, Auftragsbestätigungen, Lieferscheinen und Rechnungen einen konsistenten, durchgängigen Verkaufsarbeitsplatz machen. Übliche Folgebelege und die Ausgabe unmittelbar am jeweiligen Vorgang erreichbar machen.

## 1. Zentraler Startauftrag für Codex

> Übernimm dieses Dokument als Fortsetzung des bestehenden Arbeitspakets AP08-UX. Prüfe den aktuellen Stand von main, AGENTS.md, die bestehenden AP-Statusdateien, Repo-Skills und laufende Änderungen. Lege die Spezifikation unter `docs/erp/requirements/orbit-erp-ap08-ux/AP08-UX.20-26.md` ab und ergänze die vorhandene STATUS.json nach ihrem aktuellen Schema um die Teil-APs .20–.26. Erledigte Aufgaben .01–.19 nicht wieder öffnen und frühere Evidence unverändert lassen. Beginne mit **AP08-UX.20**. Bearbeite genau einen Teil-AP je Auftrag vollständig, einschließlich notwendiger Backend-/Frontend-/Studio-Ergänzungen, Tests, echter lokaler Browserabnahme, Evidence, Status und lokalem Commit. Verwende die bereits vorhandenen Fachaktionen, Dokumentausgabe und Versanddienste; keine parallele Sales-, Lager-, PDF- oder Mailimplementierung. Keine produktiven Daten, E-Mails, Lagerbuchungen, automatische Main-Pushes oder Deployments. Danach stoppen. Falls ein fachlich notwendiger Zustandsübergang oder eine Modulvoraussetzung fehlt, dokumentiere den Blocker und implementiere keine Ersatzattrappe.

**Fortsetzungsauftrag:** „Arbeite den nächsten offenen Teil-AP aus AP08-UX.20–.26 vollständig ab. Beachte den aktuellen Repo-Stand, die Abhängigkeiten, STATUS.json und die bisherigen Nachweise. Danach stoppen.“

**Bereitstellungsziel:** Nach vollständiger lokaler Abnahme gesondertes Review und Deployment. Produktive UI-Abnahme zunächst lesend; Tests mit Buchungen und Versand ausschließlich in einem genehmigten isolierten Testmandanten und mit Test-Mailtransport.

## 2. Ausgangslage und tatsächlich geprüfte Befunde

### 2.1 Live-Browser (20.12.2026, Projekt EDS-Labs)

| Bereich | Beobachtung | Grenze |
|---|---|---|
| ERP-Navigation | Verkaufsbaum mit Cockpit, Angeboten, Aufträgen, Lieferscheinen, Rechnungen, Rückständen und Belegbearbeitung | Auftragsbestätigungen sind auftragsbezogen erreichbar, kein eigener Hauptmenüpunkt erforderlich |
| Aufträge | 1 offener freigegebener Testauftrag; Suche, Arbeitsgruppen, Status, Studio-Spalten, Schnellansicht und volle Akte vorhanden | Nur der vorhandene Zustand wurde geprüft; keine Buchung |
| Auftragsaktionen | „Leistung erfassen“, „Auftrag ändern“, „Teilstorno“; „Auftragsbestätigung ausstellen“ unter Weitere Aktionen → Ausgabe | Der vorhandene Auftrag enthält eine Leistung; daraus lässt sich nicht ableiten, dass die Warenlieferung allgemein fehlt |
| Schnellansicht Auftrag | Positionen, Belege, Übersicht, Historie, Leistungsnachweise, Belegfluss, Quellenliste, Verkaufsprozess | Belegregister zeigte keine ausgestellte Bestätigung |
| Angebote | 0 Angebote; Liste, Statusfilter, Suche, Studio-Spalten und Neuanlagemaske mit Kunden-/Konditions-/Positionserfassung vorhanden | Angebotsentwurf ausschließlich geöffnet und verlassen, nichts gespeichert; angenommene Angebote/Überführung nicht live prüfbar |
| Lieferscheine | 0 Lieferscheine; Belegtypenfilter, Liste und „Lieferbelege zur Abrechnung auswählen“ vorhanden, Auswahlmodus erreichbar | Einzel-/Teil-/Sammellieferung und Rechnungserstellung nicht live durchgeführt |
| Rechnungen | 0 Rechnungen; Liste, Herkunfts-/Statusfilter, Suche und Studio-Tabellen vorhanden | Festgeschriebene Rechnung sowie Ausgabe/Versand nicht live geprüft |
| PDF/Druck/E-Mail | Bei dem geprüften Auftrag keine direkte Druck- oder E-Mail-Schaltfläche sichtbar | Keine Aussage, dass PDF oder Mailversand im Backend fehlen; keine bereits ausgestellten Dokumente zur Live-Prüfung |

### 2.2 Quellcode-Abgleich (main, lesend)

- `docs/erp/requirements/orbit-erp-ap08-ux/STATUS.json`: .01–.19 alle DONE (lokale Delivery-Einträge). Das neue Paket ist eine Nacharbeit bzw. Regressionserkennung, kein noch einmal von Grund auf umzusetzendes AP08.
- `docs/erp/requirements/orbit-erp-ap08/STATUS.json`: 45 DONE, AP08.38 und AP08.39 BLOCKED wegen AP06. Diese Einträge bleiben unverändert, solange die tatsächlichen Vertragsvoraussetzungen fehlen.
- `offer-record.tsx` / `offer-header.ts`: statusabhängige Aktionen für Freigabe, Annahme, Ablehnung, Revision, Auftragserstellung und verknüpften Auftrag. Kommandos nicht im UI nachimplementieren.
- `order-record.tsx` / `order-header.ts`: Zustandsplan für Freigabe, Bestätigung, Reservierung, Zahlungssperren, Lieferung, Leistungsnachweise, Rechnung und Belegzugriff. Die nächste Aktion ist teilweise abhängig von vorgelagerten Zuständen und kann fehlen, wenn ein anderer fachlicher Pfad zutrifft.
- `delivery-assistant.tsx`, `delivery-record.tsx`, `invoice-record.tsx`: vorhandene Assistenten bzw. quellgebundene Rechnungsentwürfe; bestehende Finanz-/Abrechnungsaktion nutzen.
- `apps/web/src/modules/sales/document-output.tsx` enthält `useSalesDocumentOutput`, `SalesDocumentOutputActions` und Versandhistorie. Die Ausgabe verwendet PDF-Vorschau, manuelle Eingabe eines Empfängers, Review, Bestätigung, Idempotenz, Ergebnis und Abgleich bei unklarem Versand.
- `packages/schemas/src/sales-document-output.ts` definiert `offer`, `confirmation`, `delivery`, `invoice`. Der bestehende Send-Vertrag umfasst `idempotencyKey`, `recipient`, `sha256`, `confirmed`; Status `planned`, `sent`, `failed`, `unknown`, `test`. **Betreff und Nachrichtentext sind in diesem Request-Vertrag noch nicht editierbar.** Erweiterung muss den Vertrag, die Bestätigung und die Persistenz konsistent berücksichtigen.
- `apps/api/src/modules/sales/document-output.ts`: Belegausgabe aus gespeicherten Sales-Quellen; Bestätigung und ausgestellte Rechnung lesen die archivierten PDF-Bytes, inklusive SHA-256. Dieses Verhalten darf nicht durch Neurendering ersetzt werden.
- `DocumentHeader` und die Offer-/Order-/Delivery-/Invoice-Workspaces sowie Studio-Views sind vorhanden. Ausgabeaktionen werden in mehreren Record-Ansichten bereits in der Gruppe „Ausgabe“ gerendert. Sichtbarkeit und Bedienung angleichen.

**Verifikationsgrenzen:** Der Live-Datenbestand erlaubt keine vollständige Prüfung aller Statuspfade. Der Code-Abgleich war gezielt, keine vollständige technische Abnahme und kein Beleg für produktiv eingerichteten Mailtransport. Codex muss in .20 den exakten Start-HEAD, aktuellen Deployment-/Repo-Abgleich soweit möglich, vorhandene Mailadapter/Routen/Tests, PDF-Vorlagen und alle Voraussetzungen ermitteln. Bereits erfüllte Anforderungen mit Nachweis abhaken; keinen funktionierenden Code allein zur Erfüllung dieser Spezifikation umschreiben.

## 3. Abgrenzung und nicht verhandelbare Architekturregeln

### In Scope

- Gemeinsame Listen-/Filter-/Schnellansicht-/Vollaktenlogik der Verkaufsvorgänge; einheitlicher Belegkopf und Aktionen.
- Benutzergeführte Folgebelege: Angebot → Auftrag, Auftrag → Auftragsbestätigung, Auftrag → Lieferung/Lieferschein, Auftrag bzw. abzurechnender Liefer-/Leistungsbeleg → Rechnungsentwurf → ausgestellte Rechnung.
- Teilmengen, Restmengen, Dienstleistung, Direktverkauf, Anzahlungen, Sammelrechnung, Korrekturen und vorhandene Sonderprozesse berücksichtigen, nicht ersetzen.
- Belegfluss, bestehende PDF-Ausgabe, expliziter Download und Browserdruck; einheitliche E-Mail-Erstellung, Vorschau, Bestätigung, Versandstatus und Historie.
- Minimale Absender-/Vorlagenkonfiguration im vorhandenen System, soweit erforderlich; rollen-, lizenz- und projektbezogene Zugriffskontrolle auf allen Ebenen.
- Orbit Studio-Integration incl. Tabellen-, Detail- und Quick-Layouts, vorhandene Benutzerprofile und Standard-Fallback; DE/EN UI, Belegsprache und Mail-Sprache aus autoritativen Daten.

### Außerhalb des Scopes

| Thema | Grenze |
|---|---|
| AP03 Preise | Keine neue Preis-/Rabatt-/Steuerermittlung. Gespeicherte Konditionen und aktuell integrierte AP03-Schnittstellen nutzen. AP03 läuft bzw. kann parallel verändert werden. |
| AP04 Standardlager/Versand | Nur vorhandene autoritative Liefer-/Reservierungs-/Logistikfunktionen anbinden; keine neuen Lagerbewegungsmodelle, Pick/Pack-, Carrier-, Tracking- oder Versandbuchungen. Falls AP04-Standardlager-Funktion fehlt, sichtbarer Blocker mit Zuständigkeit. Lieferbuchung ≠ physischer Versand. |
| WMS, Packtisch-App, mobile Lager-App, Print Agent | Zurückgestellt. Keine WMS- oder hardwareabhängige Implementierung. Druck lokal über den Browser/PDF-Viewer. Ausgabe-Schnittstelle kann später durch Print Agent erweitert werden, aber kein neuer Dienst oder Dummy. |
| AP06 Commerce | In Planung; AP08.38/.39 nicht nebenbei bearbeiten. Bestehende externe Quellen/IDs unverändert und nur in erlaubtem Umfang darstellen; keine neuen Imports, externen Shop-Schreibaktionen oder Reservierungsautoritäten. |
| Finance / E-Rechnung | Vorhandene Rechnungs-, Korrektur-, Export-/XRechnung- und Finanzübergabe erhalten. PDF ist kein Ersatz für vorhandene E-Rechnungsfunktionen. Keine neue Steuerlogik, Buchhaltung oder rechtliche Zertifizierung. |
| Automatisierung | Kein automatisches Versenden, Buchen, Ausstellen oder Drucken allein durch Statuswechsel, Speichern, Öffnen oder MCP-Lesen. Keine automatische Massenmail. |
| Design | Kein vollständiger Beleg-/PDF-Designer und kein neues UI-Framework. Vorhandene Vorlagen und Orbit-Komponenten verbessern. Keine exakte Kopie fremder ERP-UIs. |

**Modularchitektur:** Sales ist fachlicher Eigentümer des Verkaufsbelegflusses; Finance, Inventory, Logistics und Kommunikation bleiben Eigentümer ihrer Daten und Funktionen entsprechend dem aktuellen Modulvertrag. Zugriff über bestehende Verträge, nicht direkt über fremde interne Tabellen. Kein Umgehen der import boundaries. Technische Verfügbarkeit, Lizenz, Aktivierung, Projektzuordnung und Benutzer-/Objektrechte getrennt prüfen. Standardansichten funktionieren ohne Studio-Designer-Lizenz.

**Mandantentrennung:** Alle Leser, Writer, PDF-/Mail-/Vorschau-/History-Endpunkte und Jobs müssen Org/Projekt/Objekt-Scope serverseitig prüfen, inklusive verknüpfter Dokumente, gespeicherter Profile, Vorlagen, Absender und Job-Retry. Keine IDOR, keine fremden PDFs, Kontakte oder Provider-Zugänge. Neue Daten nur bei belegtem Bedarf, additive Migration mit RLS, Zugriffs-/Migrationsmatrix, kompatiblem Upgrade und dokumentiertem Rückweg. Keine technischen Details oder Zugangsdaten in Fehlermeldungen.

**MCP:** Vorhandene lesende/proposal-basierte Sales-Funktionen und Schemas überprüfen und kompatibel halten. Keine neue Vollmacht durch die UI-Änderung. Falls neue oder geänderte Tool-Verträge nötig sind, bestehendes Katalog- und Approval-Muster nutzen; dieselben Modul-/Scope-/Idempotenzregeln. Externer Versand oder verbindliche Belegaktion nicht ohne genaue autorisierte, serverseitig geprüfte Bestätigung. Nicht vorhandene MCP-Funktionen nicht als umgesetzt melden.

## 4. Einheitliches Zielbild

Alle Verkaufslisten verwenden die bestehende ERP-Fachnavigation mit Favoriten und demselben Arbeitsmuster. Filter gehören in die Arbeitsfläche über der Tabelle; kein zweites parallel wachsendes Seitenmenü. Die auftragsbezogene Vollansicht und Schnellansicht dienen als Referenz für Bedienung, nicht für identische fachliche Felder.

```text
┌───────────────────┬──────────────────────────────────────────────────────────────┐
│ ERP / Verkauf     │ Angebote / Aufträge / Lieferscheine / Rechnungen              │
│ Cockpit           │ [Suchbegriff …] [Status] [weitere Filter ▾] [Ansichten ▾]     │
│ Angebote          │ [Neuer Beleg¹] [Aktionen ▾] [Spalten anpassen]                 │
│ Aufträge          │ ─────────── konfigurierbare Belegliste ────────────────────  │
│ Lieferscheine     │ Referenz | Kunde | Datum | Wert | Status | Folgebeleg …      │
│ Rechnungen        │ ─────────── größenverstellbare Schnellansicht ─────────────  │
│ Rückstände        │ Referenz · Kunde · Status    [Nächster Schritt] [Ausgabe ▾] │
│ …                 │ Positionen | Übersicht | Belegfluss | Ausgabe | Historie    │
└───────────────────┴──────────────────────────────────────────────────────────────┘
¹ Nur fachlich zulässige Neuanlage; Lieferschein/Rechnung aus Quelle, kein Dummy.
```

```text
Vollakte: [← Liste]  Belegart · fachliche Nummer · Kunde · Status
                                     [Nächste Aktion] [Folgebelege ▾] [Ausgabe ▾] [⋯]
            [Termin / Betrag / Status / ggf. Blocker]    [Arbeitstabs bei Bedarf]
┌─────────────────────────────────────────────────────────────────────────────────┐
│ Kunde / Anschriften / Belegdaten / Konditionen (kompakt)                        │
│ Positionen: Bezeichnung | Menge | Einh. | Preis* | Rabatt* | Steuer* | Summe*   │
│ …                                                                                │
│ * nur soweit fachlich passend; Lieferbeleg zeigt relevante Liefermengen          │
│ Summen und Belegstatus (einmal, autoritativ)                                      │
├─────────────────────────────────────────────────────────────────────────────────┤
│ Belegfluss: Angebot → Auftrag → Lieferung(en) → Rechnung(en)                    │
│            ↳ Auftragsbestätigung(en), Leistung, Korrektur, Zahlung (wenn echt)   │
│ Ausgabeverlauf: PDF / E-Mail (Status, Zeit, Empfänger, Belegrevision)             │
└─────────────────────────────────────────────────────────────────────────────────┘
```

### 4.1 Verbindliches Aktionskonzept

- Eine primäre, fachlich sinnvolle Aktion je Zustand; weitere häufige Aktionen direkt in zwei konsistenten, klar beschrifteten Gruppen **Folgebelege** und **Ausgabe**. Bei breitem Desktop dürfen häufige Aktionen direkt sichtbar sein; im Overflow gruppieren, niemals nur hinter einem unbeschrifteten Drei-Punkte-Menü.
- „Folgebelege“ nennt fachliche Ziele unabhängig vom Anbieter und zeigt zulässige, noch nicht zulässige sowie bereits entstandene Belege. Innerhalb eines berechtigten Kontextes: deaktivierte relevante Aktion mit verständlicher Ursache und möglichem nächsten Schritt. Nicht anwendbare Spezialfälle ausblenden; fehlende Berechtigungen ohne Offenlegung geschützter Daten erklären.
- Ausgabe immer an derselben Stelle für ausgabefähige Belege, auch Quick-Ansicht. Menü: **PDF anzeigen**, **PDF herunterladen**, **Drucken**, **Per E-Mail senden**, **Ausgabeverlauf**. Primäre PDF-Schaltfläche nicht gleichzeitig redundant im Menü wiederholen. Aufträge ohne aktuelle ausgestellte Auftragsbestätigung: deutlich „Auftragsbestätigung ausstellen“ oder „Auftragsbestätigung öffnen“. Keine implizite Ausstellung durch Druck/Mail. Ausgabefähige Revision klar benennen.
- Freigabe, Buchung, Rechnungsstellung und Versand sind verschiedene Aktionen mit unterschiedlichen Auswirkungen. Die Beschriftung „Lieferschein erstellen“ darf keine unklare zweite Buchung meinen; „Lieferung vorbereiten“ → Prüf-/Buchungsschritt → echter Lieferschein öffnen.
- Schnellansicht und Vollakte teilen dieselben fachlichen Aktionspläne und Readers; keine auseinanderlaufenden Bedingungen. Status-, Aktions- und Ausgabeinformationen nach erfolgreichem Übergang aktualisieren.
- Übersichten bleiben arbeitsfähig, wenn ein optionales Modul nicht verfügbar ist. Kein künstlicher Status „0“, „bezahlt“, „versendet“ oder „erledigt“ für unbekannte/nicht zugängliche Daten.
- Belegfluss ist eine Darstellung gespeicherter Beziehungen, keine starre lineare Fortschrittsanzeige. Mehrfachbezüge, Teil-/Sammelfälle, Revisionen, Korrekturen und unabhängige Zahlungsstatus korrekt darstellen.

### 4.2 Matrix: Häufige Aktionen und fachliche Voraussetzungen

Die Begriffe beschreiben das gewünschte UX-Verhalten. Exakte Domain-Status, Berechtigungen und Vertragsfelder aus dem aktuellen Code übernehmen. Keine zusätzlichen Status erfinden.

| Situation | Hauptaktion / Folgeaktionen | Ausgabe |
|---|---|---|
| Angebotsentwurf | Bearbeiten, speichern, zulässig freigeben; Annahme/Überführung erst nach fachlich zulässigem Zustand | Nur explizit unterstützte, eindeutig als Entwurf gekennzeichnete Vorschau; kein offizieller Versand ungeprüfter Entwürfe |
| Freigegebenes Angebot | Annahme erfassen, ablehnen, zulässige Revision; danach Auftrag erstellen | Angebot-PDF/Druck/E-Mail der gewählten freigegebenen Fassung |
| Angenommenes Angebot | Auftrag erstellen, sofern noch kein solcher Folgebeleg vorhanden; sonst Auftrag öffnen | Freigegebene Angebotsfassung |
| Auftragsentwurf | Bearbeiten, speichern, prüfen/freigeben; auf fehlende Freigabe/Rabattfreigabe hinweisen | Kein automatisches Ausstellen; offizielle Bestätigung erst nach fachlicher Freigabe/Bestätigungsaktion |
| Freigegebener Warenauftrag | Bestätigung ausstellen/öffnen, Lieferung vorbereiten; ggf. reservieren oder Zahlungssperre klären | Auftragsbestätigung der gewünschten Revision |
| Teilgelieferter Auftrag | Restlieferung vorbereiten; bereits gebuchte Lieferscheine öffnen, zulässige Restabrechnung | Konkrete Bestätigung/Lieferbeleg auswählen |
| Freigegebener Dienstleistungsauftrag | Leistung erfassen bzw. Nachweis öffnen; zulässigen Leistungs-Rechnungsentwurf erstellen | Bestätigung oder entsprechender ausgabefähiger Nachweis |
| Abrechenbarer Liefer-/Leistungsbeleg | Rechnungsentwurf erstellen; bereits fakturierte Mengen erkennbar, offene Restmenge/Texte beachten | PDF/Druck/E-Mail des bereits gebuchten Belegs |
| Vollständig abgerechneter Beleg | Zugehörige Rechnung(en) öffnen; keine doppelte Rechnung | Bestehendes Dokument verwenden |
| Rechnungsentwurf | Entwurf prüfen/bearbeiten und verbindlich ausstellen; ggf. bestehende Sperren | Vorschau nur explizit als Entwurf; kein offizieller Rechnungsversand |
| Ausgestellte Rechnung | Rechnung öffnen, ggf. Finanzübergabe, vorhandene zulässige Korrektur-/Zahlungsaktion | Archivierte PDF, vorhandene E-Rechnungs-Ausgabe weiterhin separat zugänglich |
| Gesperrter, stornierter, veralteter, ersetzter Beleg | Historie/Folgebelege ansehen; nur erlaubte Korrektur/Revision; Blocker erklären | Bestehende historische Ausgabe entsprechend Berechtigung und Revisionsstatus; kein stilles Umschreiben |
| Direktverkauf/Sonderfall | Vorhandenen Fachpfad verwenden, keine erzwungene zusätzliche Auftragsbestätigung oder Lagerbuchung | Nur tatsächlich erzeugte Dokumente ausgeben |

## 5. Teil-APs und Reihenfolge

| ID | Ergebnis | Voraussetzung |
|---|---|---|
| AP08-UX.20 | Ist-Abgleich, reproduzierbarer Referenzdatensatz, verbindlicher Aktions-/Ausgabevertrag | .19 DONE |
| AP08-UX.21 | Einheitliche Verkaufsarbeitsplätze und Aktionsleiste inkl. Auftragsbestätigungen | .20 |
| AP08-UX.22 | Angebot → Auftrag → Auftragsbestätigung; sichtbare Folgebelege | .21 |
| AP08-UX.23 | Auftrag → Lieferung/Leistung → Rechnung, Teil-/Rest-/Sammelprozesse | .22 |
| AP08-UX.24 | Gemeinsame Belegausgabe: PDF-Vorschau, Download, Browserdruck | .21–.23 |
| AP08-UX.25 | Gemeinsamer E-Mail-Composer, Bestätigung, Versandstatus und Historie | .24 |
| AP08-UX.26 | Praxisnahe Gesamtabnahme, Studio-/Mandanten-/Sicherheitsregression, Release-Nachweise | .20–.25 |

Jede Teilaufgabe muss einzeln prüfbar und abgeschlossen sein. Bestehende Funktionen, die bereits das Ziel erfüllen, werden mit Evidenz übernommen. Kein Teil-AP soll künstlich Änderungen erzeugen. Bei echten externen Abhängigkeiten BLOCKED mit konkreten fehlenden Verträgen oder Tests; unabhängige vorbereitende Arbeiten nach Rücksprache abgrenzen.

---

## AP08-UX.20 — Ist-Abgleich und Verträge

**Ziel:** Verhindern, dass AP08, AP04 und AP03 parallel dieselbe Fachlogik implementieren.

### Auftrag

1. HEAD, Worktree, AP08-/UX-Status und AP03/AP04/AP06-Überschneidungen dokumentieren. Repo-Skills, bestehende Architektur-, Lizenz-/RLS- und UI-/Studio-Verträge lesen. Abweichungen zur obigen Momentaufnahme kennzeichnen.
2. Anforderungsliste aus diesem Dokument in eine Soll-Ist-Matrix zerlegen: ID, Belegart/Zustand, UI-Einstieg, fachliche API/Writer, Daten/Quelle, Lizenz/Rechte, Studio, Test, tatsächlicher Befund und Maßnahmenzuordnung .21–.26. Bewertung: ERFÜLLT / TEILWEISE / FEHLT / BLOCKIERT / NICHT VERIFIZIERT. Jeden Befund mit Pfad/Zeile bzw. ausgeführtem Test belegen.
3. Ausgabe-Endpunkte, Routenregistrierung, Archive, renderer, Versand-Adapter, Outbox/Worker, History/Audit, Statusabgleich, Deduplikation, Mailkonfiguration, Template-Mechanismus und ggf. MCP ermitteln. Bestätigungs-, Angebots-, Liefer- und Rechnungsrevisionen samt Ausgabefähigkeit analysieren. Klären, ob Ausgabe bei Modul-/Provider-Off tatsächlich blockiert wird.
4. Gemeinsamen Contract-Entwurf erstellen: Aktions-ID, Label, Zweckgruppe, relevant, verfüg-/ausführbar, Grundcode, Beleg-/Revisionsbezug, notwendiger Preview-/Confirm-Schritt, autoritative Statusquelle. Bestehende Header-Pläne erweitern, nicht eine neue unabhängige State Machine aufbauen.
5. Synthetische, isolierte Fixtures bzw. dokumentierte reproduzierbare Seed-Schritte schaffen: Kunde, Artikel, Standardlager mit Bestand/Fehlbestand, Dienstleistungen, Angebotszustände, gebuchte Lieferbelege, Rechnungsentwurf und ausgestellte Rechnung, mehrere Revisionen, Rechte-/Lizenzvarianten, zwei Projekte. Bestehende Testdaten-Helpers bevorzugen. Kein echter Versand oder externer Provider-Test ohne Freigabe.
6. Baseline im realen lokalen Browser aufnehmen: vier Verkaufslisten, Quick-/Vollansichten, Bestätigung, Belegfluss und vorhandene Ausgabe. Dokumentieren, welche Einträge erst in anderen Zuständen sichtbar werden. Bestehende .01–.19-Pfade unverändert lassen.

### Abnahme
- Matrix enthält alle Belegarten und Ausgabekanäle, Zustands-/Sonderfälle und nachvollziehbare Belege für jeden verifizierten Befund.
- Testdatensatz reproduzierbar, getrennt von Produktion, keine echten Adressen/Empfänger oder externe Providerzugriffe.
- Eindeutige Eigentümer und vorhandene API-Aktionen nachgewiesen; keine konkurrierende Datenhaltung vorgesehen.
- Priorisierung/Abhängigkeiten dokumentiert, alle nicht verifizierten Bereiche explizit ausgewiesen.

**Repo-Anker:** `docs/erp/requirements/orbit-erp-ap08/`, `docs/erp/requirements/orbit-erp-ap08-ux/`, `docs/DESIGN_SYSTEM.md`, `docs/ORBIT_STUDIO.md`, `apps/{web,api}/src/modules/sales/`, Schemas unter `packages/schemas/src/sales-*`, Studio-Registry, Mail-/Kommunikations-Verträge, vorhandene API-/Worker-/E2E-Tests. Tatsächliche Namen in .20 ermitteln.

---

## AP08-UX.21 — Einheitliche Verkaufsoberfläche

**Ziel:** Wer einen Auftrag bedienen kann, kann auch Angebot, Lieferschein und Rechnung bedienen.

### Auftrag

- Gemeinsame ERP-Listenstruktur beibehalten: Toolbar oberhalb der Tabelle, Suche, Filter, gespeicherte Ansichten, Sortierung, Pagination, Studio-Spalten, Auswahl und bei sinnvollen Fällen Mehrfachauswahl. Statusfilter aus vorhandenen autoritativen Daten berechnen; unbekannt nicht als 0 darstellen. Angebots-/Liefer-/Rechnungsfilter analog zu .17 in Arbeitsfläche statt unter ERP-Navigation.
- Quick-Pane für alle vier Listen: Größenänderung, Einklappen, Maximieren, Auswahl/Fokus, Öffnen per Referenz, Rückkehr zur Liste mit Status-, Filter-, Sortier-, Paging- und Scrollzustand. Relevante Felder in Listenstandard: Belegnummer, Kunde, Belegdatum, Status, Bezug; zusätzliche Beträge/Währung, Gültigkeit, Abrechnung oder Lieferung je nach Belegtyp. Keine überflüssigen Spalten bei Lieferscheinen.
- `DocumentHeader` konsistent nutzen/erweitern. Belegnummer/kurze Entwurfsreferenz, Kunde, Status und Betrag wo passend; Folgebeleg-/Ausgabegruppe als beschriftete native Aktionen. Primäraktion aus autoritativem Plan; keine visuellen Attrappen. Entwurf, freigegebener Beleg und archivierter Beleg klar unterscheidbar. Lade-/Fehler-/Leerzustände und fehlende Rechte konsistent.
- Quick-/Vollakten fachlich gleiche Grundbereiche: Positionen, Übersicht, Belegfluss, Historie/Ausgabe; zusätzlich relevante fachliche Tabs/Sektionen. Keine leeren Dummy-Tabs und kein Verlust bisher notwendiger Spezialflächen. Bestätigung als auftragsbezogener Beleg mit eigener Revision/PDF und direkter Navigation; vorhandene Bestätigungshistorie erweitern statt duplicate CRUD.
- Angebot und Auftrag denselben vorhandenen Editor nutzen; dokumentgebundene Liefer-/Rechnungspositionen nicht in gewöhnliche freie Editoren umwandeln. Kompakte Kunde-/Adress-/Konditionsfläche, Positionsgrid sichtbar, Summen nur wenn sinnvoll, .18/.19-Stand erhalten.
- Standard- vs. personalisierte Studio-Layouts: stabile View-, Table-, Component-, Field-, Filter- und Sort-IDs erhalten; Ergänzungen Registry, Preview, Runtime, Coverage, rollen-/projektbezogene Profile und bestehende veröffentlichte Layouts nachführen. Fachlich notwendige Aktionen außerhalb frei wegkonfigurierbarer Flächen. Keine ungefragte Rücksetzung.
- Responsive Umsetzung: bei 1366×768 und 1440×900 kompakt und nutzbar; bei schmalen Viewports native kompakte Action-Menüs und Tablescroll nur innerhalb Tabelle. Tastatur und Screenreader-Beschriftung, sichtbarer Fokus, Busy-/Disabled-Gründe, keine horizontale Seitenüberbreite.

### Abnahme
- Alle vier Listen mit >100 synthetischen Datensätzen bzw. repräsentativ großen Fixtures; kombinierte Suche/Filter/Sort/Pagination, leere Treffer, Berechtigungswechsel; Counts vor Pagination.
- Quick und Full: gleicher Datensatz, gleiche fachliche Haupt-/Folge-/Ausgabeaktionen; neue und bestehende Entwürfe, bisherige Referenzen, Dirty-Guard; Arbeitszustand bei Belegwechsel erhalten.
- Standard, bestehendes Custom-Layout, Publish/Restore/Fallback und Benutzerprofil je betroffener View; Designer-off Standard nutzbar. Keine verschlechterte .17–.19 UX.
- Vergleichende Screenshots bei Referenz-Viewports, Hell/Dunkel und 390 px; sinnvolle Positionierung und Beschriftung der Aktionsgruppen. Jede fachlich relevante Aktion gemäß Matrix erreichbar, nicht ohne Grund versteckt.

**Repo-Anker:** `apps/web/src/modules/sales/{offer,order,delivery,invoice}-workspace.tsx`, `{offer,order,delivery,invoice}-record.tsx`, `document-header.tsx`, `work-tabs.tsx`, `order-confirmation-history.tsx`, vorhandene ERP-/MasterDetail-/Studio-Runtime.

---

## AP08-UX.22 — Angebot → Auftrag → Auftragsbestätigung

**Ziel:** Der Vertrieb kann vom Angebot kontrolliert bis zum freigegebenen Auftrag und dessen Bestätigung arbeiten, ohne eine zweite Anlage mit erneuter Dateneingabe.

### Auftrag

1. Vorhandene Angebotszustände und Aktionen direkt im Belegkopf bzw. Folgebelegmenü abbilden. Bei freigegebenem Angebot Annahme erfassen; angenommene erlaubte Version → Auftrag erstellen. Falls fachlicher Vertrag die Annahme voraussetzt, nicht durch einen Komfortbutton überspringen; bei einem kombinierten UX-Assistenten beide Schritte explizit bestätigen und mit getrennten Receipts ausführen. Ablehnung, Ablauf und Revision weiterhin erreichbar.
2. Vor Überführung Quelle, Revision, Kunde, Positionen, Preis-/Steuer-/Rabatt-/Währungssnapshot, Belegsprache, Adressen und Konditionen anzeigen. Was der bestehende Fachvertrag übernimmt, unverändert übernehmen; keine neue Preisermittlung oder stiller Tausch von Varianten/Einheiten/Sets. Bei abgelaufenem/ersetztem Angebot fachliche Korrektur sichtbar anbieten, keine Überführung entgegen Statusregeln.
3. Bestehenden Convert-Writer und dessen Idempotenz/Unique-Beziehung verwenden. Erwartete Version prüfen; parallele Benutzer/Doppelklick/Timeout dürfen nicht ungeprüft einen zweiten Auftrag erzeugen. Ist Folgebeleg vorhanden, Link und Referenz statt erneuter Erstellung. Die Antwort muss eindeutig sagen, ob Entwurf oder freigegebener Auftrag entstanden ist.
4. Direkt nach erfolgreicher Überführung zum Auftrag oder optional zurück zur aktualisierten Liste, ohne verlorene Work-Tabs oder Filter. Echte Belegverknüpfung in beiden Richtungen (Angebot ↔ Auftrag).
5. Auftrag: „Auftragsbestätigung ausstellen“ dauerhaft unter den klar bezeichneten, zulässigen Aktionen erreichbar, nicht nur in „Weitere Aktionen“. Freigabevorschau, Aussteller, Rabattsperren, Steuer-/Prozessprofile, fachliche Pflichtbestätigung beibehalten. Vorhandene Bestätigung pro Revision öffnen, nicht erneut ausstellen. Bei geänderter Version neuen erlaubten Bestätigungsprozess nutzen; frühere archivierte Bytes/Belegreferenzen erhalten.
6. Bestätigung nach Ausstellung unmittelbar öffnen oder zum Belegregister springen. Eine eindeutige aktuelle Bestätigung anzeigen, bei mehreren historischen Revisionen ausdrückliche Auswahl. Ausgabe bleibt separater Schritt (siehe .24/.25); keine automatische Mail.

### Abnahme
- Angebot erstellen/speichern/freigeben, Annahme erfassen, einmal überführen, Auftrag prüfen/freigeben und Bestätigung ausstellen. Exakte Persistenz und Referenzen prüfen; Kunde, Zeilen, Texte, Einheiten, Snapshot-Beträge, Belegsprache und Konditionen gemäß bestehendem Vertrag unverändert.
- Abgelehntes, ersetztes, abgelaufenes und noch nicht angenommenes Angebot: keine unzulässige Folgeaktion. Blocker verständlich. Doppelklick, parallele Anlage, veraltete Revision und Netzwerkfehler: maximal ein Ergebnis pro erlaubter Überführung.
- Bestätigung einer bestehenden Revision und Folgerevision: eindeutige Nummern/Referenzen, bereits ausgestelltes Dokument öffnen, PDF-Hash historischer Fassung unverändert. Kein ungeplanter Versand, keine zusätzliche Lager-/Finanzbuchung.
- Rollen-/Lizenz-/Mandantentest, Quick/Full/Studio, Browser-Navigation zurück zum Angebot bzw. zur Liste.

**Repo-Anker:** `offer-record.tsx`, `offer-header.ts`, `offer-draft.ts`, `order-record.tsx`, `order-header.ts`, `order-confirmation-actions.tsx`, `order-confirmation-history.tsx`; vorhandene Offer-Conversion-, Release- und Confirmation-API/Tests.

---

## AP08-UX.23 — Auftrag → Lieferschein / Leistung → Rechnung

**Ziel:** Folgelieferung und Fakturierung sind direkt aus dem Ausgangsbeleg erreichbar, auch in Teilfällen. Die fachlichen Buchungsgrenzen bleiben intakt.

### Auftrag

- Kein neuer Lagerbestandspfad. In Warenaufträgen „Lieferung vorbereiten“ anbinden: vorhandener Lieferassistent, verfügbare und offene Mengen mit richtigen Einheiten, Lager/Reservierungsstatus aus zuständigem Reader, ggf. erlaubte Teilmengen. Bei Fehlbestand, offener Freigabe, Zahlungs-/Reservierungs-/Prozesssperre verständlichen Grund und vorhandene Klärungsaktion anzeigen. Keine Auslieferung für bloße Leistung oder ohne zulässige Quelle.
- Preview mit Quelle/Revision, ausgewählten Positionen, Mengen und Bestandswirkung. Verbindliche Lieferung nur nach bestehender serverseitiger Preview-/Confirm- und Buchungsaktion; kein Bestandsabgang beim PDF-Druck, Vorschau, Öffnen oder Rechnungsentwurf. Nach Erfolg echte Lieferscheinnummer, Link, offene/erfüllte Mengen; ein Retry darf nicht doppelt buchen.
- Für Teil-/Restlieferungen echte mehrere Lieferbelege und Restmengen darstellen. Vollbelieferung: vorhandenen Lieferschein öffnen bzw. Belege anzeigen. Physischer Versandstatus aus Logistics nur soweit autorisiert vorhanden; andernfalls fehlend/nicht verfügbar, niemals aus Lieferung ableiten.
- Für Leistungen den bestehenden Leistungsnachweisprozess verwenden, nicht künstlich Lagerlieferung buchen. Direktverkauf, Vorkasse, Anzahlungen, Ersatzlieferungen/Retouren, Lieferanten-/Direktversand und vorhandene Sonderpfade nach aktuellem Prozessprofil respektieren.
- „Rechnung erstellen“ im Auftrag als klarer fachlicher Einstieg in die bestehende Abrechnungsfunktion: bei geeignetem Liefer-/Leistungsbeleg vorhandenen Rechnungsentwurfs-Kontext direkt nutzen; bei mehreren Quellen passende Auswahl, offene Abrechnungsmengen und beabsichtigte Bündelung anzeigen. Nur wenn vorhandenes Prozessprofil eine direkte Rechnung erlaubt, den vorhandenen Direktpfad nutzen; kein Bypass zwingender Lieferung/Leistung. Ist kein abrechenbarer Beleg vorhanden, Ursache und nächste zulässige Aktion zeigen.
- In Lieferschein-/Leistungsakte gleiche Rechnungsfolgeaktion. Bestehende Sammelauswahl „Lieferbelege zur Abrechnung auswählen“ in Listen bewahren und verständlich gestalten: Gruppierung & Validierung nach existierendem Kunden-/Währungs-/Aussteller-/Steuer-/Prozessvertrag, inkompatible Belege eindeutig trennen oder blockieren. Quellreferenzen und Restmengen erhalten.
- Rechnungsentwurf mit eingefrorenen oder regelgerecht abgeleiteten Beträgen, Quellen und bereits abgerechneten Mengen nach bestehendem Fachvertrag; vor Ausstellung notwendige Validierung und explizite Buchungsbestätigung, danach auf archivierte Rechnung navigieren. Bei bereits erstellter Rechnung oder offenem Entwurf den tatsächlichen Bezug anzeigen. Korrektur, Storno, Zahlung und Finanzübergabe nur in vorhandenen berechtigten Pfaden. Keine implizite Zahlung durch Rechnungsstellung.
- Belegfluss beidseitig aktualisieren: Angebot, Auftrag, Bestätigung(en), Liefer-/Leistungsbelege, eine/mehrere Rechnungen und Korrekturen, Zahlung/Finanzstatus soweit belegt. Bei mehreren Links klare Auswahl, keine unzutreffende lineare „fertig“-Anzeige.

### Abnahme
- Standardlager mit Bestand: Auftrag mit 5 passenden synthetischen Einheiten → zulässige Lieferung 2 → Rest 3 → zweite Lieferung → je nach Fachregel Einzel-/Sammelrechnung. Genau einmal Bestandswirkung je gebuchter Lieferung kontrollieren; keine Überlieferung, keine Mengenverdopplung bei Rechnungsstellung, Menge nicht aus verschiedenen Einheiten addieren.
- Fehlbestand/Sperre: gleiche Aktion erkennbar nicht ausführbar und mit belegtem Grund; kein Fake-Lieferschein. Konkurrierende Lieferbuchung oder geänderte Preview → Abgleich und erneute Prüfung, kein Doppelabgang.
- Leistung ohne Bestand, Direktverkauf soweit verfügbar, Vorkasse/Anzahlung, vorhandene fachliche Sonderfälle; keine Umgehung oder Regressionspfade.
- Teilabrechnung, Restabrechnung, mehrere Quellen, inkompatible Sammelgruppe, zwei gleichzeitige Fakturierungsversuche, HTTP-Timeout, veraltete Quelle, bereits fakturierte Mengen. Maximal erlaubte Abrechnung und echte Rechnungs-Verknüpfungen nachweisen. Ausgestellte/archivierte Rechnung unverändert.
- Prüfe Modul-/Lizenz-off (Inventory/Logistics/Finance), fehlende Objektrechte, zwei Projekte, Quick/Full/Studio. AP04/AP06-Blocker separat belegen. Keine Produktionsbuchungen.

**Repo-Anker:** `order-header.ts`, `order-record.tsx`, `delivery-assistant.tsx`, `delivery-record.tsx`, `delivery-workspace.tsx`, `billing-header.ts`, `invoice-record.tsx`, vorhandene Draft-/Issue-/Delivery-API, gemeinsame Mengen-/Geldverträge und bestehende AP04-/AP08-Tests.

---

## AP08-UX.24 — Gemeinsame Belegausgabe und Browserdruck

**Ziel:** Jeder ausgabefähige Verkaufsbeleg ist eindeutig als PDF anzusehen, herunterzuladen und auf dem Arbeitsplatzdrucker zu drucken.

### Auftrag

- Vorhandene `useSalesDocumentOutput` / `SalesDocumentOutputActions`, API und bestehende PDF-Renderer/Archive weiterentwickeln. Eine gemeinsame Belegausgabe für Angebot, Auftragsbestätigung, Lieferschein (bzw. vorhandene ausgabefähige Lieferbelege) und ausgestellte Rechnung. Auftrags-CTA referenziert die konkrete Bestätigung, nicht ein neu erfundenes Auftrags-PDF. Falls mehr als eine bestätigte Revision existiert, eindeutige Auswahl.
- Klar bezeichnete, separate Aktionen „PDF anzeigen“, „PDF herunterladen“, „Drucken“. Dieselbe Dokumentreferenz und Revisions-/Hashbindung in Quick-Ansicht, Vollakte und Ausgabedialog. Öffnen/Download muss unabhängig vom Mailprovider funktionieren; Berechtigungen und fachliche Exportfähigkeit trotzdem prüfen.
- Vorschau zeigt exakte freigegebene PDF-Datei, Referenz, Revision, Sprache und ggfs. Erstelldatum. Download mit sinnvoller/sicherer Belegdateibenennung und passendem Content-Type; Dateiname serverseitig normalisieren, keine Pfadinjektion. Authentisierte, scope-geprüfte Auslieferung; keine öffentlich erratbaren URLs, keine dauerhaften öffentlichen Links zu Belegen.
- Druck über den PDF-Viewer bzw. unterstützte Browser-Print-Funktion der korrekt geladenen PDF; Nutzer wählt lokalen Drucker, Anzahl, Papier im Browser/OS-Dialog. Browser-/Plattformgrenzen berücksichtigen. Falls direktes Drucken technisch nicht möglich: PDF sichtbar öffnen und nachvollziehbar „Im PDF-Viewer drucken“ anbieten. Keine HTML-Abbildung der Orbit-Oberfläche als Ersatz, kein stilles Drucken, kein direkter Druckertreiber oder Agent.
- Keine Änderung bereits archivierter Bestätigungen/Rechnungen. Bei aus gespeicherten Snapshots gerenderten Angeboten/Lieferbelegen deterministische und revisionsgebundene Ausgabe, kein Neuladen aktueller Kunden-/Preis-/Adresswerte, das historische Inhalte ändern würde. Bei älteren Dokumenten fehlende Pflichtdaten/Unicode-/Rendererprobleme explizit melden; kein scheinbar gültiges leeres PDF. Falls der bestehende Renderer Defizite hat, gezielt innerhalb vorhandener Vorlagen beheben; kein Designer-Neubau.
- Entwurfsvorschau nur im rechtlich/fachlich vorhandenen und erlaubten Pfad, deutlich als Entwurf markiert; keine Nummernvergabe, Festschreibung, Ausgabe als endgültiger Beleg oder E-Mail allein durch Vorschau. Bestehende E-Rechnungs-/XRechnung-Exporte und korrigierte Belege nicht regressieren.
- „Ausgabeverlauf“ klar von physischer Lieferung und Zahlung trennen. Bestehende Versandhistorie verwenden. Wenn PDF-Downloads oder Druckanfragen protokolliert werden (nur falls bestehende Audit-/Produktregeln es vorsehen), nicht als Nachweis eines tatsächlich gedruckten Dokuments ausgeben. Browserdrucker liefert keinen belastbaren Druckerfolg; UI darf nicht „gedruckt“ behaupten.

### Abnahme
- Je vier Belegarten: echte Datei Vorschau und Download, Header/Dateiname, referenzierte Belegrevision, PDF-Inhalte/Firmen-/Kundendaten, Mehrseitenpositionen, Summen dort wo fachlich relevant, Belegsprache, Sonderzeichen und Lesbarkeit im Viewer prüfen. Negative Testfälle zu fehlendem Dokument, Rendererfehler, Rechte und anderem Projekt.
- Archivierte Bestätigung und Rechnung Byte-/SHA-256-Vergleich vor/nach Rendern, Download, Vorschau und Druckeinstieg. Historische Angebots-/Lieferdaten nach Stammdatenänderung korrekt referenziert.
- Echte Browserprüfung: PDF-Viewer-/Druckdialog in unterstütztem Desktop-Browser demonstrieren; ohne realen Drucker keinen Druckerfolg behaupten. Fallback auf PDF-Viewer auf anderer Plattform dokumentieren. Kein Auftrag neu erzeugt, kein Lager bewegt, keine E-Mail ausgelöst.
- Quick, Full, Studio-Standard/Custom/Fallback, Mailprovider-off, Read-only-Benutzer mit erlaubter PDF-Leseberechtigung, Modul-/Scope-Sperre. Keine doppelte PDF-Aktionsgruppe.

**Repo-Anker:** `apps/web/src/modules/sales/document-output.tsx`, `document-header.tsx`, Bestätigungs-/Record-Komponenten, `apps/api/src/modules/sales/document-output.ts`, `pdf.ts`, `packages/schemas/src/sales-document-output.ts`, vorhandene PDF-/Archive-/Ausgabe-Tests.

---

## AP08-UX.25 — E-Mail-Versand mit Vorschau, Bestätigung und Historie

**Ziel:** Ein Anwender kann Angebote, Bestätigungen, Lieferscheine und Rechnungen aus demselben UI-Muster als richtige PDF-Anlage an einen geprüften Empfänger senden.

### Ziel-Dialog

```text
Per E-Mail senden                         Rechnung RE-… · Revision / Ausgabe
Absender     [berechtigtes Projekt-/Ausstellerpostfach ▾]
An           [vorgeschlagener Kontakt ← editierbar]
Betreff      [Rechnung RE-…                              ]
Nachricht    [Guten Tag …                                 ]
             [                                            ]
Anlage       [RE-….pdf   PDF anzeigen]    [Belegsprache DE]
             [Abbrechen] [Versand prüfen]
Review: Absender, An, Betreff, vollständiger Text, Anlage/Version
             [Bearbeiten] [E-Mail jetzt senden]
Ergebnis: geplante / gesendete / fehlgeschlagene / unklare / Test-Sendung
```

### Auftrag

1. Bestehendes Output-UI und Mailversand inkl. Abgleich/History übernehmen. „Per E-Mail senden“ öffnet dieselbe, dedizierte Composer-Interaktion an jeder ausgabefähigen Belegart. Draft-/ungültige Zustände analog .24. „Versand“ im Composer darf nicht mit Warenversand verwechselt werden; Labels z.B. „E-Mail senden“, „E-Mail-Versandverlauf“.
2. Empfänger aus bestehendem, berechtigten Dokument-/Geschäftspartner-/Kontaktreader vorschlagen, wenn fachlich eindeutig. Rechnungs-/Liefer-/Angebotskontakt gemäß bestehendem Zweckreader, nicht blind irgendeine Adresse. Immer sichtbar und editierbar, bei fehlendem/mehrdeutigem Empfänger explizite Eingabe/Auswahl; keine automatische Übermittlung. Manuelle alternative Adresse nur nach Vorschau/Bestätigung. V1 einzelner To-Empfänger wie bestehender Vertrag; kein ungefragter CC/BCC-/Bulk-Versand. Falls vorhandener erlaubter Mehrfachempfängervertrag bereits besteht, kompatibel halten.
3. Absender aus aktuell autorisiertem Projekt-/Aussteller-Mailkonto bestimmen oder zulässige Auswahl. Bestehende Mailkonfiguration, Connector-/Worker-/Kommunikationsschnittstelle verwenden. Keine arbitrary From/Reply-To oder neue SMTP-Zugangsdaten im Domaindatensatz; keine Zugangsdaten im Client/Log. Bei fehlender Verbindung/Policy/Lizenz/Berechtigung Grund anzeigen und einen erlaubten Einstellungslink geben, PDF/Druck weiterhin ermöglichen. Einstellungen nicht still verändern.
4. Betreff und Nachrichtentext mit sinnvoller Vorgabe belegen (z. B. „Rechnung {Belegnummer}“, „Guten Tag {Name}, anbei erhalten Sie …“). DE/EN gemäß Belegsprache, bewusste Abweichung im Composer nur sofern fachlich erlaubt. Variablen aus autoritativen, berechtigten Daten; fehlende Werte sichtbar und sicher behandeln. Betreff/Body editierbar, Längen und Format begrenzen; V1 Plaintext, oder vorhandenes sicher sanitisiertes Mailformat, kein neuer HTML-WYSIWYG. Header-Injection, unerlaubte HTML-Inhalte und unbekannte Variablen serverseitig validieren.
5. Wenn bestehende Vorlagenverwaltung genügt: projekt-/ausstellerbezogene Vorlagen je Belegtyp/Sprache wiederverwenden, mit Systemfallback. Ansonsten kleinste kompatible Einstellung nachgewiesen notwendig umsetzen; persistente Vorlage getrennt vom konkreten Versand, rollen-/scope-gebunden, keine globalen Datenlecks. Standard ohne Konfiguration benutzbar. Keine automatische Änderung von Vorlagen durch einzelnes Bearbeiten einer Mail.
6. **Anlage ist exakt der in .24 gewählte Dokumentstand.** Dateiname, Referenz, Revision und SHA-256 vor Bestätigung anzeigen bzw. technisch binden; der PDF-Inhalt in Vorschau, Download und E-Mail-Anhang muss identisch sein. Keine Attachments aus Client-Pfaden oder frei übergebenen externen URLs. Rechnung: archivierte Bytes; wenn E-Rechnung separat unterstützt, bestehenden Export/zulässigen Anhangpfad respektieren, nicht ungeprüft PDF als einzig zulässiges Format vorgeben.
7. Zweiphasige Interaktion „Versand prüfen“ → vollständiges Review → „E-Mail jetzt senden“. Edit nach Review invalidiert Review für geänderte Felder. Backend validiert Berechtigung, Scope, Sender, Empfänger, Content, Beleg-Hash/Revision und Bindung an exakt bestätigten Payload erneut. Bestehenden `salesOutputSendInput` additiv und kompatibel erweitern, z. B. optionale Betreff-/Textfelder mit bisherigen Defaults für Altclients; konkrete ABI nach .20 festlegen. Bestätigungs-/Idempotenzvergleich muss alle tatsächlich versendeten Felder, Sender, Anlage und die gewählte Vorlagenversion/finalen Inhalt berücksichtigen. Gleicher Schlüssel mit anderem Payload: Konflikt, niemals zweiter Versand.
8. Vorhandene dauerhafte Versandpersistenz/Outbox/Worker und Kommunikationstransport nutzen. Wenn neuer Vertrag zwingend nötig, kleinste kompatible Ergänzung mit Scope/RLS/Tests. Kein Browser-mailto als Erfüllung des integrierten Versands. Auf UI-Doppelklick, Job-Retry, parallele Anfragen, Request-Timeout oder Crash darf keine unkontrollierte Doppelmail entstehen.
9. Status entsprechend beweisbarer Provider-/Jobantwort: geplant, gesendet/übergeben, fehlgeschlagen, unklar, Test. „Gesendet“ bezeichnet nur tatsächlich nach bestehendem Vertrag bestätigte Übergabe, nicht Zustellung/gelesen. Unklarer Ausgang: vorhandenen Abgleich/Receipt mit gleicher Request-ID nutzen; kein blindes Neusenden. Sicher fehlgeschlagene Versuche korrigiert erneut ausdrücklich bestätigen. Gewolltes nochmaliges Senden nach erfolgreichem Versand als neue bewusste Aktion mit Warnung; kein automatischer Wiederholversand.
10. Ausgabeverlauf pro konkretem Beleg/Revisionsstand, auch aus Quick/Full: Datum, berechtigter ausführender Benutzer, verwendeter Absender, Empfänger, Betreff (soweit zugänglich), Anlage/Revision, Hash/Receipt bzw. Versandreferenz und Status. Gesendete Nachricht exakt nachvollziehbar speichern/verlinken nach bestehendem Audit-/Mail-Datenschutzvertrag; kein Volltext in allgemeinen Logs. Falls ein Kommunikationsverlauf bereits existiert, verlinken statt zweite widersprüchliche Historie speichern. Berechtigte Rolle kann Historie/Fehler sehen; keine geschützten Kontakte oder Inhalte an Dritte/andere Projekte.
11. Vorlagen-/Maildialog-Dirty-Guard und Busy-/Error-Zustände: versehentliches Schließen vor Versand kenntlich machen wenn Änderungen vorliegen; Retry/Abgleich nach Reload wiederfindbar. Keine Versandaktion bei aufgehobener Freigabe, aktualisierter Anlage oder widerrufener Modulberechtigung. Keine automatischen Providerabfragen durch Lesen der Liste.

### Abnahme
- Vier Belegarten mit synthetischen Adressen und Test-/Fake-Transport. Empfängervorschlag, alternative Adresse, kein Empfänger, fehlerhafte Eingabe, bearbeiteter Betreff/Text, Sprache, gewähltes Postfach, Vorlage/Fallback, PDF-Prüfung und bewusstes Senden. Fake-Transport zeichnet **tatsächlich übergebenen** Payload und Anhang auf; mit Review und PDF-Hash vergleichen. Keine echten E-Mails.
- Erfolgs-, Fehler-, Test-, Pending-, Unknown- und Abgleichpfade inkl. Reload. Doppelklick, Retry, konkurrierende Anfrage, gleicher Idempotenzschlüssel mit abweichender Adresse/Betreff/Text/Sender/Anlage, Timeout nach Providerübergabe: kein ungeprüfter Doppelversand.
- Änderung des Belegstands, Template-/Senderkonfiguration, Rechte nach Review; veraltetes Review darf nicht versenden. Fremde Projekt-ID, fremde Sender-/Kontakt-ID und manipulierte Hashes abweisen; RLS + Access Matrix + Worker-Scope. Input-Tests für Header-Injection, HTML-/Script-Text, keine Secrets/PII in Fehlerlogs.
- Fehlender Mailprovider/Transport, Lizenz-off und Leserechte: sichtbarer Grund; kein Senderaufruf. PDF/Druck (soweit berechtigt) weiterhin nutzbar. Standardeinstellung bleibt ausgabefähig, ohne dass Mailversand vorgetäuscht wird.
- Historie zeigt exakte Versandinformationen und belegbaren Status. Kein Status „zugestellt“/„gedruckt“ ohne autoritativen Nachweis. Keine Änderung an Lager-/Auftrags-/Rechnungszuständen durch Mail.
- Backend-Schema, API-Dokumentation und betroffene MCP-/Worker-/Access-/RLS-Verträge aktualisiert, Altclient-Regression bestanden. Echte lokale Composer-Browserprüfung.

**Repo-Anker:** `document-output.tsx`, `packages/schemas/src/sales-document-output.ts`, `apps/api/src/modules/sales/document-output.ts` und tatsächliche Versandrouten, Mailadapter, vorhandene Dispatch-/Receipt-/Audit-/Job-Pfade und Tests (aus .20). Keine neue Parallel-Mailinfrastruktur.

---

## AP08-UX.26 — End-to-End-Abnahme des Verkaufsarbeitsplatzes

**Ziel:** Nachweis des gesamten durchgängigen Prozesses in einer real laufenden lokalen Orbit-Installation. Nicht nur isolierte Komponenten oder Mockups testen.

### Verbindliche Abnahmeszenarien

| ID | Szenario | Erwartung / Nachweis |
|---|---|---|
| E2E-01 | Angebot anlegen, Positionen/Konditionen, speichern, freigeben, PDF/Print, Test-E-Mail, Annahme | Richtige Belegfassung, Inhalte, versendeter Testanhang, unveränderte Konditionen |
| E2E-02 | Angenommenes Angebot → Auftrag → Auftragsfreigabe → Bestätigung → PDF/Mail | Einmalige echte Links, richtiger Freigabestatus, Bestätigungsrevision/Archiv und Versandbezug |
| E2E-03 | Standardlagerauftrag → Lieferung → Lieferschein → PDF/Mail → Rechnungsentwurf → Rechnung → PDF/Mail | Genau einmal Lieferung buchen; korrekte offene Mengen und Summen; gebundene Rechnung, unveränderte PDF-Bytes |
| E2E-04 | Teil-/Restlieferungen, Teil-/Sammelabrechnung, inkompatible Gruppe | Korrekte Restmengen und mehrere Belegbezüge; keine Doppelbuchung/-abrechnung |
| E2E-05 | Dienstleistung / bestehender Direktverkaufspfad | Passende Aktion ohne unnötige Lagerbewegung; tatsächlich erzeugte Dokumente |
| E2E-06 | Fehlbestand, Freigabe/Rabatt-/Zahlungssperre, Modul-/Lizenz-off | Fachlich zutreffender sichtbarer Blocker, keine verbotene Transaktion |
| E2E-07 | Parallele Nutzer, Doppelklick, veraltete Preview/Revision, Timeout | Version-/Idempotenzschutz; Abgleich vor Retry |
| E2E-08 | Archiv, historische Fassung, Stammdatenänderung, Korrekturen | Ursprungsbeleg unverändert, eindeutige Revision und Verlauf |
| E2E-09 | Mail ohne Provider, Sendefehler, Test, Pending/Unknown, Abgleich, bewusstes erneutes Senden | Kein Fake-Erfolg, keine blinde Wiederholung, nachvollziehbare Historie |
| E2E-10 | Zwei Projekte/Organisationen, Rollen, Off-Lizenz, direkte URL/API, Job und MCP soweit betroffen | Kein fremder Beleg/Empfänger/Absender/History/Anhang oder unerlaubter Write |
| E2E-11 | Alle Verkaufslisten, Quick-/Full, Filter/Sortierung/Seiten, Work-Tabs, Dirty-Guard, Studio Custom/Fallback | Einheitlicher Arbeitsfluss, keine Regression .01–.19 |
| E2E-12 | Desktop/Mobil, Hell/Dunkel, Tastatur, Druck-PDF-Viewer | Aktionen verständlich/erreichbar, Fehler ohne abgeschnittene Inhalte, echte PDF-Ausgabe |

### UX-Abnahmemaßstab

- Von der gewählten Belegzeile in Schnell- oder Vollansicht ist die nächste zulässige Aktion ohne Suche im globalen Menü oder Pflichtwechsel in Legacy-Belegbearbeitung erkennbar. Ausgabefunktion für geeignete Dokumente in einem benannten Menü erreichbar; keine fachlich relevante Aktionsgruppe ausschließlich über unbeschriftetes Overflow.
- Von angenommenem Angebot zum bereits erzeugten Auftrag, vom Auftrag zu dessen Lieferschein(en), von Lieferbeleg zu zugehöriger Rechnung: direkte Links, auch zurück zum Ursprung. Neu erzeugtes Ergebnis unmittelbar erreichbar.
- Pflichtdialoge nur für fachliche Kontrollen (z. B. Mengen, Freigaben, Buchung, Ausstellung, E-Mail-Review), nicht für unnötige Navigation. Tatsächliche Klickfolge und Pflicht-Tabs Vorher/Nachher mit identischen Daten dokumentieren; keine Sicherheitsbestätigung wegrationalisieren.
- Screenshots von allen vier Listen, Quick-/Vollakten, Bestätigung, Belegfluss, Liefer-/Rechnungsassistenten, PDF-Viewer, Composer, Review und Historie. Mindestens 1366×768, 1440×900, 1920×1080; responsive 390px plus Hell/Dunkel bei betroffenen Pfaden. Screenshots ansehen und visuelle Mängel beheben.
- PDF-Dateien prüfen: tatsächlich öffnen, erste und letzte Seite, Referenz, richtige Version, Summen wo vorgesehen und Mehrseitenlayout. Für Druck den tatsächlich erreichten Viewer/Dialog dokumentieren; Hardwaredruck nicht fälschlich als geprüft markieren.
- Bestands-/Belegbezüge und E-Mail-Test-Receipts gegen reale lokale DB/API und vorhandene Testtransportdaten verifizieren. UI allein genügt nicht.

### Release-Abschluss
- Alle relevanten Prüfungen erfolgreich. Keine offenen Pflichtabnahmepunkte. AP04/AP06- oder Provider-abhängige Fälle, die nicht verfügbar sind, ausdrücklich separat als blockiert/nicht verifiziert kennzeichnen und nicht fälschlich als bestanden markieren. Wenn ein blockierter Fall den zugesagten Kernumfang verhindert, .26 bleibt BLOCKED.
- Status/Evidence, Commitliste, geänderte Module/Schemas/Migrationen/Studio-IDs, Rollout-/Rollback-Hinweise und Release-Checkliste aktualisieren. Betriebsanleitung für Nutzer: Angebot überführen, Bestätigung/Lieferschein/Rechnung erstellen, PDF ansehen, drucken, E-Mail senden und unklaren E-Mail-Status klären.
- Getrenntes Live-Abnahmeprotokoll für späteres Deployment vorbereiten: Version/Route, lesend alle Bereiche prüfen, genehmigter Testmandant mit repräsentativen Belegen nötig. Keine produktiven Schreibschritte ohne gesonderte Freigabe.

---

## 6. Einheitliche Bearbeitungs- und Testregeln

1. **Preflight pro Teil-AP:** `git status`, HEAD, STATUS.json, Vorgänger-Evidence, betroffene Verträge/Tests, parallel laufende Überschneidungen. Eigener Worktree/Branch nach Repo-Vorgaben, eigene Test-DB/Queue (README: Worktree-Isolation), niemals fremde Änderungen überschreiben. Keine pauschalen Reformatierungen, keine großen Refactors ohne Bedarf.
2. **Status:** Unter `docs/erp/requirements/orbit-erp-ap08-ux/STATUS.json` .20–.26 mit dem vorhandenen Schema als TODO ergänzen; bestehende abgeschlossene Einträge nicht ändern. Vor Start IN_PROGRESS, nach Abnahme DONE, sonst BLOCKED mit konkretem Grund. `current_task`/`next_task` korrekt führen. Kein Überschreiben des AP08-Fachstatus. Wenn bereits neuere Tasks die vorgeschlagenen IDs belegen, anhalten und Kollision dokumentieren statt Daten überschreiben.
3. **Evidence:** Pro Teil-AP `evidence/AP08-UX.XX.md` mit Start-HEAD, Scope, Ist/Soll-Matrix-Differenz, fachlichen Verträgen, betroffenen Pfaden/Rechten, Studio-Coverage, Tests mit Befehl/Exitcode/Ergebnis, visueller Vorher/Nachher-Beleg, bekannte Grenzen, Umsetzungskommit, nächster Task. Keine Screenshots mit realen Kundendaten, personenbezogenen Maildaten oder Zugangsdaten.
4. **Technische Gates:** Relevante Unit-, Integration-, E2E-, RLS-/Access-Matrix-, Schema-/Migration-, Worker-/Queue-, Studio- und ERP-Regressionssuites ausführen. Repo-Gates gemäß AGENTS/README (u. a. lint, typecheck, relevante builds, framework-/boundaries- und Secret-Checks; bei Datenänderung Migration-Profil). Tatsächliche Kommandos nach aktuellem Repo bestimmen. CI mit erforderlichen Test-DB-/Redis-Services, keine stille Test-Auslassung. Relevante OpenAPI/MCP-Dokumentation und Nutzer-/GitBook-Dokumentationsquelle nach Repo-Regeln pflegen.
5. **Statuswahrheit:** Keine Green-Markierung aus bloßer UI, keine gefaketen Providerreceipts, Maskierung echter Fehler oder ausgeblendete fachliche Sperren. Kein DONE bei fehlender Pflichtabnahme. Test-only und produktiv bestätigte Delivery getrennt. Bestehende Profile/Layoutpräferenzen nicht zurücksetzen.
6. **Sicherheit/Datenschutz:** Alle reinen Anzeigeaktionen read-only; offizielle Belegausstellung, Waren-/Leistungsbuchung, Rechnung und Mail getrennt und serverseitig durch berechtigte Aktionen. Keine echten Provider-E-Mails in Entwicklung, keine personenbezogenen Daten in Fixtures. Kein unbeabsichtigter Produktions-Deploy. Kein Autorisierungserfolg aus Frontend-Checks allein.
7. **Abschluss jedes Durchlaufs:** Lokalen Commit nach Repo-Regeln, Status und Evidence aktualisieren, Bericht mit „Umgesetzt / Wiederverwendet / Geprüft / Offen bzw. blockiert / Nächster Teil-AP“. Danach stoppen. Main-Push, Merge, Deploy und produktiver Test werden getrennt beauftragt.

## 7. Definition of Done des Gesamtpakets

- [ ] AP08-UX.20–.26 lückenlos dokumentiert und alle Kernanforderungen lokal abgenommen.
- [ ] Angebote, Aufträge, Auftragsbestätigungen, Lieferschein-/Leistungsbelege und Rechnungen haben eine konsistente, funktionsfähige Bedienung.
- [ ] Relevante Folgebelege sind am Ausgangsbeleg klar erreichbar; Gründe bei gesperrten Zuständen und direkte Links zu bestehenden Belegen.
- [ ] Keine unzulässige Überführung, Lieferung, Fakturierung, Bestandsbewegung oder Doppelbuchung; historische Belege geschützt.
- [ ] PDF-Vorschau, Download und Browserdruck für alle ausgabefähigen Belegarten; keine Hersteller-/OS-abhängige Druckerinstallation.
- [ ] E-Mail-Composer mit nachvollziehbarem Empfänger/Absender, editierbarem Betreff/Text, exakter PDF-Anlage, Review, bestätigtem Versand, Retry-/Abgleichschutz und Historie; echte Livezustellung separat, falls erforderlich.
- [ ] Alle betroffenen Studio-Standard-/Profil-/Custom-Layouts, Modul-/Lizenzgrenzen und Mandantentrennung erhalten; MCP-Verträge kompatibel.
- [ ] Fachfremde AP03/AP04/AP06-Änderungen nicht vorweggenommen; WMS/Packtisch/Mobile/Print Agent weiterhin zurückgestellt.
- [ ] Abnahmebericht, Testnachweise, Statusdatei, Nutzeranleitung und Release-Checkliste vorhanden.

**Leitsatz:** Bestehenden Funktionsumfang beim relevanten Beleg sichtbar und praktisch nutzbar machen. Ein Belegworkflow darf keine zweite Fachimplementierung schaffen, und bequemes Drucken oder E-Mail-Senden darf keine stillen Buchungen auslösen.
