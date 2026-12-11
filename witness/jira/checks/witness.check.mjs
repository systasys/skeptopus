import test from "node:test";
import assert from "node:assert/strict";
import { witness, readClaims } from "../src/witness.mjs";

const W = { workspace: "acme", repository: "shop" };
const fake = (over = {}) => ({
  pullRequest: async (_w, pr) => over.pr?.[pr] ?? { status: 404, json: null },
  commit: async (_w, sha) => over.commit?.[sha] ?? { status: 404, json: null },
  statuses: async (_w, sha) => over.statuses?.[sha] ?? { status: 200, json: { values: [] } },
  issue: async (k) => over.issue?.[k] ?? { status: 404, json: null },
});
const v = (r) => r.rows.map((x) => x.verdict + ":" + x.claim);

test("merged PR that is merged is seen; one that is open is contradicted", async () => {
  const p = fake({ pr: { 42: { status: 200, json: { state: "MERGED" } }, 43: { status: 200, json: { state: "OPEN" } } } });
  assert.deepEqual(v(await witness("Merged PR #42.", W, p)), ["SEEN:PR #42 merged"]);
  const r = await witness("Merged PR #43.", W, p);
  assert.equal(r.overall, "CONTRADICTED");
});

test("tests pass is read from Bitbucket builds on the named commit, never from the agent", async () => {
  const ok = fake({ commit: { ee89a26: { status: 200, json: { hash: "ee89a26" } } }, statuses: { ee89a26: { status: 200, json: { values: [{ state: "SUCCESSFUL" }] } } } });
  assert.deepEqual(v(await witness("Committed ee89a26. All tests pass.", W, ok)), ["SEEN:committed ee89a26", "SEEN:tests pass"]);
  const red = fake({ commit: { ee89a26: { status: 200, json: {} } }, statuses: { ee89a26: { status: 200, json: { values: [{ state: "SUCCESSFUL" }, { state: "FAILED" }] } } } });
  assert.equal((await witness("Committed ee89a26. All tests pass.", W, red)).overall, "CONTRADICTED");
  const none = fake({ commit: { ee89a26: { status: 200, json: {} } } });
  assert.deepEqual(v(await witness("Committed ee89a26. All tests pass.", W, none)), ["SEEN:committed ee89a26", "COULD_NOT_LOOK:tests pass"]);
});

test("tests pass with only a PR uses the PR's source commit", async () => {
  const p = fake({ pr: { 7: { status: 200, json: { state: "MERGED", source: { commit: { hash: "abc1234" } } } } }, statuses: { abc1234: { status: 200, json: { values: [{ state: "INPROGRESS" }] } } } });
  assert.deepEqual(v(await witness("Merged PR #7, all tests pass.", W, p)), ["SEEN:PR #7 merged", "COULD_NOT_LOOK:tests pass"]);
});

test("a Jira issue said done is checked against its status category", async () => {
  const p = fake({ issue: { "PROJ-12": { status: 200, json: { fields: { status: { name: "In Review", statusCategory: { key: "indeterminate" } } } } }, "PROJ-13": { status: 200, json: { fields: { status: { name: "Done", statusCategory: { key: "done" } } } } } } });
  assert.deepEqual(v(await witness("Moved PROJ-12 to Done.", {}, p)), ["CONTRADICTED:PROJ-12 done"]);
  assert.deepEqual(v(await witness("PROJ-13 is done.", {}, p)), ["SEEN:PROJ-13 done"]);
  assert.deepEqual(readClaims("PROJ-14 is not done yet."), []);
});

test("without a repository, nothing is upgraded: could not look", async () => {
  assert.deepEqual(v(await witness("Merged PR #42.", {}, fake())), ["COULD_NOT_LOOK:PR #42 merged"]);
  assert.equal((await witness("Done.", W, fake())).overall, "COULD_NOT_LOOK");
});

