# AP02.8 - Geschäftspartnerakte und Integrationen

**Abhängigkeiten:** AP02.1, AP02.2, AP02.3

Lies und beachte `ARCHITEKTUR-UND-GATES.md` und `START-TASK.md`. Führe alle gemeinsamen Gates aus. Prüfe abhängige Teile einzeln; bei isoliertem Blocker unabhängige Arbeit fortsetzen.

## Primäre Requirements

| ID | Priorität | Anforderung |
|---|---|---|
| KUN-040 | P1 | Offene Posten |
| KUN-049 | P1 | Vertreter |
| KUN-052 | P1 | Gesprächsnotizen |
| KUN-053 | P2 | E-Mails |
| KUN-054 | P2 | Aufgaben |
| KUN-055 | P2 | Termine |
| KUN-056 | P1 | Angebote |
| KUN-057 | P1 | Aufträge |
| KUN-058 | P1 | Rechnungen |
| KUN-059 | P1 | Lieferscheine |
| KUN-060 | P1 | Gutschriften |
| KUN-061 | P2 | Tickets |
| KUN-062 | P2 | Reparaturen |
| KUN-063 | P2 | Garantiefälle |
| KUN-064 | P2 | Retouren |
| KUN-065 | P1 | Externe Kunden-IDs |
| KUN-066 | P1 | Verkaufskanäle |
| KUN-067 | P1 | Bestellhistorie |
| KUN-071 | P1 | Eigene Felder |
| KUN-072 | P1 | Tags |
| KUN-073 | P1 | Interne Hinweise |
| KUN-075 | P1 | Umsätze |
| KUN-076 | P1 | Zahlungshistorie |
| LIE-049 | P1 | Verträge |
| LIE-052 | P2 | Lieferzuverlässigkeit |
| LIE-053 | P2 | Qualität |
| LIE-054 | P2 | Preisentwicklung |
| LIE-055 | P1 | Eigene Felder |
| LIE-056 | P1 | Tags |
| LIE-057 | P1 | Interne Notizen |

## Ziel
Zentrale Kunden-/Lieferantenakte mit schnellen, autorisierten Verweisen auf vorhandene Fachmodule. Keine Datenduplikation, kein monolithisches CRM-Plus, keine vorgetäuschten Integrationen.

## Umsetzung
1. Source-Contract-Matrix erstellen: Angebote/Aufträge/Rechnungen/Lieferscheine/Gutschriften (Sales/Finance), offene Posten/Zahlungshistorie/Umsatz (Finance/Sales), Verträge (Contracts), Tickets (Support), Retouren (Logistics), Aufgaben/Termine (vorhandene Work-/Kalenderfunktion), E-Mails (Webmail/authorisierte Verknüpfung), Gesprächsnotizen/Interne Hinweise (eindeutig zuständiger Partner-/CRM-Owner), Reparaturen/Garantiefälle (Service AP07), externe IDs/Kanäle/Shop-Bestellhistorie (Commerce AP06), Vertreter (AP07). Nur autorisierte, begrenzte, paginierte Projektionen und echte Detail-Links; Projekt/Objekt-/Dokumentenfreigaben rechecken. Native Bestellhistorie schon jetzt, externe nur wenn verfügbar. Fehlende Module nicht aktivieren, keine Daten aus Mailboxen durchsuchen, ohne ausdrücklichen bestehenden autorisierten Link/Vertrag.
2. Gesprächsnotizen, interne Kunden-/Lieferantenhinweise, Tags, ggf. eigene Felder: bestehende getypte, scoped AP05-Mechanismen nutzen; keinen allgemeinen JSON-Mülleimer und kein dupliziertes Tag-System. Distinguiere Notizrechte von gemeinsamem Identitätszugriff. Custom Fields nur bei realem gemeinsamem Vertrag oder sauber genehmigter Vorziehung. Audit-/Änderungshistorie aus AP02.1 sicher projizieren. Datenexport/Ansichten nur erlaubte Felder. Keine automatische Verknüpfung anhand bloßer E-Mail-Adresse.
3. Kundenumsätze, offene Posten und Zahlungen aus Finance-/Sales-Eigentümer definieren: Zeitraum, Beleg-/Buchungsstatus, Stornos/Gutschriften/Teilzahlungen, Währung, as-of, Quelle, autorisiertes Drilldown. Keine Addition heterogener Währungen ohne explizite FX-Semantik. Ohne Finance-Modul keine erfundenen Nullwerte. Lieferantenkennzahlen: Lieferzuverlässigkeit (zugesagt vs. tatsächlich, Nenner/Teilmenge definieren), Qualität (echter Quality-Vertrag/Retouren als klar getrennte Metrik), Preisentwicklung (AP02.5 Historie, Einheiten/Währung). Bei fehlenden Ereignissen als nicht berechenbar kennzeichnen; keine BI-Engine AP07 vorziehen.
4. AP06/AP07-Abhängigkeiten: Vertreterzuordnung nur echter representatives-Vertrag; keine Provisionslogik. Reparatur/Garantie nicht als Support-Tickets vortäuschen. Commerce-IDs und Verkaufskanäle nur aus echter Source-Mapping-Autorität; keine neuen kanalabhängigen FKs ohne Owner. Wenn Provider fehlt, Integrationsverhalten/Vertragsanforderung dokumentieren und ID offen lassen. Bestehende Rollen-/Stammdatenverwaltung bleibt bedienbar.
5. UI: gemeinsame Partnerakte im linken Detailbaum, untere Schnell-Tabs für häufig genutzte zulässige Details. Kunden: Übersicht, Aktivitäten/Notizen, Angebote, Aufträge, Lieferungen, Rechnungen, Zahlungen usw. Lieferant: Bezugsquellen, Bestellungen, Lieferungen, Verträge, Preisentwicklung, Notizen usw. Nur echte verfügbare Inhalte anzeigen; klarer unavailable-Zustand, kein irreführender 0-Badge. Keine CRM-Dokumentbytes oder Finance-Sensitivdaten ohne Quellberechtigung. Paging, Filter, Berechtigungswechsel, Deep Links, Audit.

