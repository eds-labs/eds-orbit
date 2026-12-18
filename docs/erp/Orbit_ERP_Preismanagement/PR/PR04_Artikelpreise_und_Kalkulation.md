# PR04 – Artikelbereich Preise & Kalkulation

Ziel: Alle Artikelpreise aus den nativen Preisservices im Artikel vollständig pflegen und wirtschaftlich auswerten. Kein Schattenpreis im Artikelstamm. PRE-001–008, PRE-017/018/021, REL-005 (Kostenquelle), weitere Varianten-/Artikel-/UI-IDs aus Katalog.

## UX – integrierter Artikelbereich
Ergänze links im Artikeldetailbaum „Preise & Kalkulation“ mit Unterpunkten:
- Übersicht: gültiger Standard-VK netto/brutto (Steuer-/Währungskontext), gewählte Kalkulations-EK-Basis mit Herkunft, Rohertrag, Marge, Aufschlag; Datum, Menge/Einheit und Kontext wählen. Unbekannte Werte als „nicht verfügbar“ mit Begründung.
- Verkaufspreise: je Preisliste gültiger, zukünftiger, historischer, ggf. abgeleiteter Wert; direkt in nativen gemeinsamen Editor wechseln/bearbeiten, Listen/Staffeln, Status, UVP, Floor, Aktionszeitraum, Kanal, Währung. Neue Liste oder Regel über autorisierten Standarddialog anlegen; keine direkte Nebenstruktur.
- Einkaufspreise: Lieferantenbezugsquellen mit Preisen, Staffeln und relevanten Konditionen; vorhandenen Artikel-EK-Vergleich/Bezugsquellen verlinken/einbetten, gemeinsame Editoren. Bevorzugte Quelle vs. billigste sichtbar. Keine duplizierten Eingaben.
- Kundenkonditionen: Kundengruppen-/Rabattmatrix, spezifische Sonderpreise und interaktive autorisierte Preisvorschau (Kunde, Menge, Datum, Einheit, optional Kanal/Währung), Herkunft transparent.
- Kalkulation: frei wählbare EK-Basis, Referenzmenge, variable Kosten optional, VK-Eingabe und Zielmarge bzw. Aufschlag, Preisrundungsprofil, Preisfloor, Vorschau einer neuen Preisrevision. Erst bewusste autorisierte Veröffentlichung ändert wirksame Werte.
- Preishistorie: zeitliche Revisionen (VK und EK getrennt nach Leserechten) und betroffene Listen/Quellen/Actor, alte Werte lesbar, Filter.

Bestehende Standard-/Voll-/Schnellansicht, ArticleSections, Studio-Editor, Dirty-/Unsaved-Dialoge prüfen. Kein unbemerkter Verlust anderer Article-Entwürfe bei Kontextwechsel. PR06 vervollständigt Studio und Listenintegration; bereits jetzt in Standardansicht vollständig nutzbar und sichtbare Rechte/Module beachten.

## Kalkulation und Fachlogik
1. Nutze PR02-Kostenvertrag und PR03-Preisquote. Manuell festgelegte Kalkulationsbasis mit dokumentiertem Anlass, Währung, Einheit und Version nur für Kalkulation, nicht abgeleitete Einkaufsbelege. Keine „echte“ Finance-COGS beim Fehlen von Daten. Aktuelle, letzte und Durchschnitts-EK klar getrennt. Valide Quellen und Preise nicht redundant persistieren.
2. Implementiere serverseitig exakte Rohertrags-/Marge-/Aufschlagsformeln und Grundpreis; bei fehlender Steuer-/Kostenbasis transparent unavailable; bei EK=0 Aufschlag nicht definieren, bei VK=0 keine Marge; tatsächliche Deckungsbeiträge nur mit vollständig definierten variablen Kosten. Zielmargen-/Aufschlag-Vorschau, Round-to-Price-Endung, Mindestmarge/Preisfloor und autorisierte Veröffentlichung nur über Sales-Vertragsdienst. Rounding-Auswirkungen explizit sichtbar. Margenwarnung/-sperre nach konfigurabler Regel und Kostenverlässlichkeit.
3. Varianten: bestehende Vererbungs- und konkrete SKU-Verträge nutzen. Pro Preiswert/-liste explizit erben/überschreiben/ausschließen/reset; Abhängigkeiten, Revisionen, Quellen und Invalidierung. Preisvererbung wirkt bei neuen Preisentscheidungen, nicht auf historische Belege. Eigene Lieferantenquellen nur bewusst zuordnen, keine automatische Parent-EK-Vererbung.
4. Handelssets: versionierte native Stückliste; explizite Kalkulation mit Kostenbasis und Menge pro Komponente, nachvollziehbarer Gesamt-EK, optionale Zusatzkosten und fehlende Positionen. Eigener Set-VK und als Vorschlag alternative VK-Summe, kein automatisches Umstellen eines aktiven Setpreises. Ältere Beleg-Sets unverändert. Kein Eingriff in Reservierung, Warenbewegung oder Stückliste allein durch Kalkulation.
5. Single canonical quote/preview: Artikelwerte aus den nativen Diensten, zügige aggregierte paginierte Lesemodelle ohne Scope-Leaks/N+1; Projektkontext, Menge/Datum/Einheit, Quote-Fingerprint, Stale-Warnung, Aktualisierung nach Preisänderung. EK-, Margen- und VK-Rechte getrennt; Preise nie via eingeschränkter Artikeldetail-API preisgeben.

## Abnahme
- Beispiel EK 40, VK 100 −15 % = 85; Rohertrag 45; Marge 52,94 %, Aufschlag 112,50 %. Zielmarge 20 % auf 40 = 50; Aufschlag 20 % = 48. Währungs- oder Einheitskonflikt, fehlende Kosten/Steuer, null- und Randwerte korrekt behandeln; Netto-/Brutto-Sicht mit konfigurierter Teststeuer.
- Artikel und zentrale Preise bearbeiten dieselbe Preisrevision: nach Änderung im Artikel ist zentrale Sicht identisch; stale edit wird verweigert; Rückkehr aus Dialog ohne Verlust anderer ungespeicherter Daten; Historie zeigt beide Revisionen.
- Parent 100, Variante erbt, Variant-Override 80, Reset erbt, Parent-Update 110 wirkt nur auf neue Entscheidung; bewusster Ausschluss ergibt kein Preis, keine heimliche Vererbung. Sibling/anderes Projekt unverändert.
- Set A 2×12 + B 1×16 + 5 Zusatzkosten = 45; bei fehlendem B kein scheinbar gültiger EK. Eigener Set-VK 75 → 30 Rohertrag. Bei Preis/Kostenänderung Stücklistenversion korrekt, historischer Beleg bleibt unverändert.
- Browser-Abnahme Artikelbaum, Preisübersicht, VK-/EK-Pflege, Konditionen, Kalkulationsdialog, Historie, Varianten und Set; Rechte (kein EK im Sales-only, kein VK im unberechtigten Inventory, keine Marge durch Filter). Layout/Keyboard/Phone und gemeinsame Abnahme 02.

Fertig, wenn der Artikel vollständig nutzbarer Preis-Pflege-Einstieg ist und serverseitig belegte Kalkulationen, Varianten und Sets keine parallelen Preiswerte erzeugen.
