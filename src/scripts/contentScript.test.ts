// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";

/**
 * The scripts that run inside web pages, read as source. They must stay a
 * message relay: once one of them imports storage or the web3 stack, every
 * frame of every page loads it, and with `chrome.storage.local` closed to
 * content scripts a storage call there fails at run time, not at build time.
 * See CIPH-QRLWEXT-11 and CIPH-QRLWEXT-37.
 */
const SRC = path.resolve(__dirname, "..");

const IMPORT_PATTERN =
  /(?:import|export)\s[^"']*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s*["']([^"']+)["']/g;

const resolveLocal = (specifier: string, fromFile: string) => {
  const base = specifier.startsWith("@/")
    ? path.join(SRC, specifier.slice(2))
    : specifier.startsWith(".")
      ? path.resolve(path.dirname(fromFile), specifier)
      : undefined;
  if (!base) return undefined;
  return [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")].find(
    (candidate) => existsSync(candidate) && /\.tsx?$/.test(candidate),
  );
};

/** Every module reachable from `entry`: local files and package names. */
const collectImports = (entry: string) => {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(IMPORT_PATTERN)) {
      const specifier = match.slice(1).find(Boolean) ?? "";
      const local = resolveLocal(specifier, file);
      if (local) visit(local);
      else packages.add(specifier);
    }
  };
  visit(path.join(SRC, entry));
  return { files: [...files], packages: [...packages] };
};

describe.each(["scripts/contentScript.ts", "scripts/inPageScript.ts"])(
  "%s",
  (entry) => {
    const { files, packages } = collectImports(entry);

    it("imports neither storage nor wallet logic", () => {
      const forbidden = files
        .map((file) => path.relative(SRC, file))
        .filter(
          (file) =>
            /^(utilities|stores|services|configuration|functions|components)\//.test(
              file,
            ) || /lockManager|middlewares|phishing/.test(file),
        );
      expect(forbidden).toEqual([]);
    });

    it("imports neither the web3 stack nor an HTTP client", () => {
      expect(
        packages.filter(
          (name) =>
            /^@theqrl\/(web3|wallet\.js|mldsa87|abi|qrl-cryptography)/.test(
              name,
            ) ||
            name === "axios" ||
            name === "zod",
        ),
      ).toEqual([]);
    });

    it("does not use extension storage", () => {
      const users = files.filter((file) =>
        /\b(browser|chrome)\s*\.\s*storage\b/.test(readFileSync(file, "utf8")),
      );
      expect(users.map((file) => path.relative(SRC, file))).toEqual([]);
    });
  },
);

describe("manifest", () => {
  it("declares the in-page script for the MAIN world, in every frame, at document start", () => {
    const [relay, inPage] = manifest.content_scripts;

    expect(relay).toEqual({
      js: ["src/scripts/contentScript.ts"],
      matches: ["<all_urls>"],
      all_frames: true,
      run_at: "document_start",
    });
    expect(inPage).toEqual({
      js: ["src/scripts/inPageScript.ts"],
      matches: ["<all_urls>"],
      all_frames: true,
      run_at: "document_start",
      world: "MAIN",
    });
    expect(manifest.content_scripts).toHaveLength(2);
  });

  it("asks for neither the scripting nor the tabs permission", () => {
    expect(manifest.permissions).not.toContain("scripting");
    expect(manifest.permissions).not.toContain("tabs");
    // tabs.query reads the URL, title and icon of a tab through this.
    expect(manifest.host_permissions).toEqual(["<all_urls>"]);
  });

  it("is supported by the minimum Chrome version (MAIN world needs 111)", () => {
    expect(Number(manifest.minimum_chrome_version)).toBeGreaterThanOrEqual(111);
  });
});

describe("service worker", () => {
  const source = readFileSync(
    path.join(SRC, "scripts/serviceWorker.ts"),
    "utf8",
  );

  it("closes local storage to content scripts and registers no script", () => {
    expect(source).toMatch(
      /chrome\.storage\.local\.setAccessLevel\(\{\s*accessLevel: "TRUSTED_CONTEXTS",?\s*\}\)/,
    );
    expect(source).not.toMatch(/\bscripting\s*\./);
  });
});
