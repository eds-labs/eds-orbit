# AP STUDIO 03 – Katalog der ERP-Artikelvollansicht

Basis des Audits ist `719f7661` auf `main`. Erfasst sind die native Artikelvollansicht, ihre fachlichen Teilbereiche und die unmittelbar verknüpften Anlege-, Listen- und Einstellungswege. Die Vollansicht verwendet `inventory.article.detail`. Der Pilot behält `inventory.article.general` samt vorhandener Layoutrevisionen.

## Coverage und Zählweise

| Einheit | Geeignet und vorhanden | Registriert | Abdeckung |
| --- | ---: | ---: | ---: |
| Einzelne Felder | 20 | 20 | 100 % |
| Komplexe Komponenten einschließlich der separat platzierbaren Bestandsbuchung | 20 | 20 | 100 % |

Die Basis der Prozentwerte sind 40 vorhandene, für die Artikeldetailansicht geeignete Platzierungen. Die Matrix enthält außerdem 108 Detail- oder Unterfeldeinträge, 49 Fachaktionen innerhalb dieser Komponenten, 10 geschützte oder separat geführte Bereiche und 6 nicht vorhandene Funktionen. Diese Zeilen erläutern den Umfang der registrierten Einheiten und stehen außerhalb des Nenners. Ein Merkmal, ein Produktvideo oder eine Stücklistenzeile erzeugt keine neue Registry-ID je Datensatz. Mehrere Verwendungen desselben Fachfelds, etwa SKU im Anlegedialog und in der Übersicht, bleiben ein Fachfeld. Bestand und Setverfügbarkeit der nativen Übersicht haben in Studio ihre eigenen Platzierungen.

Die [maschinenlesbare Coverage-Matrix](orbit-studio-03-coverage.json) enthält UI-Pfad und Quellvertrag, konkrete API-Pfade, Modus, Lizenz, Rechte, Pflichtstatus und Speichergrenzen. Untereinträge übernehmen die gemeinsamen Eigenschaften ihrer Komponente über `inherits` und überschreiben abweichende Rechte, API-Pfade oder Prüfungen explizit.

## Felder im gemeinsamen Artikeldraft

| Bereich | Stabile Field-ID | Kontrolle im bestehenden ERP |
| --- | --- | --- |
| Stammdaten | `erp.article.sku` | **Artikelnummer / SKU**. Pflicht beim geschützten Anlegen. Beim bestehenden Datensatz unveränderliche Identität. |
| Stammdaten | `erp.article.baseUnit` | **Basiseinheit**. Pflicht beim geschützten Anlegen. Bei Handelssets gilt Stück. |
| Stammdaten | `erp.article.name` | **Bezeichnung**. Pflicht bei Bearbeitung und beim geschützten Anlegen. Kanonischen Namen mit den Sprachständen abgleichen. |
| Identifikation | `erp.article.gtin` | **EAN / GTIN**. Optional im normalen Artikel. 8, 12, 13 oder 14 Stellen mit Prüfziffer, projektweite Kennungskonflikte. Kann in einem Sicherheitsprofil erforderlich sein. |
| Hersteller und Marke | `erp.article.manufacturer` | **Hersteller**. Optional oder aus dem gespeicherten Artikel abgeleitet. |
| Hersteller und Marke | `erp.article.brand` | **Marke**. Optional. Bei Kombination mit einem Hersteller gelten die zulässigen Hersteller-Marken-Beziehungen. |
| Hersteller und Marke | `erp.article.manufacturerPartNumber` | **Herstellerartikelnummer (HAN/MPN)**. Optional. Validierte Herstellerkennung. Keine Eindeutigkeit im Scanner-Namensraum. |
| Stammdaten | `erp.article.condition` | **Artikelzustand**. Optional oder aus dem gespeicherten Artikel abgeleitet. |
| Stammdaten | `erp.article.articleType` | **Artikeltyp**. Fachwert mit Domänenstandard. Typ, Lagerführung und bestehende Bezüge begrenzen Änderungen. |
| Freigaben | `erp.article.salesEnabled` | **Verkauf aktiv**. Optional oder aus dem gespeicherten Artikel abgeleitet. |
| Freigaben | `erp.article.purchasingEnabled` | **Einkauf aktiv**. Optional oder aus dem gespeicherten Artikel abgeleitet. |
| Freigaben | `erp.article.stockMode` | **Bestandsführung**. Typabhängig. Dienstleistung und Handelsset folgen der Bestandslogik des Artikeltyps. Aktive Bestandsbezüge können einen Wechsel sperren. |
| Stammdaten | `erp.article.releaseDate` | **Erscheinungsdatum**. Optional. Bei zwei Terminen spätestens am Auslaufdatum. |
| Stammdaten | `erp.article.discontinueDate` | **Auslaufdatum**. Optional. Bei zwei Terminen frühestens am Erscheinungsdatum. |
| Stammdaten | `erp.article.successorArticleId` | **Nachfolgeartikel**. Optional. Kein Selbstbezug und kein Zyklus. Kandidaten aus dem zugänglichen Projektbestand. |
| Kaufmännische Angaben | `erp.article.originCountry` | **Ursprungsland**. Optional. Gültiger zweistelliger ISO-3166-Code. |
| Kaufmännische Angaben | `erp.article.customsCode` | **Zolltarifnummer**. Erforderlich, wenn ein Zolltarifsystem angegeben ist. |
| Kaufmännische Angaben | `erp.article.customsSystem` | **Zollsystem**. Optional. Nur zusammen mit einer Warennummer. |
| Kaufmännische Angaben | `erp.article.taxClassId` | **Steuerklasse**. Optional. Eine neu zugeordnete Steuerklasse muss im Projekt aktiv sein. |
| Interne Informationen | `erp.article.internalNote` | **Interne Bemerkung**. Optional oder aus dem gespeicherten Artikel abgeleitet. |

