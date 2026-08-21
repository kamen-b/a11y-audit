import fs from "node:fs/promises";
import path from "node:path";
import lighthouse from "lighthouse";
import * as chromeLauncher from "chrome-launcher";

const args = process.argv.slice(2);

const url = args.find((arg) => !arg.startsWith("--"));

const headed = args.includes("--headed");

const outputArg = args.find((arg) => arg.startsWith("--output="));

const outputDir = outputArg
  ? outputArg.slice("--output=".length)
  : "audits/lighthouse";

if (!url) {
  console.error(
    "Usage: node scripts/lighthouse.mjs <url> [--headed] [--output=path]",
  );

  process.exit(1);
}

await fs.mkdir(outputDir, {
  recursive: true,
});

const chromeFlags = [];

if (!headed) {
  chromeFlags.push("--headless");
}

const chrome = await chromeLauncher.launch({
  chromeFlags,
});

try {
  console.log(`Auditing ${url}`);

  const options = {
    logLevel: "info",
    output: ["html", "json"],
    onlyCategories: ["accessibility"],
    port: chrome.port,
  };

  const result = await lighthouse(url, options);

  if (!result) {
    throw new Error("Lighthouse returned no result");
  }

  const { lhr, report } = result;

  const accessibilityScore = Math.round(
    lhr.categories.accessibility.score * 100,
  );

  await fs.writeFile(path.join(outputDir, "lighthouse.html"), report[0]);

  await fs.writeFile(path.join(outputDir, "lighthouse.json"), report[1]);

  const failedAudits = Object.values(lhr.audits)
    .filter(
      (audit) =>
        audit.score !== null &&
        audit.score < 1 &&
        audit.scoreDisplayMode !== "notApplicable",
    )
    .map((audit) => ({
      id: audit.id,
      title: audit.title,
      score: audit.score,
      description: audit.description,
    }));

  const summary = {
    requestedUrl: url,

    finalUrl: lhr.finalDisplayedUrl,

    generatedAt: new Date().toISOString(),

    lighthouseVersion: lhr.lighthouseVersion,

    accessibilityScore,

    failedAuditCount: failedAudits.length,

    failedAudits,
  };

  await fs.writeFile(
    path.join(outputDir, "summary.json"),
    JSON.stringify(summary, null, 2),
  );

  console.log(`Accessibility score: ${accessibilityScore}/100`);

  console.log(`Failed accessibility audits: ${failedAudits.length}`);

  console.table(
    failedAudits.map((audit) => ({
      id: audit.id,
      score: audit.score,
      title: audit.title,
    })),
  );

  console.log(`\nResults written to ${outputDir}`);

  console.log(
    "\nIMPORTANT: Lighthouse accessibility score is a limited automated signal, not an accessibility conformance verdict.",
  );
} finally {
  await chrome.kill();
}
