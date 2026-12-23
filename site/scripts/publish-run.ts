// Run by hand: npm run publish-run -- <run folder> "<label>" [--trial]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { publishCommand, type Files } from "./publish.ts";

const files: Files = {
  read(path) {
    try {
      return readFileSync(path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  },
  write(path, text) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  },
};

// npm runs a script in the package's folder; a typed path is meant from where npm was called.
const calledFrom = process.env["INIT_CWD"] ?? process.cwd();
const dataDir = fileURLToPath(new URL("../public/data", import.meta.url));

const { code, message } = publishCommand(
  process.argv.slice(2),
  (folder) => resolve(calledFrom, folder),
  dataDir,
  files,
);
(code === 0 ? process.stdout : process.stderr).write(`${message}\n`);
process.exitCode = code;
