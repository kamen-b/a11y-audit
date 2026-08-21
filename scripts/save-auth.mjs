import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const authDir = "auth";
const authFile = path.join(authDir, "abv.json");

await fs.mkdir(authDir, {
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

console.log("Opening ABV login...");

await page.goto("https://www.abv.bg", {
  waitUntil: "domcontentloaded",
  timeout: 30_000,
});

console.log(`
Log into ABV manually in the opened browser.

When you have reached the authenticated mailbox,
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
