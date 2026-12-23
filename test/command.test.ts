import assert from "node:assert/strict";
import { test } from "node:test";
import { mustRun, runCommand } from "../src/tools/command.ts";

const node = process.execPath;
const script = (source: string) => ["-e", source];

test("returns the output and a non-zero exit code without rejecting", async () => {
  const result = await runCommand(node, script("console.log('out'); console.error('err'); process.exit(3)"), {});
  assert.deepEqual(result, { code: 3, stdout: "out\n", stderr: "err\n", timedOut: false });
});

test("passes arguments without a shell", async () => {
  const args = [...script("process.stdout.write(process.argv[1])"), "$HOME; echo no"];
  assert.equal((await runCommand(node, args, {})).stdout, "$HOME; echo no");
});

test("rejects when the program cannot be started", async () => {
  await assert.rejects(runCommand("no-such-program-here", [], {}), /ENOENT/);
});

test("a timeout kills the whole process group", async () => {
  const source = `
    const { spawn } = require("node:child_process");
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
    console.log(child.pid);
    setInterval(() => {}, 1000);
  `;
  const result = await runCommand(node, script(source), { timeoutMs: 2000 });
  assert.equal(result.timedOut, true);
  assert.equal(result.code, null);
  const pid = Number(result.stdout);
  assert.ok(pid > 0);
  // The orphan is reaped by the system a moment after the kill.
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.throws(() => process.kill(pid, 0), /ESRCH/);
});

test("rejects more than 64 MB of output", async () => {
  const source = "process.stdout.write(Buffer.alloc(65 * 1024 * 1024))";
  await assert.rejects(runCommand(node, script(source), {}), /more than/);
});

test("mustRun returns a success and names the command, code and stderr of a failure", async () => {
  assert.equal((await mustRun(runCommand, node, script("console.log(1)"), {})).stdout, "1\n");
  await assert.rejects(
    mustRun(runCommand, node, script("console.error('broken pipe'); process.exit(2)"), {}),
    (error: Error) => error.message.includes(node) && /failed with exit code 2: broken pipe/.test(error.message),
  );
  await assert.rejects(
    mustRun(runCommand, node, script("setInterval(() => {}, 1000)"), { timeoutMs: 100 }),
    /timed out/,
  );
});
