// A command that gives no exit code has not failed: it never gave a result. Reported on 2026-12-09: 0.2.6 answered
// "contradicted" when the test process was stopped, refused at launch, or cut for printing too much.
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { extractClaims } from "../core/claims.mjs";
import { observe } from "../core/observe.mjs";
import { LANGS, WHY } from "../core/words.mjs";
import { scratch } from "./tmp.mjs";

const node = process.execPath;
const pass = { ok: true, code: 0, missing: false, timedOut: false, stdout: "", stderr: "" };
const fail = { ...pass, ok: false, code: 1, stdout: "✖ the broken one (3ms)" };
const stopped = { ...pass, ok: false, code: null };
const missing = { ...stopped, missing: true };
const late = { ...stopped, timedOut: true };

async function tests(answers, text = "All tests pass.") {
  let calls = 0;
  const [claim] = extractClaims(text);
  const seen = await observe(claim, { roots: [process.cwd()], config: { test: ["x"] }, run: async () => answers[calls++] });
  return { ...seen, calls };
}

test("tests: only a run that ends with an exit code can contradict", async () => {
  for (const [name, answers, outcome, why, calls] of [
    ["passes", [pass], "SEEN", "TESTS_PASS_NOW", 1],
    ["fails twice", [fail, fail], "AGAINST", "TESTS_FAIL_NOW", 2],
    ["fails, then passes", [fail, pass], "SEEN", "TESTS_PASS_ON_SECOND_RUN", 2],
    ["command missing", [missing], "COULD_NOT_LOOK", "TEST_COMMAND_NOT_FOUND", 1],
    ["too slow", [late], "COULD_NOT_LOOK", "TEST_COMMAND_TIMED_OUT", 1],
    ["no exit code", [stopped], "COULD_NOT_LOOK", "TESTS_GAVE_NO_RESULT", 1],
    ["fails, then no exit code", [fail, stopped], "COULD_NOT_LOOK", "TESTS_FAILED_ONCE_NOT_CONFIRMED", 2],
    ["fails, then too slow", [fail, late], "COULD_NOT_LOOK", "TESTS_FAILED_ONCE_NOT_CONFIRMED", 2],
    ["fails, then command missing", [fail, missing], "COULD_NOT_LOOK", "TESTS_FAILED_ONCE_NOT_CONFIRMED", 2],
  ]) {
    const seen = await tests(answers);
    assert.deepEqual([seen.outcome, seen.why, seen.calls], [outcome, why, calls], name);
  }
});

test("tests: a first failure that could not be confirmed is told, with its exit code and its name", async () => {
  for (const second of [stopped, late, missing]) {
    const seen = await tests([fail, second]);
    assert.equal(seen.facts.firstExitCode, 1);
    assert.equal(seen.facts.exitCode, null);
    assert.match(seen.facts.check, /the broken one/);
  }
});

test("tests: real processes, cut for printing too much or stopped by a signal", async () => {
  const dir = scratch("skeptopus-noexit-");
  const [claim] = extractClaims("All tests pass.");
  const real = (...command) => observe(claim, { roots: [dir], config: { test: command } });
  assert.equal((await real(node, "-e", "process.stdout.write('x'.repeat(9*1024*1024))")).why, "TESTS_GAVE_NO_RESULT");
  // Windows has no signals and no executable bit: there, a stopped process ends with a number.
  if (process.platform === "win32") return;
  assert.equal((await real(node, "-e", "process.kill(process.pid,'SIGKILL')")).why, "TESTS_GAVE_NO_RESULT");
  const locked = join(dir, "locked.sh");
  writeFileSync(locked, "#!/bin/sh\nexit 0\n");
  chmodSync(locked, 0o644);
  assert.equal((await real(locked)).why, "TESTS_GAVE_NO_RESULT");
  const once = join(dir, "once.sh");
  writeFileSync(once, '#!/bin/sh\nchmod 644 "$0"\nexit 1\n');
  chmodSync(once, 0o755);
  assert.equal((await real(once)).why, "TESTS_FAILED_ONCE_NOT_CONFIRMED");
});

test("measure: a measurement with no exit code has measured nothing", async () => {
  const claim = { kind: "MEASURED", text: "typecheck clean", sentence: "typecheck clean" };
  const measure = (answer) => observe(claim, { roots: [process.cwd()], config: { checks: [{ match: "typecheck", run: ["x"] }] }, run: async () => answer });
  assert.deepEqual([(await measure(stopped)).outcome, (await measure(stopped)).why], ["COULD_NOT_LOOK", "MEASURE_COULD_NOT_RUN"]);
  assert.deepEqual([(await measure(fail)).outcome, (await measure(fail)).why], ["AGAINST", "MEASURED_AGAIN_FAILED"]);
  assert.equal((await measure(pass)).outcome, "SEEN");
});

test("measure: real processes, cut for printing too much or stopped by a signal", async () => {
  const dir = scratch("skeptopus-noexit-");
  const claim = { kind: "MEASURED", text: "typecheck clean", sentence: "typecheck clean" };
  const real = (code) => observe(claim, { roots: [dir], config: { checks: [{ match: "typecheck", run: [node, "-e", code] }] } });
  const seen = async (code) => { const { outcome, why } = await real(code); return [outcome, why]; };
  assert.deepEqual(await seen("process.stdout.write('x'.repeat(9*1024*1024))"), ["COULD_NOT_LOOK", "MEASURE_COULD_NOT_RUN"]);
  assert.deepEqual(await seen("process.exit(1)"), ["AGAINST", "MEASURED_AGAIN_FAILED"]);
  if (process.platform === "win32") return;
  assert.deepEqual(await seen("process.kill(process.pid,'SIGKILL')"), ["COULD_NOT_LOOK", "MEASURE_COULD_NOT_RUN"]);
});

test("the new reasons are worded in every language", () => {
  for (const lang of LANGS) for (const why of ["TESTS_GAVE_NO_RESULT", "TESTS_FAILED_ONCE_NOT_CONFIRMED"]) assert.ok(WHY[lang][why], lang + ": " + why);
});
