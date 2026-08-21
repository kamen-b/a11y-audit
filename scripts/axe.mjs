import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const args = process.argv.slice(2);

const url = args.find((arg) => !arg.startsWith("--"));

const outputArg = args.find((arg) => arg.startsWith("--output="));

const headed = args.includes("--headed");

const outputDir = outputArg
  ? outputArg.slice("--output=".length)
  : "audits/axe";

if (!url) {
  console.error("Usage: node scripts/axe.mjs <url> [--headed] [--output=path]");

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
});

const page = await context.newPage();

try {
  console.log(`Opening ${url}`);

  await page.goto(url, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });

  // Give client-side UI, ads, etc. a moment to settle.
  await page.waitForTimeout(3_000);

  console.log(`Final URL: ${page.url()}`);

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
  console.log("axe audit complete");
  console.log("────────────────────────────────────");

  console.log(`Violation rule types: ${summary.violations}`);

  console.log(`Violation nodes:      ${summary.violationNodes}`);

  console.log(`Incomplete rules:     ${summary.incomplete}`);

  console.log(`Incomplete nodes:     ${summary.incompleteNodes}`);

  console.log(`Passes:               ${summary.passes}`);

  for (const violation of results.violations) {
    console.log("\n──────────────────────────────────");

    console.log(
      `[${violation.impact?.toUpperCase() ?? "UNKNOWN"}] ${violation.id}`,
    );

    console.log(violation.help);
    console.log(violation.helpUrl);

    console.log(`${violation.nodes.length} affected node(s)`);

    for (const node of violation.nodes) {
      console.log("\nSelector:");
      console.log(node.target.join(" "));

      console.log("\nHTML:");
      console.log(node.html);

      console.log("\nReason:");
      console.log(node.failureSummary);
    }
  }

  console.log(`\nResults: ${outputDir}`);
} finally {
  await context.close();
  await browser.close();
}
