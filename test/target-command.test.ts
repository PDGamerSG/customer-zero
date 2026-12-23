import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { createTargetCommand } from "../src/tools/target-command.ts";

const env = { HOME: "/home/x", PATH: "/usr/bin:/bin", SECRET_TOKEN: "no" };

test("runs with the target's node first and only the listed variables", async () => {
  const run = createTargetCommand({ nodeBinary: "/opt/node/bin/node", env });
  const { code, output } = await run(tmpdir(), 'echo "$PATH|$CI|$NO_COLOR|$SECRET_TOKEN"; echo err >&2; exit 3');
  assert.equal(code, 3);
  assert.equal(output, "/opt/node/bin:/usr/bin:/bin|1|1|\nerr\n");
});

test("keeps PATH for a node found by name, and the end of long output", async () => {
  const run = createTargetCommand({ nodeBinary: "node", env });
  assert.equal((await run(tmpdir(), 'echo "$PATH"')).output, "/usr/bin:/bin\n");
  const { output } = await run(tmpdir(), "head -c 30000 /dev/zero | tr '\\0' a; echo end");
  assert.equal(output.length, 20_000);
  assert.ok(output.endsWith("aend\n"));
});
