# Abrechnung, Zahlung und Korrektur

Finance besitzt Forderungen, Zahlungen, Zuordnungen und Salden. Sales besitzt
den ausgestellten Verkaufsbeleg. Der existierende hashgeprüfte
`postIssuedDocument`-Handoff bleibt separat und idempotent.
Ausgestellt, in Finance gebucht, bezahlt und korrigiert werden unabhängig
angezeigt; Sales-Rechte erteilen keine Finance-Rechte.

Exakte Beträge und Rundung aus vorhandenem Finance-/AP03-Vertrag verwenden.
Keine binären Fließkommazahlen für Geld und keine neue konkurrierende
Preislogik. Währungen bleiben getrennt. Steuersatz, Basis, Rundung und
geltende Bedingungen werden im Beleg fixiert.

## Sonderfälle

- Teilzahlung 40 auf eine Rechnung 119 ergibt offenen Betrag 79.
- Eine kommerzielle Korrektur einer bezahlten Rechnung kann ein Kundenguthaben
  begründen. Sie ist nicht auf den momentan offenen Forderungsbetrag begrenzt.
  Trotzdem darf die ursprüngliche Leistung nicht mehrfach korrigiert werden.
- Rechnungskorrektur, Kundenguthaben, Verrechnung und tatsächliche Auszahlung
  sind separate Vorgänge. Ein Refund ist erst nach bestätigter Ausführung
  erledigt; ein unklarer Provider-Ausgang bleibt klärungsbedürftig.
- Anzahlungsanforderung, steuerlicher Anzahlungsbeleg, Eingang und Verrechnung
  nicht gleichsetzen. Ein Zahlungs-/Ratenplan ist keine echte Anzahlung.
- Schlussabrechnung zeigt Gesamtleistung, bereits angewendete Anzahlungen
  und Rest. Gleiche Anzahlung kann auch bei paralleler Ausgabe nur einmal
  verbraucht werden.

Jurisdiktion, Aussteller und belegartspezifisches Steuerprofil müssen für
gesetzliche Rechnungsformate verbindlich feststehen. Eine technische PDF-
oder XML-Ausgabe ist keine Behauptung rechtlicher Gesamtfreigabe.
Unklare Spezialregeln als konkrete externe Voraussetzung behandeln.
