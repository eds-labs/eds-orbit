# Datenänderungen im jeweiligen Teil-AP

Konkrete Prisma-Namen und SQL-Migrationen werden beim jeweiligen Task aus
dem aktuellen Schema abgeleitet. Bestehende Tabellen/FKs behalten ihre Identität.

| Teil-AP | Fachliche Ergänzung | Grenze |
| --- | --- | --- |
| 01–03 | Sales-Listenvertrag; bestehende Studio-Präferenz- und Profilmodelle konsumieren | Filtern vor Pagination |
| 04/09 | Arbeitsentwurf, optionale Angebotsherkunft, Freigaberevision | Altauftrag/Snapshot bleiben |
| 07 | Kommerzielle Einheit, Menge, eingefrorener Faktor | Bestand exakt darstellbar; Preis je richtige Einheit |
| 10 | Versionierte offene Änderung und Stornozuordnung | Gebuchte Vorgänge nicht editieren |
| 11/12 | Zielreservierung und Lieferentwurf | Inventory bleibt Buchungsautorität |
| 14 | Lieferung mit mehreren Auftragspositionen | Eindeutige Herkunft je Warenabgang |
| 17–20 | Rechnungsposition mit Quellallokationen | Keine Überabrechnung; Legacy-Replay bleibt eindeutig |
| 21/21a | Leistungserbringung bzw. verknüpfter Sofortverkauf | Keine fiktive Warenlieferung |
| 23/24 | Anforderung, Eingang, Guthaben, Verrechnung | Anzahlung nur einmal wirksam verbrauchen |
| 25 | Originalbezogene Mengen-/Wertkorrektur | Anspruch nicht mit offenem Saldo verwechseln |
| 26/27 | Teilretoure, Eingang, Prüfung, Disposition | Kein automatischer verkäuflicher Bestand |
| 28/29 | Ersatzverpflichtung bzw. Erstattungsanspruch | Physische und finanzielle Abhilfe getrennt |
| 30–32 | Berechtigte Projektionen | Keine zweite Beleg-/Saldenwahrheit |
| 33–35 | Profilrevision, gebundene Freigabe, Ereignisidentität | Konfiguration ersetzt keine Serverprüfung |
| 36/37 | Ausgabe-/Versandreferenz bzw. Format-Export | Snapshot, Hash und Quellrechte bewahren |
| 38/39 | Externe Vorgangs-ID und Reservierungsübergabe | Genau eine autoritative Bestandsbindung |
| 40 | Gültige Vertreter-/Regelreferenz | Keine Provisionsbuchhaltung in Sales |
| 43/44 | Periodenschlüssel bzw. freigegebene Meilensteinquelle | Keine doppelte Verpflichtung/Abrechnung |

## Zuordnungsdaten

Mindestens Scope, Quellbeleg/-position, Zielbeleg/-position, exakte
Menge/Einheit, wirksame Revision und Vorgangsidentität. Werte/Steuern stammen
aus dem jeweiligen Snapshot. Bestands-, Verkaufs- und Abrechnungseinheit
nicht unbesehen gleichsetzen.

Datensatzversion schützt Bearbeitung, Idempotenzidentität die Ausführung.
Quellenprüfung und Berechtigung bleiben auch bei Wiederholung aktuell;
gleicher Schlüssel mit anderem Inhalt ist Konflikt.

## Migration

Additiv erweitern, Alt- und Neulesepfad kompatibel halten, isoliert prüfen,
Summen/Hashes vor und nach Backfill vergleichen. Herkunft nur anhand
eindeutiger Originalreferenzen rekonstruieren; Mehrdeutigkeit stoppt den
betroffenen Backfill. Angewandte Migrationen nicht verändern.

Rückfall bedeutet kompatible Code-/Datenstrategie; Finanzhistorie oder neue
wirksame Buchungen werden nicht durch destruktives Down-SQL entfernt.
Tenant-FKs, RLS und Rollen-Grants nach vorhandenen Mustern erhalten.
Datenänderung und konsumierende Funktion werden im selben Teil-AP fertig.


## Studio-Persistenz

Studio besitzt Layoutrevisionen, Profile und persönliche Darstellung. Keine Sales-eigenen
Layouttabellen oder parallelen Präferenzspeicher. Neue View-Registrierungen verwenden
stabile IDs und vorhandene Studio-Verträge. Belegwerte, Snapshots, Freigaben, Workflow-
Regeln und Mengen-/Geldzuordnungen bleiben bei den Fachmodulen. Layoutmigrationen
niemals mit Geschäftsbelegmigrationen vermischen.
