# a11y-audit

A small toolkit for testing web pages the way people actually use them, including people who don't use a mouse. It's built around Playwright, axe-core and Lighthouse.

Scanners are good at finding problems in the markup. Many serious ones only show up when you use the page: hidden keyboard stops, dialogs you can't close, focus that disappears, or controls that only work with a mouse.

## What it does

- **axe-core scans** and **Lighthouse accessibility reports**
- **Keyboard tracing:** records what happens as you move through a page with the Tab key
- **Focus inspection:** checks for a focus indicator on each stop
- **Control inventory:** lists interactive elements and possible gaps in the Tab order
- **Pages behind a login:** can reuse a saved browser session

## Use it

```bash
npm install
npx playwright install chromium

npm run audit:axe -- "https://example.com"
npm run audit:lighthouse -- "https://example.com"
npm run audit:keyboard -- "https://example.com"
npm run audit:controls -- "https://example.com"
```

Results are saved in `audits/`.

### Pages behind a login

`scripts/save-auth.mjs` opens a browser, lets you log in by hand and saves the session. It's currently set up for one site, so change the URL and file name in the script first.

```bash
npm run auth:save
npm run audit:axe-auth -- "https://example.com/account" --auth="auth/your-file.json"
```

The saved file works like a password: anyone who has it may be able to use your session. `auth/` is in `.gitignore`, so keep it there. Only test accounts and sites you're allowed to test.

## What it can't do

No tool can tell you that a site is accessible or meets WCAG. You still need to test by hand, with a keyboard and a screen reader, and ideally with people who rely on them.

## Why I made it

Some of my friends have impaired vision, so accessibility is a personal cause for me. I started this in 2025 and published it in 2026. There's more about it on [my site](https://www.klamiq.com/projects/a11y-audit).

Bug reports, ideas and pull requests are welcome.

Kamen Boev
