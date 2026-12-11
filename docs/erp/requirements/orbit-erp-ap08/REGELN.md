# Gemeinsame Arbeitsregeln

## Ein Auftrag, ein fertiges Ergebnis

- Ein Codex-Durchlauf bearbeitet genau einen Teil-AP. Ein vorhandener
  `IN_PROGRESS`- oder ungelöster `BLOCKED`-Eintrag wird zuerst behandelt.
- Der Task beschreibt einen nutzbaren fachlichen Schritt. Alle dafür
  notwendigen Schichten gehören dazu; unveränderte Schichten müssen nicht
  künstlich bearbeitet werden.
- Ein Lieferentwurf darf als Entwurf fertig sein. Ein als lieferfähig
  beworbener Button ohne echte Buchung oder mit Demo-Erfolg darf es nicht.
- Keine späteren APs vorziehen, um den aktuellen Task halb fertig zu lassen.
  Ein unvermeidbar größerer Scope wird vor seiner Umsetzung als Planänderung
  dokumentiert, nicht währenddessen still gekürzt.
- Normale reversible Detailentscheidungen selbst treffen. Keine
  Zwischenabnahme nach Planung, Migration, Backend oder UI verlangen.

## Orbit Studio — kein nachträglicher Umbau

Für jeden Task gilt der gezielt zugeordnete [Studio-Vertrag](contracts/07-studio.md).
Die freigegebene Variante 1 wird als Standardlayout ausgeliefert. Betroffene
Views, Felder, Tabellen, native Komponenten, Profile und Tests gehören zum
selben Teil-AP; keine parallelen Preferences oder Studio-Neuentwicklung.
Geschäftslogik, Berechtigungen und Buchungen bleiben in den Fachmodulen.

Bei Übernahme eines begonnenen v1-Pakets: Status/Evidence zuerst sichern,
AP08.00 als v2-Reconciliation durchführen und jeden alten DONE-Status anhand
seiner vorhandenen Nachweise plus neuer Studio-Gates bewerten. Vorläufer und
abhängige Nachweise bei Wiederöffnung nachvollziehbar aktualisieren.

## Kontext und Zusammenarbeit

Nur aktuellen Task, relevante Vertragsdateien und passende Bildreferenz laden.
Der Repo-Ist-Abgleich ist ein Einstieg; der aktuelle Code hat Vorrang vor
alten Statusberichten. Vor jedem Teil-AP Branch, HEAD, Änderungen und die
wirklich vorhandenen Abhängigkeiten prüfen.

Subagenten dürfen Analyse, disjunkte Teiländerungen und unabhängiges Review
**innerhalb desselben Teil-APs** übernehmen. Lead führt Schema, Migrationen,
API-Verträge und Status zusammen. Keine parallel gestarteten Folge-APs.

Repository-Dokumentation und Codekommentare auf Englisch; Aufgabenbrief und
Kommunikation mit Mario auf Deutsch. Bestehende Repo-Skills gelten.

## DONE bedeutet

1. Alle Task-Abnahmepunkte funktionieren im echten lokalen Anwendungspfad.
2. Betroffene Rechte, Mandanten, Modulaktivierung und Fehlermeldungen geprüft.
3. Relevante Fachtests und die vorgeschriebenen Projekt-Gates ausgeführt;
   UI im Browser geprüft, wenn betroffen. Fehlende Pflichtnachweise ergeben
   `BLOCKED`, nicht `DONE`. Fachliche N/A-Aussagen begründen.
4. Reviewbefunde im Scope behoben. Migrationen isoliert geprüft;
   unveränderliche Altbelege und Bestand bleiben nachvollziehbar.
5. Betroffene Studio-Gates erfüllt und Coverage/Nachweise aktualisiert; unveränderte Views begründet N/A.
6. Abschlussdatei in `evidence/` nach Vorlage, Status aktualisiert,
   geprüfter eigener Diff lokal committet. Implementierungscommit im
   Abschlussnachweis festhalten; eine nötige Statusnachführung darf einen
   separaten Dokumentationscommit erhalten.
7. Ergebnis berichten und Durchlauf beenden.

Keine pauschale Komplettverifikation ganzer Katalog-IDs durch einen schmalen
Teil-AP. Implementiert, lokal geprüft, gemergt, deployed und live abgenommen
sind getrennte Aussagen.

## Scope und reale Freigaben

Dieses Paket bereitet lokale Implementierung und synthetische Tests vor.
Keine Produktionsausführung ist dadurch genehmigt. Vor einem Push nach
`main` die bestehende Autorisierung prüfen: laut geprüftem `AGENTS.md`
löst dieser Push ein Deployment aus. Zulässige lokale Arbeit vollständig
fertigstellen, bevor eine tatsächlich nötige Produktivfreigabe angefragt wird.

Fehlende fachliche Provider oder Pflicht-Gates nicht durch Platzhalter
ersetzen. `BLOCKED` mit Befund, Restumfang und Lösungsvoraussetzung berichten.
Ein Wechsel zu einem anderen Teil-AP erfolgt dann nur in einem neuen,
ausdrücklich passenden Auftrag.
