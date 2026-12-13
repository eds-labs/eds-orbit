# SEO-AP03 – lokale technische Abnahme

## Umfang und Schutzgrenzen

Ausgangspunkt ist die lokal abgenommene AP02-Revision `19a007c2`. AP03 verwendet den bestehenden SEO-Modulfilter, die RLS-Projektgrenzen, Orbit Studio, Work, CMS, Matomo und die Freigabeplattform. Neue Historien benötigen beschränkte Datenbankrechte. Verantwortlichkeiten und Verweise müssen zum Projekt beziehungsweise zur Website gehören. SEO-Warnungen verwenden gespeicherte Befunde. Kostenpflichtige Recherche, echte CMS-Veröffentlichungen und Deployment liegen außerhalb der lokalen Abnahme.

## Prüfplan

- Frische isolierte Migration, Datenbankrechte und projektübergreifende RLS mit echten Anwendungsrollen.
- REST, MCP-Tool-Gateway, ActionRequests und geplante Ausführung mit synthetischen Quellen und deaktivierten Zusatzmodulen.
- Vergleichbare Messfenster, fehlende Werte, Quellenwechsel, numerische Ziele, Wiederholungen und Konflikte.
- Strategie, Briefings, Analytics, Maßnahmen und Widgets auf Desktop und Mobilgeräten.
- Lint, Typecheck, Build und Compose-Prüfung. Anbieter- und Produktionsabnahme getrennt erfassen.

## Rücknahme

Vor einer Freigabe kann der AP03-Branch verworfen werden. Bei einer späteren Anwendung der ausschließlich additiven Migration lässt sich die frühere Anwendungsversion wieder starten. Die AP03-Tabellen bleiben in diesem Fall zur Überprüfung und zur späteren Wiederaufnahme erhalten. Eine Datenbankbereinigung erfordert eine eigene Entscheidung und Sicherung.

## Organische Analytics und Conversion-Ziele

Die isolierte Abnahme verwendet synthetische, websitegebundene
Matomo-Importe und einen simulierten aktuellen Search-Console-Property-Zugriff.
Die REST-Prüfung deckt Schreibrechte, wiederholbare Zielzuordnung und
Teilabdeckung ab. Im selben Zeitraum bleiben 17 Google-Klicks, 50 organische
Matomo-Besuche und die gemessenen Einstiegsbesuche getrennt. Ein
Registrierungsziel meldet fünf Ereignisse und drei konvertierte Besuche.
Drei von 50 Besuchen ergeben eine Rate von 0,06. Beim teilweise importierten
Tool-Ziel bleibt die Rate offen. Am ersten Tag wurden null Ereignisse
gemessen. Für den zweiten Tag fehlt der Zielbericht.

Die Tests prüfen den Projektwechsel, den Zugriffsentzug für jeweils eine
Quelle, verworfene URL-Parameter, unterschiedliche Kalendertage am
Sommerzeitwechsel und eine erst nach Freigabe wirksame Agenten-Zuordnung.
Die Landingpage nutzt den exakt passenden gespeicherten
Top-100-Snapshot von Search Console. Ein verknüpfter Ziel-Einstieg bleibt
eine Referenz, da das Goal auf Website-Ebene gemessen wird. Für weitere
Zeiträume sind vorhandene, separat autorisierte Importe erforderlich.
Live-Anbieterprüfung steht aus.

## Content-Intelligence und CMS-Übergabe

Die REST-Tests verwenden eine isolierte PostgreSQL-Datenbank mit RLS und
synthetische Keywords, Websites und CMS-Einträge. Bei deaktiviertem CMS sind
Themenchancen, Briefings, unveränderliche Revisionen und Redaktionsplanung
verfügbar. Der Themenvorschlag aus einem gespeicherten Keyword enthält die
Herkunft und markiert die fehlende primäre Landingpage-Zuordnung. Er legt
keinen Entwurf an. Der Test prüft Schreibrechte, normalisierte Duplikate,
Versionskonflikte, zeitzonenbezogene Planung und die Trennung von Websites und
Projekten. Agenten- und MCP-Briefingvorschläge werden als ActionRequest erfasst.
Erst die Freigabe erzeugt ein Briefing oder eine Revision. Frühere Versionen
bleiben gezielt abrufbar.

Die Themenrecherche verwendet gespeicherte Keywords und vorhandene
Website-Daten. Wettbewerbsbeobachtungen werden dem beobachteten Keyword,
der Sprache und dem Markt zugeordnet. Die Abfrage begrenzt Kandidaten und
weist begrenzte Abdeckung aus. Search-Console-Daten setzen den aktuell
nachgewiesenen Property-Zugriff voraus. Die lokale Abnahme führt keine
kostenpflichtige Recherche aus.

Beim CMS-Metadatenweg bleibt die Arbeitsfassung bis zur Owner-Freigabe
unverändert. Die Freigabe bindet Briefingversion, Ziel-Website, CMS-Site,
Sprache, Arbeitsfassung und Metadaten. Eine seit dem Vorschlag bearbeitete
Arbeitsfassung und eine CMS-Route außerhalb des Pfads der SEO-Website werden
abgewiesen. Die Änderung übernimmt SEO-Titel und Meta-Beschreibung in die
Arbeitsfassung und bewahrt die vorhandenen übrigen Metadaten.