SKU und Basiseinheit sind in der Vollansicht lesbar. Ihre Eingabe bleibt im nativen Anlegedialog. Die Artikelbezeichnung ist bei Veröffentlichung eines Layouts im Bearbeitungsmodus erreichbar zu halten. Für die Warennummer greift die vorhandene bedingte Pflicht bei gesetztem Zollsystem. Stammdatenänderungen bleiben ein Artikel-PATCH. Neu verfügbare optionale Felder verändern vorhandene Publikationen des Piloten nicht.

## Registrierte Fachkomponenten

| Komponente und ID | Inhalte | Speichergrenze |
| --- | --- | --- |
| **Artikelübersicht** `inventory.article.overview` | Artikelnummer und kanonische Bezeichnung, Einheit. | Anzeige aus dem bereits geladenen Artikel. Keine Mutation. |
| **Warengruppe und Artikel-Tags** `inventory.article.classification` | Warengruppe auswählen, Artikel-Tags auswählen, Abgeleitete Namen, Tagfarbe und Status. | Gemeinsamer Artikel-PATCH. Katalogänderungen sind separat. |
| **Kategorien und Hauptkategorie** `inventory.article.categories` | Zugeordnete Kategorien und Pfade, Hauptkategorie, Geerbte und inaktive Kategorien. | Gemeinsamer Artikel-PATCH. |
| **Merkmale** `inventory.article.attributes` | Merkmalsgruppe, Definition, Typ und Einheit, Textwert, Zahl und Dezimalwert, Ja/Nein, Datumswert, Einzel- und Mehrfachoptionen, Regelstandard und effektiver Wert, Quellwert, Variantenstandard und explizit leer, Pflichtfeldstatus, Konflikte und Regelhinweise. | Gemeinsamer Artikel-PATCH. |
| **Alternative Kennungen** `inventory.article.identifiers` | Kennungstyp, Kennungswert, Verknüpfte Verpackungseinheit. | Gemeinsamer Artikel-PATCH. |
| **Mengeneinheiten und Umrechnungen** `inventory.article.units` | Zusätzliche Einheit, Verkauf, Einkauf und Verpackung, Umrechnungszähler, Umrechnungsnenner, Effektiver Umrechnungsfaktor. | Gemeinsamer Artikel-PATCH. |
| **Mehrsprachige Artikeltexte und SEO** `inventory.article.content` | Inhaltssprache und Übersetzungsstatus, Lokalisierte und kanonische Bezeichnung, Kurzbeschreibung, Langbeschreibung, Technische Beschreibung, Verkaufsbeschreibung / Belegtext, Einkaufsbeschreibung / Belegtext, Interne Beschreibung, Schlüsselwörter, SEO-Titel, Meta-Beschreibung, URL-Slug, Sprachfallbacks, Variantenvererbung, SEO-Vorschau. | Gemeinsamer Artikel-PATCH. KI-Vorschläge behalten die bestehende separate Bestätigung. |
| **Verwendbarkeit und Merkmalsqualität** `inventory.article.eligibility` | Effektive Verkaufsfreigabe, Effektive Einkaufsfreigabe, Effektive Bestandsfreigabe, Merkmalsqualität und ausstehende Merkmalsregeln. | Serverberechneter Status. Keine Mutation. |
| **Bestandsübersicht** `inventory.article.stock-overview` | Aktueller Lagerkontext, Bestand, Reserviert, Verfügbar. | Summen aus den geladenen Lagerpositionen. Keine Mutation. |
| **Lagerpositionen** `inventory.article.stock-positions` | Lagerort und Auswahl für neue Position, Bestand, reserviert und verfügbar je Lagerort. | Bestehende Anfrage zum Anlegen einer eindeutigen Lagerposition. Kein implizites Buchen. |
| **Bestandsbuchung** `inventory.article.stock-booking` | Lagerposition auswählen, Buchungsart, Mengenänderung, Begründung, Berechneter Bestand vor dem Buchen, Vorgangskennung, Fehler und Wiederaufnahmestatus. | Eigene idempotente Bestandsbuchung. Bei mehrdeutigem Ausgang Status prüfen oder dieselbe Kennung wiederholen. Keine Buchung beim Öffnen, Wechseln oder im Designer. |
| **Setverfügbarkeit** `inventory.article.bundle-availability` | Lagerkontext, Aktive Stücklistenversion und Status, Mögliche Sets und limitierende Komponenten, Komponentenbestand, reserviert und verfügbar, Kostenstatus, fehlende Einheits- und Gesamtkosten. | Berechnete Verfügbarkeit aus existierender BOM und Komponenten. Keine Mutation. Der vorhandene Kostenstatus bleibt erhalten. Der BOM-Vertrag liefert keinen Betrag. |
| **Stücklisten-Editor** `inventory.article.bundle` | Stücklistenversion, Status und Gültigkeit, Beschreibung, Gültig bis einschließlich, Komponente auswählen und sortieren, Menge je Set und Einheit, Interne Bemerkung zur Komponente, Versionshistorie und Vergleich. | Eigener Stücklistenentwurf mit Revisionsschutz. Aktivierung ist ein eigener API-Schritt mit bestehenden Prüfungen. |
| **Verwendung in Stücklisten** `inventory.article.bundle-usage` | Setartikel und Artikelstatus, Menge je Set und aktive Version. | Verwendungsübersicht. Keine Mutation. |
| **Varianten und Variantenstammdaten** `inventory.article.variants` | Variantengruppe und Archivstatus, Kombination aus Variantenachsen und Optionswerten, Geerbte Gruppenwerte und Artikelüberschreibungen, Ausnahmen für geerbte Kategorien und Tags, Explizit leere Variantenwerte und Rücksetzen, Effektive Variantenbilder und Herkunft. | Eigener Editor für Variantenstammdaten und Vererbung. Der Generator arbeitet im separaten, verlinkten Variantengruppen-Arbeitsbereich. |
| **Artikelbeziehungen** `inventory.article.relations` | Zubehör, Ersatzteil, Alternativartikel, Cross-Selling, Up-Selling und Kompatibilität, Zielartikel, Sortierung und Bemerkung, Gruppenbezug, Übernahme, Ersetzung und Ausschlüsse, Eingehende Beziehung und Herkunft. | Eigener Versionsentwurf für Beziehungen. Artikeldraft behält seine eigenen Änderungen. |
| **Bezugsquellen und Einkaufspreisvergleich** `inventory.article.supplier-sources` | Lieferant, Lieferantenartikelnummer und Lieferantenbezeichnung, Lieferzeit und Herkunft des Lieferzeitwerts, Verpackungseinheit und Umrechnung, Mindest- und Bestellschrittmenge im Preisvergleich, Direktversand und vorgesehene Lieferbedingungen, Bevorzugte Quelle und Archivstatus, Vergleichsmenge, Preisdatum, Währung und Lieferland, Mengenstaffeln, Einkaufspreise und Preisvergleich. | Artikelansicht liest Bezugsquellen. Bevorzugte Quelle wird nach Bestätigung separat mit erwarteter Revision und Referenz geändert. Preis- und Lieferantenpflege führt in Purchasing. |
| **Produktsicherheit** `inventory.article.safety` | Identität, Modell, Herstellerkontakt, verantwortliche Stelle, Warnhinweise, Konformität, WEEE, Batterien, Transport, Energiekennzeichnung, Länderregeln, Rückrufe, Prüfprofile und Prüfstatus. | Eigener Produktsicherheitsentwurf und unabhängige Versionen für technische Angaben, Länderregeln, Prüfprofile und Rückrufe. Keine fachlichen Schreiboperationen auf Render. |
| **Bilder und Produktvideos** `inventory.article.media` | Bilder, Produktvideos, Rollen, Primärbild, Vorschaubild und Reihenfolge, Titel, Alternativtext, Beschreibung, Sprache und dekoratives Bild, Geerbte Medien, Variantenoptionen, Bildpräferenz und Ausschluss, Sichtbarkeit, blockierte Zuordnung, externer Verweis und freigegebene Version. | Bestehende Medienzuordnungen und Dateiaktionen mit separaten Revisionen. Keine Datei oder vertrauliche URL wird Bestandteil der Layoutkonfiguration. |
| **Dokumente, Versionen und Datenblatt** `inventory.article.documents` | Dokumentart, Zuordnung, Version, Freigabe und Sichtbarkeit, Dokumenttitel, Sprache, Versionsbezeichnung, Ausstellungsdatum, Gültigkeit, Aussteller und Änderungsnotiz, Download, Freigabestatus, Sicherheitsprüfung und geschützte Auslieferung, Quellen, Sprache und Ziel für vorhandenes PDF-Datenblatt. | Abgetrennte Datei- und Versionsoperationen. Datenblatt wird erst durch die vorhandene bewusste Fachaktion erstellt. |