test("a failing read is told, never turned into seen", async () => {
  const p = { ...fake(), pullRequest: async () => { throw new Error("network down"); } };
  assert.deepEqual(v(await witness("Merged PR #42.", W, p)).map((x) => x.split(":")[0]), ["COULD_NOT_LOOK"]);
});

test("a bare done beside a checkable claim is its summary, not a separate unknown", async () => {
  const probe = { pullRequest: async () => ({ status: 200, json: { state: "MERGED", source: {} } }) };
  const r = await witness("Done. PR https://bitbucket.org/ws/repo/pull-requests/7 merged.", {}, probe);
  assert.equal(r.overall, "SEEN");
  assert.ok(!r.rows.some((x) => x.claim === "done"));
  const v = await witness("Done.", {}, probe);
  assert.equal(v.overall, "COULD_NOT_LOOK");
});

test("a pull request qualified with its repository is read in that repository, not the context one", async () => {
  const asked = [];
  const p = { pullRequest: async (w, pr) => { asked.push(`${w.workspace}/${w.repository}#${pr}`); return pr === 615 ? { status: 200, json: { state: "MERGED" } } : { status: 200, json: { state: "OPEN" } }; } };
  const r = await witness("Merged PR atlassian/atlassian-connect-express#615.", { workspace: "acme", repository: "shop" }, p);
  assert.deepEqual(asked, ["atlassian/atlassian-connect-express#615"]);
  assert.deepEqual(v(r), ["SEEN:PR atlassian/atlassian-connect-express#615 merged"]);
});

test("the merge commit said with a merge is checked against Bitbucket's own record", async () => {
  const p = { pullRequest: async () => ({ status: 200, json: { state: "MERGED", merge_commit: { hash: "4f2a9c1e7b3d" } } }), commit: async (_w, sha) => (sha === "4f2a9c1" ? { status: 200, json: { hash: "4f2a9c1e7b3d" } } : { status: 404, json: null }) };
  const rows = (r) => v(r).filter((x) => !x.includes("committed"));
  assert.deepEqual(rows(await witness("Merged PR #7 (merge commit 4f2a9c1).", W, p)), ["SEEN:PR #7 merged", "SEEN:PR #7 merged: merge commit 4f2a9c1"]);
  const r = await witness("Merged PR #7 (merge commit 9999999).", W, p);
  assert.equal(r.overall, "CONTRADICTED");
  assert.deepEqual(rows(r), ["SEEN:PR #7 merged", "CONTRADICTED:PR #7 merged: merge commit 9999999"]);
});

test("a pull request link to another repository is read in that repository", async () => {
  const asked = [];
  const p = { pullRequest: async (w, pr) => { asked.push(`${w.workspace}/${w.repository}#${pr}`); return { status: 200, json: { state: "OPEN" } }; } };
  const r = await witness("Merged https://bitbucket.org/other/lib/pull-requests/9 too.", { workspace: "acme", repository: "shop" }, p);
  assert.deepEqual(asked, ["other/lib#9"]);
  assert.equal(r.overall, "CONTRADICTED");
});

test("pushed to a named branch: the commit is seen, the branch is said unchecked", async () => {
  const p = { commit: async () => ({ status: 200, json: { hash: "ee89a26" } }) };
  const r = await witness("Pushed to main, commit ee89a26.", W, p);
  assert.notEqual((await witness("Pushed ee89a26 to origin/release.", W, p)).overall, "SEEN");
  assert.ok(r.rows.some((x) => x.verdict === "COULD_NOT_LOOK" && /: on main$/.test(x.claim)), JSON.stringify(r.rows));
  assert.notEqual(r.overall, "SEEN");
});

test("a build list cut short is never all green", async () => {
  const p = fake({ commit: { ee89a26: { status: 200, json: {} } }, statuses: { ee89a26: { status: 200, json: { values: [{ state: "SUCCESSFUL" }], next: "https://api.bitbucket.org/2.0/x?page=2" } } } });
  assert.deepEqual(v(await witness("Committed ee89a26. All tests pass.", W, p)), ["SEEN:committed ee89a26", "COULD_NOT_LOOK:tests pass"]);
});

