# Eigentümer und optionale Integrationen

| Fachobjekt | Zuständigkeit |
| --- | --- |
| Angebot, Auftrag, Liefermenge, ausgestellte Verkaufsrechnung | Sales |
| Identität und Stammdaten eines Geschäftspartners | CRM-Grundvertrag |
| Artikel, Varianten, Einheiten, Bestand, Reservierungswirkung | Inventory |
| Bezugsquelle, Lieferantenbestellung, Beschaffung | Purchasing |
| Sendung, Transportverfolgung, physische Retoure | Logistics |
| Forderung, Zahlung, Guthaben, Geldkorrektur | Finance |
| Preisregel und Preisermittlung | bestehender bzw. AP03-Preisvertrag |
| Externe Kanäle/IDs und unabhängiger Connector | AP06 Commerce |
| Vertreterzuordnung und Provision | AP07 Representatives |

Modulinterne Tabellen werden nicht durch fremde Module direkt beschrieben.
Deklarierte Verträge und Registry verwenden. Workspace-/Projekt-Isolation,
Modulverfügbarkeit, Lizenz, Aktivierung und Rollen bleiben separate
serverseitige Prüfungen – auch in Jobs, Exports und MCP.

Sales mit Dienstleistungen muss ohne Inventory funktionieren. Die bereits
unterstützte Ausgabe ohne Finance samt späterer Übergabe bleibt erhalten.
Fehlende optionale Module dürfen sichtbare Historie gemäß bestehender
Rechtepolitik erhalten, aber keine neuen fremden Schreibrechte erzeugen.

Commerce-Auftragsimport und Übernahme einer externen Reservierung sind
getrennte Operationen. Die unabhängig laufende Anwendung braucht definierte
Bestandsbudgets bzw. eindeutige Reservierungsautorität, Revision,
Ablauf/Verbrauch und Reconciliation. Keine naive doppelte Reservierung und
kein Offline-Verkauf auf unbegrenzt veraltetem Bestand.

Representatives bleibt Eigentümer wirksamer Zuordnung und Provisionsregel.
Ein interner Sales-Bearbeiter ist kein provisionsberechtigter Vertreter.
AP08 liefert unveränderliche Referenzen und Ereignisse; keine neue
Provisionsbuchhaltung.

Erweiterungen mit fehlendem autoritativem Vertrag dürfen als `BLOCKED`
enden. Ein lokaler Fake prüft einen Adaptervertrag, ersetzt aber keinen
produktiven Provider und keinen fehlenden fachlichen Eigentümer.
