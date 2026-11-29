# Kundenarbeit im Pilot EOP #34

## Ablauf

1. Unter **Work → Aufgaben → Private Aufgabe** speichert ein Mitglied Titel, Notiz und optional eine Fälligkeit. Die Aufgabe erscheint im eigenen Board und unter „Meine Aufgaben“.
2. In der privaten Aufgabe wählt der Verfasser das Team und eine verantwortliche Person. Er trägt den Titel und Text für das Team neu ein und bestätigt die Übergabe. Die Teamaufgabe erhält eine eigene Nummer. Die private Quelle behält ihren Inhalt. Die verantwortliche Person findet die Übergabe unter „Meine Aufgaben“ und kann den Status ändern.
3. Unter **Finanzen → Kundenakten** übernimmt der CSV-Import Firmen und Ansprechpartner. Die Vorschau zeigt neue und vorhandene Kontakte. Der Import benötigt die ID eines Finance-Geschäftspartners aus demselben Projekt. Die Firmenkennung ist pro Projekt eindeutig. Ein Kontakt wird anhand der Kombination aus Firma und normalisierter E-Mail-Adresse wiedererkannt. Widersprüchliche Zuordnungen stoppen den gesamten Import.
4. In der Kundenakte legt ein Mitglied ein Dokument an, lädt eine Fassung hoch und gibt diese frei. Der Belegverweis enthält die Dokument-ID und die Versionsnummer. Eine neue Fassung startet als Entwurf. Der Verfasser kann die Freigabe einer einzelnen Fassung entziehen.
5. In Roundcube den Empfänger mit Namen und E-Mail-Adresse auswählen. Im Support das Ticket des Kunden öffnen. **Antwortvorlage** zeigt die gewählte Sprachfassung und den Betreff. **In Entwurf einfügen** übernimmt beides in den geöffneten Editor. Der Versand erfordert die übliche separate Sendeaktion.

## Rechte und Daten

- Work verwendet die vorhandene Tabelle `WorkTask`. Eine zusätzliche restriktive RLS-Policy begrenzt private Aufgaben auf den Verfasser und übergebene Aufgaben auf Verfasser und aktuelle Mitglieder des Zielteams. Die Projekt- und Modulberechtigungen gelten zusätzlich. Dienste ohne interaktiven Lesekontext sehen ausschließlich die bisherigen Projektaufgaben. Die Übergabe läuft mit der Prüfung auf eine vorhandene Übergabe, der Erstellung der Kopie und der Zuweisung in einer Projekttransaktion.
- Der Finance-Adapter verwaltet Firmen, Kontaktpersonen und Belegverweise im Projekt. Der CSV-Schlüssel ist unabhängig vom Firmennamen. Der Import greift auf den gewählten Geschäftspartner lesend zu und lässt gebuchte Belege unangetastet.
- Platform Files verschlüsselt die Originaldateien und prüft beim Download Integrität und SHA-256. Jede Version erhält eine eigene Datei. Die Datenbankrolle der Anwendung darf an einer Versionszeile nur das Freigabefeld ändern. Andere Projektmitglieder benötigen Finance-Leserecht und eine aktive Freigabe. Für die Pflege der Versionen benötigt der Dokumentverfasser Finance-Schreibrecht.
- Die veröffentlichte Pilotvorlage `document-receipt` enthält die Varianten Deutsch und Englisch. Roundcube erhält sie über die vorhandene Session-Brücke für ein zum Verfassen berechtigtes Postfach. Support prüft das Antwortrecht und verwendet Name und Korrespondenzadresse des geöffneten Ticketkontakts. Fehlende Werte bleiben in der Vorschau markiert. Die Editoren übernehmen Klartext. Der Editor bewahrt Änderungen am Entwurf bei einem Sprachwechsel in der Vorschau.

## HTTP-Schnittstellen

Alle öffentlichen Routen unten liegen unter `/api/projects/:projectId`.

