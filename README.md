# a11y-audit

A small accessibility auditing toolkit built around Playwright, axe-core and Lighthouse.

It combines automated checks with keyboard-navigation inspection and interactive-control inventory to help identify accessibility issues that scanners alone often miss.

## What it includes

- axe-core accessibility scans
- Lighthouse accessibility reports
- keyboard navigation tracing
- focus indicator inspection
- interactive control inventory
- authenticated SPA auditing support

## Example usage

```bash
npm install
npx playwright install chromium

npm run audit:axe -- "https://example.com"
npm run audit:lighthouse -- "https://example.com"
npm run audit:keyboard -- "https://example.com"
npm run audit:controls -- "https://example.com"
```

## Important

Automated accessibility tools do not determine WCAG conformance.

Results should be combined with manual testing, including keyboard navigation, focus management and assistive-technology testing.

## About

Built by Klamiq as part of our accessibility audit and remediation workflow.

https://klamiq.com

**“Why this exists”**

> Most accessibility scanners find markup-level problems well, but many serious UX failures only appear during real interaction — for example hidden keyboard stops, inaccessible overlays, broken focus management or mouse-only controls.

## Feedback

Feel free to try the toolkit and use it in your own accessibility testing.

We’re actively improving and expanding its capabilities, so feedback, bug reports, and suggestions are very welcome.

You can reach us at **kamen@klamiq.com**.

Issues and pull requests are also welcome.
