# Orbit ERP requirements progress

Total requirements **598**

## Catalog distribution

| Module | Requirements |
| --- | ---: |
| ERP Core (`erp-core`) | 200 |
| Warenwirtschaft (`inventory`) | 247 |
| CRM (`crm`) | 76 |
| Einkauf (`purchasing`) | 78 |
| Verkauf &amp; Fakturierung (`sales`) | 103 |
| Versand (`shipping`) | 67 |
| WMS (`wms`) | 27 |
| E-Commerce (`ecommerce`) | 37 |
| Vertreter &amp; Provisionen (`representatives`) | 23 |
| Service &amp; Reparatur (`service`) | 8 |
| Finanzen (`finance`) | 11 |
| Produktion (`production`) | 1 |
| Business Intelligence (`business-intelligence`) | 13 |

| Domain | Requirements |
| --- | ---: |
| Architektur | 15 |
| Artikel | 200 |
| Bedienung | 22 |
| E-Commerce | 36 |
| Eigene Felder | 24 |
| Hersteller und Marken | 17 |
| Kategorien | 31 |
| Kunden | 76 |
| Lager und Lagerplätze | 27 |
| Lieferanten | 57 |
| Versand | 50 |
| Vertreter | 20 |
| Zentrale Stammdaten | 23 |

| Priority | Requirements |
| --- | ---: |
| P1 | 423 |
| P2 | 169 |
| P3 | 6 |

| Work package | Requirements |
| --- | ---: |
| Soll-Ist-Abgleich und Zielarchitektur (`AP00`) | 0 |
| Artikel, Kategorien und Hersteller (`AP01`) | 148 |
| Kunden, Lieferanten und Beschaffung (`AP02`) | 157 |
| Preis- und Konditionssystem (`AP03`) | 22 |
| Lager, Bestände und Versand (`AP04`) | 120 |
| Modulübergreifende ERP-Funktionen (`AP05`) | 64 |
| E-Commerce und externer Connector (`AP06`) | 37 |
| Zusatzmodule und Auswertungen (`AP07`) | 50 |

Module totals count every assignment, so a single requirement can contribute to multiple modules.

## Implementation progress

| Layer | Applicable | Implemented | Verified |
| --- | ---: | ---: | ---: |
| Database | 598 | 76 (12.71%) | 53 (8.86%) |
| Backend | 598 | 73 (12.21%) | 56 (9.36%) |
| Frontend | 595 | 63 (10.59%) | 51 (8.57%) |
| Tests | 598 | 61 (10.2%) | 60 (10.03%) |

Applicable excludes `not_applicable`. Implemented includes `implemented` and `verified`.
The percentage is shown as — when a layer has zero applicable requirements.

| Layer | `not_reviewed` | `missing` | `partial` | `implemented` | `verified` | `blocked` | `not_applicable` | `deferred` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Database | 0 | 394 | 128 | 23 | 53 | 0 | 0 | 0 |
| Backend | 0 | 409 | 116 | 17 | 56 | 0 | 0 | 0 |
| Frontend | 0 | 423 | 109 | 12 | 51 | 0 | 3 | 0 |
| Tests | 0 | 431 | 106 | 1 | 60 | 0 | 0 | 0 |

## Requirements by review state

### Blocked in at least one layer (0)


### Awaiting review in at least one layer (0)


### Verified in every applicable layer (49)

- `ART-002`, `ART-005`, `ART-006`, `ART-007`, `ART-008`, `ART-009`, `ART-010`, `ART-017`, `ART-019`, `HER-001`, `HER-002`, `HER-003`
- `HER-004`, `HER-005`, `HER-006`, `HER-007`, `HER-008`, `HER-009`, `HER-010`, `HER-011`, `HER-012`, `HER-013`, `HER-017`, `KAT-001`
- `KAT-002`, `KAT-003`, `KAT-004`, `KAT-005`, `KAT-006`, `KAT-007`, `KAT-013`, `KAT-029`, `KAT-030`, `KAT-031`, `MER-001`, `MER-002`
- `MER-003`, `MER-004`, `MER-005`, `MER-006`, `MER-007`, `MER-008`, `MER-010`, `MER-011`, `MER-012`, `MER-013`, `MER-014`, `STD-003`
- `STD-004`

A fully verified requirement has at least one applicable and verified layer.
