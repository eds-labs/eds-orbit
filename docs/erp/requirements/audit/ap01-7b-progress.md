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
| Database | 596 | 141 (23.66%) | 118 (19.8%) |
| Backend | 598 | 133 (22.24%) | 116 (19.4%) |
| Frontend | 595 | 129 (21.68%) | 117 (19.66%) |
| Tests | 598 | 123 (20.57%) | 122 (20.4%) |

Applicable excludes `not_applicable`. Implemented includes `implemented` and `verified`.
The percentage is shown as — when a layer has zero applicable requirements.

| Layer | `not_reviewed` | `missing` | `partial` | `implemented` | `verified` | `blocked` | `not_applicable` | `deferred` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Database | 0 | 330 | 124 | 23 | 118 | 1 | 2 | 0 |
| Backend | 0 | 345 | 120 | 17 | 116 | 0 | 0 | 0 |
| Frontend | 0 | 357 | 109 | 12 | 117 | 0 | 3 | 0 |
| Tests | 0 | 365 | 110 | 1 | 122 | 0 | 0 | 0 |

## Requirements by review state

### Blocked in at least one layer (1)

- `REL-005`

### Awaiting review in at least one layer (0)


### Verified in every applicable layer (109)

- `ART-002`, `ART-005`, `ART-006`, `ART-007`, `ART-008`, `ART-009`, `ART-010`, `ART-012`, `ART-013`, `ART-015`, `ART-017`, `ART-018`
- `ART-019`, `ART-020`, `ART-021`, `ART-022`, `ART-023`, `ART-024`, `ART-025`, `ART-026`, `ART-027`, `ART-030`, `ART-031`, `ART-032`
- `ART-034`, `ART-035`, `ART-036`, `ART-037`, `ART-038`, `ART-039`, `CMP-001`, `CMP-002`, `CMP-003`, `CMP-004`, `CMP-005`, `CMP-006`
- `CMP-007`, `CMP-008`, `CMP-009`, `CMP-011`, `CMP-012`, `CMP-013`, `HER-001`, `HER-002`, `HER-003`, `HER-004`, `HER-005`, `HER-006`
- `HER-007`, `HER-008`, `HER-009`, `HER-010`, `HER-011`, `HER-012`, `HER-013`, `HER-017`, `KAT-001`, `KAT-002`, `KAT-003`, `KAT-004`
- `KAT-005`, `KAT-006`, `KAT-007`, `KAT-008`, `KAT-009`, `KAT-010`, `KAT-011`, `KAT-012`, `KAT-013`, `KAT-029`, `KAT-030`, `KAT-031`
- `MED-001`, `MED-002`, `MED-003`, `MED-005`, `MED-006`, `MED-007`, `MED-008`, `MED-010`, `MED-013`, `MER-001`, `MER-002`, `MER-003`
- `MER-004`, `MER-005`, `MER-006`, `MER-007`, `MER-008`, `MER-010`, `MER-011`, `MER-012`, `MER-013`, `MER-014`, `MER-016`, `MER-017`
- `REL-001`, `REL-002`, `REL-003`, `REL-004`, `REL-006`, `REL-007`, `REL-008`, `REL-009`, `REL-010`, `REL-011`, `REL-012`, `STD-003`
- `STD-004`

A fully verified requirement has at least one applicable and verified layer.
