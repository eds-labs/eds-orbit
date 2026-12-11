# AP08 — Verkauf und Auftragsbearbeitung

**Aufgabenpaket v2.0 · 11.12.2026 · EDS Orbit · für Mario**

47 kurze Teil-APs; dieselben IDs wie in v1.0. Orbit Studio ist ab dem ersten UI-Task verbindlich integriert.
Ein Durchlauf bearbeitet genau einen Teil-AP vollständig. Der gewählte
Tabellenarbeitsplatz aus Variante 1 bleibt der ausgelieferte Standard.

**Dieses ZIP ersetzt v1.0 vollständig.** Nicht in den alten Aufgabenordner hineinmischen. Wenn v1 bereits bearbeitet wurde, alten STATUS/Evidence und Commits sichern; AP08.00 gleicht den Ist-Stand ab ohne Datenverlust. Keine erledigte Fachlogik neu bauen, Studio-Gates jedoch nachweisen.

## Start in Codex

1. Alten v1-Aufgabenordner (falls vorhanden) samt Status und Evidence sichern; nicht die Ordner vermischen. Den neuen Ordner `orbit-erp-ap08` aus dem ZIP nach
   `docs/erp/requirements/` im vorhandenen Repository entpacken.
2. [START-TASK.md](START-TASK.md) an Codex übergeben. Erster Lauf: **AP08.00**.
3. Nach einem vollständigen Abschluss einen frischen Durchlauf mit
   [WEITER-TASK.md](WEITER-TASK.md) starten. Bei Bedarf eine konkrete ID nennen.

```sh
python3 docs/erp/requirements/orbit-erp-ap08/validate_package.py --next
```

Dieser Befehl prüft die Paketstruktur und gibt nur den aktuellen bzw.
nächsten Task samt seinen Referenzen aus. Codex muss nicht das gesamte
Paket als Kontext lesen. `--task AP08.12` wählt ausdrücklich einen
konkreten Task; fehlende Vorgänger werden angezeigt und nicht umgangen.

## Was vollständig bedeutet

Ergebnis umgesetzt, benötigte Daten-/Backend-/UI-Änderungen fertig,
relevante Fachtests, Studio-Integration je betroffener View und Repo-Gates belegt, Reviewbefunde behoben,
Status und lokaler Commit vorhanden. Dann endet der Durchlauf.
Unveränderte Schichten müssen nicht künstlich bearbeitet werden.

Bei einem echten Blocker bleibt der Task `BLOCKED`. Ein vorhandenes
Mockup, eine Mock-API oder ein nicht getesteter Button ist kein
Fertigstellungsnachweis. [REGELN.md](REGELN.md) enthält die einmaligen Regeln.

## Arbeitsbereiche

| Bereich | Teil-APs |
| --- | --- |
| Repo-Delta und Einordnung | 00 |
| Arbeitsplatz, Direktentwurf, Editor und Kontextwechsel | 01–06 |
| Einheiten, Angebote, Freigabe und Änderungen | 07–10 |
| Reservierung, Lieferung, Stapel, Rückstände und Beschaffung | 11–16 |
| Rechnungsbezüge, Teil-/Sammelrechnung, Leistung, Direktverkauf | 17–21a |
| Zahlungen, Anzahlungen, Schlussrechnung und Korrektur | 22–25 |
| Teilretoure, Prüfung, Ersatz und Erstattung | 26–29 |
| Belegfluss, Cockpit und Kundenakte | 30–32 |
| Profile, Freigaberegel, Automatik und Versand | 33–36 |
| E-Rechnung, Commerce und Vertreter | 37–40 |
| MCP-Lesefunktionen und zwei Vorschlagsaktionen | 41–42 |
| Wiederkehrende Aufträge und Projektmeilenstein | 43–44 |
| Zusammenhängende Kernabnahme und ehrlicher Gesamtstatus | 45 |

Die sechs Erweiterungen 37–40 und 43–44 haben teils externe
Fach-/Modulvoraussetzungen. Sie bleiben im Paket und werden separat
nachgewiesen; eine bestandene Kernabnahme darf sie nicht als erledigt ausweisen.
Auch in Kern-APs wie Anzahlungen muss eine benötigte Finance-Regel belegt sein.

## Bestand und Referenzen

Der historische Sales-Quellcode-Abgleich basiert auf
[main `5548e51a`](https://github.com/eds-labs/eds-orbit/blob/5548e51a88443c3e3f56c236587f73241d43d4b4/AGENTS.md) vom 06.12.2026.
Angebote, Teilreservierungen, Teillieferungen und Finance-Übergabe sind bereits
vorhanden. Der [Repo-Abgleich](REPO-ABGLEICH.md) beschreibt konkrete
Erweiterungspunkte. Er ist eine statische Analyse, kein Test- oder Produktionsnachweis.
Der Studio-Delta-Abgleich vom 11.12.2026 basiert auf `799b5db33c5faaab2be438f1d12993ca8eecf4a7` (Studio 01–07); AP08.00 prüft sämtliche aktuellen Fachverträge erneut.

[REFERENZEN.md](REFERENZEN.md) ordnet alle 13 Originalbilder ein:
4 primäre Einzelansichten, 7 ergänzende Collagen und 2 archivierte Alternativen.
Die zehn Konzepte sind abgestimmt; Bildzahlen und Collagendetails sind keine
verbindlichen Daten-/Buchungsregeln.

## Orientierung

- [TASK-INDEX.md](TASK-INDEX.md): gesamte Reihenfolge und Abhängigkeiten.
- [STUDIO-INDEX.md](STUDIO-INDEX.md): genaue Studio-Integration je Teil-AP.
- [07-studio.md](contracts/07-studio.md): gemeinsame Studio-Regeln und Gate.
- [DATENMODELL.md](DATENMODELL.md): fachliche Datenänderungen je Task.
- [ABNAHME.md](ABNAHME.md): zusammenhängende Fälle und UI-Abdeckung.
- `contracts/`: sieben gezielt verlinkte Fachverträge.
- `STATUS.json`: Ausführungsstatus; anfangs alles TODO.
- `evidence/TEMPLATE.md`: kurzer Abschlussnachweis.
- `fixtures/reference-cases.json`: konsistente synthetische Rechenfälle.

Die SQL-/Prisma-Migration entsteht im jeweiligen Teil-AP aus dem dann
aktuellen Schema. Dieses ZIP ist ein Implementierungsauftrag, kein
bereits umgesetzter oder deployter AP08-Code.


## AP08.00 execution baseline

- [Current Sales repository delta](SALES-REPO-DELTA.md)
- [Task readiness, catalog mapping and external owner gates](EXECUTION-BASELINE.md)
- [Orbit Studio registration and coverage plan](STUDIO-REGISTRATION-PLAN.md)
