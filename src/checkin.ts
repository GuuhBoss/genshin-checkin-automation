#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import type { BrowserContext, Page } from "playwright";

const SELECTORS = {
  checkInTool: '.tools-list .tools-item .mhy-tool-main[aria-label="Check-In"]',
  avatar: ".mhy-hoyolab-header .mhy-hoyolab-account-block__avatar",
  loginIframe: "#hyv-account-frame",
  dialog: ".hyv-dialog-container",
  usernameInput: '.hyv-dialog-container input[name="username"]',
  passwordInput: '.hyv-dialog-container input[name="password"]',
  submitLogin: '.hyv-dialog-container button[type="submit"]',
  interestDismiss: ".mhy-interest-selector__header .normal__quaternary button",
  guideClose:
    '[class^="components-home-assets-__sign-guide_---guide-close"], [class*=" components-home-assets-__sign-guide_---guide-close"]',
  redPoint:
    '[class^="components-home-assets-__sign-content-test_---red-point"], [class*=" components-home-assets-__sign-content-test_---red-point"]',
  signItem:
    '[class^="components-home-assets-__sign-content-test_---sign-item"], [class*=" components-home-assets-__sign-content-test_---sign-item"]',
} as const;

type AccountCredentials = {
  label: string;
  username: string;
  password: string;
};

type JsonAccount = {
  label?: string;
  username: string;
  password: string;
};

type JsonConfig = {
  accounts?: JsonAccount[];
  options?: {
    headless?: boolean;
    slowMo?: number;
    defaultTimeoutMs?: number;
  };
};

type RuntimeConfig = {
  accounts: AccountCredentials[];
  options: {
    headless?: boolean;
    slowMo?: number;
    defaultTimeoutMs?: number;
  };
};

function parseAccountsFromJsonConfig(raw: JsonConfig): AccountCredentials[] {
  if (!Array.isArray(raw.accounts) || raw.accounts.length === 0) {
    throw new Error("Config file must contain a non-empty 'accounts' array.");
  }

  return raw.accounts.map((account, idx) => {
    const label = account.label?.trim() || account.username?.trim() || `account-${idx + 1}`;
    const username = account.username?.trim();
    const password = account.password?.trim();

    if (!username) {
      throw new Error(`Config account '${label}' is missing username.`);
    }
    if (!password) {
      throw new Error(`Config account '${label}' is missing password.`);
    }

    return { label, username, password };
  });
}

function getConfigPathFromArgs(): string {
  const argv = process.argv.slice(2);
  const index = argv.findIndex((arg) => arg === "--config");

  if (index !== -1 && argv[index + 1]) {
    return argv[index + 1];
  }

  const inline = argv.find((arg) => arg.startsWith("--config="));
  if (inline) {
    return inline.slice("--config=".length);
  }

  return "accounts.json";
}

function isHeadedMode(): boolean {
  return process.argv.slice(2).includes("--headed");
}

async function getRuntimeConfigFromJson(): Promise<RuntimeConfig> {
  const configPath = getConfigPathFromArgs();
  const absolutePath = resolve(process.cwd(), configPath);
  let content: string;
  try {
    content = await readFile(absolutePath, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to read config file at ${absolutePath}: ${message}`);
  }

  let parsed: JsonConfig;
  try {
    parsed = JSON.parse(content) as JsonConfig;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON config at ${absolutePath}: ${message}`);
  }

  const accounts = parseAccountsFromJsonConfig(parsed);
  console.log(`Loaded ${accounts.length} account(s) from ${absolutePath}`);
  return {
    accounts,
    options: {
      headless: parsed.options?.headless,
      slowMo: parsed.options?.slowMo,
      defaultTimeoutMs: parsed.options?.defaultTimeoutMs,
    },
  };
}

async function openCheckInPage(page: Page, context: BrowserContext): Promise<Page> {
  await page.waitForLoadState("networkidle").catch(() => {});

  const tool = page.locator(SELECTORS.checkInTool).first();
  await tool.waitFor({ state: "visible", timeout: 30000 });

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await dismissInterestSelectorIfPresent(page, attempt === 1 ? 10000 : 1500);

    const popupPromise = context.waitForEvent("page", { timeout: 10000 }).catch(() => null);
    try {
      await tool.click({ timeout: 10000 });
      const popup = await popupPromise;
      const targetPage = popup ?? page;
      await targetPage.waitForLoadState("domcontentloaded").catch(() => {});
      await targetPage.waitForLoadState("networkidle").catch(() => {});
      return targetPage;
    } catch (error) {
      await popupPromise;
      if (attempt === 3) {
        throw error;
      }
      await page.keyboard.press("Escape").catch(() => {});
      await page.waitForTimeout(500);
    }
  }

  throw new Error("Could not open check-in page.");
}

