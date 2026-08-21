import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const args = process.argv.slice(2);

const url = args.find((arg) => !arg.startsWith("--"));

const headed = args.includes("--headed");
const manual = args.includes("--manual");

const outputArg = args.find((arg) => arg.startsWith("--output="));

const authArg = args.find((arg) => arg.startsWith("--auth="));

const outputDir = outputArg
  ? outputArg.slice("--output=".length)
  : "audits/control-inventory";

const authFile = authArg ? authArg.slice("--auth=".length) : null;

if (!url) {
  console.error(
    "Usage: node scripts/control-inventory.mjs <url> [--headed] [--manual] [--auth=path] [--output=path]",
  );

  process.exit(1);
}

if (authFile) {
  try {
    await fs.access(authFile);
  } catch {
    console.error(`Authentication state file not found: ${authFile}`);

    process.exit(1);
  }
}

await fs.mkdir(outputDir, {
  recursive: true,
});

const browser = await chromium.launch({
  headless: !headed,
});

const contextOptions = {
  viewport: {
    width: 1440,
    height: 900,
  },
};

if (authFile) {
  contextOptions.storageState = authFile;
}

const context = await browser.newContext(contextOptions);

const page = await context.newPage();

function truncate(value, length = 100) {
  if (!value) return "";

  const normalized = value.replace(/\s+/g, " ").trim();

  return normalized.length > length
    ? `${normalized.slice(0, length - 1)}…`
    : normalized;
}

