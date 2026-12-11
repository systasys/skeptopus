import api, { route } from "@forge/api";
import { kvs, WhereConditions } from "@forge/kvs";
import Resolver from "@forge/resolver";
import { witness, render, readClaims } from "./witness.mjs";
import { whereFrom } from "./links.mjs";
import { doneGate, issueDoneQuestion, checkIssueDone } from "./donegate.mjs";
import { ledger, verifyChain } from "./receipts.mjs";

// A Jira site app cannot also hold Bitbucket workspace scopes, so Bitbucket's public API is read directly:
// public repositories only. A private repository answers 404 there; the README says so.
const e = encodeURIComponent;
const bb = (path) => api.fetch("https://api.bitbucket.org" + path);
const asResult = async (res) => ({ status: res.status, json: res.ok ? await res.json() : null });
const bitbucket = {
  pullRequest: async (w, pr) => asResult(await bb(`/2.0/repositories/${e(w.workspace)}/${e(w.repository)}/pullrequests/${e(pr)}`)),
  commit: async (w, sha) => asResult(await bb(`/2.0/repositories/${e(w.workspace)}/${e(w.repository)}/commit/${e(sha)}`)),
  // Every page of build statuses, up to 10 pages of 100; past that, "next" stays set and the witness says it could not look.
  statuses: async (w, sha) => {
    let res = await bb(`/2.0/repositories/${e(w.workspace)}/${e(w.repository)}/commit/${e(sha)}/statuses?pagelen=100`);
    if (!res.ok) return { status: res.status, json: null };
    const json = await res.json(); const values = [...(json.values ?? [])]; let next = json.next ?? null;
    for (let i = 0; next && i < 9; i++) {
      if (!next.startsWith("https://api.bitbucket.org/")) break;
      res = await bb(next.slice("https://api.bitbucket.org".length));
      if (!res.ok) return { status: res.status, json: null };
      const page = await res.json(); values.push(...(page.values ?? [])); next = page.next ?? null;
    }
    return { status: 200, json: { values, next } };
  },
};
export async function issueRepository(key, jira) {
  const res = await jira(route`/rest/api/2/issue/${key}?fields=description,comment`);
  if (!res.ok) return null;
  const j = await res.json();
  const texts = [String(j.fields?.description ?? ""), ...(j.fields?.comment?.comments ?? []).map((c) => String(c.body ?? ""))];
  return repositoryIn(texts);
}
// The repository an issue is about: the first Bitbucket link in its description, else in its comments.
const repositoryIn = (texts) => { const w = whereFrom(texts.join("\n")); return w.workspace ? w : null; };
const asAppJira = (r) => api.asApp().requestJira(r);
const userProbe = { ...bitbucket, jira: (r) => api.asUser().requestJira(r), issue: async (key) => asResult(await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=status`)) };
const appProbe = { ...bitbucket, issue: async (key) => asResult(await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=status`)) };

const kv = {
  get: async (k) => (await kvs.get(k)) ?? null,
  set: (k, v) => kvs.set(k, v),
  // Written only if the key is free. A refusal is told apart from a failure by reading the key back.
  create: async (k, v) => {
    try {
      await kvs.set(k, v, { keyPolicy: "FAIL_IF_EXISTS" });
      return true;
    } catch (e) {
      if ((await kvs.get(k)) != null) return false;
      throw e;
    }
  },
  list: async (prefix) => {
    const out = [];
    let cursor;
    do {
      let q = kvs.query().where("key", WhereConditions.beginsWith(prefix)).limit(100);
      if (cursor) q = q.cursor(cursor);
      const page = await q.getMany();
      out.push(...page.results);
      cursor = page.nextCursor;
    } while (cursor);
    return out;
  },
};
const L = ledger(kv);

const MARK = "*SkeptOpus Witness*";
const ICON = { SEEN: "(/)", CONTRADICTED: "(x)", NOT_FOUND: "(!)", COULD_NOT_LOOK: "(?)" };
const WORD = { SEEN: "SEEN", CONTRADICTED: "CONTRADICTED", NOT_FOUND: "NOT FOUND", COULD_NOT_LOOK: "COULDN'T LOOK" };
const wiki = (r, title) => [
  `${MARK} ${ICON[r.overall]} *${WORD[r.overall]}*: ${title}`,
  ...r.rows.map((x) => `* ${ICON[x.verdict]} ${WORD[x.verdict]}: ${x.claim}. ${x.why}`),
  `_Receipt ${r.seq} for this issue, sealed ${r.hash.slice(0, 12)}. Only what Bitbucket and Jira show counts; unknown is never counted as done._`,
].join("\n");

async function postComment(issue, body) {
  await api.asApp().requestJira(route`/rest/api/2/issue/${issue}/comment`, {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ body }),
  });
}
const clip = (s, n = 600) => (s.length > n ? s.slice(0, n) + "…" : s);