async function loginFromPopupIfNeeded(
  page: Page,
  username: string,
  password: string
): Promise<void> {
  const usernameInput = page.locator(SELECTORS.usernameInput).first();
  const passwordInput = page.locator(SELECTORS.passwordInput).first();
  const submitButton = page.locator(SELECTORS.submitLogin).first();
  const dialog = page.locator(SELECTORS.dialog).first();
  const frame = page.frameLocator(SELECTORS.loginIframe);
  const frameUsernameInput = frame.locator('input[name="username"]').first();
  const framePasswordInput = frame.locator('input[name="password"]').first();
  const frameSubmitButton = frame.locator('button[type="submit"]').first();

  let hasMainInputs = await usernameInput
    .isVisible({ timeout: 15000 })
    .catch(() => false);
  let hasFrameInputs = false;

  if (!hasMainInputs) {
    hasFrameInputs = await frameUsernameInput
      .isVisible({ timeout: 15000 })
      .catch(() => false);
  }

  if (!hasMainInputs && !hasFrameInputs) {
    const avatar = page.locator(SELECTORS.avatar).first();
    const avatarVisible = await avatar.isVisible({ timeout: 5000 }).catch(() => false);
    if (avatarVisible) {
      await avatar.click();
      hasMainInputs = await usernameInput
        .isVisible({ timeout: 5000 })
        .catch(() => false);
      if (!hasMainInputs) {
        hasFrameInputs = await frameUsernameInput
          .isVisible({ timeout: 5000 })
          .catch(() => false);
      }
    }
  }

  if (!hasMainInputs && !hasFrameInputs) {
    console.log("Login popup not shown. Continuing (likely already logged in).");
    return;
  }

  if (hasMainInputs) {
    await usernameInput.fill(username);
    await passwordInput.fill(password);
    await Promise.all([
      page.waitForLoadState("networkidle").catch(() => {}),
      submitButton.click(),
    ]);
  } else {
    await frameUsernameInput.fill(username);
    await framePasswordInput.fill(password);
    await Promise.all([
      page.waitForLoadState("networkidle").catch(() => {}),
      frameSubmitButton.click(),
    ]);
  }

  await dialog.waitFor({ state: "hidden", timeout: 20000 }).catch(() => {});
  await page
    .locator(SELECTORS.loginIframe)
    .first()
    .waitFor({ state: "hidden", timeout: 20000 })
    .catch(() => {});
  console.log("Login submitted.");
}

async function dismissInterestSelectorIfPresent(
  page: Page,
  timeout = 10000
): Promise<boolean> {
  const dismissButton = page.locator(SELECTORS.interestDismiss).first();
  const isVisible = await dismissButton.isVisible({ timeout }).catch(() => false);
  if (!isVisible) {
    return false;
  }

  await dismissButton.click({ timeout: 5000 });
  await page.waitForTimeout(250);
  console.log("Interest selector popup dismissed.");
  return true;
}

async function closeGuidePopupIfPresent(page: Page): Promise<void> {
  const closeButton = page.locator(SELECTORS.guideClose).first();
  const isVisible = await closeButton.isVisible({ timeout: 10000 }).catch(() => false);
  if (!isVisible) {
    console.log("Guide popup not shown on check-in page.");
    return;
  }

  await closeButton.click();
  await page.waitForTimeout(300);
  console.log("Guide popup closed.");
}

async function gotoHome(page: Page): Promise<void> {
  await page.goto("https://www.hoyolab.com/", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
}

async function clickPendingCheckIn(page: Page): Promise<boolean> {
  const redPoint = page.locator(SELECTORS.redPoint).first();
  const hasRedPoint = (await redPoint.count()) > 0;

  if (!hasRedPoint) {
    console.log("No pending check-in found (already claimed today or UI changed).");
    return false;
  }

  await redPoint.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
  const clicked = await redPoint.evaluate(
    (redEl, signItemSelector) => {
      const parent = redEl.closest(signItemSelector);
      if (!parent) return false;
      parent.scrollIntoView({ block: "center", behavior: "auto" });
      parent.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          view: window,
        })
      );
      return true;
    },
    SELECTORS.signItem
  );

  if (!clicked) {
    console.log("Could not find the check-in item container from the pending marker.");
    return false;
  }

  await page.waitForTimeout(2500);
  console.log("Daily check-in item clicked.");
  return true;
}

async function main(): Promise<void> {
  const runtimeConfig = await getRuntimeConfigFromJson();
  const accounts = runtimeConfig.accounts;
  const headless = isHeadedMode() ? false : (runtimeConfig.options.headless ?? true);
  const slowMo = runtimeConfig.options.slowMo ?? 0;
  const defaultTimeout = runtimeConfig.options.defaultTimeoutMs ?? 30000;

  const browser = await chromium.launch({ headless, slowMo });
  const failures: string[] = [];

  try {
    for (let i = 0; i < accounts.length; i += 1) {
      const account = accounts[i];
      const runPrefix = `[${i + 1}/${accounts.length}] ${account.label}`;
      const context = await browser.newContext();
      const page = await context.newPage();
      page.setDefaultTimeout(defaultTimeout);

      try {
        console.log(`${runPrefix}: starting check-in flow.`);
        await gotoHome(page);
        await loginFromPopupIfNeeded(page, account.username, account.password);
        await dismissInterestSelectorIfPresent(page);

        const targetPage = await openCheckInPage(page, context);
        await closeGuidePopupIfPresent(targetPage);

        const done = await clickPendingCheckIn(targetPage);
        if (done) {
          console.log(`${runPrefix}: check-in clicked.`);
        } else {
          console.log(`${runPrefix}: no click action needed.`);
        }
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        failures.push(`${account.label}: ${message}`);
        console.error(`${runPrefix}: failed -> ${message}`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }

  if (failures.length > 0) {
    throw new Error(
      `Failed accounts (${failures.length}/${accounts.length}): ${failures.join(" | ")}`
    );
  }

  console.log(`All account runs completed (${accounts.length}/${accounts.length}).`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Check-in automation failed: ${message}`);
  process.exitCode = 1;
});