async function handleConsent(page) {
  const candidates = [
    /Давам съгласие/i,
    /Съгласен съм/i,
    /Приемам/i,
    /Accept all/i,
    /Accept/i,
  ];

  for (const name of candidates) {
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

async function collectControls(frame) {
  try {
    return await frame.evaluate(() => {
      function normalizeText(value) {
        return (value || "").replace(/\s+/g, " ").trim();
      }

      function isVisible(element) {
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

      function isNaturallyFocusable(element) {
        const tag = element.tagName.toLowerCase();

        if (
          element.hasAttribute("disabled") ||
          element.getAttribute("aria-disabled") === "true"
        ) {
          return false;
        }

        if (tag === "a") {
          return element.hasAttribute("href");
        }

        if (
          tag === "input" ||
          tag === "select" ||
          tag === "textarea" ||
          tag === "button"
        ) {
          return true;
        }

        if (tag === "iframe" || tag === "object" || tag === "embed") {
          return true;
        }

        if (
          (tag === "audio" || tag === "video") &&
          element.hasAttribute("controls")
        ) {
          return true;
        }

        return (
          element.hasAttribute("contenteditable") &&
          element.getAttribute("contenteditable") !== "false"
        );
      }

      function isSequentiallyFocusable(element) {
        if (!isVisible(element)) {
          return false;
        }

        if (
          element.hasAttribute("disabled") ||
          element.getAttribute("aria-disabled") === "true"
        ) {
          return false;
        }

        if (
          element.hasAttribute("tabindex") &&
          Number(element.getAttribute("tabindex")) < 0
        ) {
          return false;
        }

        if (element.tabIndex >= 0) {
          return true;
        }

        return isNaturallyFocusable(element);
      }

      function getLabelText(element) {
        if (!element.id) {
          return "";
        }

        try {
          return [
            ...document.querySelectorAll(
              `label[for="${CSS.escape(element.id)}"]`,
            ),
          ]
            .map((label) => normalizeText(label.textContent))
            .filter(Boolean)
            .join(" ");
        } catch {
          return "";
        }
      }

      function getAccessibleNameGuess(element) {
        const labelledBy =
          element
            .getAttribute("aria-labelledby")
            ?.split(/\s+/)
            .map((id) =>
              normalizeText(document.getElementById(id)?.textContent),
            )
            .filter(Boolean)
            .join(" ") || "";

        return normalizeText(
          element.getAttribute("aria-label") ||
            labelledBy ||
            getLabelText(element) ||
            element.getAttribute("alt") ||
            element.getAttribute("title") ||
            element.getAttribute("placeholder") ||
            element.textContent ||
            "",
        );
      }

      function getSelectorHint(element) {
        if (element.id) {
          return `#${element.id}`;
        }

        const classes =
          typeof element.className === "string"
            ? element.className.trim().split(/\s+/).filter(Boolean).slice(0, 3)
            : [];

        if (classes.length) {
          return [
            element.tagName.toLowerCase(),
            ...classes.map((name) => `.${name}`),
          ].join("");
        }

        return element.tagName.toLowerCase();
      }

      const interactiveRoles = new Set([
        "button",
        "link",
        "menuitem",
        "menuitemcheckbox",
        "menuitemradio",
        "option",
        "tab",
        "checkbox",
        "radio",
        "switch",
        "treeitem",
      ]);

      const nativeInteractiveTags = new Set([
        "a",
        "button",
        "input",
        "select",
        "textarea",
      ]);

      function getInteractionEvidence(element) {
        const tag = element.tagName.toLowerCase();

        const role = element.getAttribute("role");

        const className =
          typeof element.className === "string"
            ? element.className.toLowerCase()
            : "";

        const appearsDisabled =
          element.hasAttribute("disabled") ||
          element.getAttribute("aria-disabled") === "true" ||
          /\bdisabled\b/i.test(className);

        const style = getComputedStyle(element);

        const parentStyle = element.parentElement
          ? getComputedStyle(element.parentElement)
          : null;

        const hasOnclick =
          element.hasAttribute("onclick") ||
          typeof element.onclick === "function";

        const nativeInteractive =
          tag === "a"
            ? element.hasAttribute("href")
            : nativeInteractiveTags.has(tag);

        const interactiveRole = interactiveRoles.has(role);

        /*
         * cursor:pointer is inherited.
         *
         * Only count it as direct evidence
         * when the parent itself does not
         * already have cursor:pointer.
         */
        const pointer = style.cursor === "pointer";

        const parentPointer = parentStyle?.cursor === "pointer";

        const directPointer = pointer && !parentPointer;

        /*
         * Framework-specific signals.
         *
         * These are implementation hints,
         * not generic accessibility rules.
         */
        const frameworkSignals = [];

        if (element.hasAttribute("__gwt_row")) {
          frameworkSignals.push("gwt-row");
        }

        const interactiveClass =
          /(button|btn|menuitem|trigger|action|toolbar)/.test(className);

        const signals = [];

        if (nativeInteractive) {
          signals.push("native-interactive");
        }

        if (interactiveRole) {
          signals.push(`role:${role}`);
        }

        if (hasOnclick) {
          signals.push("onclick");
        }

        for (const signal of frameworkSignals) {
          signals.push(signal);
        }

        if (directPointer) {
          signals.push("direct-pointer");
        }

        if (interactiveClass) {
          signals.push("interactive-class");
        }

        return {
          signals,
          hasOnclick,
          nativeInteractive,
          interactiveRole,
          frameworkSignals,
          pointer,
          parentPointer,
          directPointer,
          appearsDisabled,
        };
      }

      function confidenceFor(element, evidence) {
        /*
         * HIGH:
         * Strong evidence that this is
         * intended to be interactive.
         */
        if (
          evidence.hasOnclick ||
          evidence.nativeInteractive ||
          evidence.interactiveRole
        ) {
          return "high";
        }

        /*
         * Known framework-specific control
         * patterns are also elevated.
         */
        if (evidence.frameworkSignals.length > 0) {
          return "high";
        }

        /*
         * MEDIUM:
         * Appears interactive, but no
         * explicit interaction handler or
         * semantic role was found.
         */
        if (
          evidence.directPointer ||
          evidence.signals.includes("interactive-class")
        ) {
          return "medium";
        }

        return "low";
      }

      const candidates = [...document.querySelectorAll("*")]
        .filter(isVisible)
        .map((element) => {
          const evidence = getInteractionEvidence(element);

          return {
            element,
            evidence,
          };
        })
        .filter(
          ({ evidence }) =>
            evidence.signals.length > 0 && !evidence.appearsDisabled,
        );

      /*
       * Remove obvious container duplicates.
       *
       * Example:
       *
       * table
       *   row 1
       *   row 2
       *   row 3
       *
       * If a candidate contains multiple
       * independently interactive descendants,
       * it is probably a widget container
       * rather than one logical action.
       */
      const filtered = candidates.filter(({ element }) => {
        const descendants = candidates.filter(
          ({ element: other }) => other !== element && element.contains(other),
        );

        const independentChildren = descendants.filter(
          ({ evidence }) =>
            evidence.hasOnclick ||
            evidence.nativeInteractive ||
            evidence.interactiveRole ||
            evidence.frameworkSignals.length > 0 ||
            evidence.directPointer,
        );

        if (
          independentChildren.length >= 2 &&
          !nativeInteractiveTags.has(element.tagName.toLowerCase()) &&
          !interactiveRoles.has(element.getAttribute("role"))
        ) {
          return false;
        }

        return true;
      });

      /*
       * Collapse nested candidates
       * representing the same visual control.
       */
      const deduped = filtered.filter(({ element, evidence }) => {
        const rect = element.getBoundingClientRect();

        const text = getAccessibleNameGuess(element);

        const strongerAncestor = filtered.find(
          ({ element: ancestor, evidence: ancestorEvidence }) => {
            if (ancestor === element || !ancestor.contains(element)) {
              return false;
            }

            const ancestorRect = ancestor.getBoundingClientRect();

            const sameGeometry =
              Math.abs(ancestorRect.x - rect.x) <= 2 &&
              Math.abs(ancestorRect.y - rect.y) <= 2 &&
              Math.abs(ancestorRect.width - rect.width) <= 2 &&
              Math.abs(ancestorRect.height - rect.height) <= 2;

            if (!sameGeometry) {
              return false;
            }

            const ancestorText = getAccessibleNameGuess(ancestor);

            const sameMeaning =
              ancestorText === text ||
              ancestorText.includes(text) ||
              text.includes(ancestorText);

            if (!sameMeaning) {
              return false;
            }

            const score = (ev) => {
              let value = 0;

              if (ev.hasOnclick) {
                value += 5;
              }

              if (ev.nativeInteractive) {
                value += 5;
              }

              if (ev.interactiveRole) {
                value += 4;
              }

              if (ev.frameworkSignals.length > 0) {
                value += 3;
              }

              if (ev.directPointer) {
                value += 2;
              }

              return value;
            };

            return score(ancestorEvidence) >= score(evidence);
          },
        );

        return !strongerAncestor;
      });

      /*
       * Suppress wrapper candidates that are
       * not themselves sequentially focusable
       * but contain a sequentially focusable
       * descendant.
       *
       * Example: a styled file-upload wrapper
       * containing a real <input type="file">.
       */
      const actionable = deduped.filter(({ element }) => {
        const focusableDescendant = [...element.querySelectorAll("*")].some(
          (child) => isSequentiallyFocusable(child),
        );

        if (!isSequentiallyFocusable(element) && focusableDescendant) {
          return false;
        }

        return true;
      });

      return actionable.map(({ element, evidence }, index) => {
        const rect = element.getBoundingClientRect();

        const style = getComputedStyle(element);

        const naturallyFocusable = isNaturallyFocusable(element);

        const sequentiallyFocusable = isSequentiallyFocusable(element);

        return {
          index,
          confidence: confidenceFor(element, evidence),
          interactionEvidence: evidence.signals,
          frameworkSignals: evidence.frameworkSignals,
          tag: element.tagName.toLowerCase(),
          id: element.id || null,
          className:
            typeof element.className === "string" ? element.className : null,
          selectorHint: getSelectorHint(element),
          text: normalizeText(element.textContent),
          accessibleNameGuess: getAccessibleNameGuess(element),
          role: element.getAttribute("role"),
          href: element instanceof HTMLAnchorElement ? element.href : null,
          type: element.getAttribute("type"),
          tabindexAttribute: element.getAttribute("tabindex"),
          tabIndex: element.tabIndex,
          naturallyFocusable,
          sequentiallyFocusable,
          hasOnclick: evidence.hasOnclick,
          cursor: style.cursor,
          pointerInherited: evidence.pointer && evidence.parentPointer,
          rect: {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },

          html: element.outerHTML.slice(0, 700),
        };
      });
    });
  } catch (error) {
    console.warn(
      `Could not inspect frame ${frame.url()}:`,
      error instanceof Error ? error.message : String(error),
    );

    return [];
  }
}

async function collectInventory(page) {
  const inventory = [];

  for (const frame of page.frames()) {
    const controls = await collectControls(frame);

    for (const control of controls) {
      inventory.push({
        frame: {
          url: frame.url(),

          name: frame.name() || null,

          isMainFrame: frame === page.mainFrame(),
        },

        ...control,
      });
    }
  }

  return inventory;
}

function summarize(inventory) {
  const sequentiallyFocusable = inventory.filter(
    (item) => item.sequentiallyFocusable,
  );

  const suspicious = inventory.filter(
    (item) =>
      !item.sequentiallyFocusable &&
      (item.confidence === "high" || item.confidence === "medium"),
  );

  const highConfidence = suspicious.filter(
    (item) => item.confidence === "high",
  );

  const mediumConfidence = suspicious.filter(
    (item) => item.confidence === "medium",
  );

  return {
    visibleInteractive: inventory.length,
    sequentiallyFocusableCount: sequentiallyFocusable.length,
    potentialTabGaps: suspicious.length,
    highConfidenceCount: highConfidence.length,
    mediumConfidenceCount: mediumConfidence.length,
    sequentiallyFocusable,
    suspicious,
    highConfidence,
    mediumConfidence,
  };
}

function printSuspicious(items) {
  console.log("\nPotential Tab-reachability gaps");

  console.log("────────────────────────────────────");

  if (items.length === 0) {
    console.log("No suspicious visible interactive controls found.");

    return;
  }

  for (const item of items) {
    console.log("");

    console.log(
      `[${item.frame.isMainFrame ? "MAIN" : "IFRAME"}]`,
      truncate(item.accessibleNameGuess || item.text || "(unnamed)", 70),
    );

    console.log(`  confidence: ${item.confidence.toUpperCase()}`);
    console.log(`  evidence:   ${item.interactionEvidence.join(", ") || "-"}`);
    console.log(`  selector:   ${item.selectorHint}`);
    console.log(`  tag:        <${item.tag}>`);
    console.log(`  role:       ${item.role ?? "-"}`);
    console.log(`  tabIndex:   ${item.tabIndex}`);
    console.log(`  onclick:    ${item.hasOnclick}`);
    console.log(`  cursor:     ${item.cursor}`);

    if (item.href) {
      console.log(`  href:       ${truncate(item.href, 100)}`);
    }
  }
}

try {
  console.log(`Opening ${url}`);

  if (authFile) {
    console.log(`Auth state: ${authFile}`);
  }

  await page.goto(url, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });

  await page.waitForTimeout(3_000);

  console.log(`Final URL: ${page.url()}`);

  await handleConsent(page);

  await page.waitForTimeout(2_000);

  if (manual) {
    console.log(`
────────────────────────────────────────
MANUAL NAVIGATION MODE
────────────────────────────────────────

Navigate in the opened browser to the exact
application state you want to inspect.

Examples:
- detail page
- form
- modal/dialog
- media player
- authenticated application state

When the target state is ready, return here
and press ENTER.
`);

    await new Promise((resolve) => {
      process.stdin.once("data", resolve);
    });

    await page.waitForTimeout(1_000);

    console.log(`Auditing current state: ${page.url()}`);
  }

  await page.screenshot({
    path: path.join(outputDir, "page.png"),

    fullPage: false,
  });

  const inventory = await collectInventory(page);

  const result = summarize(inventory);

  await fs.writeFile(
    path.join(outputDir, "inventory.json"),

    JSON.stringify(
      {
        url,
        finalUrl: page.url(),
        generatedAt: new Date().toISOString(),
        authStateUsed: Boolean(authFile),
        counts: {
          visibleInteractive: result.visibleInteractive,
          sequentiallyFocusable: result.sequentiallyFocusableCount,
          potentialTabGaps: result.potentialTabGaps,
          highConfidence: result.highConfidenceCount,
          mediumConfidence: result.mediumConfidenceCount,
        },

        controls: inventory,
      },
      null,
      2,
    ),
  );

  await fs.writeFile(
    path.join(outputDir, "potential-tab-gaps.json"),

    JSON.stringify(result.suspicious, null, 2),
  );

  console.log("\n────────────────────────────────────");
  console.log("Control inventory complete");
  console.log("────────────────────────────────────");
  console.log(`Visible interactive:       ${result.visibleInteractive}`);
  console.log(
    `Sequentially focusable:    ${result.sequentiallyFocusableCount}`,
  );
  console.log(`Potential Tab gaps:        ${result.potentialTabGaps}`);
  console.log(`  HIGH confidence:         ${result.highConfidenceCount}`);
  console.log(`  MEDIUM confidence:       ${result.mediumConfidenceCount}`);

  printSuspicious(result.suspicious);

  console.log(`\nResults written to ${outputDir}`);
  console.log(
    "\nIMPORTANT: these are heuristics and candidates for manual verification, not confirmed WCAG failures.",
  );
} finally {
  await context.close();
  await browser.close();
}
