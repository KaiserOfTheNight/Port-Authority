# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] — 2026-12-01

### Added

- Interactive full-screen TUI with live refresh, keyboard navigation, kill and
  open-in-browser.
- One-shot table output and stable `--json` output for scripting.
- TCP listener scanning on Windows (`netstat`), Linux (`ss`/`lsof`) and macOS
  (`lsof`).
- Project directory detection via manifests, VCS markers and `node_modules`
  containment.
- Git branch detection from `.git/HEAD`, including worktrees and detached HEAD.
- Framework naming from process command lines and `package.json` dependencies.
- Persistent PowerShell host on Windows so refreshes after the first scan stay
  fast.
- Background service filtering, with `--all` to reveal everything.
- `--kill <port>` with confirmation, plus `--yes` for scripts.
- Demo mode (`--demo`) with built-in sample data.
- Tests for parsers, enrichment and rendering using `node:test`.
- Generated terminal screenshot (`docs/demo.svg`).

[0.1.0]: https://github.com/KaiserOfTheNight/Port-Authority/releases/tag/v0.1.0
