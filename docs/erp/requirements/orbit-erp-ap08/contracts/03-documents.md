# Belege, Zuordnungen und Revisionen

Sales bleibt Eigentümer von Angebot, Auftrag, Lieferung und ausgestellter
Rechnung. Historische `FinanceSale*`-Namen und alte URLs werden kompatibel
weitergeführt. Ein Entwurf, eine Freigabe, eine Ausgabe und eine buchhalterische
Buchung sind unterschiedliche Zustände.

Jede Quell-/Zielzuordnung enthält mindestens Scope, stabile Beleg- und
Positionsreferenzen, Menge und Einheit sowie die wirksame Revision.
Kopfverweise allein reichen bei Teil- und Sammelvorgängen nicht.
Der Graph liest diese Beziehungen; eine zweite frei editierbare Wahrheit
ist ausgeschlossen.

## Festschreibung

Ausgestellte Fassungen frieren Partei, Adressen, Artikeltexte, Einheiten,
Preise, Steuerergebnis, Konditionen, Sprache und Aussteller ein.
Die Auftragsbestätigung ist eine Ausgabe einer Auftragsrevision.
Änderungen an Stammdaten überschreiben keine historischen Dokumente.

Bei Rechnungen ist am Audit-Stand `deliveryId` Pflicht und je Projekt
eindeutig. Die Erweiterung auf mehrere Quellen braucht additive,
rückwärtskompatible Zuordnungen, überprüften Altbeleg-Backfill und einen
fortbestehenden Legacy-Lesepfad. Alte Nummern, PDFs und Hashes bleiben gleich.
Keine fingierte Lieferung für eine reine Direkt-/Leistungsabrechnung.

Rechnungsentwürfe können konkurrieren; nur tatsächlich ausgestellte,
wirksame Allokationen verbrauchen abrechenbare Menge. Ausgabe sperrt und
prüft die Quellen erneut. Storno/Korrektur öffnet eine Menge nur über einen
explizit fachlich zulässigen Korrektur- und Neuberechnungsbezug.

## Sammeln

Gemeinsamer Kunde allein genügt nicht. Projekt, Aussteller, Empfänger,
Währung, Steuer-/Abrechnungsprofil, Adressfassung, relevante Zahlungs- bzw.
Lieferbedingungen und Datumsregeln müssen kompatibel sein. Abweichungen
erklären und Gruppen trennen. Herkunft bleibt pro Position sichtbar.