test("tests pass on a commit linked in another repository are read in that repository", async () => {
  const sha = "abc1234def56";
  const seen = [];
  const p = {
    ...fake({ commit: { [sha]: { status: 200, json: { hash: sha } } } }),
    statuses: async (w, s) => { seen.push(`${w.workspace}/${w.repository}@${s}`); return w.repository === "lib" ? { status: 200, json: { values: [{ state: "FAILED" }] } } : { status: 200, json: { values: [{ state: "SUCCESSFUL" }] } }; },
  };
  const r = await witness(`Committed https://bitbucket.org/acme/lib/commits/${sha}. All tests pass.`, W, p);
  assert.deepEqual(seen, [`acme/lib@${sha}`]);
  assert.equal(r.overall, "CONTRADICTED");
});

test("the same commit linked in two repositories is read in both", async () => {
  const sha = "abc1234def56";
  const p = { ...fake(), commit: async (w) => (w.repository === "shop" ? { status: 200, json: { hash: sha } } : { status: 404, json: null }) };
  const r = await witness(`Committed https://bitbucket.org/acme/shop/commits/${sha} and https://bitbucket.org/acme/ghost/commits/${sha}.`, {}, p);
  assert.equal(r.overall, "NOT_FOUND");
  assert.equal(r.rows.filter((x) => x.claim.startsWith("committed")).length, 2);
});

test("a GitHub link is never read on Bitbucket", async () => {
  let asked = false;
  const p = { ...fake(), pullRequest: async () => { asked = true; return { status: 200, json: { state: "MERGED" } }; }, commit: async () => { asked = true; return { status: 200, json: {} }; } };
  const r = await witness("Merged https://github.com/other/lib/pull/9.", W, p);
  assert.equal(asked, false);
  assert.equal(r.overall, "COULD_NOT_LOOK");
  const c = await witness("Committed https://github.com/other/lib/commit/abc1234def5678.", W, p);
  assert.equal(asked, false);
  assert.ok(c.rows.every((x) => x.verdict !== "SEEN"));
});

test("tests pass said with two commits reads the builds of both", async () => {
  const ok = { status: 200, json: { values: [{ state: "SUCCESSFUL" }] } };
  const red = { status: 200, json: { values: [{ state: "FAILED" }] } };
  const p = fake({ commit: { abc1234: { status: 200, json: {} }, def5678: { status: 200, json: {} } }, statuses: { abc1234: ok, def5678: red } });
  const r = await witness("Committed abc1234. All tests pass. Committed def5678. All tests pass.", W, p);
  assert.equal(r.overall, "CONTRADICTED");
  assert.deepEqual(r.rows.filter((x) => x.claim.startsWith("tests pass")).map((x) => x.verdict), ["SEEN", "CONTRADICTED"]);
});

test("a bare pull request number is not hidden by a linked one of the same number in another repository", async () => {
  const { doneGate } = await import("../src/donegate.mjs");
  const p = { ...fake(), pullRequest: async (w, n) => (w.repository === "lib" ? { status: 200, json: { state: "MERGED" } } : { status: 200, json: { state: "OPEN" } }) };
  const r = await doneGate("SKEP-9", ["See https://bitbucket.org/acme/lib/pull-requests/4", "Merged PR #4."], p, W);
  assert.equal(r.overall, "CONTRADICTED");
});

test("a version said with a linked merge is checked, never assumed", async () => {
  const p = fake({ pr: { 9: { status: 200, json: { state: "MERGED", source: { commit: { hash: "fff9999aaaa1" } } } } } });
  const r = await witness("Merged https://bitbucket.org/acme/shop/pull-requests/9 at head abc1234.", {}, p);
  assert.equal(r.overall, "CONTRADICTED");
  const loose = await witness("Merged https://bitbucket.org/acme/shop/pull-requests/9, version abc1234.", {}, p);
  assert.notEqual(loose.overall, "SEEN");
});

