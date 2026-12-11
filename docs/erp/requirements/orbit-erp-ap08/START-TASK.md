# Codex-Startauftrag — AP08 v2.0 / genau ein Teil-AP

Repository `eds-labs/eds-orbit`; Paket unter `docs/erp/requirements/orbit-erp-ap08/`.

1. Nur das Paket v2.0 verwenden. Bestehende AP08-Arbeit, STATUS und Evidence vor Ersatz sichern und gegen HEAD abgleichen; nichts zurücksetzen oder überschreiben. Lies `AGENTS.md` und `REGELN.md`.
2. `python3 <Paket>/validate_package.py --next` (oder `--task AP08.xx`) ausführen. Erster Lauf ohne bisherige Arbeit: AP08.00. Vorgänger/Studio-Stand gegen Code prüfen.
3. Nur den ausgegebenen Task und seine gezielten Referenzen lesen. Nicht alle Tasks/Mockups laden.
4. Genau diesen Teil-AP vollständig umsetzen: erforderliche DB-/API-/UI-Arbeit, **Studio-Integration der betroffenen Views im selben Task**, Tests, Review und Korrekturen. Variante 1 bleibt der Standard. Bestehende Studio-01–07-Verträge nutzen. Fachaktionen bleiben nativ.
5. Abschluss nach `REGELN.md`: Evidence, STATUS und geprüfter lokaler Commit. Danach Durchlauf beenden und nächste ID nennen. Keine Folge-APs im selben Durchlauf.

Bei Blocker: keine Platzhalter/kein DONE. Fehlende Voraussetzung konkret dokumentieren. Kein Push/Deploy/Produktivmigration ohne geltende Freigabe. Bereits umgesetzte v1-Teile nicht erneut blind implementieren; AP08.00 bewertet sie nach v2-Gates.
