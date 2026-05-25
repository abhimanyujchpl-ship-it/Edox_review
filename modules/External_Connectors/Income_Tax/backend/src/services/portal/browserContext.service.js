import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { pathToFileURL } from "url";
import { PATHS, PORTAL_BROWSER_CONFIG } from "../../utils/constants.js";
import { assertPathInsideRoot, normalizeSafeFileName, resolveSafePath } from "../../utils/safePath.js";

let playwrightModulePromise = null;

async function resolvePlaywrightModule() {
  if (playwrightModulePromise) {
    return playwrightModulePromise;
  }

  playwrightModulePromise = (async () => {
    try {
      return await import("playwright");
    } catch {
      const packageRoot = path.resolve(PATHS.moduleRoot, "..");
      const fallbacks = [
        path.resolve(packageRoot, "node_modules", "playwright", "index.mjs"),
        path.resolve(PATHS.moduleRoot, "node_modules", "playwright", "index.mjs"),
        path.resolve(PATHS.repoRoot, "node_modules", "playwright", "index.mjs"),
        path.resolve(PATHS.repoRoot, "platform", "frontend", "node_modules", "playwright", "index.mjs"),
        path.resolve(PATHS.repoRoot, "modules", "builder-to-portal", "backend", "node_modules", "playwright", "index.mjs"),
        path.resolve(PATHS.repoRoot, "modules", "compliance_tds", "node_modules", "playwright", "index.mjs"),
        path.resolve(PATHS.repoRoot, "modules", "External_Connectors", "Traces", "backend", "node_modules", "playwright", "index.mjs"),
      ];

      for (const candidate of fallbacks) {
        if (!fs.existsSync(candidate)) continue;
        return import(pathToFileURL(candidate).href);
      }

      throw new Error(
        `Playwright module not found. Checked: ${fallbacks.join("; ")}. ` +
          "Install playwright in Income_Tax module or provide a shared repo node_modules dependency."
      );
    }
  })();

  return playwrightModulePromise;
}

export async function getPlaywrightChromium() {
  const moduleRef = await resolvePlaywrightModule();
  if (!moduleRef?.chromium) {
    throw new Error("Playwright chromium export is unavailable");
  }
  return moduleRef.chromium;
}

export function buildProfileDirectoryName(scope = {}) {
  const userPart = normalizeSafeFileName(String(scope.userId || "0"), "0");
  const entityPart = normalizeSafeFileName(String(scope.entityId || "0"), "0");
  const runPart = normalizeSafeFileName(String(scope.runId || randomUUID()), "run");
  return `itx-${userPart}-${entityPart}-${runPart}-${Date.now()}`;
}

export async function cleanupProfileDirectory(profilePath = "") {
  const input = String(profilePath || "").trim();
  if (!input) {
    return { success: true };
  }

  const root = path.resolve(PATHS.profilesRoot);
  const resolved = path.resolve(input);
  assertPathInsideRoot(root, resolved);

  if (resolved === root) {
    throw new Error("Refusing to remove root profiles directory");
  }

  await fsp.rm(resolved, { recursive: true, force: true });
  return { success: true, profilePath: resolved };
}