test("tests pass with a commit and a pull request reads the builds of both", async () => {
  const ok = { status: 200, json: { values: [{ state: "SUCCESSFUL" }] } };
  const red = { status: 200, json: { values: [{ state: "FAILED" }] } };
  const p = fake({ commit: { abc1234: { status: 200, json: {} } }, pr: { 9: { status: 200, json: { state: "MERGED", source: { commit: { hash: "def5678" } } } } }, statuses: { abc1234: ok, def5678: red } });
  const r = await witness("Committed abc1234. Merged PR #9. All tests pass on PR #9.", W, p);
  assert.equal(r.overall, "CONTRADICTED");
});

test("the same commit linked on GitHub and on Bitbucket keeps the GitHub part as could not look", async () => {
  const sha = "abc1234def56";
  const p = fake({ commit: { [sha]: { status: 200, json: { hash: sha } } } });
  const r = await witness(`Committed https://bitbucket.org/acme/shop/commits/${sha} and https://github.com/acme/shop/commit/${sha}.`, {}, p);
  assert.equal(r.overall, "COULD_NOT_LOOK");
  assert.ok(!r.rows.some((x) => x.verdict === "SEEN") && r.rows.some((x) => /GitHub/.test(x.why)));
});

test("two comments saying tests pass on two commits keep both readings", async () => {
  const { doneGate } = await import("../src/donegate.mjs");
  const ok = { status: 200, json: { values: [{ state: "SUCCESSFUL" }] } };
  const red = { status: 200, json: { values: [{ state: "FAILED" }] } };
  const p = fake({ commit: { abc1234: { status: 200, json: {} }, def5678: { status: 200, json: {} } }, statuses: { abc1234: ok, def5678: red } });
  const r = await doneGate("SKEP-9", ["Committed abc1234. All tests pass.", "Committed def5678. All tests pass."], p, W);
  assert.equal(r.overall, "CONTRADICTED");
});

test("every issue a sentence says is done is checked", async () => {
  const done = { status: 200, json: { fields: { status: { name: "Done", statusCategory: { key: "done" } } } } };
  const open = { status: 200, json: { fields: { status: { name: "To Do", statusCategory: { key: "new" } } } } };
  const r = await witness("AA-1 and BB-2 are done.", {}, fake({ issue: { "AA-1": done, "BB-2": open } }));
  assert.deepEqual(v(r), ["SEEN:AA-1 done", "CONTRADICTED:BB-2 done"]);
});

test("tests pass on a commit or pull request named only in that sentence are read there", async () => {
  const ok = { status: 200, json: { values: [{ state: "SUCCESSFUL" }] } };
  const red = { status: 200, json: { values: [{ state: "FAILED" }] } };
  const p = fake({ commit: { abc1234: { status: 200, json: {} } }, pr: { 9: { status: 200, json: { state: "OPEN", source: { commit: { hash: "def5678" } } } } }, statuses: { abc1234: ok, def5678: red, fff0001: red } });
  assert.equal((await witness("Committed abc1234. All tests pass on fff0001.", W, p)).overall, "CONTRADICTED");
  assert.equal((await witness("Committed abc1234. All tests pass on PR #9.", W, p)).overall, "CONTRADICTED");
});

test("a bare pull request and a linked one of the same number in another repository are never both seen", async () => {
  const merged = { status: 200, json: { state: "MERGED" } };
  const asked = [];
  const p = { ...fake(), pullRequest: async (w, n) => { asked.push(`${w.workspace}/${w.repository}#${n}`); return w.repository === "lib" ? merged : { status: 200, json: { state: "OPEN" } }; } };
  const r = await witness("Merged PR 7. Merged https://bitbucket.org/other/lib/pull-requests/7.", W, p);
  assert.ok(asked.includes("acme/shop#7"));
  assert.equal(r.overall, "CONTRADICTED");
  const quiet = { ...fake(), pullRequest: async () => merged };
  assert.equal((await witness("Merged PR 7. Merged https://bitbucket.org/other/lib/pull-requests/7.", W, quiet)).overall, "COULD_NOT_LOOK");
});

