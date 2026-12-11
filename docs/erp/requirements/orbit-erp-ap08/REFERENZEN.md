# UI-Referenzen und Rangfolge

Alle 13 hier enthaltenen PNG-Dateien wurden visuell geprüft und unverändert
übernommen. Es sind generierte Konzeptbilder, keine Screenshots der
implementierten Anwendung. Die Originalnamen/Hashes stehen in
[references/manifest.json](references/manifest.json).

**Verbindlich:** bestätigtes Layout Variante 1 und schriftlich abgestimmter
Fachflow. Bestehende Orbit-Skills `orbit-ui-ux` und `orbit-erp-ui`
sowie aktuelle Komponenten/Tokens bestimmen die Implementierung.

## Zehn abgestimmte Konzepte

| Konzept | Passende Bildquelle | Umsetzungs-APs |
| --- | --- | --- |
| 01 Auftragsübersicht | [Primäre Einzelansicht](references/primary/01-order-workspace.png) | 01–03, 13 |
| 02 Auftragsakte | [Primäre Einzelansicht](references/primary/02-order-record.png) | 02, 09–11 |
| 03 Belegeditor | [Ergänzende Collage](references/supplementary/03-editor-assistant-board.png) | 04–08, 18–21a |
| 04 Folgebeleg-Assistent | [Ergänzende Collage](references/supplementary/06-sales-document-board.png) | 12–14, 18–20 |
| 05 Grafischer Belegfluss | [Primäre Einzelansicht](references/primary/05-document-flow.png) | 17, 30 |
| 06 Verkaufscockpit | [Ergänzende Collage](references/supplementary/08-cockpit-backlog-board.png) | 31 |
| 07 Kundenverkaufsakte | [Primäre Einzelansicht](references/primary/07-customer-sales.png) | 32 |
| 08 Klärung/Rückstände | [Ergänzende Collage](references/supplementary/09-backlog-assistant-board.png) | 15–16 |
| 09 Retouren/Korrekturen | [Ergänzende Collage](references/supplementary/10-returns-profiles-board.png) | 25–29 |
| 10 Prozesskonfiguration | [Ergänzende Collage](references/supplementary/11-process-configuration-board.png) | 33–35 |

Die [Gesamtübersicht](references/supplementary/04-all-concepts-board.png)
ist nur Orientierung. Sechs Bereiche besitzen keinen separaten finalen
Einzelscreen; ihre freigegebene Interaktionsidee wird durch die jeweiligen
Task-Kriterien und [UI-Regeln](contracts/01-ui.md) konkretisiert.

Die zwei ursprünglichen Alternativen unter `references/archive/` gehören
nicht zum normalen Codex-Kontext. Ihre Kartendashboards, Kanban- und
violetten Layoutvarianten sind nicht die ausgewählte Arbeitsoberfläche.

## Nicht aus den Bildern übernehmen

- Übersicht/Akte zeigen teils „6/10“ aus einer einzelnen Position als
  Gesamtfortschritt, obwohl weitere Positionen existieren.
- Kopfwerte, Positionssummen und Zahlungsbasen widersprechen sich.
- Der Belegfluss zeigt 6+4 von 10 als gebucht, trägt aber „Teilgeliefert“.
- Kundenliste mischt Angebote, Aufträge, Lieferscheine und Rechnungen.
  Deren Summen sind kein Umsatz und keine offenen Posten.
- Collagen zeigen teilweise lange Pflichtassistenten und Diagramme.
  Bestätigt sind der schnelle Standardweg und ein aufgabenbezogenes Cockpit.
- „Zahlung optional“ im Prozessprofil darf keine Forderung oder Prüfung
  beseitigen. Retoureneingang, Freigabe, Erstattung sind getrennte Aktionen.

Fachlich korrekte synthetische Beispiele stehen in
[fixtures/reference-cases.json](fixtures/reference-cases.json).