| Aktion | Route |
| --- | --- |
| Private Aufgabe anlegen | `POST /work/personal-tasks` |
| Einmalige Übergabe mit `confirmed: true`, Team, Verantwortlichem und freigegebenem Text | `POST /work/personal-tasks/:id/handoff` |
| Sichtbare Aufgaben und eigene Zuweisungen | `GET /work/tasks`, `GET /work/tasks/:id`, `GET /work/my` |
| Status einer Aufgabe ändern | `PATCH /work/tasks/:id` mit `status` und `expectedVersion` |
| Firmen, Kontakte und sichtbare Versionen lesen | `GET /finance/clients` |
| CSV-Vorschau oder Import | `POST /finance/clients/import` mit `csv` und `confirm` |
| Dokument für eine Firma anlegen | `POST /finance/client-documents` |
| Neue Fassung aus Binärdaten speichern | `POST /finance/client-documents/:id/versions` |
| Freigabe einer bestimmten Version ändern | `PUT /finance/client-documents/:id/versions/:number/release` |
| Gebundene Fassung herunterladen | `GET /finance/client-documents/:id/versions/:number/file` |
| Support-Vorschau für ein Ticket laden | `GET /support/tickets/:ticketId/reply-template?language=de` |

Der CSV-Header lautet `externalKey,company,counterpartyId,contact,email`. Der Dateiupload verwendet `application/octet-stream`, den MIME-Typ in `x-file-type` und den URL-kodierten Dateinamen in `x-file-name`.

## Abnahme und Betrieb

Die API-Abnahme in `apps/api/tests/work-routes.integration.test.ts` verwendet getrennte Sitzungen für Verfasser, Projekt-Owner und ein Mitglied außerhalb des Teams. Sie prüft den alten Link vor und nach dem zweiten Upload sowie nach Widerruf der Freigabe. Die RLS-Matrix prüft die neuen Tabellen mit unterschiedlichen Projekten und Organisationen.

Der Playwright-Fall `infra/webmail/test/tests/specs/07-customer-work.spec.ts` durchläuft Work, Kundenakte, Roundcube und den Support-Editor eines separaten Projekts. Der isolierte Teststack verwendet GreenMail und synthetische Kontakte. Aus dem Repository starten:

```sh
ORBIT_WORK=true E2E_BROWSERS=chromium bash infra/webmail/test/run.sh up
ORBIT_WORK=true E2E_BROWSERS=chromium bash infra/webmail/test/run.sh test 07-customer-work.spec.ts
```

### Lokale Abnahme vom 29. November 2026

Der Chromium-Lauf dauerte 27 Sekunden. Mina Member erfasste die private Notiz. Olive Owner konnte sie trotz ihrer Owner-Rolle vor und nach der Übergabe auch über die direkte ID nicht öffnen. Sie erhielt die Teamaufgabe mit dem separat eingegebenen Titel und setzte sie auf erledigt.

In der Kundenakte **Nordlicht de4182dc GmbH** blieb der erneute Import von Nora Winter bei derselben Firma und Kontaktperson. Der vor dem zweiten Upload gespeicherte Belegverweis lieferte anschließend den Text `Released original`. Der Empfänger sah in der Akte ausschließlich V1.

| Fassung | Freigabe | SHA-256 |
| --- | --- | --- |
| V1 | freigegeben | `2bb8a43a3efeac652422c0e6d17f66faa3339ed8c7cb8e43c86dec0ce794f38b` |
| V2 | Entwurf | `27942030899211490972b7772228927f4c0720ea0f865b93cd8a4ea555f0146e` |

Roundcube übernahm den deutschen, der separate Support-Editor den englischen Entwurf für Nora Winter. Beide Texte ließen sich bearbeiten. Der Ordner für gesendete E-Mails blieb unverändert und im Testticket entstand keine Nachricht. Der Browser prüfte die Aufgabenansicht und die Kundenakte bei 320, 390, 760, 761 und 2560 Pixeln auf horizontales Überlaufen.

Die Erweiterung benötigt die Migration `202611290002_work_client_pilot`, die aktualisierten Datenbankrechte und das neue Roundcube-Plugin. Für Produktion gilt die separate Schema- und Deploymentfreigabe. Beim Zurückrollen des Anwendungscodes muss die restriktive Work-Policy in Kraft bleiben, solange private Aufgaben vorhanden sind.
