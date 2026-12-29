import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const args = process.argv.slice(2);

const url = args.find((arg) => !arg.startsWith("--"));

const outputArg = args.find((arg) => arg.startsWith("--output="));

if (!url || !/^https?:\/\//.test(url) || !URL.canParse(url)) {
  console.error(
    "Usage: node scripts/save-auth.mjs <login-url> [--output=path]",
  );

  console.error('Example: npm run auth:save -- "https://example.com/login"');

  process.exit(1);
}

const authFile = outputArg
  ? outputArg.slice("--output=".length)
  : path.join("auth", `${new URL(url).hostname}.json`);

await fs.mkdir(path.dirname(authFile), {
  recursive: true,
});

const browser = await chromium.launch({
  headless: false,
});

const context = await browser.newContext({
  viewport: {
    width: 1440,
    height: 900,
  },
});

const page = await context.newPage();

console.log(`Opening ${url}...`);

await page.goto(url, {
  waitUntil: "domcontentloaded",
  timeout: 30_000,
});

console.log(`
Log in manually in the opened browser.

When you can see the page you want to test,
come back to this terminal and press ENTER.
`);

await new Promise((resolve) => {
  process.stdin.once("data", resolve);
});

console.log(`Current page: ${page.url()}`);

await context.storageState({
  path: authFile,
});

console.log(`Authentication state saved to: ${authFile}`);

await browser.close();
