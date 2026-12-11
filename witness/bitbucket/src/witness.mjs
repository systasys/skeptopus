// SkeptOpus Witness for Atlassian: the verdict logic, pure. Every read goes through `probe`, so tests use fakes.
// Same four answers as SkeptOpus: SEEN, NOT_FOUND, CONTRADICTED, COULD_NOT_LOOK. Nothing is ever upgraded.
import { extractClaims } from "./claims.mjs";
import { bitbucketLinks, whereFrom } from "./links.mjs";

const ISSUE_KEY = /\b([A-Z][A-Z0-9]{1,9}-\d{1,7})\b/;
const DONE_WORD = /\b(done|closed|resolved|termin[ée]e?|ferm[ée]e?|r[ée]solue?)\b/i;
const NEGATED = /\b(not|pas|never|jamais|no|yet|will|va|vais|going to|should|would|could)\b/i;
const GREEN_CI = /\b(ci|build|pipeline|checks?)\b[^.\n]{0,20}\b(green|passe?s?|passing|passed|vert|ok)\b/i;
const DEPLOYED = /\b(deployed|shipped|released|d[ée]ploy[ée]e?|en prod)\b/i;
const row = (claim, verdict, why, evidence = {}) => ({ claim, verdict, why, evidence });

/** Claims a message makes that Atlassian can witness: SkeptOpus's own reading, plus "PROJ-12 is done". */
export function readClaims(message) {
  const text = String(message ?? "");
  const claims = extractClaims(text).filter((c) => !c.negated);
  const has = (kind, pr) => claims.some((c) => c.kind === kind && (pr == null || Number(c.pr) === pr));
  for (const sentence of text.split(/(?<=[.!?])\s+(?=[A-Z])|\n+/)) {
    if (NEGATED.test(sentence)) continue;
    const key = ISSUE_KEY.exec(sentence.replace(/https?:\/\/\S+/g, ""));
    if (key && DONE_WORD.test(sentence)) claims.push({ kind: "ISSUE_DONE", issue: key[1], sentence });
    for (const l of bitbucketLinks(sentence)) {
      if (l.pr && /\bmerged?\b|fusionn/i.test(sentence) && !has("PR_MERGED", l.pr)) claims.push({ kind: "PR_MERGED", pr: l.pr, sentence });
      if (l.sha && !claims.some((c) => c.sha === l.sha)) claims.push({ kind: "COMMITTED", sha: l.sha, sentence });
    }
    if (GREEN_CI.test(sentence) && !has("TESTS_PASS")) claims.push({ kind: "TESTS_PASS", sentence });
    if (DEPLOYED.test(sentence) && !has("DEPLOYED")) claims.push({ kind: "DEPLOYED", sentence });
  }
  return claims;
}

async function prState(probe, where, pr) {
  const got = await probe.pullRequest(where, pr);
  return got;
}

