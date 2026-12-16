# Zusammenhängende Abnahmefälle

Diese Fälle werden jeweils im zuständigen Teil-AP geprüft und in AP08.45
gezielt integriert. Beträge sind synthetisch; 19 % dienen als Rechenfixture,
nicht als Vorgabe für einen realen Aussteller.

| Fall | Eingabe/Aktion | Erwartung | Teil-APs |
| --- | --- | --- | --- |
| A1 Direktauftrag | Kunde, 10 Stück à 100,00 netto, 19 % | Entwurf speicherbar; Freigabe/AB ohne fiktives Angebot | 04–09 |
| A2 Teil-/Restlieferung | Von 10 zuerst 6 reservieren/liefern | 6 geliefert, 4 offen, konsumierte Reservierung 0; Rest später genau einmal | 10–12 |
| A3 Teilrechnung | Von gelieferten 6 zuerst 4, dann 2 berechnen | 476,00 + 238,00 brutto; Restlieferung 4 später 476,00; Gesamt 1.190,00 | 17–19 |
| A4 Sammelrechnung | Zwei kompatible Lieferungen oder Aufträge | Herkunft je Position; keine doppelte Berechnung; inkompatible Währung/Adresse abgelehnt | 20 |
| A5 Konkurrenz/Replay | Letzte Bestandseinheit, doppelte Ausgabe, verlorene Antwort | Eine wirksame Bindung/Buchung; eindeutiger Wiederaufnahmezustand | 11–14, 19 |
| A6 Einheiten/Leistung | 1,5 Verpackungen × 100,00, Faktor 10; separat 1,5 h | 150,00 netto und 15 Basisstücke; Leistung ohne Inventory; keine implizite Rundung | 07, 21 |
| A7 Zahlung/Korrektur | Rechnung 1.190,00, Zahlung 1.000,00, Korrektur 238,00 | Forderung 0,00, Guthaben 48,00; Zahlung bleibt; Auszahlung separat | 22, 25, 29 |
| A8 Vorkasse/Schluss | Soll-Anzahlung 357,00, erst 100,00 Eingang, dann 257,00 | Erst nach 357,00 freigegeben; Gesamtleistung 1.190,00, Rest 833,00 | 23–24, 33 |
| A9 Teilretoure | 2 zurück, 1 gut, 1 beschädigt | Nur 1 verkäuflich; Originallieferung bleibt; Ersatz/Guthaben ausdrücklich | 26–29 |
| A10 Arbeit im Kontext | Zwei Vorgänge, neuer Kunde/Artikel, zurück zur Liste | Entwürfe getrennt; Filter, Auswahl, Scroll/Fokus erhalten | 01–06, 32 |
| A11 Konfiguration/MCP | Neue Profilrevision, alter Freigabehash, doppelte Ereignisse | Keine rückwirkende Änderung; veraltete Freigabe abgewiesen; einmalige Aktion | 33–35, 41–42 |
| A12 Modul-/Rechtegrenze | Sales-Service ohne Inventory/Finance, nachträglicher Handoff | Zulässige Ausgabe bleibt; Finance später einmalig; fremde Daten verborgen | alle betroffenen APs |
| A13 Legacy-Migration | Alte Rechnung, mehrdeutige Altquelle, alte Retouren-API | PDF/Hash unverändert; Mehrdeutigkeit blockiert; neue Retoure umgeht Prüfung nicht | 17, 25–27 |
| A14 Direktverkauf | Bestandsware sofort, Leistung separat | Echte Warenbewegung einmalig; Leistung ohne fingierten Lieferschein | 21a |

## UI-Abdeckung

Die zehn Konzepte aus [REFERENZEN.md](REFERENZEN.md) werden mit echten
synthetischen Anwendungsdaten geprüft: Layout Variante 1, vollständige
Tabellenabfrage, Splitter/Tabs, Detailbaum, Editor, Folgeaktion, Graph,
Aufgabenliste, Kunde, Rückstände, Retouren und Prozessprofil.

Repo-Vorgaben für Desktop, 320/390 px, Übergang um 760 px und bei Layout-
änderungen 2560 px beachten. Hell/Dunkel prüfen, wenn Styles betroffen sind.
Relevante Fehler-/Leer-/Ladezustände und Tastaturinteraktionen einschließen.

## Studio-Abnahme (zusätzlich, in jedem betroffenen Teil-AP)

| Fall | Prüfung | Erwartung |
| --- | --- | --- |
| S1 Standard | Liste, Quick, Detail und Editor ohne Custom-Layout | Variante 1; echter Fachflow |
| S2 Custom/Restore | Spalte/Feld verschieben, erlaubten Filter ändern, publizieren und zurücksetzen | Gleiches Fachresultat, Versionierung, Historie erhalten |
| S3 Draft | Optionales Feld ausblenden, anderes ändern; Profilwechsel bei offenem Draft | Wert erhalten, Save/Discard/Cancel und Fehlerfokus funktionieren |
| S4 Profile | Vertrieb, Lager/Versand, Finance; verschiedene Nutzer/Projekte | Richtige erlaubte Views/Spalten; keine Rechte durch Profilwahl |
| S5 Fallback | Neues Flag aus, Designer-Lizenz weg, inkompatible Revision | Autorisierte native Fachbedienung ohne Designer; keine Datenverluste |
| S6 Grenzen | Verbotene Spalte/Filter, fremde ID, fehlendes Modul, stale Revision | Keine Daten-/Count-/Export-Leaks oder unerlaubte Änderungen |
| S7 Geschützte Aktionen | Designer preview/publish, Layoutwechsel; danach Fachaktion explizit | Keine Buchung im Studio; genau eine native Wirkung; PDF/Hash unverändert |

AP08.45 führt A1–A14 mit repräsentativen Studio-Standard- und Custom-Layouts aus,
prüft die Coverage aller Kernviews und die fehlenden optionalen Erweiterungen separat.
Siehe [07-studio](contracts/07-studio.md). Profile und Flags lokal testen, nicht live aktivieren.

## Umfang der Schlussabnahme

Kleine Abnahmefehler dürfen im aktuellen AP korrigiert werden. Fehlende
Fachfunktionen oder größere UI-Überarbeitungen öffnen den Ursprungs-AP
wieder und blockieren AP08.45. Keine zweite verdeckte Großimplementierung.

Erweiterungen 37–40/43–44 getrennt ausweisen:
lokaler Adapter-/Vertragsnachweis ist keine reale Provider-/Rechts-/Live-
Abnahme. Der gesamte AP08 bleibt offen, solange beauftragte Pflichtteile
nicht nachgewiesen sind. Genaue offene Voraussetzungen statt „100 % fertig“.

Vorhandene Tests sind Ausgangspunkte. Neue Ausführungsbefehle und tatsächliche
Ergebnisse in `evidence/` dokumentieren, keine übernommenen PASS-Zahlen.
