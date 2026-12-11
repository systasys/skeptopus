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
// "acme/shop" as written in a claim, split into the workspace and repository Bitbucket expects.
const repoOf = (s) => { const m = /^([\w.-]+)\/([\w.-]+)$/.exec(String(s ?? "")); return m ? { workspace: m[1], repository: m[2].replace(/\.git$/, "") } : null; };
// Bitbucket gives 12-character hashes; an agent may write 7 or 40. Same commit if one starts the other (7 at least).
const samePrefix = (a, b) => { const x = a.toLowerCase(), y = b.toLowerCase(); return Math.min(x.length, y.length) >= 7 && (x.startsWith(y) || y.startsWith(x)); };

/** Claims a message makes that Atlassian can witness: SkeptOpus's own reading, plus "PROJ-12 is done". */
export function readClaims(message) {
  const text = String(message ?? "");
  const claims = extractClaims(text).filter((c) => !c.negated);
  const has = (kind, pr) => claims.some((c) => c.kind === kind && (pr == null || Number(c.pr) === pr));
  // "Merged acme/shop#12" names its own repository: the claim keeps it, so it is never read in another one.
  for (const sentence of text.split(/(?<=[.!?])\s+(?=[A-Z])|\n+/)) {
    if (NEGATED.test(sentence)) continue;
    const key = ISSUE_KEY.exec(sentence.replace(/https?:\/\/\S+/g, ""));
    if (key && DONE_WORD.test(sentence)) claims.push({ kind: "ISSUE_DONE", issue: key[1], sentence });
    for (const l of bitbucketLinks(sentence)) {
      // A link names its own repository: the claim keeps it, so it is never read in another one.
      const repo = `${l.workspace}/${l.repository}`;
      if (l.pr && /\bmerged?\b|fusionn/i.test(sentence)) {
        const same = claims.find((c) => c.kind === "PR_MERGED" && Number(c.pr) === l.pr && (!c.repo || c.repo.toLowerCase() === repo.toLowerCase()));
        if (same) same.repo = repo;
        else claims.push({ kind: "PR_MERGED", pr: l.pr, repo, sentence });
      }
      if (l.sha) {
        const same = claims.find((c) => c.sha && c.sha === l.sha);
        if (same) same.repo ??= repo;
        else claims.push({ kind: "COMMITTED", sha: l.sha, repo, sentence });
      }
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
  const all = readClaims(message);
  // A bare "done" next to checkable claims is their summary, not a claim of its own: those claims carry the verdict.
  const claims = all.some((c) => c.kind !== "VAGUE_DONE") ? all.filter((c) => c.kind !== "VAGUE_DONE") : all;
  if (!claims.length) return { overall: "COULD_NOT_LOOK", rows: [row("done", "COULD_NOT_LOOK", "Nothing checkable is claimed: say what was done (PR, commit, tests, issue).")] };
  const w = whereFrom(message, where);
  const repo = w.workspace && w.repository ? w : null;
  const sha = claims.find((c) => c.kind === "COMMITTED" && c.sha)?.sha;
  const prClaim = claims.find((c) => c.kind === "PR_MERGED" && c.pr);
  const prNumber = prClaim?.pr;
  const rows = [];
  for (const c of claims) {
    try {
      if (c.kind === "PR_MERGED") {
        const own = repoOf(c.repo);
        const at = own ?? repo;
        const name = own ? `PR ${own.workspace}/${own.repository}#${c.pr} merged` : `PR #${c.pr} merged`;
        if (!at) { rows.push(row(name, "COULD_NOT_LOOK", "No Bitbucket workspace and repository given.")); continue; }
        const got = await prState(probe, at, c.pr);
        if (got.status === 404) rows.push(row(name, "NOT_FOUND", "No such pull request in this repository."));
        else if (got.status !== 200) rows.push(row(name, "COULD_NOT_LOOK", `Bitbucket answered HTTP ${got.status}.`));
        else if (got.json?.state === "MERGED") rows.push(row(name, "SEEN", "Bitbucket says MERGED.", { state: "MERGED" }));
        else rows.push(row(name, "CONTRADICTED", `Bitbucket says ${got.json?.state ?? "unknown"}.`, { state: got.json?.state ?? null }));
        // A version said with the merge is its own assertion: checked against what Bitbucket recorded, never assumed.
        if (c.versionAmbiguous) rows.push(row(`${name}: version`, "COULD_NOT_LOOK", "The commit named with this merge could not be tied to one pull request."));
        for (const [said, field, label] of [[c.mergeSha, got.json?.merge_commit?.hash, "merge commit"], [c.headSha, got.json?.source?.commit?.hash, "head commit"]]) {
          if (!said) continue;
          const claim = `${name}: ${label} ${said}`;
          if (got.status !== 200) rows.push(row(claim, "COULD_NOT_LOOK", "The pull request could not be read."));
          else if (!field) rows.push(row(claim, "COULD_NOT_LOOK", `Bitbucket does not expose this pull request's ${label}.`));
          else if (samePrefix(said, field)) rows.push(row(claim, "SEEN", `Bitbucket records ${label} ${field.slice(0, 12)}.`));
          else rows.push(row(claim, "CONTRADICTED", `Bitbucket records ${label} ${field.slice(0, 12)}.`));
        }
      } else if (c.kind === "COMMITTED" || (c.kind === "PUSHED" && sha)) {
        const target = c.sha ?? sha;
        const own = repoOf(c.repo);
        const at = own ?? repo;
        const label = (c.kind === "PUSHED" ? `pushed ${target}` : `committed ${target}`) + (own ? ` to ${own.workspace}/${own.repository}` : "");
        if (!at) { rows.push(row(label, "COULD_NOT_LOOK", "No Bitbucket workspace and repository given.")); continue; }
        if (c.repo && !own) { rows.push(row(label, "COULD_NOT_LOOK", `"${c.repo}" is not a Bitbucket repository this witness can read.`)); continue; }
        const got = await probe.commit(at, target);
        if (got.status === 200) rows.push(row(label, "SEEN", "The commit is on Bitbucket.", { hash: got.json?.hash ?? target }));
        else if (got.status === 404) rows.push(row(label, "NOT_FOUND", "Bitbucket does not have this commit."));
        else rows.push(row(label, "COULD_NOT_LOOK", `Bitbucket answered HTTP ${got.status}.`));
        // The commit existing says nothing about which branch holds it: a named branch is not checked, and is said so.
        const dest = c.kind === "PUSHED" ? c.branch ?? /\b(?:to|into|onto|sur|vers)\s+`?([\w./-]+)/i.exec(c.sentence ?? "")?.[1] : c.branch;
        if (dest && got.status === 200 && !(own && dest.toLowerCase() === `${own.workspace}/${own.repository}`.toLowerCase()))
          rows.push(row(`${label}: on ${dest}`, "COULD_NOT_LOOK", "The commit exists; whether this branch holds it was not read."));
      } else if (c.kind === "PUSHED") {
        rows.push(row("pushed", "COULD_NOT_LOOK", "No commit named, so the push cannot be tied to anything."));
      } else if (c.kind === "TESTS_PASS") {
        // Builds are read where the commit lives: the named pull request's own repository when it names one.
        const testsAt = (!sha && prClaim && repoOf(prClaim.repo)) || repo;
        if (!testsAt) { rows.push(row("tests pass", "COULD_NOT_LOOK", "No Bitbucket workspace and repository given.")); continue; }
        let target = sha;
        if (!target && prNumber) {
          target = (await prState(probe, testsAt, prNumber)).json?.source?.commit?.hash;
          if (!target) { rows.push(row("tests pass", "COULD_NOT_LOOK", `PR #${prNumber} does not expose its source commit (fork or deleted branch): no build to read.`)); continue; }
        }
        if (!target) { rows.push(row("tests pass", "COULD_NOT_LOOK", "No commit or pull request named: no build to read.")); continue; }
        const got = await probe.statuses(testsAt, target);
        if (got.status !== 200) { rows.push(row("tests pass", "COULD_NOT_LOOK", `Bitbucket answered HTTP ${got.status}.`)); continue; }
        const states = (got.json?.values ?? []).map((s) => s.state);
        // Only a complete list of builds can be "all green": a list cut short is not read as one.
        if (got.json?.next && !states.some((s) => s === "FAILED" || s === "STOPPED")) { rows.push(row("tests pass", "COULD_NOT_LOOK", "Bitbucket returned only part of the builds on this commit.", { commit: target })); continue; }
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
