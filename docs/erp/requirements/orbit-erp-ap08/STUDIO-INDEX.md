# Studio-Zuordnung je Teil-AP

Verbindlicher Studio-Vertrag: [07-studio](contracts/07-studio.md). Die Zuordnung ist identisch mit dem Manifest. AP08.00 gleicht sie mit dem aktuellen Code ab; keine fiktiven Registry-IDs.

| AP | Integration |
| --- | --- |
| [AP08.00](tasks/AP08.00-repo-delta.md) | Studio 01–07, bestehende View-Keys, Flags, Profile und Abhängigkeiten inventarisieren; verbindlichen Sales-Registrierungsplan mit Coverage erstellen. Kein neuer Studio-Core. |
| [AP08.01](tasks/AP08.01-auftragsliste.md) | Auftragstabelle als Studio-Tabelle mit Variante-1-Standard und nativer Rückfallliste registrieren; Serverfilter und Sort-IDs anbinden. |
| [AP08.02](tasks/AP08.02-akte-schnellansicht.md) | Auftrags-Quick und -Detail mit getrennten View-Keys, Standardtabs/Detailbaum und gemeinsamer Projektion registrieren; vorhandenen MasterDetailWorkspace nutzen. |
| [AP08.03](tasks/AP08.03-arbeitsansichten.md) | Studio-Tabellenpräferenzen und vorhandenen Profilresolver nutzen; erste autorisierte Referenzprofile Vertrieb, Lager/Versand, Buchhaltung anlegen, ohne Fachrechte zu ändern. |
| [AP08.04](tasks/AP08.04-direktauftrag.md) | Direktentwurf im Auftragsdetail/-editor als native Feldadapter mit Create/Edit-Modi registrieren; Pflichtangaben und Save/Discard geschützt halten. |
| [AP08.05](tasks/AP08.05-belegeditor.md) | Positionseditor und Summen als native Studio-Komponenten registrieren; editierbare Grid-Logik, Berechnung und Tastaturführung bleiben im Sales-Editor. |
| [AP08.06](tasks/AP08.06-kontextwechsel.md) | Arbeitstabs, Quick/Voll- und Profilwechsel nutzen den bestehenden Dirty-Schutz und einen Draft je Vorgang; Kontextanlage bleibt native Aktion. |
| [AP08.07](tasks/AP08.07-einheiten.md) | Verkaufseinheit, Faktor und Mengenprojektionen in betroffenen Registry-Feldern und Tabellen aktualisieren; keine alternative Studio-Berechnung. |
| [AP08.08](tasks/AP08.08-angebote.md) | Angebotsliste, Quick und Detail samt nativer Editor-Komponente registrieren; Annahme/Umwandlung geschützt, alte Angebotsrevisionen lesbar. |
| [AP08.09](tasks/AP08.09-auftragsfreigabe.md) | Auftragsbestätigung als versionierte Ausgabe mit autorisierter Historien-/Listenansicht registrieren; kein zweites Auftragsmodell. Freigabe/Ausgabe nativ. |
| [AP08.10](tasks/AP08.10-auftragsaenderung.md) | Änderungsvorschau, Teilstorno und Versionsschutz bleiben native Aktionen; Verlauf als autorisierte Studio-Komponente/Tabellenprojektion. |
| [AP08.11](tasks/AP08.11-reservierungen.md) | Reservierungsstatus und Mengen über registrierte Felder/Tabellen anzeigen; Reservierungsbuchung bleibt geschützter nativer Editor. |
| [AP08.12](tasks/AP08.12-teillieferung.md) | Lieferscheinliste, Quick und Detail registrieren; Lieferassistent als geschützte native Aktion, ohne konfigurierbare Buchungslogik. |
| [AP08.13](tasks/AP08.13-stapelaktionen.md) | Bulk-Auswahl und Buchung außerhalb frei konfigurierbarer Inhalte schützen; Ergebnisprojektion in der Auftragsliste aktualisieren. |
| [AP08.14](tasks/AP08.14-sammellieferung.md) | Mehrfachquellen in Lieferdetail/Positionstabelle registriert abbilden; Sammelbuchung bleibt native Aktion. |
| [AP08.15](tasks/AP08.15-rueckstaende.md) | Rückstandstabelle mit registrierten Filtern, Artikelgruppierung und Standardansicht; native Zuteilung/Vorschau schützen. |
| [AP08.16](tasks/AP08.16-beschaffung-direktversand.md) | Berechtigte Beschaffungs-/Direktversandreferenzen als native Studio-Komponente; Quellaktionen und Modulprüfungen nicht konfigurierbar. |
| [AP08.17](tasks/AP08.17-rechnungszuordnungen.md) | Belegregister/Zuordnungstabelle als autorisierte Projektion registrieren bzw. erweitern; keine historische Layout- oder PDF-Umschreibung. |
| [AP08.18](tasks/AP08.18-teilrechnungsentwurf.md) | Rechnungsliste, Quick und Detail mit Entwurfsmodus und registriertem nativen Positionseditor; Ausstellungsaktion bleibt bis .19 bestehend oder nicht verfügbar. |
| [AP08.19](tasks/AP08.19-rechnung-ausstellen.md) | Rechnungsdetail-Registry um Ausgabestatus/geschützte Ausgabe ergänzen; Nummer, PDF, Finance-Handoff und Pflichtfelder bleiben nativ. |
| [AP08.20](tasks/AP08.20-sammelrechnung.md) | Sammelquellen im Rechnungseditor und Detail als registrierte native Projektion; kein Layout-abhängiger Abrechnungsalgorithmus. |
| [AP08.21](tasks/AP08.21-leistungen.md) | Leistungsposition und Leistungsnachweis in bestehenden Belegregistrierungen abbilden; Dienstleistungsflow ohne Lager-UI prüfen. |
| [AP08.21a](tasks/AP08.21a-direktverkauf.md) | Direktverkauf nutzt bestehende registrierte Belegkomponenten und native Buchungsaktion; kein zusätzlicher unabhängiger Editor. |
| [AP08.22](tasks/AP08.22-zahlungen.md) | Finance-berechtigte offene Posten/Zahlungshistorie als registrierte native Projektion; Zahlungseingang bleibt Finance-Aktion. |
| [AP08.23](tasks/AP08.23-anzahlungen.md) | Anzahlungsanforderung, Eingangs- und Freigabestatus in registrierter Komponente; Zahlung/Anrechnung bleiben native Fachoperationen. |
| [AP08.24](tasks/AP08.24-schlussrechnung.md) | Schlussrechnung/Verrechnung als registrierte native Betrags- und Quellenprojektion; die Layoutanordnung beeinflusst keine Beträge. |
| [AP08.25](tasks/AP08.25-rechnungskorrektur.md) | Rechnungskorrektur-Liste, Quick, Detail registrieren bzw. bestehenden Finance-Owner konsumieren; Korrektur/Guthaben nativ buchen. |
| [AP08.26](tasks/AP08.26-teilretoure.md) | Retourenliste, Quick und Detail am Logistics-Owner registrieren; Sales nur berechtigte Referenz und native Öffnungsaktion. |
| [AP08.27](tasks/AP08.27-retoureneingang.md) | Prüfung/Disposition als registrierte native Komponente mit separater Buchungsaktion; keine Designer-Writes. |
| [AP08.28](tasks/AP08.28-ersatzlieferung.md) | Ersatzanspruch und verknüpfte Lieferung im bestehenden Retouren-/Auftragsdetail registriert anzeigen; Ausgabe geschützt. |
| [AP08.29](tasks/AP08.29-rueckerstattung.md) | Autorisierte Erstattungsprojektion im Korrekturdetail; Finance-Intent, Bestätigung und Reconciliation bleiben native Aktionen. |
| [AP08.30](tasks/AP08.30-belegfluss.md) | Beleggraph und barrierearme Quellenliste als native Studio-Komponenten für Quick/Detail registrieren; Quellrechte unverändert. |
| [AP08.31](tasks/AP08.31-verkaufscockpit.md) | Cockpit-Aufgabentabelle als Studio-Tabelle registrieren; Kennzahlen/nächste Aktionen bleiben native berechtigte Projektionen. |
| [AP08.32](tasks/AP08.32-kundenakte.md) | Vorhandene sales.customer.list/quick/detail und sales.customers wiederverwenden; Historie/Kennzahlen als autorisierte Komponenten/Tabellen ergänzen. |
| [AP08.33](tasks/AP08.33-prozessprofile.md) | Geschäftsprozessprofile ausdrücklich getrennt von Studio-Layoutprofilen; Einstellungen nativ, nur berechtigte Ergebnisfelder in Auftragslayouts. |
| [AP08.34](tasks/AP08.34-freigaberegel.md) | Freigabebedarf als native Statusprojektion in Akte/Cockpit; Freigabedialog bleibt unveränderbarer geschützter Fachprozess. |
| [AP08.35](tasks/AP08.35-folgeautomatik.md) | Ausführungsstatus in vorhandener registrierter Akte ergänzen; Studio-Publish ist niemals ein fachlicher Ereignistrigger. |
| [AP08.36](tasks/AP08.36-dokumentausgabe-versand.md) | Ausgabe-/Versandstatus registriert anzeigen; Dokumentvorlage, PDF und Versandintent bleiben getrennt von UI-Layout. |
| [AP08.37](tasks/AP08.37-e-rechnung.md) | E-Rechnungsformat und Validierungsstatus als berechtigte native Projektion; keine XML-Erzeugung aus Studio-Feldern. |
| [AP08.38](tasks/AP08.38-commerce-import.md) | Importkanal, externe Referenz und Klärgrund in Sales-Registry ergänzen; Import nutzt Fachvertrag unabhängig vom aktiven Layout. |
| [AP08.39](tasks/AP08.39-commerce-reservierung.md) | Reconciliation-/Bindungsstatus als berechtigte registrierte Projektion; keine Layoutsteuerung der Bestandsautorität. |
| [AP08.40](tasks/AP08.40-vertreter.md) | Vertreterreferenz als autorisierte optionale Registry-Projektion; Provision und Regelverantwortung bleiben beim Eigentümer. |
| [AP08.41](tasks/AP08.41-mcp-lesen.md) | Keine neue Studio-View: MCP nutzt Fachprojektionen und eigene Rechte, nie sichtbare Layoutspalten als Autorisierung. |
| [AP08.42](tasks/AP08.42-mcp-vorschlaege.md) | Keine neue Studio-View: ActionRequest-Freigaben und Fachaktionen bleiben layoutunabhängig; native Vorschlagsprüfung beibehalten. |
| [AP08.43](tasks/AP08.43-wiederkehrend.md) | Periodenvorlage als native Fachkomponente, bei neuer Arbeitsansicht registrieren; Scheduler und Freigabe unabhängig von Studio. |
| [AP08.44](tasks/AP08.44-meilenstein.md) | Freigegebene Meilensteinquelle als native berechtigte Projektion im Auftrag/Rechnungseditor registrieren; Abrechnung geschützt. |
| [AP08.45](tasks/AP08.45-gesamtabnahme.md) | Studio-Coverage, Standard/Custom/Restore, Profilwechsel, Lizenz-/Rechteentzug, Flag-off und unveränderte Fachwirkungen für alle Kernviews nach ABNAHME prüfen. |