The article has one Studio section navigation in the full workspace. The
pricing group includes overview, sales prices, purchase prices, customer
conditions, calculation and history. Each destination retains its native
authorization and action boundary. The runtime supplements missing registered
placements and preserves existing stored profile configurations. Direct links
to pricing, country rules, recalls, transport and order-line safety open the
registered destination when reachable. The native editor remains the automatic
fallback for an unavailable layout or an unreachable required action or
validation control. Sections load on first visit. Visited panels retain local
state for the open record. Paused effects may read again when a panel reopens.

Zugriff auf Lieferantenbezugsquellen setzt ein aktives, zugängliches Purchasing voraus. Der Vergleich zieht zusätzlich `purchasing.prices.read` und den Inventory-Lesezugriff heran. Das native Panel zeigt den Vergleich nur im freigegebenen Einkaufskontext und lädt Preisangaben erst nach einer Vergleichsanfrage. Medien, Dokumente, Länderregeln, Rückrufe und Prüfprofile behalten ihre abgestuften Rechte. Der Artikelwechsel oder ein Layoutwechsel ersetzt keine Fachaktion.

## Geschützte Bereiche und eigene Arbeitsflächen

| Bereich | Grund und verfügbarer Weg |
| --- | --- |
| **Artikelidentität, Kontext und Rückweg zur Liste** | Identifikation und Navigation bleiben auch nach Entfernen optionaler Layoutteile erreichbar. Navigationswechsel respektieren die vorhandenen Entwurfs- und Rückkehrregeln. |
| **Artikeldraft speichern, verwerfen und Konflikt lösen** | Eine freie Platzierung darf weder das Speichern noch Konfliktauflösung und Entwurfswarnung verdecken. Artikel-PATCH mit Versionsprüfung. Abhängige Fachentwürfe behalten ihre eigenen Freigabe- und Speicherwege. |
| **Lebenszyklus, Freigabestatus und betriebliche Übergänge** | Dauerhaft erreichbare Übergangsprüfung mit Auswirkungen auf Lager, Bestellungen, Varianten und Dokumente. Einzelne fachliche Aktion mit erwarteter Revision und nativer Bestätigung. |
| **Sperrhinweise und aktive Produktrückrufe** | Aktive Sperren und ihr Diagnosepfad bleiben auch bei einem reduzierten individuellen Layout sichtbar. Nur Anzeige und Wechsel zur vorhandenen Sicherheitsansicht. |
| **Artikel anlegen** | SKU, Bezeichnung und gültige Basiseinheit sind erforderlich. EAN optional mit Prüfziffer. Artikeltyp steuert Bestandsführung. Sofortaktivierung und Lagerort nur in zulässigen Fällen. Legt den Artikel erst durch explizites Absenden an. Bei zulässiger Sofortaktivierung kann der native Vorgang eine Lagerposition anlegen. |
| **Schnelldetail, Artikelliste und Kategoriebaum** | Die vorhandene Liste und Schnellansicht sind eigene Arbeitsflächen. Spalten und Kategoriebaum bleiben außerhalb der vollständigen Artikeldetailansicht. Schnellansicht nutzt denselben Artikeldraft. Nur persönliche Listenpräferenzen werden getrennt gespeichert. |
| **Variantengruppe bearbeiten und Varianten generieren** | Variantenkombinationen entstehen im zugehörigen Gruppenworkflow. Die Artikelkomponente verlinkt zu dieser Oberfläche. Eigene Gruppenrevision, Vorschau und expliziter Apply-Schritt. Kein Kopieren eines Artikels durch Studio. |
| **Einheiten-, Steuer-, Kategorien-, Merkmals- und Herstellerstämme verwalten** | Kataloge ändern mehrere Artikel und benötigen ihre nativen Bearbeitungs- und Versionsgrenzen. Die Artikelansicht verwendet Referenzpicker. Eigenständige Katalogänderung. Keine Mutation durch Auswahl eines lesenden Pickers. |
| **Lieferantenstamm, Preislisten und Quellenpflege** | Detaillierte Preislisten- und Quellenpflege bleibt im Modul Purchasing. Die Artikeldetailansicht zeigt die vorhandene Projektion und den bevorzugten Bezugsweg. Eigene Versionsgrenzen und zusätzliche Einkaufsrechte. |
| **Layout bearbeiten, Vorschau, Versionen, Wiederherstellen und Veröffentlichen** | Die Erstellung und Veröffentlichung eines Layouts bleibt ein administrativer Studio-Workflow. Schreibt ausschließlich autorisierte Layoutrevisionen. Fachliche Artikelaktionen laufen separat. |