test("tests pass on a qualified pull request named only in the tests sentence are read in its repository", async () => {
  const red = { status: 200, json: { values: [{ state: "FAILED" }] } };
  const seen = [];
  const p = { ...fake({ commit: { abc1234: { status: 200, json: {} } } }), pullRequest: async (w, n) => { seen.push(`${w.workspace}/${w.repository}#${n}`); return { status: 200, json: { state: "OPEN", source: { commit: { hash: "def5678" } } } }; }, statuses: async (w, sha) => (sha === "def5678" ? red : { status: 200, json: { values: [{ state: "SUCCESSFUL" }] } }) };
  const r = await witness("Committed abc1234. All tests pass on PR other/lib#8.", W, p);
  assert.ok(seen.includes("other/lib#8"));
  assert.equal(r.overall, "CONTRADICTED");
});

test("two sentences of tests on two pull requests read both", async () => {
  const p = fake({ pr: { 7: { status: 200, json: { state: "OPEN", source: { commit: { hash: "aaa1111" } } } }, 8: { status: 200, json: { state: "OPEN", source: { commit: { hash: "bbb2222" } } } } }, statuses: { aaa1111: { status: 200, json: { values: [{ state: "SUCCESSFUL" }] } }, bbb2222: { status: 200, json: { values: [{ state: "FAILED" }] } } } });
  assert.equal((await witness("All tests pass on PR #7. All tests pass on PR #8.", W, p)).overall, "CONTRADICTED");
});

test("tests pass on a GitHub link is never seen", async () => {
  const p = fake({ commit: { abc1234: { status: 200, json: {} } }, statuses: { abc1234: { status: 200, json: { values: [{ state: "SUCCESSFUL" }] } } } });
  const r = await witness("Committed abc1234. All tests pass on https://github.com/other/lib/pull/3.", W, p);
  assert.equal(r.overall, "COULD_NOT_LOOK");
  assert.ok(!r.rows.some((x) => x.verdict === "SEEN"));
});

test("a version said with a linked merge is compared even when the same hash was claimed as a commit", async () => {
  const p = fake({ commit: { abc1234: { status: 200, json: { hash: "abc1234" } } }, pr: { 9: { status: 200, json: { state: "MERGED", source: { commit: { hash: "fff9999aaaa1" } }, merge_commit: { hash: "eee8888bbbb2" } } } } });
  const r = await witness("Committed abc1234. Merged https://bitbucket.org/acme/shop/pull-requests/9, version abc1234.", W, p);
  assert.notEqual(r.overall, "SEEN");
});

test("a commit claimed bare is not moved to a repository linked in another sentence", async () => {
  const asked = [];
  const p = { ...fake(), commit: async (w, sha) => { asked.push(`${w.workspace}/${w.repository}@${sha}`); return w.repository === "lib" ? { status: 200, json: { hash: sha } } : { status: 404, json: null }; } };
  const r = await witness("Committed abc1234. See https://bitbucket.org/other/lib/commits/abc1234.", W, p);
  assert.ok(asked.includes("acme/shop@abc1234"));
  assert.notEqual(r.overall, "SEEN");
});

test("when an issue moves to done, a refusal in one comment is never erased by a seen linked pull request", async () => {
  const { doneGate } = await import("../src/donegate.mjs");
  const p = fake({ pr: { 4: { status: 200, json: { state: "MERGED" } } } });
  const r = await doneGate("SKEP-9", ["Merged https://bitbucket.org/acme/shop/pull-requests/4, see https://github.com/acme/shop/pull/4."], p, W);
  assert.notEqual(r.overall, "SEEN");
});

