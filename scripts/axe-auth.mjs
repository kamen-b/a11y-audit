import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const args = process.argv.slice(2);

const url = args.find((arg) => !arg.startsWith("--"));

const headed = args.includes("--headed");
const manual = args.includes("--manual");

const outputArg = args.find((arg) => arg.startsWith("--output="));

const authArg = args.find((arg) => arg.startsWith("--auth="));

const outputDir = outputArg
  ? outputArg.slice("--output=".length)
  : "audits/axe-auth";

const authFile = authArg ? authArg.slice("--auth=".length) : null;

if (!url) {
  console.error(
    "Usage: node scripts/axe-auth.mjs <url> --auth=path [--headed] [--manual] [--output=path]",
  );

  process.exit(1);
}

if (!authFile) {
  console.error("Missing required --auth=path argument.");

  console.error('Example: --auth="auth/example.com.json"');

  process.exit(1);
}

try {
  await fs.access(authFile);
} catch {
  console.error(`Authentication state file not found: ${authFile}`);

  process.exit(1);
}

await fs.mkdir(outputDir, {
  recursive: true,
});

const browser = await chromium.launch({
  headless: !headed,
});

const context = await browser.newContext({
  viewport: {
    width: 1440,
    height: 900,
  },

  storageState: authFile,
});

const page = await context.newPage();

try {
  console.log(`Opening ${url}`);
  console.log(`Auth state: ${authFile}`);

  await page.goto(url, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });

  await page.waitForTimeout(3_000);

  if (manual) {
    console.log(`
────────────────────────────────────────
AUTHENTICATED AXE — MANUAL MODE
────────────────────────────────────────

Navigate in the opened browser to the exact
application state you want to audit.

Examples:
- dashboard
- detail page
- form
- modal/dialog
- media player

When the target state is ready,
return to this terminal and press ENTER.
`);

    await new Promise((resolve) => {
      process.stdin.once("data", resolve);
    });

    // Give SPAs / dynamically rendered components
    // a moment to settle.
    await page.waitForTimeout(1_000);
  }

  console.log(`Auditing: ${page.url()}`);

  await page.screenshot({
    path: path.join(outputDir, "page.png"),
    fullPage: false,
  });

  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();

  await fs.writeFile(
    path.join(outputDir, "axe.json"),
    JSON.stringify(results, null, 2),
  );

  const summary = {
    requestedUrl: url,

    url: page.url(),

    generatedAt: new Date().toISOString(),

    violations: results.violations.length,

    incomplete: results.incomplete.length,

    passes: results.passes.length,

    violationNodes: results.violations.reduce(
      (total, rule) => total + rule.nodes.length,
      0,
    ),

    incompleteNodes: results.incomplete.reduce(
      (total, rule) => total + rule.nodes.length,
      0,
    ),

    violationRules: results.violations.map((rule) => ({
      id: rule.id,
      impact: rule.impact,
      description: rule.description,
      help: rule.help,
      nodes: rule.nodes.length,
    })),

    incompleteRules: results.incomplete.map((rule) => ({
      id: rule.id,
      impact: rule.impact,
      description: rule.description,
      help: rule.help,
      nodes: rule.nodes.length,
    })),
  };

  await fs.writeFile(
    path.join(outputDir, "summary.json"),
    JSON.stringify(summary, null, 2),
  );

  console.log("\n────────────────────────────────────");
  console.log("Authenticated axe audit complete");
  console.log("────────────────────────────────────");

  console.log(`Violation rule types: ${summary.violations}`);

  console.log(`Violation nodes:      ${summary.violationNodes}`);

  console.log(`Incomplete rules:     ${summary.incomplete}`);

  console.log(`Incomplete nodes:     ${summary.incompleteNodes}`);

  console.log(`Passes:               ${summary.passes}`);

  for (const rule of summary.violationRules) {
    console.log(
      `\n${rule.id} [${rule.impact ?? "unknown"}] — ${rule.nodes} node(s)`,
    );

    console.log(`  ${rule.help}`);
  }

  console.log(`\nResults: ${outputDir}`);
} finally {
  await context.close();
  await browser.close();
}