## Bereiche ohne passenden nativen Artikelvertrag

| Bereich | Befund |
| --- | --- |
| **Allgemeine Maße, Gewichte, Volumen und Verpackungsmaße** | Der Artikelstamm und sein Detailvertrag haben keine eigenständigen Produktmaßfelder. Technische Batteriegrößen, Verpackungseinheiten und typisierte Merkmale sind vorhandene fachliche Alternativen in ihren Registern. |
| **Artikel-Verkaufspreislisten, Sonderpreise, Marge und fertige Kalkulation** | Der native Artikel hat Einkaufspreisvergleich im freigegebenen Purchasing-Bereich. Vertriebsbelege und Preislisten außerhalb der Artikelansicht ergeben keinen nativen Artikel-Editor. Set-Kosten sind derzeit als unvollständig ohne Betrag projiziert. |
| **Artikelweite Lagerbewegungshistorie** | Die Artikelansicht hat Lagerpositionen, die Buchungsmaske und den Status einer bekannten Buchungskennung. Eine chronologische Bewegungslisten-API wird in diesem Detailarbeitsbereich nicht verwendet. |
| **E-Commerce-Veröffentlichung, Kanalzuordnung und Artikelsynchronisierung** | Der vorhandene SEO- und Dateifreigabepfad führt nicht zu einer vorhandenen externen Shop-Veröffentlichungsoberfläche für diesen Artikel. |
| **Allgemeine Änderungshistorie und getrennte Erstellungsdaten** | Fachhistorien für Stücklisten, Medien, Warnungen und Rückrufe sowie Audit-Ereignisse sind vorhanden. Der Artikel-Detailvertrag bietet keine übergreifende Timeline und keine eigenen Erstellungszeitstempel. |
| **Artikel kopieren oder physisch löschen** | In der regulären Artikelansicht bestehen Anlegen und Archivierung. Kategorie-Kopie und Variantengenerierung sind eigene Fachvorgänge und keine Artikelkopie. |

