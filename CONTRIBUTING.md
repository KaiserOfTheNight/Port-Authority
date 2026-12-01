# Contributing

Thanks for taking a look. Port Authority is intentionally small, so the bar is
simple: keep it fast, keep it dependency-free, and keep it working on all three
platforms.

## Getting started

```bash
git clone https://github.com/KaiserOfTheNight/Port-Authority.git
cd Port-Authority
npm test
node bin/portauthority.js --demo
```

There is nothing to install — the project has **zero runtime and development
dependencies** and uses `node:test` from the standard library.

## Good first contributions

- UDP socket support (the current scan is TCP-only).
- More framework detection rules (Django, Rails, Spring, .NET, Laravel, …).
- Better project detection on Windows.
- Packaging for Homebrew, Scoop, or Winget.
- Documentation and terminal recordings.

## Ground rules

- **No new dependencies** unless there is a very good reason and an issue
  discussing it first.
- **Add a test** for every parser or detection change. `src/parse.js` and
  `src/enrich.js` are pure (or nearly pure) on purpose.
- **Do not break piped output.** `ports --once` and `ports --json` are used by
  scripts; the table must always fit the requested width.
- **Cross-platform by default.** Windows, macOS and Linux are all supported.
  Guard platform-specific code with `process.platform`.
- **Never log secrets.** Command lines are redacted before they reach the
  screen; keep it that way.

## Pull requests

1. Fork the repo and create a branch (`feat/udp`, `fix/windows-cwd`).
2. Make your change, run `npm test`, and try `node bin/portauthority.js --demo`.
3. Open a PR with a short description and, for UI changes, a screenshot or GIF.

Be kind. This is a small tool maintained for fun.
