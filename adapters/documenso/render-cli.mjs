// Renders every case for every customer and language, one JSON line each (see src/target.ts).
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadCustomers } from "../../src/customers.ts";
import { extractSampleDefaults } from "../../src/default-values.ts";
import { markerFor } from "../../src/echo/window.ts";
import { pathInside } from "../../src/safe-path.ts";
import { compareText } from "../../src/target.ts";
import { bootTarget } from "./boot.mjs";
import { cases } from "./cases.mjs";

const FIXED_VALUES = {
  otherName: "Asha Rao",
  documentTitle: "Lease.pdf",
  teamName: "Acme Legal",
  customMessage: "Thank you for your time.",
  rejectionReason: "The date is wrong.",
};

/** Field kind to the target's own input rule. Other kinds have none. */
const NAME_RULE = { file: "packages/lib/types/name.ts", schema: "ZNameSchema" };
const INPUT_RULES = { senderName: NAME_RULE, otherName: NAME_RULE };

class UsageError extends Error {}

function pick(all, list, what) {
  if (list === undefined) return all;
  const ids = list.split(",");
  const unknown = ids.filter((id) => !all.some((entry) => entry.id === id));
  if (unknown.length > 0) throw new UsageError(`Unknown ${what}: ${unknown.join(", ")}`);
  return all.filter((entry) => ids.includes(entry.id));
}

const PROJECT = fileURLToPath(new URL("../..", import.meta.url));

/** The command line is not trusted; TARGET_REPO is, because the operator sets it. */
function checkedPath(path, option) {
  const { TARGET_REPO } = process.env;
  const roots = [process.cwd(), resolve(PROJECT, ".."), tmpdir()];
  if (TARGET_REPO) roots.push(resolve(PROJECT, TARGET_REPO));
  try {
    return pathInside(path, roots);
  } catch (error) {
    throw new UsageError(`--${option}: ${error.message}`, { cause: error });
  }
}

/** Every path is made absolute here, before booting changes the working directory. */
function readOptions() {
  const text = { type: "string" };
  const { values } = parseArgs({
    options: {
      repo: text,
      target: { ...text, default: "documenso" },
      customers: text,
      langs: text,
      out: text,
      cases: text,
      "only-customers": text,
    },
  });
  const missing = ["repo", "customers", "langs", "out"].filter((key) => !values[key]);
  if (missing.length > 0) throw new UsageError(`Missing option: --${missing.join(", --")}`);
  // All three are checked before anything is read or written.
  const repo = checkedPath(values.repo, "repo");
  const out = checkedPath(values.out, "out");
  const customers = loadCustomers(checkedPath(values.customers, "customers"));
  return {
    repo,
    target: values.target,
    out,
    langs: values.langs.split(","),
    cases: pick(cases, values.cases, "case"),
    customers: pick(customers, values["only-customers"], "customer"),
  };
}

function dataFor(fields, customer) {
  const value = (kind) => {
    // A recipient's name is a non-null column; a user's name can be null.
    if (kind === "recipientName") return customer.name ?? "";
    return kind === "senderName" ? customer.name : FIXED_VALUES[kind];
  };
  return Object.fromEntries(Object.entries(fields).map(([key, kind]) => [key, value(kind)]));
}

/** A rule that cannot be loaded stops the run: "unknown" would hide it. */
async function loadInputRules(target) {
  const loaded = new Map();
  for (const [kind, { file, schema }] of Object.entries(INPUT_RULES)) {
    const rule = (await target.load(file))[schema];
    if (typeof rule?.safeParse !== "function") throw new Error(`No ${schema} schema in ${file}`);
    loaded.set(kind, rule);
  }
  return loaded;
}

function blockedAtInput(fields, values, rules) {
  const blocked = ([key, kind]) => {
    const rule = rules.get(kind);
    return rule && values[key] !== null ? !rule.safeParse(values[key]).success : null;
  };
  return Object.fromEntries(Object.entries(fields).map((entry) => [entry[0], blocked(entry)]));
}

function markerData(fields) {
  return Object.fromEntries(Object.keys(fields).map((key) => [key, markerFor(key)]));
}

/** The 1-based line of the nth `createElement(<component>,`, or 0. */
function callLine(source, component, occurrence) {
  const call = `createElement(${component},`;
  let at = -1;
  for (let found = 0; found < occurrence; found += 1) {
    at = source.indexOf(call, at + 1);
    if (at === -1) return 0;
  }
  return source.slice(0, at).split("\n").length;
}

function errorText(error, repo) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replaceAll(repo, "<repo>").replaceAll(/[\r\n]+/g, " ");
}

/** Reads files of the target, each one only once. */
function createReader(repo) {
  const sources = new Map();
  return (path) => {
    if (!sources.has(path)) sources.set(path, readFileSync(join(repo, path), "utf8"));
    return sources.get(path);
  };
}