## Fachliche Anker

- Die [Artikeldetailansicht](../../../apps/web/src/modules/inventory/article-details.tsx) und ihr [Routeneinstieg](../../../apps/web/src/modules/inventory/article-view.tsx) bestimmen vorhandene Panels, gemeinsame Entwürfe, Bereichswechsel und native Aktionen.
- [Artikelrouten](../../../apps/api/src/modules/inventory/routes.ts), [Masterdaten-Schema](../../../apps/api/src/modules/inventory/article-master-schemas.ts), [Artikel-Schema](../../../apps/api/src/modules/inventory/article-schemas.ts) und [Prisma-Datenmodell](../../../packages/db/prisma/schema.prisma) definieren Artikeleingaben, Projektionen und Versionsgrenzen.
- Die [Field Registry](../../../packages/studio/src/inventory-full-fields.ts) und [Component Registry](../../../packages/studio/src/inventory-full-components.ts) liefern die platzierbaren IDs, Ansichten, zulässigen Größen und synthetischen Vorschauen. Die [Vollansicht und ihr Standardlayout](../../../packages/studio/src/inventory-full.ts) verbinden diese Einheiten.
- Mit `ORBIT_STUDIO_ARTICLE_FULL=false` bleibt die bisherige Oberfläche der zuständige Einstieg. Die Auswahl der Layoutversion und fachliche Prüfungen laufen weiterhin projektbezogen serverseitig.
