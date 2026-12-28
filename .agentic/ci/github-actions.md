# GitHub Actions Policy

## Standard Checks

- install
- lint
- typecheck
- unit tests
- integration tests, wenn vorhanden
- build
- dependency/security scan, wenn passend

## Regeln

- CI nutzt keine echten Production-Secrets außer für explizite Deploy-Jobs.
- Pull Requests sollen keine Production-Deploys auslösen.
- Caches dürfen keine Secrets enthalten.
- Branch Protection sollte required checks erzwingen.

## Orbit acceptance cadence

- Run PR checks on pull requests and full acceptance on the nightly schedule.
- Collect the design inventory on scheduled runs and manual runs on main. Keep the workflow free of push triggers.
- For a release, reuse successful full acceptance evidence for the exact candidate when available. Start a manual full run only when an applicable release gate requires it and matching evidence is missing, or when Mario explicitly requests a run. Routine merges and deployments do not trigger a manual run.

## Codex-Regel

Wenn neue Commands in `package.json`, `pyproject.toml`, `go.mod` etc. entstehen, CI-Dokumentation prüfen.
