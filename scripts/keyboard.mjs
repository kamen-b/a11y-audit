import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const args = process.argv.slice(2);

const url = args.find((arg) => !arg.startsWith("--"));

const stepsArg = args.find((arg) => arg.startsWith("--steps="));
const maxSteps = stepsArg ? Number(stepsArg.split("=")[1]) : 100;

const runsArg = args.find((arg) => arg.startsWith("--runs="));
const runs = runsArg ? Number(runsArg.split("=")[1]) : 1;

const directionArg = args.find((arg) => arg.startsWith("--direction="));

const direction = directionArg
  ? directionArg.slice("--direction=".length)
  : "forward";

if (!["forward", "backward"].includes(direction)) {
  console.error('--direction must be either "forward" or "backward".');
  process.exit(1);
}

if (!Number.isInteger(maxSteps) || maxSteps <= 0) {
  console.error("--steps must be a positive integer.");
  process.exit(1);
}

if (!Number.isInteger(runs) || runs <= 0) {
  console.error("--runs must be a positive integer.");
  process.exit(1);
}

const headed = args.includes("--headed");
const screenshotsEnabled = !args.includes("--no-screenshots");

if (!url) {
  console.error(
    "Usage: node scripts/keyboard.mjs <url> [--steps=100] [--runs=1] [--headed] [--no-screenshots] [--output=path]",
  );

  process.exit(1);
}

const outputArg = args.find((arg) => arg.startsWith("--output="));

const baseOutputDir = outputArg
  ? outputArg.slice("--output=".length)
  : "audits/keyboard";

await fs.mkdir(baseOutputDir, { recursive: true });

const browser = await chromium.launch({
  headless: !headed,
});

function truncate(value, length = 160) {
  if (!value) return "";

  return value.length > length ? `${value.slice(0, length - 1)}…` : value;
}

function getFrameDepth(frame) {
  let depth = 0;
  let current = frame;

  while (current.parentFrame()) {
    depth += 1;
    current = current.parentFrame();
  }

  return depth;
}

async function inspectActiveElement(frame) {
  try {
    return await frame.evaluate(() => {
      const element = document.activeElement;

      if (
        !element ||
        element === document.body ||
        element === document.documentElement
      ) {
        return null;
      }

      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();

      const hasOutline =
        style.outlineStyle !== "none" &&
        style.outlineStyle !== "hidden" &&
        parseFloat(style.outlineWidth || "0") > 0;

      const hasBoxShadow =
        Boolean(style.boxShadow) && style.boxShadow !== "none";

      const matchesFocusVisible = element.matches(":focus-visible");

      const labelledBy = element
        .getAttribute("aria-labelledby")
        ?.split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent?.trim())
        .filter(Boolean)
        .join(" ");

      const accessibleNameGuess =
        element.getAttribute("aria-label") ||
        labelledBy ||
        element.getAttribute("alt") ||
        element.getAttribute("title") ||
        element.getAttribute("placeholder") ||
        (element instanceof HTMLInputElement ? element.value : "") ||
        element.textContent?.trim() ||
        "";

      return {
        tag: element.tagName.toLowerCase(),
        id: element.id || null,

        className:
          typeof element.className === "string" ? element.className : null,

        role: element.getAttribute("role"),
        type: element.getAttribute("type"),

        href: element instanceof HTMLAnchorElement ? element.href : null,

        name: accessibleNameGuess,

        visible:
          rect.width > 0 &&
          rect.height > 0 &&
          style.visibility !== "hidden" &&
          style.display !== "none",

        rect: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },

        focusIndicator: {
          matchesFocusVisible,

          detected: Boolean(hasOutline || hasBoxShadow),

          outline: {
            style: style.outlineStyle,
            width: style.outlineWidth,
            color: style.outlineColor,
          },

          boxShadow: style.boxShadow,
        },

        html: element.outerHTML.slice(0, 500),
      };
    });
  } catch {
    return null;
  }
}

async function findFocusedElement(page) {
  const candidates = [];

  for (const frame of page.frames()) {
    const element = await inspectActiveElement(frame);

    if (!element) {
      continue;
    }

    candidates.push({
      frame,
      element,
    });
  }

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => {
    return getFrameDepth(b.frame) - getFrameDepth(a.frame);
  });

  const winner = candidates[0];

  return {
    frame: {
      url: winner.frame.url(),
      name: winner.frame.name() || null,
      depth: getFrameDepth(winner.frame),
      isMainFrame: winner.frame === page.mainFrame(),
    },

    element: winner.element,
  };
}

