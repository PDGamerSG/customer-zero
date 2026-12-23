// Loads the target's real email code through Vite SSR. No app, no database, no env file.
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const PRISMA_ENUMS = "\0prisma-enums";
const NO_DB = "\0no-db";
const ESM_ONLY = new Set(["ERR_PACKAGE_PATH_NOT_EXPORTED", "ERR_REQUIRE_ASYNC_MODULE"]);
const UNMAPPED = new Set(["tailwind-config", "nodemailer", "prisma"]);

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function importTarget(entry) {
  if (typeof entry === "string") return entry;
  if (Array.isArray(entry)) return importTarget(entry[0]);
  return importTarget(entry.import ?? entry.node ?? entry.default);
}

/** The file an `import` of the specifier would load, for packages that `require` cannot enter. */
function esmEntry(requireTarget, specifier) {
  const parts = specifier.split("/");
  const nameLength = specifier.startsWith("@") ? 2 : 1;
  const name = parts.slice(0, nameLength).join("/");
  const subpath = [".", ...parts.slice(nameLength)].join("/");
  const dir = requireTarget.resolve
    .paths(name)
    .map((modules) => join(modules, name))
    .find((candidate) => existsSync(join(candidate, "package.json")));
  if (!dir) throw new Error(`Package ${name} is not installed in the target`);
  const { exports, module, main } = readJson(join(dir, "package.json"));
  const root = subpath === "." ? (exports ?? module ?? main) : undefined;
  return join(dir, importTarget(exports?.[subpath] ?? root));
}

async function fromTarget(requireTarget, specifier) {
  try {
    return requireTarget(specifier);
  } catch (error) {
    if (!ESM_ONLY.has(error.code)) throw error;
    return import(pathToFileURL(esmEntry(requireTarget, specifier)).href);
  }
}

// @prisma/client is empty until "prisma generate" runs. The templates only use its enums,
// so this makes the same enum objects from schema.prisma.
function prismaEnums(repoPath) {
  const schema = readFileSync(join(repoPath, "packages/prisma/schema.prisma"), "utf8");
  const blocks = schema.matchAll(/^enum (\w+) \{([\s\S]*?)^\}/gm);
  const code = Array.from(blocks, ([, name, body]) => {
    const values = body
      .split("\n")
      .map((line) => line.split("//")[0].trim().split(/\s/)[0])
      .filter((value) => /^\w+$/.test(value));
    const entries = Object.fromEntries(values.map((value) => [value, value]));
    return `export const ${name} = ${JSON.stringify(entries)};`;
  }).join("\n");
  const modules = {
    "@prisma/client": PRISMA_ENUMS,
    "@documenso/prisma/generated/types": PRISMA_ENUMS,
    "@documenso/prisma": NO_DB,
  };
  return {
    name: "prisma-enums",
    enforce: "pre",
    resolveId: (id) => (Object.hasOwn(modules, id) ? modules[id] : null),
    load(id) {
      if (id === PRISMA_ENUMS) return code;
      return id === NO_DB ? "export const prisma = {};" : null;
    },
  };
}

function workspacePath(repoPath, id) {
  const [scope, name, ...rest] = id.split("/");
  if (scope !== "@documenso" || !name || UNMAPPED.has(name)) return null;
  const dir = join(repoPath, "packages", name);
  if (!existsSync(dir)) return null;
  if (rest.length > 0) return join(dir, ...rest);
  return join(dir, readJson(join(dir, "package.json")).main ?? "index");
}

// The crew renders from git worktrees whose node_modules is a symlink to another clone, so
// "@documenso/..." would otherwise load that clone's code instead of this worktree's.
function worktreePackages(repoPath) {
  return {
    name: "worktree-packages",
    enforce: "pre",
    async resolveId(id, importer) {
      const path = workspacePath(repoPath, id);
      return path ? this.resolve(path, importer, { skipSelf: true }) : null;
    },
  };
}

async function startVite(repoPath, cacheDir) {
  const requireTarget = createRequire(join(repoPath, "package.json"));
  const load = (specifier) => fromTarget(requireTarget, specifier);
  const { createServer } = await load("vite");
  const macrosModule = await load("vite-plugin-babel-macros");
  const macros = macrosModule.default ?? macrosModule;
  const { lingui } = await load("@lingui/vite-plugin");
  const react = await load("react");
  const messageId = await load("@lingui/message-utils/generateMessageId");

  const server = await createServer({
    root: repoPath,
    configFile: false,
    envFile: false,
    logLevel: "warn",
    appType: "custom",
    // A fresh folder outside the target: nothing is written inside it, and no run sees old caches.
    cacheDir,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    esbuild: { jsx: "automatic" },
    optimizeDeps: { noDiscovery: true, include: [] },
    plugins: [prismaEnums(repoPath), worktreePackages(repoPath), macros(), lingui()],
    ssr: {
      noExternal: ["@prisma/client", /^@documenso\/(?!tailwind-config|nodemailer)/],
      external: ["@documenso/tailwind-config"],
    },
  });
  const { createElement } = react.default ?? react;
  const { generateMessageId } = messageId.default ?? messageId;
  return { server, createElement, generateMessageId };
}

export async function bootTarget(repoPath) {
  // "development" makes the target read its .po catalogues, so no "lingui compile" is needed.
  process.env.NODE_ENV = "development";
  process.env.NEXT_PUBLIC_WEBAPP_URL = "http://localhost:3000";
  process.chdir(repoPath); // lingui.config.ts is found from the working directory

  const cacheDir = await mkdtemp(join(tmpdir(), "documenso-vite-"));
  const { server, createElement, generateMessageId } = await startVite(repoPath, cacheDir);
  const load = (relativePath) => server.ssrLoadModule(join(repoPath, relativePath));

  /** `message` is the source text, or a descriptor made by the target's `msg` macro. */
  async function translate(lang, message, values) {
    const { getI18nInstance } = await load("packages/lib/client-only/providers/i18n-server.tsx");
    const i18n = await getI18nInstance(lang);
    i18n.activate(lang);
    if (typeof message !== "string") return i18n._(message);
    return i18n._({ id: generateMessageId(message), message, values });
  }

  async function close() {
    await server.close();
    await rm(cacheDir, { recursive: true, force: true });
  }

  return { load, createElement, translate, close };
}
