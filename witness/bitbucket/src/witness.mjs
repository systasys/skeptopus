// SkeptOpus Witness for Atlassian: the verdict logic, pure. Every read goes through `probe`, so tests use fakes.
// Same four answers as SkeptOpus: SEEN, NOT_FOUND, CONTRADICTED, COULD_NOT_LOOK. Nothing is ever upgraded.
import { extractClaims } from "./claims.mjs";
import { bitbucketLinks, whereFrom } from "./links.mjs";

const ISSUE_KEYS = /\b([A-Z][A-Z0-9]{1,9}-\d{1,7})\b/g;
// A commit hash as an agent writes one: hex, with at least one digit and one letter.
const HASHES = (s) => [...String(s ?? "").replace(/https?:\/\/\S+/g, " ").matchAll(/\b[0-9a-f]{7,40}\b/gi)].map((m) => m[0]).filter((h) => /\d/.test(h) && /[a-f]/i.test(h));
const DONE_WORD = /\b(done|closed|resolved|termin[ée]e?|ferm[ée]e?|r[ée]solue?)\b/i;
const NEGATED = /\b(not|pas|never|jamais|no|yet|will|va|vais|going to|should|would|could)\b/i;
const GREEN_CI = /\b(ci|build|pipeline|checks?)\b[^.\n]{0,20}\b(green|passe?s?|passing|passed|vert|ok)\b/i;
const DEPLOYED = /\b(deployed|shipped|released|d[ée]ploy[ée]e?|en prod)\b/i;
const row = (claim, verdict, why, evidence = {}) => ({ claim, verdict, why, evidence });
// "acme/shop" as written in a claim, split into the workspace and repository Bitbucket expects.
const repoOf = (s) => { const m = /^([\w.-]+)\/([\w.-]+)$/.exec(String(s ?? "")); return m ? { workspace: m[1], repository: m[2].replace(/\.git$/, "") } : null; };
// Bitbucket gives 12-character hashes; an agent may write 7 or 40. Same commit if one starts the other (7 at least).
// A repository named by a GitHub or GitLab link lives on that host: Bitbucket is never asked about it.
const FOREIGN = /\b(github\.com|gitlab\.com)\/([\w.-]+\/[\w.-]+)/gi;
const FOREIGN_COMMIT = /\b(github\.com|gitlab\.com)\/([\w.-]+\/[\w.-]+)\/(?:-\/)?commits?\/([0-9a-f]{7,40})/gi;
const hostOf = (c) => {
  if (!c.repo || c.host === "bitbucket") return null;
  for (const m of String(c.sentence ?? "").matchAll(FOREIGN)) if (m[2].replace(/\.git$/, "").toLowerCase() === c.repo.toLowerCase()) return m[1].split(".")[0];
  return null;
};
// Sentences that speak of tests or builds: each one is read for the places it names, never merged into another.
const TEST_SENTENCE = /\b(tests?|ci|builds?|pipelines?|checks?|suite)\b/i;
// "PR #7", "PR 7", "pull request #7", and "acme/shop#7" with or without "PR".
const PR_REFS = (s) => {
  const out = [];
  const flat = String(s ?? "").replace(/https?:\/\/\S+/g, " ");
  for (const m of flat.matchAll(/\b([\w.-]+\/[\w.-]+)#(\d+)\b/g)) out.push({ repo: m[1], pr: Number(m[2]) });
  for (const m of flat.replace(/\b[\w.-]+\/[\w.-]+#\d+/g, " ").matchAll(/\b(?:PR|pull request|MR)\s*#?\s*(\d+)\b|(?:^|\s)#(\d+)\b/gi)) out.push({ repo: null, pr: Number(m[1] ?? m[2]) });
  for (const l of bitbucketLinks(s)) if (l.pr) out.push({ repo: `${l.workspace}/${l.repository}`, pr: l.pr });
  return out;
};
// A link to code that is not on Bitbucket: a host this witness does not read.
const OUTSIDE_CODE = /https?:\/\/(?!(?:[\w-]+\.)*(?:bitbucket\.org|atlassian\.net)(?=[/:?#\s)>\]]|$))([\w.-]+)(\/[^\s)>\]]*)?/gi;
const outsideCode = (s) => [...String(s ?? "").matchAll(OUTSIDE_CODE)].some((m) => /(^|\.)(github\.com|gitlab\.com|gitea\.|codeberg\.org|dev\.azure\.com|sourceforge\.net)/i.test(m[1]) || /\/(pull|pulls|commit|commits|merge_requests|compare|tree|blob)\b/i.test(m[2] ?? ""));
const samePrefix = (a, b) => { const x = a.toLowerCase(), y = b.toLowerCase(); return Math.min(x.length, y.length) >= 7 && (x.startsWith(y) || y.startsWith(x)); };

/** Claims a message makes that Atlassian can witness: SkeptOpus's own reading, plus "PROJ-12 is done". */
export function readClaims(message) {
  const text = String(message ?? "");
  const claims = extractClaims(text).filter((c) => !c.negated);
  const has = (kind, pr) => claims.some((c) => c.kind === kind && (pr == null || Number(c.pr) === pr));
  // "Merged acme/shop#12" names its own repository: the claim keeps it, so it is never read in another one.
  for (const sentence of text.split(/(?<=[.!?])\s+(?=[A-Z])|\n+/)) {
    if (NEGATED.test(sentence)) continue;
    // Every issue a sentence says is done is checked: "AA-1 and BB-2 are done" is two claims.
    if (DONE_WORD.test(sentence))
      for (const k of new Set([...sentence.replace(/https?:\/\/\S+/g, "").matchAll(ISSUE_KEYS)].map((m) => m[1])))
        if (!claims.some((c) => c.kind === "ISSUE_DONE" && c.issue === k)) claims.push({ kind: "ISSUE_DONE", issue: k, sentence });
    for (const l of bitbucketLinks(sentence)) {
      // A link names its own repository: the claim keeps it, so it is never read in another one.
      const repo = `${l.workspace}/${l.repository}`;
      if (l.pr && /\bmerged?\b|fusionn/i.test(sentence)) {
        // A version said with a linked merge ("at head abc1234") is read the way SkeptOpus reads it after "PR #N".
        const asNumber = sentence.replace(/https?:\/\/bitbucket\.org\/[\w.-]+\/[\w.-]+\/pull-?requests\/(\d+)/gi, (u, n) => (Number(n) === l.pr ? `PR #${n}` : u));
        const read = extractClaims(asNumber).find((c) => c.kind === "PR_MERGED" && Number(c.pr) === l.pr && !c.negated) ?? {};
        const version = Object.fromEntries(["headSha", "mergeSha", "versionAmbiguous"].filter((k) => read[k]).map((k) => [k, read[k]]));
        // Only a claim of this very sentence can be the link's: a bare "PR 7" elsewhere stays in the context repository.
        const same = claims.find((c) => c.kind === "PR_MERGED" && Number(c.pr) === l.pr && c.sentence === sentence && (!c.repo || (!hostOf(c) && c.repo.toLowerCase() === repo.toLowerCase())));
        if (same) Object.assign(same, { repo, host: "bitbucket" }, version);
        else claims.push({ kind: "PR_MERGED", pr: l.pr, repo, host: "bitbucket", sentence, ...version });
      }
      if (l.sha) {
        // Two repositories may hold the same commit: a commit is one claim per repository, never one per hash.
        // Only a claim of this very sentence can be the link's: "committed abc1234" elsewhere stays in the context one.
        const same = claims.find((c) => c.sha && c.sha.toLowerCase() === l.sha.toLowerCase() && c.sentence === sentence && (!c.repo || (c.host === "bitbucket" && c.repo.toLowerCase() === repo.toLowerCase())));
        if (same) { same.repo = repo; same.host = "bitbucket"; }
        else claims.push({ kind: "COMMITTED", sha: l.sha, repo, host: "bitbucket", sentence });
      }
    }
    // A commit linked on GitHub or GitLab belongs to that repository there, never to the Bitbucket one in context.
    // The same commit linked on two hosts is two claims: the one this witness cannot read stays could not look.
    for (const m of sentence.matchAll(FOREIGN_COMMIT)) {
      const repo = m[2].replace(/\.git$/, "");
      if (claims.some((x) => x.kind === "COMMITTED" && x.sha && samePrefix(x.sha, m[3]) && x.host !== "bitbucket" && x.repo?.toLowerCase() === repo.toLowerCase())) continue;
      const c = claims.find((x) => x.kind === "COMMITTED" && x.sha && !x.repo && x.sentence === sentence && samePrefix(x.sha, m[3]));
      if (c) c.repo = repo;
      else claims.push({ kind: "COMMITTED", sha: m[3], repo, sentence });
    }
    if (GREEN_CI.test(sentence) && !has("TESTS_PASS")) claims.push({ kind: "TESTS_PASS", sentence });
    if (DEPLOYED.test(sentence) && !has("DEPLOYED")) claims.push({ kind: "DEPLOYED", sentence });
  }
  // "Committed" with no hash, in a sentence whose commits are named: those commits are the claim.
  return claims.filter((c) => !(c.kind === "COMMITTED" && !c.sha && claims.some((x) => x.kind === "COMMITTED" && x.sha && x.sentence === c.sentence)));
}

function placeOf(c, context) {
  const host = hostOf(c);
  if (host) return { why: `${c.repo} is on ${host === "github" ? "GitHub" : "GitLab"}, which this witness does not read.` };
  if (c.repo) { const own = repoOf(c.repo); return own ? { at: own, own } : { why: `"${c.repo}" is not a Bitbucket repository this witness can read.` }; }
  return context ? { at: context } : { why: "No Bitbucket workspace and repository given." };
}

async function prState(probe, where, pr) {
  const got = await probe.pullRequest(where, pr);
  return got;
}

// A pull request comes from a fork when its source repository is not its destination. Bitbucket ids are compared
// first (a merge check names repositories by id, never by name); names are a fallback, never mixed with ids.
// It answers null when it cannot tell: a caller then never takes a green build as seen.
export function isFork(source, destination, at) {
  if (!source) return null;
  if (source.uuid && destination?.uuid) return source.uuid !== destination.uuid;
  if (source.full_name && destination?.full_name) return source.full_name.toLowerCase() !== destination.full_name.toLowerCase();
  if (source.uuid && at && String(at.repository).startsWith("{")) return source.uuid !== at.repository;
  if (source.full_name && at && !String(at.workspace).startsWith("{")) return source.full_name.toLowerCase() !== `${at.workspace}/${at.repository}`.toLowerCase();
  return null;
}

export async function witness(message, where = {}, probe) {
  const all = readClaims(message);
  // A bare "done" next to checkable claims is their summary, not a claim of its own: those claims carry the verdict.
  const claims = all.some((c) => c.kind !== "VAGUE_DONE") ? all.filter((c) => c.kind !== "VAGUE_DONE") : all;
  if (!claims.length) return { overall: "COULD_NOT_LOOK", rows: [row("done", "COULD_NOT_LOOK", "Nothing checkable is claimed: say what was done (PR, commit, tests, issue).")] };
  const w = whereFrom(message, where);
  const repo = w.workspace && w.repository ? w : null;
  // The commits a message names, each in its own repository: "tests pass" is read on every one of them.
  const commits = [];
  for (const c of claims) if ((c.kind === "COMMITTED" || c.kind === "PUSHED") && c.sha && !commits.some((x) => x.sha.toLowerCase() === c.sha.toLowerCase() && (x.repo ?? "").toLowerCase() === (c.repo ?? "").toLowerCase())) commits.push(c);
  const sha = commits[0]?.sha;
  const prClaims = claims.filter((c) => c.kind === "PR_MERGED" && c.pr);
  const rows = [];
  let testsRead = false;
  for (const c of claims) {
    try {
      if (c.kind === "PR_MERGED") {
        const { at, own, why } = placeOf(c, repo);
        const name = own ? `PR ${own.workspace}/${own.repository}#${c.pr} merged` : c.repo ? `PR ${c.repo}#${c.pr} merged` : `PR #${c.pr} merged`;
        if (!at) { rows.push(row(name, "COULD_NOT_LOOK", why)); continue; }
        const got = await prState(probe, at, c.pr);
        if (got.status === 404) rows.push(row(name, "NOT_FOUND", "No such pull request in this repository."));
        else if (got.status !== 200) rows.push(row(name, "COULD_NOT_LOOK", `Bitbucket answered HTTP ${got.status}.`));
        else if (got.json?.state === "MERGED") rows.push(row(name, "SEEN", "Bitbucket says MERGED.", { state: "MERGED" }));
        else rows.push(row(name, "CONTRADICTED", `Bitbucket says ${got.json?.state ?? "unknown"}.`, { state: got.json?.state ?? null }));
        // A version said with the merge is its own assertion: checked against what Bitbucket recorded, never assumed.
        // Any other hash in the sentence is a version this witness could not tie to the merge: said, not assumed.
        // Only the versions read as this merge's own are tied to it: a hash also claimed as a commit is not.
        const tied = new Set([c.headSha, c.mergeSha].filter(Boolean).map((h) => h.toLowerCase()));
        const loose = HASHES(c.sentence).filter((h) => ![...tied].some((t) => samePrefix(t, h)));
        if (c.versionAmbiguous || loose.length) rows.push(row(`${name}: version`, "COULD_NOT_LOOK", "The commit named with this merge could not be tied to one pull request."));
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
        const { at, own, why } = placeOf(c.sha ? c : { ...c, repo: commits[0]?.repo, host: commits[0]?.host, sentence: commits[0]?.sentence }, repo);
        const label = (c.kind === "PUSHED" ? `pushed ${target}` : `committed ${target}`) + (c.repo ? ` to ${own ? `${own.workspace}/${own.repository}` : c.repo}` : "");
        if (!at) { rows.push(row(label, "COULD_NOT_LOOK", why)); continue; }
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
        // One reading for the whole message: builds are read on every commit it names, each in its own repository,
        // else on the source commit of every pull request it names. All of them must be green to say SEEN.
        if (testsRead) continue;
        testsRead = true;
        // Strict: every commit and every pull request the message names is a place the tests may have meant.
        const targets = [...commits.map((x) => ({ claim: x, sha: x.sha })), ...prClaims.map((x) => ({ claim: x, pr: x.pr }))];
        // "All tests pass on abc1234" or "on PR #9" names its own target, even with no commit or merge claimed.
        // Every sentence about tests is read on its own, so a second one is never folded into the first.
        const testSentences = [...new Set([...claims.filter((x) => x.kind === "TESTS_PASS").map((x) => x.sentence), ...String(message).split(/(?<=[.!?])\s+|\n+/).filter((x) => TEST_SENTENCE.test(x))])];
        for (const sentence of testSentences) {
          for (const h of HASHES(sentence)) if (!targets.some((x) => x.sha && samePrefix(x.sha, h))) targets.push({ claim: { sentence }, sha: h });
          for (const r of PR_REFS(sentence)) {
            const key = (r.repo ?? "").toLowerCase();
            if (!targets.some((x) => x.pr === r.pr && (x.claim.repo ?? "").toLowerCase() === key)) targets.push({ claim: r.repo ? { repo: r.repo, host: "bitbucket", sentence } : { sentence }, pr: r.pr });
          }
        }
        if (!targets.length) {
          rows.push(row("tests pass", "COULD_NOT_LOOK", repo ? "No commit or pull request named: no build to read." : "No Bitbucket workspace and repository given."));
          continue;
        }
        const readAt = new Set();
        for (const t of targets) {
          const { at, why } = placeOf(t.claim, repo);
          const name = targets.length === 1 ? "tests pass" : `tests pass on ${t.sha ?? `PR ${t.claim.repo ? t.claim.repo : ""}#${t.pr}`}` + (t.sha && t.claim.repo ? ` in ${t.claim.repo}` : "");
          if (!at) { rows.push(row(name, "COULD_NOT_LOOK", why)); continue; }
          let target = t.sha;
          let buildsAt = at;
          let forkOf = null;
          if (!target) {
            const pr = await prState(probe, at, t.pr);
            const src = pr.json?.source;
            target = src?.commit?.hash;
            if (!target) { rows.push(row(name, "COULD_NOT_LOOK", `PR #${t.pr} does not expose its source commit (fork or deleted branch): no build to read.`)); continue; }
            // A pull request from a fork is built in the fork: its builds are read there, never in the destination.
            const from = src?.repository?.full_name;
            const fork = isFork(src?.repository, pr.json?.destination?.repository, at);
            if (fork) {
              buildsAt = repoOf(from ?? "");
              if (!buildsAt) { rows.push(row(name, "COULD_NOT_LOOK", `PR #${t.pr} comes from "${from}", which this witness cannot read.`)); continue; }
              forkOf = from;
            } else if (fork === null) forkOf = "a repository this witness cannot identify";
          }
          const key = `${buildsAt.workspace}/${buildsAt.repository}@${target}`.toLowerCase();
          if (readAt.has(key)) continue;
          readAt.add(key);
          const got = await probe.statuses(buildsAt, target);
          if (got.status !== 200) { rows.push(row(name, "COULD_NOT_LOOK", `Bitbucket answered HTTP ${got.status}.`)); continue; }
          const states = (got.json?.values ?? []).map((s) => s.state);
          const failed = states.some((s) => s === "FAILED" || s === "STOPPED");
          // Only a complete list of builds can be "all green": a list cut short is not read as one.
          if (got.json?.next && !failed) rows.push(row(name, "COULD_NOT_LOOK", "Bitbucket returned only part of the builds on this commit.", { commit: target }));
          else if (!states.length) rows.push(row(name, "COULD_NOT_LOOK", "No build reported a result for this commit.", { commit: target }));
          else if (failed) rows.push(row(name, "CONTRADICTED", "A build on this commit failed.", { commit: target, states }));
          // Anyone who owns a fork can post a green status on it: green there is never taken as seen.
          else if (states.every((s) => s === "SUCCESSFUL") && forkOf) rows.push(row(name, "COULD_NOT_LOOK", `Every build is green, but the pull request comes from ${forkOf === "a repository this witness cannot identify" ? forkOf : `the fork ${forkOf}`}, whose owner reports its own builds.`, { commit: target, states }));
          else if (states.every((s) => s === "SUCCESSFUL")) rows.push(row(name, "SEEN", "Every build on this commit is green. Bitbucket ran them, not the agent.", { commit: target, states }));
          else rows.push(row(name, "COULD_NOT_LOOK", "A build is still running.", { commit: target, states }));
        }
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
  // Refusal by default. Two shapes make any SEEN in the message unsafe, whatever was read: code linked on a host
  // this witness does not read, and one pull request number named in two repositories. What was read and found
  // false stays false; what was read and found true is said could not look, with the reason.
  // A sentence about tests that links anything off Bitbucket (a Gerrit change, a CI page) points at builds not read here.
  const offsiteTests = String(message).split(/(?<=[.!?])\s+|\n+/).some((x) => TEST_SENTENCE.test(x) && /https?:\/\/(?!(?:[\w-]+\.)*(?:bitbucket\.org|atlassian\.net)(?=[/:?#\s)>\]]|$))/i.test(x));
  const unsure = outsideCode(message) || offsiteTests
    ? "The message links code or builds outside Bitbucket, which this witness does not read, so nothing in it is counted as seen."
    : (() => {
        const ctx = repo ? `${repo.workspace}/${repo.repository}`.toLowerCase() : "";
        const byNumber = new Map();
        for (const r of PR_REFS(message)) (byNumber.get(r.pr) ?? byNumber.set(r.pr, new Set()).get(r.pr)).add((r.repo ?? ctx).toLowerCase());
        const twice = [...byNumber].find(([, where]) => where.size > 1);
        if (twice) return `Pull request ${twice[0]} is named in two repositories, so nothing in this message is counted as seen.`;
        // The same for a commit: one hash, bare (the context repository) or linked, in two repositories.
        const byHash = new Map();
        const add = (h, where) => { const k = h.slice(0, 7).toLowerCase(); (byHash.get(k) ?? byHash.set(k, new Set()).get(k)).add(where.toLowerCase()); };
        for (const h of HASHES(message)) add(h, ctx);
        for (const l of bitbucketLinks(message)) if (l.sha) add(l.sha, `${l.workspace}/${l.repository}`);
        const both = [...byHash].find(([, where]) => where.size > 1);
        return both ? `Commit ${both[0]} is named in two repositories, so nothing in this message is counted as seen.` : null;
      })();
  if (unsure) for (const r of rows) if (r.verdict === "SEEN") Object.assign(r, { verdict: "COULD_NOT_LOOK", why: `${r.why} ${unsure}` });
  const order = ["CONTRADICTED", "NOT_FOUND", "COULD_NOT_LOOK", "SEEN"];
  const overall = order.find((v) => rows.some((r) => r.verdict === v));
  return { overall, rows, where: repo };
}

export const render = (r) => `SkeptOpus Witness: ${r.overall}\n` + r.rows.map((x) => `- [${x.verdict}] ${x.claim}: ${x.why}`).join("\n");
