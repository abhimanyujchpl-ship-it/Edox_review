import { expect, test } from "@playwright/test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const REPO_ROOT = path.resolve(process.cwd(), "../..");
const CANONICAL_PLATFORM_SOURCE_ROOT = path.join(REPO_ROOT, "platform/frontend/src");
const STANDALONE_MASTER_ADMIN_ROOT = path.join(REPO_ROOT, "master_admin");
const SOURCE_ROOTS = [
  "platform/frontend/src",
  "modules/tracker/frontend/src",
  "module/compliance_26AS/frontend/src",
  "modules/gst portal/frontend/src",
  "modules/compliance_gst/Finance Tool/client/src",
].map((relativePath) => path.join(REPO_ROOT, relativePath));

const SCANNED_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx"]);
const IMPORT_SPECIFIER_PATTERN =
  /\b(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;
const BANNED_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  {
    label: "direct sidecar loopback port",
    pattern: /\b(?:localhost|127\.0\.0\.1):(3310|4105|5102|5106|5201|5514|5574|8117)\b/,
  },
  {
    label: "legacy Tracker Vite proxy path",
    pattern: /["'`]\/tracker-api(?:\/|["'`?])/,
  },
];

async function collectSourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".venv") {
          return [];
        }
        return collectSourceFiles(entryPath);
      }
      return SCANNED_EXTENSIONS.has(path.extname(entry.name)) ? [entryPath] : [];
    }),
  );
  return files.flat();
}

test("canonical frontend sources do not hardcode sidecar entry points", async () => {
  const sourceFiles = (await Promise.all(SOURCE_ROOTS.map(collectSourceFiles))).flat();
  const failures: string[] = [];

  for (const filePath of sourceFiles) {
    const content = await readFile(filePath, "utf8");
    for (const banned of BANNED_PATTERNS) {
      const match = banned.pattern.exec(content);
      if (match) {
        const line = content.slice(0, match.index).split(/\r?\n/).length;
        failures.push(`${path.relative(REPO_ROOT, filePath)}:${line} uses ${banned.label}: ${match[0]}`);
      }
    }
  }

  expect(failures).toEqual([]);
});

test("platform frontend does not import standalone Master Admin app sources", async () => {
  const sourceFiles = await collectSourceFiles(CANONICAL_PLATFORM_SOURCE_ROOT);
  const failures: string[] = [];

  for (const filePath of sourceFiles) {
    const content = await readFile(filePath, "utf8");
    for (const match of content.matchAll(IMPORT_SPECIFIER_PATTERN)) {
      const specifier = match[1] || match[2] || "";
      const resolvedPath = specifier.startsWith(".")
        ? path.resolve(path.dirname(filePath), specifier)
        : specifier;
      if (specifier.includes("master_admin") || resolvedPath.startsWith(STANDALONE_MASTER_ADMIN_ROOT)) {
        const line = content.slice(0, match.index).split(/\r?\n/).length;
        failures.push(`${path.relative(REPO_ROOT, filePath)}:${line} imports standalone Master Admin source: ${specifier}`);
      }
    }
  }

  expect(failures).toEqual([]);
});

test("MASTER_ADMIN users can see canonical Master Admin entry points", async () => {
  const moduleHome = await readFile(path.join(CANONICAL_PLATFORM_SOURCE_ROOT, "pages/module/ModuleHomePage.tsx"), "utf8");
  const moduleShell = await readFile(path.join(CANONICAL_PLATFORM_SOURCE_ROOT, "components/ModuleShell.tsx"), "utf8");
  const masterAdminLogin = await readFile(
    path.join(CANONICAL_PLATFORM_SOURCE_ROOT, "pages/master-admin/MasterAdminLoginPage.tsx"),
    "utf8",
  );

  for (const content of [moduleHome, moduleShell]) {
    expect(content).toContain("MASTER_ADMIN");
    expect(content).toContain("Master Admin");
    expect(content).toContain("/master-admin/dashboard");
  }

  expect(masterAdminLogin).toContain("Username or email");
  expect(masterAdminLogin).toContain("sai or masteradmin@edox.app");
});