export async function openBrowserContext(options = {}) {
  const {
    scope = {},
    profilePath = "",
    optimizeResources = false,
  } = options;

  await fsp.mkdir(PATHS.profilesRoot, { recursive: true });
  const resolvedProfilePath = profilePath
    ? assertPathInsideRoot(PATHS.profilesRoot, path.resolve(profilePath))
    : resolveSafePath(PATHS.profilesRoot, buildProfileDirectoryName(scope));

  await cleanupProfileDirectory(resolvedProfilePath).catch(() => {});
  await fsp.mkdir(resolvedProfilePath, { recursive: true });

  let context = null;
  try {
    const chromium = await getPlaywrightChromium();
    context = await chromium.launchPersistentContext(resolvedProfilePath, {
      channel: PORTAL_BROWSER_CONFIG.channel,
      headless: PORTAL_BROWSER_CONFIG.headless,
      acceptDownloads: PORTAL_BROWSER_CONFIG.acceptDownloads,
      ignoreHTTPSErrors: PORTAL_BROWSER_CONFIG.ignoreHTTPSErrors,
      args: [...PORTAL_BROWSER_CONFIG.args],
      viewport: { ...PORTAL_BROWSER_CONFIG.viewport },
    });

    await context.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => undefined });
      window.chrome = { runtime: {} };
      Object.defineProperty(navigator, "languages", { get: () => ["en-US", "en"] });
      Object.defineProperty(navigator, "plugins", { get: () => [1, 2, 3, 4] });

      try {
        if (window.__itxLogoutNoGuardInstalled) {
          return;
        }
        window.__itxLogoutNoGuardInstalled = true;

        const normalizeText = (value) => String(value || "")
          .replace(/\s+/g, " ")
          .trim()
          .toLowerCase();

        const LOGOUT_WARNING_A = "for security reasons, we have disabled back, forward and refresh actions of the browser";
        const LOGOUT_WARNING_B = "are you sure you want to logout";
        const isElementVisible = (element) => {
          if (!(element instanceof HTMLElement)) return false;
          const style = window.getComputedStyle(element);
          if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
            return false;
          }
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };

        const clickLogoutNoIfVisible = () => {
          try {
            const modalNodes = Array.from(document.querySelectorAll("div.modal-content, .modal-content"));
            for (const modal of modalNodes) {
              if (!isElementVisible(modal)) continue;
              const modalText = normalizeText(modal?.textContent || "");
              if (!modalText.includes(LOGOUT_WARNING_A) || !modalText.includes(LOGOUT_WARNING_B)) {
                continue;
              }

              const buttons = Array.from(modal.querySelectorAll("button, [role='button']"));
              for (const button of buttons) {
                const label = normalizeText(button?.textContent || "");
                if (label !== "no") continue;
                if (button instanceof HTMLElement && isElementVisible(button)) {
                  button.focus?.();
                  button.click?.();
                  return true;
                }
              }
            }
          } catch {
            // best-effort popup guard
          }
          return false;
        };

        clickLogoutNoIfVisible();

        const observer = new MutationObserver(() => {
          clickLogoutNoIfVisible();
        });

        const rootNode = document.documentElement || document.body;
        if (rootNode) {
          observer.observe(rootNode, {
            childList: true,
            subtree: true,
            characterData: true,
          });
        }

        window.setInterval(() => {
          clickLogoutNoIfVisible();
        }, 900);

        document.addEventListener("visibilitychange", () => {
          if (!document.hidden) {
            clickLogoutNoIfVisible();
          }
        }, true);
      } catch {
        // guard setup is best-effort
      }
    });

    if (optimizeResources) {
      await context.route("**/*", (route) => {
        const resourceType = route.request().resourceType();
        if (resourceType === "image" || resourceType === "font" || resourceType === "media") {
          return route.abort().catch(() => {});
        }
        return route.continue().catch(() => {});
      });
    }

    const page = context.pages()[0] || (await context.newPage());
    return {
      success: true,
      context,
      page,
      profilePath: resolvedProfilePath,
    };
  } catch (error) {
    if (context) {
      await context.close().catch(() => {});
    }
    await cleanupProfileDirectory(resolvedProfilePath).catch(() => {});
    throw error;
  }
}

export async function closeBrowserContext(context = null, options = {}) {
  const profilePath = String(options.profilePath || "").trim();
  let closeError = null;

  if (context && typeof context.close === "function") {
    await context.close().catch((error) => {
      closeError = error;
    });
  }

  if (profilePath) {
    await cleanupProfileDirectory(profilePath).catch(() => {});
  }

  return {
    success: !closeError,
    error: closeError ? String(closeError.message || closeError) : null,
  };
}
