# Prozessprofile, Freigaben und Automatisierung

Verkaufsprozessprofile sind fachliche Regeln, keine Studio-Layoutprofile.
Sie steuern Defaults und erlaubte fachliche Wege. Sie deaktivieren
niemals Mengen-, Buchungs-, Rechte-, Sicherheits- oder Steuerprüfungen.

Projektdefault → freigegebener Kanaldefault → ausdrückliche auftragsbezogene
Auswahl ist eine nachvollziehbare Auflösung. Der angewendete Profilstand
wird am Auftrag festgehalten. Ein späterer Profilwechsel ändert laufende
Aufträge nicht rückwirkend; eine zulässige explizite Umstellung hat Vorschau
und Versionsprüfung.

Angebot kann optional sein. Lieferung kann bei echter Dienstleistung
entfallen. Vorkasse sperrt die definierte Lieferung bis zum Erreichen der vereinbarten
Sollsumme in der richtigen Währung durch wirksame Zahlungszuordnungen.
Bei Soll 357,00 und Eingang 100,00 bleibt sie gesperrt. Rücknahme einer
Zuordnung setzt die Bedingung erneut auf offen. Ein abgeschalteter
Zahl-Schritt lässt keine Forderung erlöschen.
Direktversand verwendet die bestehende Purchasing-/Logistics-Übergabe.

Startumfang einer Automation: genau ein beschriebenes Ereignis, eine
Regelversion und eine schon fertig geprüfte Fachaktion.
Ereignis-ID, Scope, Auftragsversion, aktuelle Berechtigung und Ausführungs-
ergebnis werden festgehalten. Wiederholung, veraltete Ereignisse,
Fehlerzustände und „Ausgang unbekannt“ sind explizit.

Menschliche Freigaben sind an den genauen Entwurf/Hash und Scope gebunden.
Nach einer relevanten Änderung ist die alte Freigabe ungültig.
Eine systemweite oder delegierte Berechtigung wird nicht aus einem
Chat-„OK“ oder aus dem Zugriff auf eine andere Modulansicht abgeleitet.

Stapelaktionen nutzen fertige Einzelaktionen und geben Ergebnisse pro
Auftrag zurück. Geprüfte Teilfehler dürfen gezielt wiederholt werden;
bereits erfolgreiche Vorgänge werden nicht doppelt gebucht.
