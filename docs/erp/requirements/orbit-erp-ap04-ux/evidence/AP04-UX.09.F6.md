# AP04-UX.09.F6 — ODS and Orbit Studio

The shipping settings use native Studio registrations and retain existing
navigation links. The scoped browser evidence from AP04-UX.08 and F2
covers the account forms, custom layouts and profile publication and
restoration. The final candidate adds keyboard activation for the Sales
freight preview and a mobile Axe assertion around the amendment editor.

The checked ODS source inventory reports six inherited literal-size
findings. Three are in Desktop Packtisch station CSS, two in Analytics
reports and one in the Logistics shipment label. These three source files
are byte-identical to main at `90259350`. The design inventory on the
clean main worktree reported the same six paths, lines and rule values.
`pnpm design:delivery` also passed on the clean fixed candidate at
`68630a34`. Its report matched the six calibrated findings from main
by path, line, rule and value. Both inventories reported 5,555 findings
and 574 resolved under the checker calibration.
Chromium passed the warehouse and shipping navigation, role restriction,
and Studio profile publication and restoration cases. WebKit passed the
warehouse and shipping navigation and role restriction. The WebKit
layout-profile case reported a document scroll width of 893 px at a
390 px viewport, against the existing 391 px limit. The affected Studio
source and original assertion were identical on the shipping candidate
and current main. A detached, unchanged production
build of `90259350eab8c19bc9e03962a6f44564d49e477f` reproduced the same
893 px result at 390 px in WebKit. Both baseline navigation and role
cases passed. The result establishes the pre-existing Studio overflow.

Geometry checks isolated the excess width to the native project picker
in the system Studio settings. Its long organization and project label
extended the document in WebKit. The 354 px profile table wrapper already
contained its own horizontal scroll. Trial clipping on the picker itself
kept the document at 390 px. Local commit `68630a34` applies that existing
CSS utility to this picker. The localized option text, native keyboard
interaction and table scroll region remain available. The acceptance
check retains the 391 px maximum at 390 px and also checks 320 px.
The production-built candidate passed three scoped cases on each browser.
Each run includes profile publication and restoration, the mobile layout
check and the warehouse role cases. The flag-off test is skipped by
design in each enabled run. The separate ODS flag-off matrix exercises
the native article surfaces and dashboard reflow.

The final shipping commercial cases verified the mobile native freight
review with keyboard activation and scoped Axe. The WebKit technical
account also passed the German dark-mode Axe check. The
`pnpm test:design:release` command ran the official pinned Linux browser
fixture after host storage recovered. The initial candidate and the
rebuilt candidate at `68630a34` each passed all 62 Studio-enabled cases
and all 3 Studio-disabled cases, including visual checks and the scoped
Chromium/WebKit accessibility coverage. The committed screenshot references
and thresholds are unchanged.
