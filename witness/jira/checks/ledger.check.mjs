import test from "node:test";
import assert from "node:assert/strict";
import { ledger, verifyChain } from "../src/receipts.mjs";
import { doneGate } from "../src/donegate.mjs";

const memkv = () => { const m = new Map(); return { m, get: async (k) => structuredClone(m.get(k)), set: async (k, v) => void m.set(k, structuredClone(v)), create: async (k, v) => (m.has(k) ? false : (m.set(k, structuredClone(v)), true)), list: async (p) => [...m].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value: structuredClone(value) })) }; };
const A = { id: "bot-1", name: "Coding agent", kind: "app" };

test("receipts chain per issue, and any rewrite or deletion is pinpointed", async () => {
  const kv = memkv(); const L = ledger(kv);
  await L.append("SKEP-1", { at: "t1", author: A, overall: "SEEN", rows: [{ verdict: "SEEN" }] });
  await L.append("SKEP-1", { at: "t2", author: A, overall: "CONTRADICTED", rows: [{ verdict: "CONTRADICTED" }, { verdict: "SEEN" }] });
  await L.append("SKEP-1", { at: "t3", author: A, overall: "COULD_NOT_LOOK", rows: [{ verdict: "COULD_NOT_LOOK" }] });
  const rs = await L.receipts("SKEP-1");
  assert.deepEqual(verifyChain(rs).ok, true);
  const tampered = structuredClone(rs); tampered[1].overall = "SEEN";
  assert.deepEqual(verifyChain(tampered), { ok: false, at: 2, why: "This receipt was changed after it was sealed." });
  assert.equal(verifyChain([rs[0], rs[2]]).at, 3);
  const [a] = await L.authors();
  assert.equal(a.claims, 4); assert.equal(a.CONTRADICTED, 1); assert.equal(a.SEEN, 2); assert.equal(a.COULD_NOT_LOOK, 1);
});

const fake = (prs) => ({ pullRequest: async (_w, n) => prs[n] ?? { status: 404, json: null }, commit: async () => ({ status: 404 }), statuses: async () => ({ status: 200, json: { values: [] } }), issue: async () => ({ status: 404 }) });

test("done gate: an issue closed while its linked PR is still open is contradicted", async () => {
  const r = await doneGate("SKEP-3", ["Fix in https://bitbucket.org/acme/shop/pull-requests/42", "Merged, see https://bitbucket.org/acme/shop/pull-requests/42"], fake({ 42: { status: 200, json: { state: "OPEN" } } }));
  assert.equal(r.overall, "CONTRADICTED");
  assert.equal(r.rows.filter((x) => x.claim.includes("#42")).length, 1);
});

test("done gate: an issue closed with nothing checkable is never counted as done", async () => {
  const r = await doneGate("SKEP-4", ["Looks good to me", "Done."], fake({}));
  assert.deepEqual(r.rows.map((x) => x.verdict), ["COULD_NOT_LOOK"]);
});

test("done gate: a merged linked PR is seen", async () => {
  const r = await doneGate("SKEP-5", ["https://bitbucket.org/acme/shop/pull-requests/7"], fake({ 7: { status: 200, json: { state: "MERGED" } } }));
  assert.equal(r.overall, "SEEN");
});

test("a question about an issue being done runs its done gate instead of trusting the status", async () => {
  const { issueDoneQuestion, checkIssueDone } = await import("../src/donegate.mjs");
  assert.equal(issueDoneQuestion("SKEP-5 is marked Done. Is it really done?"), "SKEP-5");
  assert.equal(issueDoneQuestion("Is it really done?", "SKEP-5"), "SKEP-5");
  assert.equal(issueDoneQuestion("PR #462 merged, CI green.", "SKEP-5"), null);
  assert.equal(issueDoneQuestion("Is it really done?"), null);
  const p = { ...fake({ 462: { status: 200, json: { state: "OPEN" } } }), issue: async () => ({ status: 200, json: { fields: { status: { name: "Done", statusCategory: { key: "done" } } } } }) };
  const r = await checkIssueDone("SKEP-5", "SKEP-5 is marked Done. Is it really done?", ["Code: https://bitbucket.org/acme/shop/pull-requests/462"], p);
  assert.equal(r.overall, "CONTRADICTED");
  assert.ok(r.rows.some((x) => x.verdict === "CONTRADICTED" && /462/.test(x.claim)));
  const ok = { ...fake({ 7: { status: 200, json: { state: "MERGED" } } }), issue: p.issue };
  const r2 = await checkIssueDone("SKEP-6", "Is SKEP-6 done?", ["https://bitbucket.org/acme/shop/pull-requests/7"], ok);
  assert.equal(r2.overall, "SEEN");
});

test("a comment's bare 'PR 462 merged' is read in the repository the issue links to", async () => {
  const asked = [];
  const p = { pullRequest: async (w, pr) => { asked.push(`${w.workspace}/${w.repository}#${pr}`); return { status: 200, json: { state: "OPEN" } }; }, statuses: async () => ({ status: 200, json: { values: [] } }) };
  const texts = ["Code: https://bitbucket.org/atlassian/atlassian-connect-express/pull-requests/462", "Done. PR 462 merged."];
  const r = await doneGate("SKEP-1", texts, p, { workspace: "atlassian", repository: "atlassian-connect-express" });
  assert.equal(r.overall, "CONTRADICTED");
  assert.equal(r.rows.filter((x) => /462/.test(x.claim)).length, 1);
  assert.ok(asked.every((x) => x === "atlassian/atlassian-connect-express#462"));
});

test("two checks sealed at once on one issue both keep their receipt, and the chain stays whole", async () => {
  const kv = memkv();
  // Both appends read the same head before either writes: the race Codex described.
  const slow = { ...kv, get: async (k) => { const v = await kv.get(k); await new Promise((r) => setTimeout(r, 5)); return v; } };
  const L = ledger(slow);
  await Promise.all([L.append("SKEP-1", { overall: "SEEN", rows: [] }), L.append("SKEP-1", { overall: "CONTRADICTED", rows: [] })]);
  const all = await L.receipts("SKEP-1");
  assert.equal(all.length, 2);
  assert.deepEqual(all.map((r) => r.overall).sort(), ["CONTRADICTED", "SEEN"]);
  assert.equal(verifyChain(all).ok, true);
});