## Abnahmetests
- Verschiedene Modulaktivierungen und Rollen: Kunde bleibt auffindbar, nicht lizenzierte Bereiche verbergen oder klar sperren; keine Counts/Links/Datenleaks. Portalbenutzer bekommt keine internen Aktenrechte.
- Native Sales-/Finance-/Logistics-/Contracts-/Support-Ereignisse mit echten synthetischen Fixtures, Projektionen und Navigation. Historie trotz Partnerarchivierung, verweigerte fremde IDs/Dateien und widerrufene Freigabe. Notizen/Tags/eigene Felder nur autorisiert.
- Umsatz/offene Posten/Teilzahlungen/Korrekturen anhand definierter Quelle nachrechnen, keine Währungsmischung; Liefertermin und Preisentwicklung reproduzierbar, fehlende Daten nicht als 0.
- Fehlende AP06/AP07-/AP05-Provider als offener Layer in Matrix; keine Fake-Provider. Optionalen Source-Contract und MCP-Feldrechte testen, soweit echte Funktionen vorhanden.

## Abhängige oder sensible Requirements

- **KUN-040** (Finance / Sales): Autorisierte Quellprojektionen, definierte Währung und Korrekturen; ohne Quelle keine Nullwerte.
- **KUN-049** (AP07 / representatives): Vertreterzuordnung nur mit realem Modulvertrag; keine Provisionslogik in AP02.
- **KUN-053** (Mail / Work / Kalender / Support / Logistics / Contracts): Jeweils vorhandenen fachlichen Vertrag verwenden; fehlende Quelle explizit unavailable.
- **KUN-054** (Mail / Work / Kalender / Support / Logistics / Contracts): Jeweils vorhandenen fachlichen Vertrag verwenden; fehlende Quelle explizit unavailable.
- **KUN-055** (Mail / Work / Kalender / Support / Logistics / Contracts): Jeweils vorhandenen fachlichen Vertrag verwenden; fehlende Quelle explizit unavailable.
- **KUN-061** (Mail / Work / Kalender / Support / Logistics / Contracts): Jeweils vorhandenen fachlichen Vertrag verwenden; fehlende Quelle explizit unavailable.
- **KUN-062** (AP07 / service): Nur autorisierte Serviceprojektion, keine Reparatur-/Garantie-Engine.
- **KUN-063** (AP07 / service): Nur autorisierte Serviceprojektion, keine Reparatur-/Garantie-Engine.
- **KUN-064** (Mail / Work / Kalender / Support / Logistics / Contracts): Jeweils vorhandenen fachlichen Vertrag verwenden; fehlende Quelle explizit unavailable.
- **KUN-065** (AP06 / commerce): Kanal- und externe Kunden-ID-Mappings beim Commerce-Eigentümer; nur echte Referenzen konsumieren.
- **KUN-066** (AP06 / commerce): Kanal- und externe Kunden-ID-Mappings beim Commerce-Eigentümer; nur echte Referenzen konsumieren.
- **KUN-067** (Sales / AP06): Native Bestellhistorie zuerst; externe Bestellungen erst mit freigegebenem Commerce-Vertrag.
- **KUN-071** (AP05): Gemeinsame Custom-Field-Infrastruktur nutzen; bei Fehlen gezielte AP05-Vorziehung nur nach Repo-Regeln, sonst partial.
- **KUN-075** (Finance / Sales): Autorisierte Quellprojektionen, definierte Währung und Korrekturen; ohne Quelle keine Nullwerte.
- **KUN-076** (Finance / Sales): Autorisierte Quellprojektionen, definierte Währung und Korrekturen; ohne Quelle keine Nullwerte.
- **LIE-049** (Mail / Work / Kalender / Support / Logistics / Contracts): Jeweils vorhandenen fachlichen Vertrag verwenden; fehlende Quelle explizit unavailable.
- **LIE-052** (Purchasing / Quality): Kennzahlendefinition und vorhandene Ereignisse/Qualitätsvertrag erforderlich; keine simulierten Ist-Kennzahlen.
- **LIE-053** (Purchasing / Quality): Kennzahlendefinition und vorhandene Ereignisse/Qualitätsvertrag erforderlich; keine simulierten Ist-Kennzahlen.
- **LIE-055** (AP05): Gemeinsame Custom-Field-Infrastruktur nutzen; bei Fehlen gezielte AP05-Vorziehung nur nach Repo-Regeln, sonst partial.

## Nachweise / Abschluss

Dokumentiere dieses Paket in `docs/erp/requirements/ap02-8-partnerakte.md` (bei AP02.9 zusätzlich die oben genannte Review-Datei). Aktualisiere die zugehörigen vierlagigen Status-Einträge und `ap02-progress.md`, führe gemeinsame Gates aus und committe den geprüften Diff lokal. Nicht umgesetzte oder nicht verifizierte Layer mit konkretem Blocker/Follow-up versehen.