/** The shared components a template imports directly: their text is part of what it shows. */
function componentSources(template, repo, read) {
  const imports = template.matchAll(/from\s+["']\.\.\/template-components\/([\w-]+)["']/g);
  const names = new Set(Array.from(imports, ([, name]) => name));
  return [...names]
    .sort(compareText)
    .map((name) => `packages/email/template-components/${name}.tsx`)
    .filter((path) => existsSync(join(repo, path)))
    .map((path) => read(path));
}

/** What all lines of a case share. A problem here becomes the error of each of those lines. */
function readCase(testCase, repo, read) {
  const { file, occurrence } = testCase.caller;
  const shared = { caller: file, sources: ["", "", []], sampleDefaults: [], problem: null };
  try {
    const template = read(testCase.template);
    const callerSource = read(file);
    shared.sources = [template, callerSource, componentSources(template, repo, read)];
    shared.sampleDefaults = extractSampleDefaults(template);
    const line = callLine(callerSource, testCase.component, occurrence);
    if (line === 0) throw new Error(`No createElement(${testCase.component}, call in ${file}`);
    shared.caller = `${file}:${line}`;
  } catch (error) {
    shared.problem = error;
  }
  return shared;
}

async function createRenderer(target) {
  const { renderEmailWithI18N } = await target.load("packages/lib/utils/render-email-with-i18n.tsx");
  const { renderCustomEmailTemplate } = await target.load(
    "packages/lib/utils/render-custom-email-template.ts",
  );

  const contextFor = (lang) => ({
    lang,
    translate: (message, values) => target.translate(lang, message, values),
    renderCustomEmailTemplate,
    actionVerb: async (role) => {
      const roles = await target.load("packages/lib/constants/recipient-roles.ts");
      return target.translate(lang, roles.RECIPIENT_ROLES_DESCRIPTION[role].actionVerb);
    },
    webappUrl: process.env.NEXT_PUBLIC_WEBAPP_URL,
    senderEmail: "sender@example.com",
    recipientEmail: "recipient@example.com",
  });

  return async function render(testCase, data, lang) {
    const module = await target.load(testCase.template);
    const component = module[testCase.component] ?? module.default;
    const props = await testCase.props(data, contextFor(lang));
    const element = target.createElement(component, props);
    const html = await renderEmailWithI18N(element, { lang });
    const text = await renderEmailWithI18N(element, { lang, plainText: true });
    return { html, text };
  };
}

async function writeCaseLanguage(run, testCase, shared, lang) {
  const { options, render } = run;
  // The marker render does not depend on the customer, so one serves all of them.
  let marker;
  for (const customer of options.customers) {
    const values = dataFor(testCase.fields, customer);
    const identity = {
      target: options.target,
      caseId: testCase.id,
      template: testCase.template,
      caller: shared.caller,
      customerId: customer.id,
      lang,
      values,
      customerKind: customer.kind,
      blockedAtInput: blockedAtInput(testCase.fields, values, run.inputRules),
      templateHash: createHash("sha256")
        .update(JSON.stringify([...shared.sources, customer]))
        .digest("hex"),
    };
    let line;
    try {
      if (shared.problem) throw shared.problem;
      marker ??= render(testCase, markerData(testCase.fields), lang);
      const markerOutput = await marker;
      const output = await render(testCase, values, lang);
      line = { ...identity, output, markerOutput, sampleDefaults: shared.sampleDefaults };
    } catch (error) {
      line = { ...identity, error: errorText(error, options.repo) };
      run.errors += 1;
    }
    appendFileSync(options.out, `${JSON.stringify(line)}\n`);
    run.lines += 1;
  }
}

async function main() {
  const started = Date.now();
  const options = readOptions();
  writeFileSync(options.out, "");
  const target = await bootTarget(options.repo);
  const run = { options, render: await createRenderer(target), lines: 0, errors: 0 };
  const read = createReader(options.repo);
  try {
    run.inputRules = await loadInputRules(target);
    for (const testCase of options.cases) {
      const shared = readCase(testCase, options.repo, read);
      for (const lang of options.langs) await writeCaseLanguage(run, testCase, shared, lang);
    }
  } finally {
    await target.close();
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  return `lines ${run.lines}, errors ${run.errors}, seconds ${seconds}\n`;
}

// Exit explicitly: code loaded from the target may leave timers or sockets open.
try {
  const summary = await main();
  process.stdout.write(summary, () => process.exit(0));
} catch (error) {
  const usage = error instanceof UsageError || error.code?.startsWith("ERR_PARSE_ARGS");
  process.stderr.write(`${usage ? error.message : error.stack}\n`, () => process.exit(usage ? 2 : 1));
}
