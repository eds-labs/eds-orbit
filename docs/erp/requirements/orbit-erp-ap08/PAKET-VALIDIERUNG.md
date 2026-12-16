# AP08 v2.0 — Paketprüfung (11.12.2026)

| Prüfung | Ergebnis |
| --- | --- |
| Paketvalidator | PASS: 47 Task-Dateien, Manifest/Status, DAG, Pfade, interne Links und Studio-Zuordnungen |
| Task-IDs v1 → v2 | PASS: alle 47 identisch, neue Abhängigkeit .03 → .02 |
| Umfang | PASS: 163–225 Wörter je Teil-AP (Limit 260) |
| Bilder | PASS: 13 Originalbilder byte-identisch mit v1, Hash-/Größenprüfung |
| Rechenfixtures | PASS: 8 ursprüngliche synthetische Fälle unverändert und rechnerisch geprüft |
| Auswahlhelfer | PASS: Start .00, nach DONE nächster Task, laufender Task vor anderem aktuellen Zeiger, BLOCKED fortsetzen, fehlende Vorgänger und DONE-Wechsel abgewiesen |
| Versionsschutz | PASS: alte v1-STATUS-Datei wird abgewiesen; frische v2-Statusliste bleibt unverändert TODO |

Befehl: `python3 validate_package.py` und `python3 validate_package.py --next`.
Zusätzliche Auswahltests wurden gegen Kopien des Status im Speicher ausgeführt;
Versionsmismatch gegen eine temporäre Paketkopie. Der Validator ist lesend.

**Grenze:** Paketprüfung, keine Orbit-Implementierungs- oder Produktionsabnahme.
`--repo-root` benötigt einen echten aktuellen Checkout und wird in AP08.00 ausgeführt.
Sales-Befunde vom 06.12. bleiben historisch; Studio-Dokumentation und Registrierungsanker
wurden am 11.12. lesend abgeglichen. Der tatsächlich vorhandene lokale Fortschritt ist unbekannt.