async function handleConsent(page) {
  const possibleButtons = [
    /Давам съгласие/i,
    /Съгласен съм/i,
    /Приемам/i,
    /Accept all/i,
    /Accept/i,
  ];

  for (const name of possibleButtons) {
    const button = page.getByRole("button", { name }).first();

    try {
      if (
        await button.isVisible({
          timeout: 1_000,
        })
      ) {
        console.log(
          `Consent dialog found: clicking "${await button.innerText()}"`,
        );

        await button.click();
        await page.waitForTimeout(1_000);

        return true;
      }
    } catch {
      // Try next candidate.
    }
  }

  return false;
}

async function getPageFingerprint(page) {
  return await page.evaluate(() => {
    function visible(element) {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();

      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        style.opacity !== "0" &&
        rect.width > 0 &&
        rect.height > 0
      );
    }

    const links = [...document.querySelectorAll("a[href]")];

    const buttons = [
      ...document.querySelectorAll(
        [
          "button",
          'input[type="button"]',
          'input[type="submit"]',
          '[role="button"]',
        ].join(","),
      ),
    ];

    const inputs = [...document.querySelectorAll("input, select, textarea")];
    const videos = [...document.querySelectorAll("video")];
    const iframes = [...document.querySelectorAll("iframe")];
    const dialogs = [...document.querySelectorAll('[role="dialog"], dialog')];

    return {
      title: document.title,
      url: location.href,
      hostname: location.hostname,
      pathname: location.pathname,
      hash: location.hash,
      bodyClass:
        typeof document.body?.className === "string"
          ? document.body.className
          : null,
      bodyId: document.body?.id || null,
      counts: {
        links: links.length,
        visibleLinks: links.filter(visible).length,
        buttons: buttons.length,
        visibleButtons: buttons.filter(visible).length,
        formControls: inputs.length,
        visibleFormControls: inputs.filter(visible).length,
        videos: videos.length,
        iframes: iframes.length,
        dialogs: dialogs.length,
      },
      hasVideo: videos.length > 0,
      hasIframe: iframes.length > 0,
      hasDialog: dialogs.some(visible),
      textSample:
        document.body?.innerText?.replace(/\s+/g, " ").trim().slice(0, 1200) ||
        "",
    };
  });
}