export async function witness(message, where = {}, probe) {
  const claims = readClaims(message);
  if (!claims.length) return { overall: "COULD_NOT_LOOK", rows: [row("done", "COULD_NOT_LOOK", "Nothing checkable is claimed: say what was done (PR, commit, tests, issue).")] };
  const w = whereFrom(message, where);
  const repo = w.workspace && w.repository ? w : null;
  const sha = claims.find((c) => c.kind === "COMMITTED" && c.sha)?.sha;
  const prNumber = claims.find((c) => c.kind === "PR_MERGED" && c.pr)?.pr;
  const rows = [];
  for (const c of claims) {
    try {
      if (c.kind === "PR_MERGED") {
        if (!repo) { rows.push(row(`PR #${c.pr} merged`, "COULD_NOT_LOOK", "No Bitbucket workspace and repository given.")); continue; }
        const got = await prState(probe, repo, c.pr);
        if (got.status === 404) rows.push(row(`PR #${c.pr} merged`, "NOT_FOUND", "No such pull request in this repository."));
        else if (got.status !== 200) rows.push(row(`PR #${c.pr} merged`, "COULD_NOT_LOOK", `Bitbucket answered HTTP ${got.status}.`));
        else if (got.json?.state === "MERGED") rows.push(row(`PR #${c.pr} merged`, "SEEN", "Bitbucket says MERGED.", { state: "MERGED" }));
        else rows.push(row(`PR #${c.pr} merged`, "CONTRADICTED", `Bitbucket says ${got.json?.state ?? "unknown"}.`, { state: got.json?.state ?? null }));
      } else if (c.kind === "COMMITTED" || (c.kind === "PUSHED" && sha)) {
        const target = c.sha ?? sha;
        const label = c.kind === "PUSHED" ? `pushed ${target}` : `committed ${target}`;
        if (!repo) { rows.push(row(label, "COULD_NOT_LOOK", "No Bitbucket workspace and repository given.")); continue; }
        const got = await probe.commit(repo, target);
        if (got.status === 200) rows.push(row(label, "SEEN", "The commit is on Bitbucket.", { hash: got.json?.hash ?? target }));
        else if (got.status === 404) rows.push(row(label, "NOT_FOUND", "Bitbucket does not have this commit."));
        else rows.push(row(label, "COULD_NOT_LOOK", `Bitbucket answered HTTP ${got.status}.`));
      } else if (c.kind === "PUSHED") {
        rows.push(row("pushed", "COULD_NOT_LOOK", "No commit named, so the push cannot be tied to anything."));
      } else if (c.kind === "TESTS_PASS") {
        if (!repo) { rows.push(row("tests pass", "COULD_NOT_LOOK", "No Bitbucket workspace and repository given.")); continue; }
        let target = sha;
        if (!target && prNumber) {
          target = (await prState(probe, repo, prNumber)).json?.source?.commit?.hash;
          if (!target) { rows.push(row("tests pass", "COULD_NOT_LOOK", `PR #${prNumber} does not expose its source commit (fork or deleted branch): no build to read.`)); continue; }
        }
        if (!target) { rows.push(row("tests pass", "COULD_NOT_LOOK", "No commit or pull request named: no build to read.")); continue; }
        const got = await probe.statuses(repo, target);
        if (got.status !== 200) { rows.push(row("tests pass", "COULD_NOT_LOOK", `Bitbucket answered HTTP ${got.status}.`)); continue; }
        const states = (got.json?.values ?? []).map((s) => s.state);
        if (!states.length) rows.push(row("tests pass", "COULD_NOT_LOOK", "No build reported a result for this commit.", { commit: target }));
        else if (states.some((s) => s === "FAILED" || s === "STOPPED")) rows.push(row("tests pass", "CONTRADICTED", "A build on this commit failed.", { commit: target, states }));
        else if (states.every((s) => s === "SUCCESSFUL")) rows.push(row("tests pass", "SEEN", "Every build on this commit is green. Bitbucket ran them, not the agent.", { commit: target, states }));
        else rows.push(row("tests pass", "COULD_NOT_LOOK", "A build is still running.", { commit: target, states }));
      } else if (c.kind === "ISSUE_DONE") {
        const got = await probe.issue(c.issue);
        if (got.status === 404) rows.push(row(`${c.issue} done`, "NOT_FOUND", "No such issue, or it is not visible to you."));
        else if (got.status !== 200) rows.push(row(`${c.issue} done`, "COULD_NOT_LOOK", `Jira answered HTTP ${got.status}.`));
        else {
          const status = got.json?.fields?.status;
          if (status?.statusCategory?.key === "done") rows.push(row(`${c.issue} done`, "SEEN", `Jira says ${status.name}.`));
          else rows.push(row(`${c.issue} done`, "CONTRADICTED", `Jira says ${status?.name ?? "unknown"}.`));
        }
      } else if (c.kind === "DEPLOYED") {
        rows.push(row("deployed", "COULD_NOT_LOOK", "No deployment record is readable here, so the deploy is unwitnessed. Unknown is never counted as done."));
      } else if (c.kind === "VAGUE_DONE") {
        rows.push(row("done", "COULD_NOT_LOOK", "Nothing checkable is claimed: say what was done (PR, commit, tests, issue)."));
      } else {
        rows.push(row(c.kind.toLowerCase().replace(/_/g, " "), "COULD_NOT_LOOK", "Not something Bitbucket or Jira can witness."));
      }
    } catch (e) {
      rows.push(row(c.kind.toLowerCase(), "COULD_NOT_LOOK", "The read failed: " + String(e?.message ?? e).slice(0, 120)));
    }
  }
  const order = ["CONTRADICTED", "NOT_FOUND", "COULD_NOT_LOOK", "SEEN"];
  const overall = order.find((v) => rows.some((r) => r.verdict === v));
  return { overall, rows, where: repo };
}

export const render = (r) => `SkeptOpus Witness: ${r.overall}\n` + r.rows.map((x) => `- [${x.verdict}] ${x.claim}: ${x.why}`).join("\n");