Der Entwurfsweg prüft den vorhandenen Agenten `cms.blog_seo` und startet nach
der Freigabe genau einen Orbit-Arbeitsauftrag für das genehmigte Briefing.
Das echte CMS-Entwurfswerkzeug wurde im Test ohne Modellaufruf aufgerufen.
Die Prüfung umfasst die Bindung an den verbrauchten ActionRequest, die
begrenzte Tool-Auswahl, eine abweichende Sprache, eine geänderte CMS-Site und
eine wiederholte Ausführung. Die freigegebene Übersetzung wird genau einmal
als Gruppenübersetzung in der gewählten Sprache gespeichert. Ein gewünschter
Termin bleibt redaktionelle Planungsinformation. Die CMS-Freigabe entscheidet
über die Veröffentlichung. Produktionsanbieter und echte Veröffentlichungen
waren an dieser Abnahme unbeteiligt.

- [Briefings, Berechtigungen und CMS-Metadaten](../../../apps/api/src/modules/seo/strategy-content.integration.test.ts)
- [Freigabe und CMS-Entwurf mit bestehendem Blog-SEO-Agenten](../../../apps/api/src/modules/seo/strategy-content-agent.integration.test.ts)

## Strategie, Maßnahmen und laufender Betrieb

| Bereich | Prüfumfang |
| --- | --- |
| Ziele | Projekt, Website, Markt, Keywords, Cluster und Seiten. Fortschritt aus gespeicherten Fakten und überprüften Quellbindungen. Äquivalente Properties werden dedupliziert. Bei überlappenden Properties bleibt die Projektsumme offen. |
| Maßnahmen | Übernahme einer gespeicherten Empfehlung, wiederholbare Aufgabenfreigabe in Work, dokumentierte Umsetzung und unveränderliche Vorher-Nachher-Messung mit gleich langen Fenstern. Der Umsetzungstag wird im Kalender der jeweiligen Quelle ausgeschlossen. |
| Berechtigungen | Private historische Quellwerte erfordern zusätzlich eine aktuell berechtigte GSC- oder Analytics-Bindung. REST und MCP prüfen diese Berechtigung bei jedem Abruf. Tests entziehen testweise den Property-Zugriff und lassen Messtermine sowie den Status sichtbar. |
| Automatisierung | Einstellbare Intervalle, regelbasierte Berichte und Warnungen, Follow-up auf Maßnahmen, wiederholbarer Worker-Lauf und eine Konfigurationsversion pro Zeitplan. Alte Jobs laufen nach einer Neuaktivierung nicht weiter. |
| Orbit Studio | Zwölf Widgets mit Website- und Zeitraumwahl, Quelldaten, Zugriffen und Fallback in der SEO-Übersicht. Fünf neue Ansichten führen zu Zielen, Briefings, Analytics, Maßnahmen und Automatisierungen. |
| API und Agenten | 27 REST-Operationen an 20 Pfaden. Registrierte SEO-Tools und getrennte Freigaben für interne Änderungen. Der bestehende Marketing-Analytics-Agent liest freigegebene SEO-Aggregate im bestätigten Auftragskontext. |

Die Vorher-Nachher-Historie beschreibt beobachtete Veränderungen. Die
Conversion-Attribution beschränkt sich auf aggregierte organische Besuche. Die zwölf Widgets markieren
fehlende, teilweise und aktuelle Messwerte. Für Vergleichswerte einer
Landingpage wird ihr tatsächliches Ranking oder ein gespeicherter
Search-Console-Snapshot zum entsprechenden Zeitraum benötigt.

Die native Browserprüfung verwendete einen authentifizierten Chromium-Client
mit dem lokalen Next-Proxy, Fastify und isoliertem PostgreSQL. Nach dem Anlegen
und Neuladen eines Ziels und einer Maßnahme zeigte das Dashboard deren echte
Zähler. Messwerte blieben bei fehlender Provider-Anbindung offen. Work war für
diesen Browserlauf deaktiviert. Die separate API-Abnahme verwendet aktiviertes
Work und prüft das vollständige Freigabe- und Messverfahren.

## Lokales Prüfergebnis

| Prüfung | Ergebnis |
| --- | --- |
| Implementierungsrevision | `3824523c` auf `codex/orbit-seo-ap03` |
| Gezielte automatisierte Tests | 360 bestanden in 40 Testdateien |
| Abschließende Kernregression | Fünf Strategie-Integrationstests nach dem letzten Provider-Fehlerabgleich bestanden. Dazu gehören die deduplizierte Meldung in Operations und die In-App-Benachrichtigung. |
| Chromium | 30 SEO-Browsertests auf dem Produktionsbuild bestanden, davon sechs für AP03 |
| WebKit | Sechs AP03-Browsertests auf dem Produktionsbuild bestanden. Der Dashboard-Überlauf bei 320 Pixeln ist korrigiert und wird geprüft. |
| Native Browserprüfung | Authentifizierte Speicherung und erneute Anzeige von Zielen und Maßnahmen mit echten lokalen API- und Datenbankzugriffen |
| Datenbank und API | Zwei additive Migrationen in der isolierten Testdatenbank, 28 RLS-Prüfungen mit Anwendungsrollen und 27 zusätzliche Entscheidungen in der Zugriffs-Matrix |
| Build und Konfiguration | Repository-Lint, Typecheck, Produktionsbuild und Coolify/PVE-Konformitätsprüfungen erfolgreich |

Für die separate Live-Abnahme sind ein autorisiertes Search-Console- und
Matomo-Projekt mit importierten Zeiträumen, ein genehmigter CMS-Entwurfs-
und Modelllauf sowie eine aktuelle MCP-Zustimmung erforderlich. AP04
baut auf diesem lokalen Stand auf und benötigt einen eigenen Auftrag.
