# Mengen, Reservierung und Bestand

Sales-Auftragsmengen und Inventory-Bestände sind am Audit-Stand ganzzahlig.
Einheiten aus AP01 besitzen eigene Umrechnungsverträge. Geld wird über
bestehende exakte Geldfunktionen verarbeitet.

## Invarianten

Für eine normale Auftragsposition gilt:
`offen = bestellt - wirksam geliefert - wirksam storniert`.
Offen bleibt nichtnegativ. Reserviert bezeichnet nur aktuell gebundene,
noch nicht verbrauchte Bestandsmenge; ausgelieferte Mengen sind keine
Reservierung mehr. Verfügbarkeiten werden aus dem zuständigen Inventory-
Vertrag bezogen, nicht aus UI-Zählern.

Teilreservierung, Freigabe und Lieferung wirken atomar und sind gegen
Parallelzugriff geschützt. Gleiche Operation plus gleicher Request-Key
liefert dasselbe Ergebnis; geänderter Inhalt mit altem Schlüssel wird
abgewiesen. Unklarer Ausgang wird über den gespeicherten Vorgang geklärt.

Ein Lieferentwurf verändert keinen Ist-Bestand. Ein tatsächlicher
Warenausgang schreibt genau eine passende Bestandswirkung. Storno des
offenen Rests gibt nur dessen Reservierung frei. Bereits gelieferte
Mengen werden durch einen Reststorno nicht rückgebucht.

Gewerbliche Einheit und Bestandsbasiseinheit tragen einen eingefrorenen
exakten Faktor. Nicht darstellbare Bestandsbruchteile werden verständlich
abgewiesen; keine implizite Rundung oder pauschale Decimal-Migration.
Sets benutzen die vorhandene eingefrorene Stückliste und Komponentenlogik.

Eine Retoure verändert die ursprüngliche Lieferhistorie nicht und erzeugt
nicht automatisch eine neue Lieferpflicht. Eingang, Prüfung, verkäufliche
Wiedereinlagerung und Ersatzbedarf haben jeweils eigene belegte Wirkungen.