// Rovo agent and MCP tool. With an issue key, the check is also sealed on that issue's receipt chain.
export async function checkDoneClaim(payload) {
  const message = String(payload?.message ?? "");
  const ctxKey = payload?.issueKey && /^[A-Z][A-Z0-9]{1,9}-\d{1,7}$/.test(payload.issueKey) ? payload.issueKey : null;
  // "Is SKEP-5 really done?" asks for the issue's evidence, not for its status: run its done gate.
  const asked = issueDoneQuestion(message, ctxKey);
  if (asked) {
    const res = await userProbe.jira(route`/rest/api/2/issue/${asked}?fields=description,comment`);
    const j = res.ok ? await res.json() : null;
    const texts = j ? [String(j.fields?.description ?? ""), ...(j.fields?.comment?.comments ?? []).map((c) => String(c.body ?? "")).filter((b) => !b.startsWith(MARK))] : [];
    const result = await checkIssueDone(asked, message, texts, userProbe, repositoryIn(texts) ?? {});
    const receipt = await L.append(asked, { at: new Date().toISOString(), source: { kind: "rovo" }, message: clip(message), overall: result.overall, rows: result.rows, where: null });
    return { verdict: result.overall, rows: result.rows, text: render(result), receipt: { seq: receipt.seq, hash: receipt.hash } };
  }
  const key = ctxKey;
  let where = { workspace: payload?.workspace, repository: payload?.repository };
  // "PR 462 merged" names no repository: the issue's own description and comments usually do.
  if (key && !whereFrom(message, where).workspace) where = await issueRepository(key, userProbe.jira) ?? where;
  const result = await witness(message, where, userProbe);
  let receipt = null;
  if (key) {
    receipt = await L.append(key, { at: new Date().toISOString(), source: { kind: "rovo" }, message: clip(message), overall: result.overall, rows: result.rows, where: result.where ?? null });
  }
  return { verdict: result.overall, rows: result.rows, text: render(result), receipt: receipt && { seq: receipt.seq, hash: receipt.hash } };
}

// Every new comment that claims work is done gets witnessed, and the receipt is posted under it.
export async function onComment(event) {
  const issue = event?.issue?.key;
  const id = event?.comment?.id;
  if (!issue || !id) return;
  const res = await api.asApp().requestJira(route`/rest/api/2/issue/${issue}/comment/${id}`);
  if (!res.ok) return;
  const c = await res.json();
  const body = String(c.body ?? "");
  if (body.startsWith(MARK) || !readClaims(body).length) return;
  // "PR 462 merged" in a comment names no repository: the issue it is written on does (description or earlier comments).
  const where = whereFrom(body).workspace ? {} : (await issueRepository(issue, asAppJira)) ?? {};
  const result = await witness(body, where, appProbe);
  const author = { id: c.author?.accountId, name: c.author?.displayName ?? "unknown", kind: c.author?.accountType === "app" ? "app" : "user" };
  const r = await L.append(issue, { at: new Date().toISOString(), source: { kind: "comment", id: String(id) }, author, message: clip(body), overall: result.overall, rows: result.rows, where: result.where ?? null });
  await postComment(issue, wiki(r, `what ${author.name} said in this comment`));
}

async function issueTexts(issue) {
  const res = await api.asApp().requestJira(route`/rest/api/2/issue/${issue}?fields=status,description,comment`);
  if (!res.ok) return null;
  const j = await res.json();
  const comments = (j.fields?.comment?.comments ?? []).map((c) => String(c.body ?? "")).filter((b) => !b.startsWith(MARK));
  return { status: j.fields?.status, texts: [String(j.fields?.description ?? ""), ...comments] };
}

async function runGate(issue, author, kind) {
  const got = await issueTexts(issue);
  if (!got) return null;
  const result = await doneGate(issue, got.texts, appProbe, repositoryIn(got.texts) ?? {});
  return L.append(issue, { at: new Date().toISOString(), source: { kind }, author, message: `${issue} moved to ${got.status?.name ?? "Done"}`, overall: result.overall, rows: result.rows });
}

// Moving an issue to a Done status makes the witness read everything the issue points at.
export async function onIssueUpdated(event) {
  const issue = event?.issue?.key;
  const status = (event?.changelog?.items ?? []).find((i) => i.field === "status");
  if (!issue || !status) return;
  const now = await api.asApp().requestJira(route`/rest/api/3/issue/${issue}?fields=status`);
  if (!now.ok || (await now.json()).fields?.status?.statusCategory?.key !== "done") return;
  let name = "someone";
  if (event.atlassianId) {
    const u = await api.asApp().requestJira(route`/rest/api/3/user?accountId=${event.atlassianId}`);
    if (u.ok) name = (await u.json()).displayName ?? name;
  }
  const r = await runGate(issue, { id: event.atlassianId, name, kind: "user" }, "done-gate");
  if (r) await postComment(issue, wiki(r, `${issue} was moved to Done by ${name}`));
}

const resolver = new Resolver();
resolver.define("issueReceipts", async ({ context }) => {
  const issue = context?.extension?.issue?.key;
  const receipts = issue ? await L.receipts(issue) : [];
  return { issue, receipts, chain: verifyChain(receipts) };
});
resolver.define("witnessNow", async ({ context }) => {
  const issue = context?.extension?.issue?.key;
  if (!issue) return null;
  // A re-check from the panel is nobody's claim: no id, so it never counts in anyone's "done" record.
  await runGate(issue, { name: "Checked from the panel", kind: "user" }, "manual");
  const receipts = await L.receipts(issue);
  return { issue, receipts, chain: verifyChain(receipts) };
});
resolver.define("board", async () => ({ authors: await L.authors() }));
export const handler = resolver.getDefinitions();

// Self-test web trigger (development manifest only): fixed demo claims on Atlassian's own runtime.
export async function selfTest() {
  const W = { workspace: "atlassian", repository: "atlassian-connect-express" };
  const cases = [["Merged PR #615 and committed 13fada9ab078. All tests pass.", W], ["Merged PR #999999.", W], ["SKEP-1 is done.", {}], ["Moved SKEP-2 to Done.", {}], ["Done.", W]];
  const out = [];
  for (const [m, w] of cases) out.push({ message: m, ...(await witness(m, w, appProbe)) });
  return { statusCode: 200, headers: { "Content-Type": ["application/json"] }, body: JSON.stringify({ ranOn: "forge", at: new Date().toISOString(), out }, null, 1) };
}