async function inspectFrames(page) {
  const results = [];

  for (const frame of page.frames()) {
    try {
      const data = await frame.evaluate(() => {
        const selector = [
          "a[href]",
          "button:not([disabled])",
          "input:not([disabled])",
          "select:not([disabled])",
          "textarea:not([disabled])",
          "[tabindex]:not([tabindex='-1'])",
        ].join(",");

        const candidates = [...document.querySelectorAll(selector)];

        const focusable = candidates.filter((element) => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();

          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            rect.width > 0 &&
            rect.height > 0
          );
        });

        return {
          title: document.title,
          readyState: document.readyState,
          linkCount: document.querySelectorAll("a[href]").length,
          focusableCandidateCount: candidates.length,
          visibleFocusableCount: focusable.length,
          bodyTextLength: document.body?.innerText?.length ?? 0,
          bodyHtmlLength: document.body?.innerHTML?.length ?? 0,
        };
      });

      results.push({
        url: frame.url(),
        name: frame.name() || null,
        depth: getFrameDepth(frame),
        isMainFrame: frame === page.mainFrame(),
        ...data,
      });
    } catch (error) {
      results.push({
        url: frame.url(),
        name: frame.name() || null,
        depth: getFrameDepth(frame),
        isMainFrame: frame === page.mainFrame(),

        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return results;
}

async function captureDynamicFrameSnapshots(page) {
  const snapshots = [];

  const checkpoints = [
    {
      elapsedMs: 1_000,
      waitMs: 1_000,
    },
    {
      elapsedMs: 3_000,
      waitMs: 2_000,
    },
    {
      elapsedMs: 5_000,
      waitMs: 2_000,
    },
    {
      elapsedMs: 10_000,
      waitMs: 5_000,
    },
  ];

  for (const checkpoint of checkpoints) {
    await page.waitForTimeout(checkpoint.waitMs);

    const frames = await inspectFrames(page);

    snapshots.push({
      elapsedMs: checkpoint.elapsedMs,
      frameCount: frames.length,
      totalVisibleFocusableCount: frames.reduce(
        (sum, frame) => sum + (frame.visibleFocusableCount ?? 0),
        0,
      ),
      frames,
    });
  }

  return snapshots;
}

function buildSegments(trace) {
  const segments = [];

  for (const entry of trace) {
    const frameKey = entry.frame?.isMainFrame
      ? "main"
      : entry.frame?.name || entry.frame?.url || "iframe";

    const previous = segments[segments.length - 1];

    if (previous && previous.frame === frameKey) {
      previous.to = entry.step;
      previous.count += 1;

      if (entry.element?.focusIndicator?.detected) {
        previous.focusIndicators += 1;
      }

      if (entry.element?.focusIndicator?.matchesFocusVisible) {
        previous.focusVisiblePseudoMatches += 1;
      }

      continue;
    }

    segments.push({
      from: entry.step,
      to: entry.step,
      frame: frameKey,
      count: 1,

      focusIndicators: entry.element?.focusIndicator?.detected ? 1 : 0,

      focusVisiblePseudoMatches: entry.element?.focusIndicator
        ?.matchesFocusVisible
        ? 1
        : 0,
    });
  }

  return segments;
}

async function runAudit(runNumber) {
  const runId = `run-${String(runNumber).padStart(3, "0")}`;

  const runDir = path.join(baseOutputDir, runId);

  const screenshotDir = path.join(runDir, "screenshots");

  await fs.mkdir(runDir, {
    recursive: true,
  });

  if (screenshotsEnabled) {
    await fs.mkdir(screenshotDir, {
      recursive: true,
    });
  }

  /*
   * Fresh context per run:
   * fresh cookies, localStorage, sessionStorage, etc.
   *
   * Useful for observing state-dependent or
   * dynamically assigned page variations.
   */
  const context = await browser.newContext({
    viewport: {
      width: 1440,
      height: 900,
    },
  });

  const page = await context.newPage();

  try {
    console.log("\n========================================");
    console.log(`RUN ${runNumber}/${runs}`);
    console.log("========================================");
    console.log(`Opening ${url}`);
    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });

    console.log(`Final URL: ${page.url()}`);

    /*
     * Initial pause to allow the main app and
     * consent UI to initialize.
     */
    await page.waitForTimeout(2_000);

    const consentHandled = await handleConsent(page);

    /*
     * Capture page structure immediately after
     * consent handling.
     */
    const fingerprint = await getPageFingerprint(page);

    console.log(`Page: ${fingerprint.title}`);
    console.log(`Links: ${fingerprint.counts.links}`);
    console.log(`Buttons: ${fingerprint.counts.buttons}`);
    console.log(`Form controls: ${fingerprint.counts.formControls}`);
    console.log(`Videos: ${fingerprint.counts.videos}`);
    console.log(`Initial iframe count: ${fingerprint.counts.iframes}`);

    /*
     * Capture the initial visual state for
     * comparison with the keyboard trace.
     */
    if (screenshotsEnabled) {
      await page.screenshot({
        path: path.join(runDir, "initial.png"),
        fullPage: false,
      });
    }

    /*
     * Observe dynamically loaded iframe/ad state.
     *
     * Media, ads and embedded widgets may load
     * asynchronously and change the keyboard path.
     */
    console.log("\nWatching iframe/ad state for 10 seconds...");

    const frameSnapshots = await captureDynamicFrameSnapshots(page);

    for (const snapshot of frameSnapshots) {
      console.log(`\n+${snapshot.elapsedMs}ms`);

      console.table(
        snapshot.frames.map((frame) => ({
          main: frame.isMainFrame ? "yes" : "",
          depth: frame.depth,
          name: frame.name || "",
          ready: frame.readyState || "",
          focusable: frame.visibleFocusableCount ?? "",
          links: frame.linkCount ?? "",
          url: truncate(frame.url, 70),
        })),
      );
    }

    await fs.writeFile(
      path.join(runDir, "fingerprint.json"),
      JSON.stringify(
        {
          run: runNumber,
          consentHandled,
          ...fingerprint,
          frameSnapshots,
        },
        null,
        2,
      ),
    );

    /*
     * Start keyboard trace from a known state.
     */
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }

      document.body?.focus();
    });

    const trace = [];

    console.log(
      `\nTracing ${maxSteps} ${
        direction === "backward" ? "Shift+Tab" : "Tab"
      } presses...\n`,
    );

    for (let step = 1; step <= maxSteps; step++) {
      await page.keyboard.press(direction === "backward" ? "Shift+Tab" : "Tab");

      /*
       * Give focus transitions, iframe navigation,
       * and focus styles a moment to settle.
       */
      await page.waitForTimeout(100);

      const focused = await findFocusedElement(page);

      const entry = {
        step,
        timestamp: new Date().toISOString(),
        ...focused,
      };

      trace.push(entry);

      const frameLabel = focused?.frame?.isMainFrame
        ? "MAIN"
        : `IFRAME ${truncate(focused?.frame?.url, 55)}`;

      const element = focused?.element;

      const focusLabel = element?.focusIndicator?.detected
        ? "INDICATOR"
        : "NO-IND";

      const pseudoLabel = element?.focusIndicator?.matchesFocusVisible
        ? ":FV"
        : "   ";

      console.log(
        [
          String(step).padStart(3, "0"),
          focusLabel.padEnd(8),
          pseudoLabel,
          frameLabel.padEnd(68),
          `<${element?.tag ?? "?"}>`,
          truncate(
            element?.name ||
              element?.href ||
              element?.id ||
              element?.className ||
              "",
            60,
          ),
        ].join(" | "),
      );

      if (screenshotsEnabled) {
        const filename = `tab-${String(step).padStart(3, "0")}.png`;

        await page.screenshot({
          path: path.join(screenshotDir, filename),
          fullPage: false,
        });

        entry.screenshot = filename;
      }
    }

    const segments = buildSegments(trace);

    await fs.writeFile(
      path.join(runDir, "keyboard.json"),
      JSON.stringify(
        {
          run: runNumber,
          url,
          finalUrl: page.url(),
          viewport: {
            width: 1440,
            height: 900,
          },
          maxSteps,
          generatedAt: new Date().toISOString(),
          fingerprint,
          frameSnapshots,
          segments,
          trace,
        },
        null,
        2,
      ),
    );

    const summary = trace.map((entry) => ({
      step: entry.step,
      frame: entry.frame?.isMainFrame ? "main" : entry.frame?.url,
      frameName: entry.frame?.name,
      tag: entry.element?.tag,
      id: entry.element?.id,
      name: entry.element?.name,
      href: entry.element?.href,
      visible: entry.element?.visible,
      focusVisiblePseudo: entry.element?.focusIndicator?.matchesFocusVisible,
      focusIndicatorDetected: entry.element?.focusIndicator?.detected,
    }));

    await fs.writeFile(
      path.join(runDir, "summary.json"),
      JSON.stringify(summary, null, 2),
    );

    const noDetectedIndicatorCount = trace.filter(
      ({ element }) => element && !element.focusIndicator?.detected,
    ).length;

    const focusVisiblePseudoCount = trace.filter(
      ({ element }) => element?.focusIndicator?.matchesFocusVisible,
    ).length;

    const iframeSteps = trace.filter(
      ({ frame }) => frame && !frame.isMainFrame,
    ).length;

    const finalFrameSnapshot = frameSnapshots[frameSnapshots.length - 1];

    const finalIframeFocusableCount = finalFrameSnapshot.frames
      .filter((frame) => !frame.isMainFrame)
      .reduce((sum, frame) => sum + (frame.visibleFocusableCount ?? 0), 0);

    console.log("\n────────────────────────────");
    console.log(`Run ${runNumber} complete`);
    console.log("────────────────────────────");

    console.log(`Page:                       ${fingerprint.title}`);
    console.log(`Focus stops:                ${trace.length}`);
    console.log(`No detected indicator*:     ${noDetectedIndicatorCount}`);
    console.log(`:focus-visible matches:     ${focusVisiblePseudoCount}`);
    console.log(`Iframe keyboard stops:      ${iframeSteps}`);
    console.log(`Iframe focusables at +10s:  ${finalIframeFocusableCount}`);
    console.log("\nSegments:");
    console.table(segments);

    return {
      run: runNumber,
      finalUrl: page.url(),
      pageTitle: fingerprint.title,
      linkCount: fingerprint.counts.links,
      buttonCount: fingerprint.counts.buttons,
      formControlCount: fingerprint.counts.formControls,
      videoCount: fingerprint.counts.videos,
      initialIframeCount: fingerprint.counts.iframes,
      iframeCountAt10s: finalFrameSnapshot.frames.filter(
        (frame) => !frame.isMainFrame,
      ).length,
      iframeFocusableAt10s: finalIframeFocusableCount,
      noDetectedIndicatorCount,
      focusVisiblePseudoCount,
      iframeSteps,
      segments,
    };
  } finally {
    await context.close();
  }
}

try {
  const runResults = [];

  for (let runNumber = 1; runNumber <= runs; runNumber++) {
    const result = await runAudit(runNumber);

    runResults.push(result);
  }

  await fs.writeFile(
    path.join(baseOutputDir, "runs-summary.json"),
    JSON.stringify(
      {
        url,
        runs,
        maxSteps,

        generatedAt: new Date().toISOString(),

        results: runResults,
      },
      null,
      2,
    ),
  );

  console.log("\n========================================");
  console.log("ALL RUNS COMPLETE");
  console.log("========================================");

  console.table(
    runResults.map((result) => ({
      run: result.run,
      links: result.linkCount,
      buttons: result.buttonCount,
      forms: result.formControlCount,
      videos: result.videoCount,
      initialFrames: result.initialIframeCount,
      framesAt10s: result.iframeCountAt10s,
      iframeFocusable: result.iframeFocusableAt10s,
      iframeTabStops: result.iframeSteps,
      noIndicator: result.noDetectedIndicatorCount,
    })),
  );

  console.log(
    `\nSummary written to ${path.join(baseOutputDir, "runs-summary.json")}`,
  );

  console.log(
    "\n* Focus-indicator detection is heuristic and requires manual verification.",
  );
} finally {
  await browser.close();
}