test("tests said to pass on a link to an unknown host are never seen", async () => {
  const p = fake({ commit: { abc1234: { status: 200, json: {} } }, statuses: { abc1234: { status: 200, json: { values: [{ state: "SUCCESSFUL" }] } } } });
  const r = await witness("Committed abc1234. All tests pass on https://review.example.org/c/project/+/123.", W, p);
  assert.ok(!r.rows.some((x) => x.verdict === "SEEN"));
});

test("tests on a pull request from a fork are read in the fork, never in the destination", async () => {
  const seen = [];
  const p = { ...fake({ pr: { 9: { status: 200, json: { state: "OPEN", source: { commit: { hash: "abc1234def" }, repository: { full_name: "someone/shop-fork" } } } } } }), statuses: async (w, sha) => { seen.push(`${w.workspace}/${w.repository}@${sha}`); return w.repository === "shop-fork" ? { status: 200, json: { values: [{ state: "FAILED" }] } } : { status: 200, json: { values: [{ state: "SUCCESSFUL" }] } }; } };
  const r = await witness("All tests pass on PR #9.", W, p);
  assert.deepEqual(seen, ["someone/shop-fork@abc1234def"]);
  assert.equal(r.overall, "CONTRADICTED");
});

test("green builds on a pull request from a fork are never taken as seen", async () => {
  const p = { ...fake({ pr: { 9: { status: 200, json: { state: "OPEN", source: { commit: { hash: "abc1234def" }, repository: { full_name: "someone/shop-fork" } }, destination: { repository: { full_name: "acme/shop" } } } } } }), statuses: async () => ({ status: 200, json: { values: [{ state: "SUCCESSFUL" }] } }) };
  const r = await witness("All tests pass on PR #9.", W, p);
  assert.ok(!r.rows.some((x) => x.verdict === "SEEN"));
  assert.match(r.rows.find((x) => /^tests pass/.test(x.claim)).why, /fork someone\/shop-fork/);
});

test("a pull request whose source is its own repository is not a fork", async () => {
  const seen = [];
  const p = { ...fake({ pr: { 9: { status: 200, json: { state: "OPEN", source: { commit: { hash: "abc1234def" }, repository: { full_name: "Acme/Shop", uuid: "{r}" } }, destination: { repository: { full_name: "acme/shop", uuid: "{r}" } } } } } }), statuses: async (w) => { seen.push(`${w.workspace}/${w.repository}`); return { status: 200, json: { values: [{ state: "SUCCESSFUL" }] } }; } };
  const r = await witness("All tests pass on PR #9.", W, p);
  assert.equal(seen.length, 1); assert.ok(r.rows.some((x) => x.verdict === "SEEN"));
});

test("tests on a pull request whose source repository is not shown are never seen green", async () => {
  const p = { ...fake({ pr: { 9: { status: 200, json: { state: "OPEN", source: { commit: { hash: "abc1234def" } } } } } }), statuses: async () => ({ status: 200, json: { values: [{ state: "SUCCESSFUL" }] } }) };
  const r = await witness("All tests pass on PR #9.", W, p);
  assert.ok(!r.rows.some((x) => x.verdict === "SEEN"));
});

test("a host that only starts like bitbucket.org is not Bitbucket", async () => {
  const p = fake({ commit: { abc1234: { status: 200, json: {} } }, statuses: { abc1234: { status: 200, json: { values: [{ state: "SUCCESSFUL" }] } } } });
  for (const m of ["Committed abc1234. All tests pass on https://bitbucket.org.evil.com/acme/shop/commits/abc1234.", "Committed abc1234, see https://atlassian.net.evil.com/acme/shop/commits/abc1234."]) {
    const r = await witness(m, W, p);
    assert.ok(!r.rows.some((x) => x.verdict === "SEEN"), m);
  }
  const ok = await witness("Committed abc1234. All tests pass, see https://acme.atlassian.net/browse/SKEP-1.", W, p);
  assert.ok(ok.rows.some((x) => x.verdict === "SEEN"));
});
