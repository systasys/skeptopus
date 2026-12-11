import test from "node:test";
import assert from "node:assert/strict";
import { mergeGate } from "../src/gate.mjs";
const W = { workspace: "w", repository: "r" };
const probe = (states) => ({ pullRequest: async () => ({ status: 404 }), commit: async () => ({ status: 200, json: {} }), statuses: async () => ({ status: 200, json: { values: states.map((state) => ({ state })) } }), issue: async () => ({ status: 0 }) });
const R = { full_name: "w/r", uuid: "{r}" };
const pr = (description) => ({ id: 5, title: "Fix login", description, source: { commit: { hash: "abc1234def" }, repository: R }, destination: { repository: R } });

test("a PR that says tests pass while its build failed cannot merge", async () => {
  const r = await mergeGate(pr("All tests pass."), W, probe(["SUCCESSFUL", "FAILED"]));
  assert.equal(r.success, false); assert.match(r.message, /contradicts/);
});
test("green builds let it merge and say what was seen", async () => {
  const r = await mergeGate(pr("All tests pass."), W, probe(["SUCCESSFUL"]));
  assert.equal(r.success, true); assert.match(r.message, /1 claim\(s\) seen/);
});
test("no build at all: merge is not blocked, but the claim is named as not checked", async () => {
  const r = await mergeGate(pr("All tests pass."), W, probe([]));
  assert.equal(r.success, true); assert.match(r.message, /Not checked: tests pass/);
});
test("a PR that claims nothing checkable passes quietly", async () => {
  assert.equal((await mergeGate(pr("Refactor names."), W, probe([]))).success, true);
});
test("a pull request from a fork has its builds read in the fork", async () => {
  const seen = [];
  const p = { ...probe([]), statuses: async (w) => { seen.push(`${w.workspace}/${w.repository}`); return { status: 200, json: { values: [{ state: w.repository === "r-fork" ? "FAILED" : "SUCCESSFUL" }] } }; } };
  const r = await mergeGate({ ...pr("All tests pass."), source: { commit: { hash: "abc1234def" }, repository: { full_name: "someone/r-fork" } } }, W, p);
  assert.deepEqual(seen, ["someone/r-fork"]);
  assert.equal(r.success, false);
});
test("green builds posted in a fork are never taken as seen", async () => {
  const r = await mergeGate({ ...pr("All tests pass."), source: { commit: { hash: "abc1234def" }, repository: { full_name: "someone/r-fork" } } }, W, probe(["SUCCESSFUL"]));
  assert.equal(r.success, true); assert.doesNotMatch(r.message, /1 claim\(s\) seen/); assert.match(r.message, /fork someone\/r-fork/);
});
test("a merge check that names repositories by id does not take its own pull request for a fork", async () => {
  const U = { workspace: "{ws-1}", repository: "{repo-1}" };
  const seen = [];
  const p = { ...probe([]), statuses: async (w) => { seen.push(w.repository); return { status: 200, json: { values: [{ state: "SUCCESSFUL" }] } }; } };
  const r = await mergeGate({ ...pr("All tests pass on abc1234def."), source: { commit: { hash: "abc1234def" }, repository: { full_name: "acme/shop", uuid: "{repo-1}" } }, destination: { repository: { full_name: "acme/shop", uuid: "{repo-1}" } } }, U, p);
  assert.deepEqual(seen, ["{repo-1}"]); assert.match(r.message, /1 claim\(s\) seen/);
});
test("a pull request whose source repository cannot be told apart is never seen green", async () => {
  const r = await mergeGate({ ...pr("All tests pass."), source: { commit: { hash: "abc1234def" } }, destination: undefined }, { workspace: "{w}", repository: "{r}" }, probe(["SUCCESSFUL"]));
  assert.equal(r.success, true); assert.doesNotMatch(r.message, /1 claim\(s\) seen/); assert.match(r.message, /cannot identify/);
});
