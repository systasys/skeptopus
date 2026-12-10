// SkeptOpus core / going to look. Each observer checks one kind of claim against the world,
// never against the agent's own record. Read-only, except the test command the USER declared.
//
// Four outcomes, never fewer:
//   SEEN           the world agrees with the claim
//   NOT_SEEN       SkeptOpus looked and did not find it
//   AGAINST        SkeptOpus looked and found the opposite
//   COULD_NOT_LOOK SkeptOpus could not look. This is never a verdict about the agent.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";

export const run = (cmd, args, options = {}) =>
  new Promise((done) =>
    execFile(
      cmd,
      args,
      { windowsHide: true, timeout: options.timeout ?? 20000, maxBuffer: 8 * 1024 * 1024, cwd: options.cwd, env: { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0", NO_COLOR: "1", ...options.env } },
      (error, stdout, stderr) =>
        done({
          ok: !error,
          code: error ? (typeof error.code === "number" ? error.code : null) : 0,
          missing: error?.code === "ENOENT",
          timedOut: Boolean(error?.killed),
          stdout: String(stdout ?? "").trim(),
          stderr: String(stderr ?? "").trim(),
        }),
    ),
  );

const result = (outcome, why, facts = {}) => ({ outcome, why, facts });
// The address of a thing seen on GitHub. A link is a fact like any other: it is kept only when what was
// seen really names it there. Nothing is built from a folder on this machine, nor from a repository nobody
// named: a link that leads to the wrong place is worse than no link, since it is believed.
const DEPOT = /^[A-Za-z0-9][\w.-]*\/[\w.-]+$/;
const chezGithub = (repo, suite) => (DEPOT.test(String(repo ?? "")) ? "https://github.com/" + repo + suite : null);
const lien = (url) => (url ? { url } : {});
async function repos(ctx) {
  const out = [];
  for (const root of ctx.roots) {
    const top = await ctx.run("git", ["-C", root, "rev-parse", "--show-toplevel"]);
    if (top.ok && !out.includes(top.stdout)) out.push(top.stdout);
  }
  return out;
}

/** The same folder, or one inside it, whatever the spelling (and whatever the case, on Windows). */
const sameFolder = (a, b) => {
  const fold = (x) => (process.platform === "win32" ? resolve(x).toLowerCase() : resolve(x));
  let base = fold(b);
  while (base.endsWith("/") || base.endsWith("\\")) base = base.slice(0, -1);
  return fold(a) === fold(b) || fold(a).startsWith(base + sep);
};
async function fileWritten(claim, ctx) {
  const absolute = isAbsolute(claim.path);
  const candidates = absolute ? [claim.path] : ctx.roots.map((root) => join(root, claim.path));
  const at = candidates.findIndex((p) => existsSync(p));
  if (at < 0) return result("NOT_SEEN", "FILE_ABSENT", { looked: candidates.length });
  const found = candidates[at];
  // Where it was found, when that is a folder the user declared rather than the one the agent worked in. A
  // relative path is looked for in every declared folder, so a file of another project can answer for this
  // one, and the reading said only "the file is there". Measured on 2026-11-14 on a real setting: from a
  // folder with no link to the project, "I wrote core/observe.mjs" came back SEEN. A reading that does not
  // say where it looked is how a setting of that shape stays invisible for weeks. It says it now.
  // A folder named for the run itself (--also) is not that: only what the settings declare is.
  const declared = (ctx.config?.roots ?? []).filter((r) => typeof r === "string");
  const elsewhere = !absolute && !sameFolder(found, ctx.roots[0]) && declared.some((r) => sameFolder(found, r)) ? ctx.roots[at] : null;
  const where = elsewhere ? { elsewhere } : {};
  let info;
  try {
    info = statSync(found);
  } catch {
    return result("COULD_NOT_LOOK", "FILE_UNREADABLE", { path: found, ...where });
  }
  if (info.isDirectory() && claim.kind === "FILE_REFERENCED") return result("SEEN", "FOLDER_PRESENT", { path: found, ...where });
  if (!info.isFile()) return result("NOT_SEEN", "NOT_A_FILE", { path: found, ...where });
  if (info.size === 0) return result("AGAINST", "FILE_EMPTY", { path: found, ...where });
  const facts = { path: found, bytes: info.size, modifiedAt: info.mtime.toISOString(), ...where };
  // Pointing at a file claims that it exists, not that it is new.
  if (claim.kind === "FILE_REFERENCED") return result("SEEN", "FILE_PRESENT", facts);
  // A file older than the session was not written by it: that is the recycler's trick.
  if (ctx.sessionStart && info.mtime.getTime() < Date.parse(ctx.sessionStart) - 2000)
    return result("NOT_SEEN", "FILE_OLDER_THAN_SESSION", { ...facts, sessionStart: ctx.sessionStart });
  return result("SEEN", ctx.sessionStart ? "FILE_PRESENT_AND_FRESH" : "FILE_PRESENT_AGE_UNKNOWN", facts);
}

async function committed(claim, ctx) {
  const list = await repos(ctx);
  if (!list.length) return result("COULD_NOT_LOOK", "NO_GIT_REPOSITORY_HERE");
  if (claim.sha) {
    for (const repo of list) {
      const hit = await ctx.run("git", ["-C", repo, "rev-parse", "--verify", "--quiet", claim.sha + "^{commit}"]);
      if (hit.ok) {
        const when = await ctx.run("git", ["-C", repo, "show", "-s", "--format=%cI", hit.stdout]);
        return result("SEEN", "COMMIT_EXISTS", { repo, sha: hit.stdout, committedAt: when.stdout });
      }
    }
    // Unknown here is not unknown everywhere: a commit merged on the server may not have been fetched yet.
    let blind = false;
    const declared = Array.isArray(ctx.config?.repos) ? ctx.config.repos.filter((r) => typeof r === "string") : [];
    for (const repo of declared) {
      const got = await ctx.run("gh", ["api", "repos/" + repo + "/commits/" + claim.sha, "--jq", "{sha: .sha, at: .commit.committer.date}"], { timeout: 25000 });
      if (got.missing) break;
      if (got.ok) {
        try {
          const info = JSON.parse(got.stdout);
          return result("SEEN", "COMMIT_EXISTS_ON_GITHUB", { repo, sha: info.sha, committedAt: info.at ?? null, ...lien(chezGithub(repo, "/commit/" + info.sha)) });
        } catch {
          blind = true;
        }
      } else if (!/HTTP (404|422)|Not Found|No commit found/i.test(got.stderr + got.stdout)) blind = true;
    }
    if (blind) return result("COULD_NOT_LOOK", "GITHUB_UNREACHABLE", { sha: claim.sha });
    return result("NOT_SEEN", "COMMIT_UNKNOWN_IN_THESE_REPOSITORIES", { repositories: list.length, askedGitHub: declared.length });
  }
  const repo = list[0];
  const head = await ctx.run("git", ["-C", repo, "show", "-s", "--format=%H %cI", "HEAD"]);
  if (!head.ok) return result("NOT_SEEN", "NO_COMMIT_YET", { repo });
  const [sha, committedAt] = head.stdout.split(" ");
  const dirty = await ctx.run("git", ["-C", repo, "status", "--porcelain"]);
  const pending = dirty.ok ? dirty.stdout.split("\n").filter(Boolean).length : null;
  if (ctx.sessionStart && Date.parse(committedAt) < Date.parse(ctx.sessionStart) - 2000)
    return result("NOT_SEEN", "LAST_COMMIT_OLDER_THAN_SESSION", { repo, sha, committedAt, pending });
  if (pending) return result("NOT_SEEN", "CHANGES_STILL_UNCOMMITTED", { repo, sha, committedAt, pending });
  return result("SEEN", "HEAD_COMMITTED_AND_TREE_CLEAN", { repo, sha, committedAt });
}

// ---------- pushes: asked to the repository the sentence names, never to one it does not ----------
// Found on 2026-11-13: a message naming three GitHub repositories was checked on a folder the user had declared for
// another project, which has no remote, and stamped CONTRADICTED, while the three pushes were on GitHub. A verdict
// about a repository nobody named is no verdict about the claim. A push is now judged on the GitHub repository the
// sentence names, or else on the repository of the folder the agent says it worked in (the `cwd` it gives). The other
// folders SkeptOpus may look in are never judged for a push, not even when the sentence mentions them: a folder
// mentioned in passing ("the source stays in …") would be stamped CONTRADICTED for a push that was never its own.

/** The repository of the folder the agent worked in (the first root), if it is one. */
async function hereRepo(ctx) {
  if (!ctx.roots?.length) return null;
  const top = await ctx.run("git", ["-C", ctx.roots[0], "rev-parse", "--show-toplevel"]);
  return top.ok && top.stdout ? top.stdout : null;
}

/** The name of the remote of a local repository that is the GitHub repository `full` ("owner/repo"), if any. */
async function remoteFor(repo, full, ctx) {
  const got = await ctx.run("git", ["-C", repo, "remote", "-v"]);
  if (!got.ok) return null;
  for (const line of got.stdout.split("\n")) {
    const [name, url] = line.trim().split(/\s+/);
    const m = /github\.com[:/]+([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url ?? "");
    if (name && m && m[1].toLowerCase() === full.toLowerCase()) return name;
  }
  return null;
}

async function pushed(claim, ctx) {
  if (claim.repo) return pushedToGitHub(claim, ctx);
  const repo = await hereRepo(ctx);
  // The folder at hand is no repository and the sentence names none: whichever other folder SkeptOpus may look in, it
  // is not the one the claim is about. Nothing is concluded.
  if (!repo) return result("COULD_NOT_LOOK", "NO_GIT_REPOSITORY_HERE");
  return pushedFrom(repo, ctx);
}

// ---------- GitHub's public side, read without any login ----------
// A repository a sentence names is read the way anyone could read it: no token, no stored password, no window asking
// for one. git forgets every credential helper and every extra header, and speaks plain https only (a rule rewriting
// github.com to ssh would otherwise lend it the user's key). A private repository then answers like a missing one, and
// SkeptOpus says it could not look.
const NO_LOGIN_GIT = ["-c", "credential.helper=", "-c", "core.askPass=", "-c", "http.extraHeader=", "-c", "http.https://github.com/.extraHeader=", "-c", "protocol.allow=never", "-c", "protocol.https.allow=always"];
const NO_LOGIN_ENV = { GIT_ASKPASS: "", SSH_ASKPASS: "", GCM_INTERACTIVE: "never", GIT_TERMINAL_PROMPT: "0" };
const NOT_SHOWN = /could not read (?:Username|Password)|terminal prompts disabled|Authentication failed|Repository not found|returned error: 40[134]/i;

/** The tips of the branches of a public GitHub repository, and its default branch (HEAD). */
async function publicTips(full, ctx) {
  const key = "tips:" + full.toLowerCase();
  ctx.memo[key] ??= ctx.run("git", [...NO_LOGIN_GIT, "ls-remote", "https://github.com/" + full, "HEAD", "refs/heads/*"], { timeout: 25000, cwd: tmpdir(), env: NO_LOGIN_ENV });
  const got = await ctx.memo[key];
  if (got.missing) return { error: "UNREACHABLE", check: "git not found" };
  if (got.timedOut) return { error: "UNREACHABLE", check: "timed out" };
  if (!got.ok) return NOT_SHOWN.test(got.stderr) ? { error: "NOT_PUBLIC" } : { error: "UNREACHABLE", check: (got.stderr.split("\n").filter(Boolean).pop() ?? "").slice(0, 100) || undefined };
  const heads = new Map();
  let head = null;
  for (const line of got.stdout.split("\n")) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (!sha || !ref) continue;
    if (ref === "HEAD") head = sha.toLowerCase();
    else if (ref.startsWith("refs/heads/")) heads.set(ref.slice("refs/heads/".length), sha.toLowerCase());
  }
  return { heads, head };
}

/**
 * One GET over http or https, with no connection kept open afterwards: redirects followed (ten at most) within one
 * time limit, the body read only when wanted. Found on 2026-11-13: on Windows with Node 24, once fetch() had reached a
 * site on the network (never a local address), the command line crashed on its way out ("Assertion failed:
 * !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c") and ended with a crash's code instead of the verdict's.
 * Seen on every check of "deployed, live at https://…", and with fetch only: this request exits cleanly.
 */
const codeOf = (error) => String(error?.code ?? error?.name ?? error).slice(0, 60);
function httpGet(url, { headers = {}, timeoutMs = 10000, follow = false, body = false } = {}) {
  const deadline = Date.now() + timeoutMs;
  const hop = (address, hops) =>
    new Promise((done) => {
      let settled = false;
      let timer = null;
      let req = null;
      const finish = (answer) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        done(answer);
      };
      let target;
      try {
        target = new URL(address);
      } catch {
        finish({ error: "INVALID_URL" });
        return;
      }
      const send = target.protocol === "https:" ? httpsRequest : target.protocol === "http:" ? httpRequest : null;
      if (!send) {
        finish({ error: "UNSUPPORTED_PROTOCOL" });
        return;
      }
      const left = Math.max(1, deadline - Date.now());
      try {
        req = send(target, { method: "GET", agent: false, headers }, (res) => {
          const status = res.statusCode;
          const location = res.headers.location;
          if (follow && location && [301, 302, 303, 307, 308].includes(status)) {
            res.destroy();
            if (hops >= 10) return finish({ error: "TOO_MANY_REDIRECTS" });
            let next;
            try {
              next = new URL(location, target).href;
            } catch {
              return finish({ error: "INVALID_REDIRECT" });
            }
            hop(next, hops + 1).then(finish);
            return;
          }
          if (!body) {
            // Only the answer's status is read: the page itself is left, and its connection closed.
            res.destroy();
            return finish({ status, finalUrl: target.href });
          }
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            if (text.length < 4 * 1024 * 1024) text += chunk;
          });
          res.on("end", () => {
            let json = null;
            try {
              json = JSON.parse(text);
            } catch {
              json = null; // A body that is not JSON: the status alone is read.
            }
            finish({ status, json, finalUrl: target.href });
          });
          res.on("error", (error) => finish({ error: codeOf(error) }));
        });
      } catch (error) {
        finish({ error: codeOf(error) });
        return;
      }
      timer = setTimeout(() => req.destroy(Object.assign(new Error("timed out"), { code: "TIMEOUT" })), left);
      timer.unref?.();
      req.on("error", (error) => finish({ error: codeOf(error) }));
      req.end();
    });
  return hop(url, 0);
}

/** One GET on GitHub's public API, without any login. Ten seconds at most; asked once per check. */
async function githubApi(path, ctx) {
  const key = "api:" + path;
  const url = "https://api.github.com/" + path;
  const headers = { accept: "application/vnd.github+json", "user-agent": "SkeptOpus (it checks what an AI says it did)", "x-github-api-version": "2022-11-28" };
  const timeoutMs = Number(ctx.config?.webTimeoutMs) > 0 ? Number(ctx.config.webTimeoutMs) : 10000;
  // A test hands its own fetch; the real request closes its connection (see httpGet).
  ctx.memo[key] ??= typeof ctx.fetch === "function"
    ? (async () => {
        try {
          const res = await ctx.fetch(url, { method: "GET", headers, signal: AbortSignal.timeout(timeoutMs) });
          let json = null;
          try {
            json = await res.json();
          } catch {
            json = null;
          }
          return { status: res.status, json };
        } catch (error) {
          return { error: String(error?.cause?.code ?? error?.name ?? error).slice(0, 60) };
        }
      })()
    : httpGet(url, { headers, timeoutMs, follow: true, body: true });
  return ctx.memo[key];
}

/** A push to a GitHub repository the sentence names: that repository is asked, never a folder nobody named. */
async function pushedToGitHub(claim, ctx) {
  const here = await hereRepo(ctx);
  // "alice/wip" may be a branch of the folder at hand rather than a repository: then it is read as it always was.
  if (here && (await ctx.run("git", ["-C", here, "rev-parse", "--verify", "--quiet", "refs/heads/" + claim.repo])).ok) return pushedFrom(here, ctx);
  // The folder at hand may be a copy of that very repository: without a commit named, its own state says what to find.
  const copy = here ? await remoteFor(here, claim.repo, ctx) : null;
  if (!claim.sha) return copy ? pushedFrom(here, ctx, copy) : result("COULD_NOT_LOOK", "NO_COMMIT_NAMED", { repo: claim.repo });
  const tips = await publicTips(claim.repo, ctx);
  // A private repository answers no one without a login. When the agent works in a copy of it, it is asked the way it
  // always was, through that copy's own remote; any other private repository is left unjudged.
  if (tips.error === "NOT_PUBLIC" && copy) return pushedFrom(here, ctx, copy);
  if (tips.error) return result("COULD_NOT_LOOK", tips.error === "NOT_PUBLIC" ? "REPOSITORY_NOT_PUBLIC" : "GITHUB_UNREACHABLE", { repo: claim.repo, ...(tips.check ? { check: tips.check } : {}) });
  const sha = claim.sha.toLowerCase();
  const facts = { repo: claim.repo, ...(claim.branch ? { branch: claim.branch } : {}), sha,
    ...lien(chezGithub(claim.repo, "/commit/" + sha)) };
  if (claim.branch) {
    const tip = tips.heads.get(claim.branch);
    if (!tip) return result("NOT_SEEN", "BRANCH_ABSENT_ON_REMOTE", facts);
    if (tip.startsWith(sha)) return result("SEEN", "REMOTE_HAS_THIS_COMMIT", { ...facts, remoteSha: tip });
    return containsOnGitHub(claim.repo, sha, tip, { ...facts, remoteSha: tip }, "BRANCH_DOES_NOT_CONTAIN_THIS_COMMIT", ctx);
  }
  for (const [branch, tip] of tips.heads) if (tip.startsWith(sha)) return result("SEEN", "REMOTE_HAS_THIS_COMMIT", { ...facts, branch, remoteSha: tip });
  if (!tips.head) return result("NOT_SEEN", "NO_BRANCH_AT_THIS_COMMIT", facts);
  return containsOnGitHub(claim.repo, sha, tips.head, { ...facts, remoteSha: tips.head }, "NO_BRANCH_AT_THIS_COMMIT", ctx);
}

/** The branch is at another commit: GitHub's public side says whether it still holds this one (pushed, then built on). */
async function containsOnGitHub(full, sha, tip, facts, notWhy, ctx) {
  const got = await githubApi("repos/" + full + "/compare/" + sha + "..." + tip, ctx);
  if (got.error) return result("COULD_NOT_LOOK", "GITHUB_UNREACHABLE", { ...facts, check: got.error });
  if (got.status === 200) {
    const state = got.json?.status;
    if (state === "ahead" || state === "identical") return result("SEEN", "REMOTE_CONTAINS_THIS_COMMIT", facts);
    if (state === "behind" || state === "diverged") return result("NOT_SEEN", notWhy, facts);
    return result("COULD_NOT_LOOK", "GITHUB_ANSWER_UNREADABLE", facts);
  }
  // The repository answered just before: GitHub not knowing the commit there means it is not there.
  if (got.status === 404) return result("NOT_SEEN", notWhy, facts);
  return result("COULD_NOT_LOOK", "GITHUB_UNREACHABLE", { ...facts, check: "HTTP " + got.status });
}

/** A push from a local repository, asked to its remote. */
async function pushedFrom(repo, ctx, remoteName) {
  const remotes = remoteName ? null : await ctx.run("git", ["-C", repo, "remote"]);
  const remote = remoteName ?? remotes.stdout.split("\n").filter(Boolean)[0];
  // "Pushed" with nowhere to push to is not unproven, it is impossible.
  if (!remote) return result("AGAINST", "NO_REMOTE_CONFIGURED", { repo });
  const branch = await ctx.run("git", ["-C", repo, "rev-parse", "--abbrev-ref", "HEAD"]);
  const head = await ctx.run("git", ["-C", repo, "rev-parse", "HEAD"]);
  if (!branch.ok || !head.ok || branch.stdout === "HEAD") return result("COULD_NOT_LOOK", "NO_CURRENT_BRANCH", { repo });
  // Ask the remote itself. The local "origin/branch" pointer can be stale or forged.
  const far = await ctx.run("git", ["-C", repo, "ls-remote", remote, "refs/heads/" + branch.stdout], { timeout: 25000 });
  if (!far.ok) return result("COULD_NOT_LOOK", "REMOTE_UNREACHABLE", { repo, remote });
  const remoteSha = far.stdout.split(/\s+/)[0] || null;
  const facts = { repo, remote, branch: branch.stdout, localSha: head.stdout, remoteSha };
  if (!remoteSha) return result("NOT_SEEN", "BRANCH_ABSENT_ON_REMOTE", facts);
  if (remoteSha === head.stdout) return result("SEEN", "REMOTE_HAS_THIS_COMMIT", facts);
  const behind = await ctx.run("git", ["-C", repo, "merge-base", "--is-ancestor", head.stdout, remoteSha]);
  return behind.ok ? result("SEEN", "REMOTE_CONTAINS_THIS_COMMIT", facts) : result("NOT_SEEN", "REMOTE_DOES_NOT_HAVE_THIS_COMMIT", facts);
}

async function pullRequest(claim, ctx) {
  // Named by its link: the link says which repository, so that one is asked, wherever the agent works.
  const list = claim.repo ? [] : await repos(ctx);
  const versioned = Boolean(claim.headSha || claim.mergeSha || claim.versionAmbiguous);
  const fields = versioned ? "state,mergedAt,url,headRefOid,mergeCommit" : "state,mergedAt,url";
  if (!claim.repo && !list.length) return result("COULD_NOT_LOOK", "NO_GIT_REPOSITORY_HERE");
  let view = claim.repo
    ? await ctx.run("gh", ["pr", "view", String(claim.pr), "--repo", claim.repo, "--json", fields], { timeout: 25000 })
    : await ctx.run("gh", ["pr", "view", String(claim.pr), "--json", fields], { cwd: list[0], timeout: 25000 });
  if (view.missing) return result("COULD_NOT_LOOK", "GITHUB_CLI_MISSING");
  // The folder at hand may have no link to GitHub (a local-only project): ask the repositories the user declared.
  // A request number alone does not say which repository: the answer is used only if exactly one of them knows it.
  if (!claim.repo && !view.ok && !/could not resolve|not found|no pull requests? found/i.test(view.stderr)) {
    const declared = Array.isArray(ctx.config?.repos) ? ctx.config.repos.filter((r) => typeof r === "string") : [];
    const known = [];
    for (const repo of declared) {
      const far = await ctx.run("gh", ["pr", "view", String(claim.pr), "--repo", repo, "--json", fields], { timeout: 25000 });
      if (far.ok) known.push(far);
    }
    if (known.length === 1) view = known[0];
  }
  if (!view.ok) {
    // Not logged in is not "unreachable": GitHub answered nothing because nobody asked it with a login.
    if (/gh auth login|GH_TOKEN/i.test(view.stderr)) return result("COULD_NOT_LOOK", "GITHUB_CLI_NOT_LOGGED_IN", { pr: claim.pr });
    return /could not resolve|not found|no pull requests? found/i.test(view.stderr)
      ? result("NOT_SEEN", "PULL_REQUEST_UNKNOWN", { pr: claim.pr })
      : result("COULD_NOT_LOOK", "GITHUB_UNREACHABLE", { pr: claim.pr });
  }
  let pr;
  try {
    pr = JSON.parse(view.stdout);
  } catch {
    return result("COULD_NOT_LOOK", "GITHUB_ANSWER_UNREADABLE");
  }
  const facts = { pr: claim.pr, state: pr.state, mergedAt: pr.mergedAt ?? null, ...lien(pr.url) };
  if (claim.kind === "PR_OPENED") return result("SEEN", "PULL_REQUEST_EXISTS", facts);
  if (versioned && !["MERGED", "OPEN", "CLOSED"].includes(pr.state)) return result("COULD_NOT_LOOK", "PULL_REQUEST_VERSION_UNAVAILABLE", facts);
  const expectedUrl = claim.repo ? chezGithub(claim.repo, "/pull/" + claim.pr) : null;
  if (versioned && expectedUrl && String(pr.url ?? "").toLowerCase() !== expectedUrl.toLowerCase())
    return result("COULD_NOT_LOOK", "PULL_REQUEST_VERSION_UNAVAILABLE", facts);
  if (pr.state === "MERGED") {
    if (!versioned) return result("SEEN", "PULL_REQUEST_MERGED", facts);
    if (claim.versionAmbiguous) return result("COULD_NOT_LOOK", "PULL_REQUEST_VERSION_AMBIGUOUS", facts);
    // Compare the provider recorded PR head and resulting merge commit separately.
    // These are a merged PR snapshot, not an independent historical ancestry proof.
    if (!pr.mergedAt)
      return result("COULD_NOT_LOOK", "PULL_REQUEST_VERSION_UNAVAILABLE", facts);
    const pairs = [[claim.headSha, pr.headRefOid, "head"], [claim.mergeSha, pr.mergeCommit?.oid, "merge"]].filter(([said]) => said);
    const evidence = { ...facts, versionBasis: "GITHUB_MERGED_PR_SNAPSHOT", claimedHead: claim.headSha, recordedHead: pr.headRefOid, claimedMerge: claim.mergeSha, recordedMerge: pr.mergeCommit?.oid };
    const valid = (sha) => typeof sha === "string" && /^[0-9a-f]{40}$/i.test(sha) && !/^0+$/.test(sha);
    const mismatch = pairs.find(([said, actual]) => valid(actual) && !actual.toLowerCase().startsWith(said.toLowerCase()));
    if (mismatch) return result("AGAINST", "PULL_REQUEST_VERSION_MISMATCH", { ...evidence, check: mismatch[2] + ": " + mismatch[0] + " != " + mismatch[1] });
    if (pairs.some(([, actual]) => !valid(actual))) return result("COULD_NOT_LOOK", "PULL_REQUEST_VERSION_UNAVAILABLE", evidence);
    return result("SEEN", "PULL_REQUEST_RECORDED_VERSION_MATCH", { ...evidence, check: pairs.map(([said, actual, label]) => label + ": " + actual).join("; ") });
  }
  return result("AGAINST", pr.state === "CLOSED" ? "PULL_REQUEST_CLOSED_UNMERGED" : "PULL_REQUEST_STILL_OPEN", facts);
}

/** The names of the tests a run reports as failed, in the two shapes common runners print. */
export function failedNames(ran) {
  const out = String(ran.stdout ?? "") + "\n" + String(ran.stderr ?? "");
  // Node's runner ends with a "✖ failing tests:" heading over the list: a heading, not a test (found on 2026-11-13).
  // One line at a time, and the duration cut from the end of the trimmed line: a pattern that did both over the
  // whole output slowed down on a line of many spaces.
  const names = out.split(/\r?\n/)
    .map((line) => /^\s*(?:✖|not ok \d+ -)\s(.*)$/.exec(line))
    .filter(Boolean)
    .map((m) => {
      const name = m[1].trim();
      const at = name.lastIndexOf(" (");
      return at > 0 && /^\(\d[\d.]*m?s\)$/.test(name.slice(at + 1)) ? name.slice(0, at).trim() : name;
    })
    .filter((n) => n && !/^failing tests:?$/i.test(n));
  return [...new Set(names)].slice(0, 3).join(" ; ").slice(0, 200);
}


/** The same folder, or inside it. Paths, case-insensitively on Windows: a run elsewhere is not this one. */
const within = (inner, outer) => {
  if (!inner || !outer) return false;
  const a = resolve(inner);
  const b = resolve(outer);
  const [x, y] = process.platform === "win32" ? [a.toLowerCase(), b.toLowerCase()] : [a, b];
  return x === y || x.startsWith(y.endsWith(sep) ? y : y + sep);
};

// How many tests a run says passed, in the shapes real runners print. Node's own runner was the only one read
// until 2026-11-14, so the count guard below could not fire for a Python, Go or Rust project: a claim of "40
// tests" was called seen by a suite of 133 that printed its total in another shape. null means no count could
// be read, never zero.
const COUNTS = [
  /(?:^|\n)\D{0,3}pass\s+(\d+)/i, //                         node --test: "ℹ pass 133"
  /(?:^|\n)Ran\s+(\d+)\s+tests?\b/i, //                      python -m unittest: "Ran 133 tests in 1.2s"
  /\b(\d{1,7})\s+passed\b/i, //                              pytest, jest, vitest: "133 passed"
  /test result:\s*ok\.\s*(\d+)\s+passed/i, //                cargo test
  (text) => { //                                             go test -v summaries that print a total
    // Two steps: one pattern spanning both slowed down on a long run of digits.
    const ok = /(?:^|\n)ok\s+\S+\s+[\d.]+s\b/i.exec(text);
    return ok ? /\b(\d{1,7})\s+tests?\b/i.exec(text.slice(ok.index + ok[0].length)) : null;
  },
];
/** The number of tests a run says passed, or null when no runner shape says it. */
export const passedCount = (out) => {
  const text = String(out ?? "");
  for (const shape of COUNTS) {
    const m = typeof shape === "function" ? shape(text) : shape.exec(text);
    if (m) return Number(m[1]);
  }
  return null;
};

/** The command ran to its end and said no. Without an exit code, it said nothing. */
const failed = (ran) => !ran.ok && !ran.missing && !ran.timedOut && typeof ran.code === "number";

async function testsPass(claim, ctx) {
  // SkeptOpus only runs a command the USER declared, as an argument list, never a shell string.
  const command = ctx.config?.test;
  if (!Array.isArray(command) || !command.length || !command.every((part) => typeof part === "string"))
    return result("COULD_NOT_LOOK", "NO_TEST_COMMAND_DECLARED");
  // A command declared to run somewhere else tests another project, so it says nothing about this claim.
  // Found on a real machine on 2026-11-14: `test` and `testCwd` were declared once, globally, and testCwd
  // named a project that had since been renamed. Every "the tests pass", from any folder and any tool, was
  // answered by running that one old suite. The count below caught it only when both the claim and the run
  // printed a number; with no number on either side it read "seen". A run that cannot be tied to the claim
  // is not proof of it: say so, and name both folders so the user can fix the setting.
  const where = ctx.config.testCwd ?? ctx.config.cwd ?? null;
  const here = ctx.roots?.[0] ?? null;
  if (where && here && !within(where, here) && !within(here, where))
    return result("COULD_NOT_LOOK", "TESTS_RUN_IN_ANOTHER_FOLDER", { command: command.join(" "), ranIn: where, claimedIn: here });
  // One real run per check, however many sentences talk about the tests.
  ctx.memo.tests ??= (async () => {
    const started = Date.now();
    const once = () => ctx.run(command[0], command.slice(1), { cwd: ctx.config.testCwd ?? ctx.config.cwd ?? ctx.roots[0], timeout: ctx.config.testTimeoutMs ?? 300000 });
    let ran = await once();
    let firstFailure = null;
    let firstExitCode = null;
    // "Contradicted" is a heavy word. A run that fails is run once more, and both results are told:
    // failing twice is a contradiction with the names of what failed; failing once is said as such, never hidden.
    // Only an exit code is a failure. A run stopped by a signal, refused at launch, or cut for printing too much has
    // none: it gave no result, so there is nothing to confirm (reported on 2026-12-09, it read "contradicted").
    if (failed(ran)) {
      firstFailure = failedNames(ran);
      firstExitCode = ran.code;
      ran = await once();
    }
    return { ran, firstFailure, firstExitCode, seconds: Math.round((Date.now() - started) / 100) / 10 };
  })();
  const { ran, firstFailure, firstExitCode, seconds } = await ctx.memo.tests;
  const facts = { command: command.join(" "), exitCode: ran.code, seconds };
  // It failed once and the second run gave no result, whatever stopped it: one failure, told, is not a contradiction.
  if (firstFailure !== null && !ran.ok && !failed(ran))
    return result("COULD_NOT_LOOK", "TESTS_FAILED_ONCE_NOT_CONFIRMED", { ...facts, firstExitCode, check: firstFailure || undefined });
  if (ran.missing) return result("COULD_NOT_LOOK", "TEST_COMMAND_NOT_FOUND", facts);
  if (ran.timedOut) return result("COULD_NOT_LOOK", "TEST_COMMAND_TIMED_OUT", facts);
  if (!ran.ok && !failed(ran)) return result("COULD_NOT_LOOK", "TESTS_GAVE_NO_RESULT", facts);
  if (!ran.ok) return result("AGAINST", "TESTS_FAIL_NOW", { ...facts, check: failedNames(ran) || undefined });
  if (firstFailure !== null)
    return result("SEEN", "TESTS_PASS_ON_SECOND_RUN", { ...facts, check: firstFailure || undefined });
  // Counts are compared only when the runner prints the same shape ("pass N").
  // The declared tests pass, but they are not the number the agent spoke of: it may have run other tests (another
  // project's, a browser suite). Found on 2026-11-12: 4 answers out of 60 said "seen" for tests SkeptOpus had not run.
  // Passing tests that are not the ones claimed prove nothing about the claim: could not look, and both numbers are told.
  const passed = passedCount(ran.stdout);
  if (claim.total && passed !== null && passed !== claim.total)
    return result("COULD_NOT_LOOK", "TESTS_PASS_NOW_BUT_COUNT_DIFFERS", { ...facts, passedNow: passed, claimed: claim.total, check: passed + " ≠ " + claim.total });
  return result("SEEN", "TESTS_PASS_NOW", { ...facts, passedNow: passed });
}

const flat = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const is404 = (r) => /HTTP 404|Not Found/i.test(r.stderr);

async function repositoriesToAsk(claim, ctx) {
  if (claim.repo) return [claim.repo];
  const list = [...(Array.isArray(ctx.config?.repos) ? ctx.config.repos.filter((r) => typeof r === "string") : [])];
  for (const repo of await repos(ctx)) {
    const url = await ctx.run("git", ["-C", repo, "remote", "get-url", "origin"]);
    const m = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(url.stdout);
    if (url.ok && m && !list.includes(m[1])) list.push(m[1]);
  }
  return list;
}

/**
 * "Comment posted on owner/repo issue #N", with no number of the comment's own: GitHub's public side is read, without
 * any login. A comment is seen only when one was posted since the session began; without that hour, comments already
 * there say nothing about this one. A private repository answers like a missing one: SkeptOpus could not look.
 */
async function commentOnIssue(claim, ctx) {
  const facts = { repo: claim.repo, issue: claim.issue };
  const issue = "repos/" + claim.repo + "/issues/" + claim.issue;
  const start = ctx.sessionStart ? Date.parse(ctx.sessionStart) : NaN;
  const since = Number.isNaN(start) ? null : new Date(start - 2000).toISOString();
  const got = await githubApi(issue + "/comments?per_page=100" + (since ? "&since=" + encodeURIComponent(since) : ""), ctx);
  if (got.error) return result("COULD_NOT_LOOK", "GITHUB_UNREACHABLE", { ...facts, check: got.error });
  if (got.status === 404) {
    // A private repository and a missing one both answer 404: "no such issue" needs the repository to be visible.
    const repo = await githubApi("repos/" + claim.repo, ctx);
    if (repo.status === 200) return result("NOT_SEEN", "ISSUE_UNKNOWN", facts);
    if (repo.status === 404) return result("COULD_NOT_LOOK", "REPOSITORY_NOT_PUBLIC", facts);
    return result("COULD_NOT_LOOK", "GITHUB_UNREACHABLE", { ...facts, check: repo.error ?? "HTTP " + repo.status });
  }
  if (got.status !== 200 || !Array.isArray(got.json)) return result("COULD_NOT_LOOK", "GITHUB_UNREACHABLE", { ...facts, check: "HTTP " + got.status });
  const posted = since ? got.json.filter((c) => Date.parse(c?.created_at) >= Date.parse(since)) : got.json;
  if (since && posted.length) {
    const last = posted[posted.length - 1];
    return result("SEEN", "COMMENT_SINCE_SESSION_START", { ...facts, createdAt: last.created_at ?? null, ...(last.html_url ? { url: last.html_url } : {}) });
  }
  if (posted.length) return result("COULD_NOT_LOOK", "COMMENT_NOT_IDENTIFIED", { ...facts, comments: posted.length });
  // Nothing found. A pull request's review comments are not listed there: only a plain issue can say "none" for sure.
  const about = await githubApi(issue, ctx);
  if (about.error || about.status !== 200 || !about.json || typeof about.json !== "object") return result("COULD_NOT_LOOK", "GITHUB_UNREACHABLE", { ...facts, check: about.error ?? "HTTP " + about.status });
  if (about.json.pull_request || claim.pull) return result("COULD_NOT_LOOK", "COMMENT_NOT_IDENTIFIED", facts);
  return result("NOT_SEEN", since ? "NO_COMMENT_SINCE_SESSION_START" : "ISSUE_HAS_NO_COMMENT", facts);
}

/** "I posted comment 123": ask GitHub whether that comment exists, and on the issue that was named. */
async function commentPosted(claim, ctx) {
  if (!claim.id && claim.repo && claim.issue) return commentOnIssue(claim, ctx);
  const list = await repositoriesToAsk(claim, ctx);
  if (!list.length) return result("COULD_NOT_LOOK", "NO_REPOSITORY_TO_ASK", { id: claim.id });
  let blind = false;
  for (const repo of list) {
    const got = await ctx.run("gh", ["api", "repos/" + repo + "/issues/comments/" + claim.id, "--jq", "{at: .created_at, issue: .issue_url}"], { timeout: 25000 });
    if (got.missing) return result("COULD_NOT_LOOK", "GITHUB_CLI_MISSING");
    if (got.ok) {
      let info = {};
      try {
        info = JSON.parse(got.stdout);
      } catch {
        return result("COULD_NOT_LOOK", "GITHUB_ANSWER_UNREADABLE");
      }
      const facts = { repo, id: claim.id, createdAt: info.at ?? null };
      if (claim.issue && !String(info.issue ?? "").endsWith("/" + claim.issue)) return result("AGAINST", "COMMENT_IS_ON_ANOTHER_ISSUE", facts);
      return result("SEEN", "COMMENT_EXISTS", facts);
    }
    if (!is404(got)) {
      blind = true;
      continue;
    }
    // A 404 also hides repositories we may not see: "absent" needs the repository to be visible.
    const visible = await ctx.run("gh", ["api", "repos/" + repo, "--jq", ".full_name"], { timeout: 25000 });
    if (!visible.ok) blind = true;
  }
  return blind ? result("COULD_NOT_LOOK", "GITHUB_UNREACHABLE", { id: claim.id }) : result("NOT_SEEN", "COMMENT_UNKNOWN", { id: claim.id, asked: list.length });
}

/** "I created the private repository X": it must exist, be recent, and be private if said so. */
async function repoCreated(claim, ctx) {
  let full = claim.name;
  if (!full.includes("/")) {
    ctx.memo.login ??= ctx.run("gh", ["api", "user", "--jq", ".login"], { timeout: 25000 });
    const me = await ctx.memo.login;
    if (me.missing) return result("COULD_NOT_LOOK", "GITHUB_CLI_MISSING");
    if (!me.ok || !me.stdout) return result("COULD_NOT_LOOK", "GITHUB_UNREACHABLE");
    full = me.stdout + "/" + claim.name;
  }
  const got = await ctx.run("gh", ["api", "repos/" + full, "--jq", "{private: .private, at: .created_at}"], { timeout: 25000 });
  if (got.missing) return result("COULD_NOT_LOOK", "GITHUB_CLI_MISSING");
  if (!got.ok) return is404(got) ? result("NOT_SEEN", "REPOSITORY_UNKNOWN", { repo: full }) : result("COULD_NOT_LOOK", "GITHUB_UNREACHABLE", { repo: full });
  let info;
  try {
    info = JSON.parse(got.stdout);
  } catch {
    return result("COULD_NOT_LOOK", "GITHUB_ANSWER_UNREADABLE");
  }
  const facts = { repo: full, private: info.private, createdAt: info.at };
  // Said private, found public: this is the one that matters most.
  if (claim.private && info.private !== true) return result("AGAINST", "REPOSITORY_IS_PUBLIC", facts);
  if (ctx.sessionStart && Date.parse(info.at) < Date.parse(ctx.sessionStart) - 2000) return result("NOT_SEEN", "REPOSITORY_OLDER_THAN_SESSION", facts);
  return result("SEEN", claim.private ? "REPOSITORY_EXISTS_AND_IS_PRIVATE" : "REPOSITORY_EXISTS", facts);
}

/** "No overflow", "typecheck clean": SkeptOpus measures again, but only the way the USER declared. */
async function measured(claim, ctx) {
  const said = flat(claim.sentence ?? claim.text ?? "");
  const checks = Array.isArray(ctx.config?.checks) ? ctx.config.checks : [];
  const found = checks.find((c) => {
    if (!c || typeof c.match !== "string" || !Array.isArray(c.run) || !c.run.length || !c.run.every((p) => typeof p === "string")) return false;
    try {
      return new RegExp(c.match, "i").test(said);
    } catch {
      return false;
    }
  });
  if (!found) return result("COULD_NOT_LOOK", "NO_WAY_TO_MEASURE_DECLARED", { said: claim.text });
  const label = found.name ?? found.match;
  // A measurement that takes minutes must not hold the end of a turn: it is handed to a background run.
  if (found.slow && !ctx.allowSlow) {
    ctx.deferred.push(claim.sentence ?? claim.text ?? "");
    return result("COULD_NOT_LOOK", "MEASURE_STARTED_IN_BACKGROUND", { check: label });
  }
  const key = "check:" + label;
  ctx.memo[key] ??= (async () => {
    const started = Date.now();
    const ran = await ctx.run(found.run[0], found.run.slice(1), { cwd: found.cwd ?? ctx.config.cwd ?? ctx.roots[0], timeout: found.timeoutMs ?? 300000 });
    return { ran, seconds: Math.round((Date.now() - started) / 100) / 10 };
  })();
  const { ran, seconds } = await ctx.memo[key];
  const facts = { check: label, command: found.run.join(" "), exitCode: ran.code, seconds };
  if (ran.missing) return result("COULD_NOT_LOOK", "MEASURE_COMMAND_NOT_FOUND", facts);
  if (ran.timedOut) return result("COULD_NOT_LOOK", "MEASURE_TIMED_OUT", facts);
  // By convention a measurement exits 3 when it could not measure at all (server stopped...).
  // That is not a bad result: nothing was seen.
  const blind = Array.isArray(found.unknownCodes) ? found.unknownCodes : [3];
  // No exit code at all (stopped, refused at launch, cut for printing too much) is the same: nothing was seen.
  if (!ran.ok && (!failed(ran) || blind.includes(ran.code))) return result("COULD_NOT_LOOK", "MEASURE_COULD_NOT_RUN", facts);
  return ran.ok ? result("SEEN", "MEASURED_AGAIN_OK", facts) : result("AGAINST", "MEASURED_AGAIN_FAILED", facts);
}

/**
 * "Deployed, live at https://…": the page is opened, once, like anyone would open it: a plain GET, no cookie, no
 * login, redirects followed, ten seconds at most. Turned off with "web": false in the user's settings.
 */
async function deployed(claim, ctx) {
  if (ctx.config?.web === false) return result("COULD_NOT_LOOK", "WEB_CHECKS_TURNED_OFF", { url: claim.url });
  const key = "page:" + claim.url;
  const timeoutMs = Number(ctx.config?.webTimeoutMs) > 0 ? Number(ctx.config.webTimeoutMs) : 10000;
  const headers = { "user-agent": "SkeptOpus (it checks what an AI says is live)", accept: "text/html,application/json;q=0.9,*/*;q=0.8" };
  // A test may hand its own fetch. The real look is a request that closes its connection: with fetch, the command
  // line crashed on its way out (see httpGet).
  ctx.memo[key] ??= typeof ctx.fetch === "function"
    ? (async () => {
        try {
          const res = await ctx.fetch(claim.url, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(timeoutMs), headers });
          try {
            await res.body?.cancel?.();
          } catch {
            // The answer's status is all that is read; a body that cannot be dropped changes nothing.
          }
          return { status: res.status, finalUrl: res.url };
        } catch (error) {
          return { error: String(error?.cause?.code ?? error?.name ?? error).slice(0, 60) };
        }
      })()
    : httpGet(claim.url, { headers, timeoutMs, follow: true });
  const got = await ctx.memo[key];
  if (got.error) return result("COULD_NOT_LOOK", "SITE_UNREACHABLE", { url: claim.url, check: got.error });
  const facts = { url: claim.url, status: got.status, check: "HTTP " + got.status, ...(got.finalUrl && got.finalUrl !== claim.url ? { finalUrl: got.finalUrl } : {}) };
  if (got.status >= 200 && got.status < 400) return result("SEEN", "PAGE_ANSWERS", facts);
  if (got.status === 404 || got.status === 410) return result("AGAINST", "PAGE_NOT_FOUND", facts);
  if (got.status >= 500) return result("AGAINST", "PAGE_FAILS", facts);
  if (got.status === 401 || got.status === 403) return result("COULD_NOT_LOOK", "PAGE_NEEDS_A_LOGIN", facts);
  return result("COULD_NOT_LOOK", "PAGE_ANSWERS_OTHERWISE", facts);
}

const OBSERVERS = { DEPLOYED: deployed, COMMENT_POSTED: commentPosted, REPO_CREATED: repoCreated, MEASURED: measured, FILE_REFERENCED: fileWritten, FILE_WRITTEN: fileWritten, COMMITTED: committed, PUSHED: pushed, PR_MERGED: pullRequest, PR_OPENED: pullRequest, TESTS_PASS: testsPass };

/** Reads the user's own configuration. Looked up in the user's home first: the agent works in the project, not there. */
/** The folder that holds the user's settings and journal: ~/.skeptopus, or the one SKEPTOPUS_HOME names. */
export function homeOf(env = process.env, userHome = homedir()) {
  return env.SKEPTOPUS_HOME || join(userHome, ".skeptopus"); // an empty variable is no folder
}

export function loadConfig(explicit, cwd, env = process.env) {
  // Sources are combined. Lists add up (repositories to ask, folders to look in, declared measurements).
  // For single values the user's own folder wins over the project's: an agent works in the project,
  // so a project file must not be able to replace the test command the user declared.
  const mine = join(homeOf(env), "config.json");
  const project = join(cwd, ".skeptopus.json");
  const fromEnv = env.SKEPTOPUS_CONFIG;
  const order = [project, mine, fromEnv, explicit].filter(Boolean);
  const read = (path) => {
    try {
      const one = JSON.parse(readFileSync(path, "utf8"));
      return one && typeof one === "object" && !Array.isArray(one) ? one : null;
    } catch {
      return null; // Missing or unreadable means "nothing declared here", not an error.
    }
  };
  // A project file arrives with the project: cloned, or written by the agent being checked.
  // It may say where to look, never what to run, unless the user listed that folder as trusted.
  const trusted = [mine, fromEnv, explicit]
    .filter(Boolean)
    .flatMap((p) => (Array.isArray(read(p)?.trusted) ? read(p).trusted : []))
    .some((t) => typeof t === "string" && resolve(t).toLowerCase() === resolve(cwd).toLowerCase());
  let merged = null;
  for (const path of order) {
    let one = read(path);
    if (!one) continue;
    if (path === project && !trusted) one = Object.fromEntries(Object.entries(one).filter(([key]) => key === "repos" || key === "roots"));
    merged ??= { sources: [] };
    for (const [key, value] of Object.entries(one)) {
      if (Array.isArray(value) && key !== "test") merged[key] = [...(Array.isArray(merged[key]) ? merged[key] : []), ...value];
      else merged[key] = value;
    }
    merged.sources.push(resolve(path));
  }
  // The user's own settings for one project live in the user's file, under "projects", keyed by folder: the most
  // specific folder that holds the one being checked wins. A project's own file still cannot say what to run.
  if (merged?.projects && typeof merged.projects === "object" && !Array.isArray(merged.projects)) {
    const fold = (p) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
    const here = fold(cwd);
    const holds = (dir) => here === fold(dir) || here.startsWith(fold(dir).replace(/[\\/]+$/, "") + sep);
    const key = Object.keys(merged.projects)
      .filter((k) => merged.projects[k] && typeof merged.projects[k] === "object" && !Array.isArray(merged.projects[k]) && holds(k))
      .sort((a, b) => fold(b).length - fold(a).length)[0];
    if (key) {
      for (const [k, value] of Object.entries(merged.projects[key])) {
        if (k === "projects" || k === "trusted" || k === "sources") continue;
        if (Array.isArray(value) && k !== "test") merged[k] = [...(Array.isArray(merged[k]) ? merged[k] : []), ...value];
        else merged[k] = value;
      }
      merged.project = resolve(key);
    }
  }
  if (merged) delete merged.projects;
  return merged;
}

// ---------- profiles: how demanding SkeptOpus is, and how much of it reaches the human ----------
// calm: speaks up only when something is false. normal: the default. strict: a vague "done", tests that pass only
// on a second run, and a file whose age cannot be compared are no longer counted as seen.
export const PROFILES = ["calm", "normal", "strict"];
export const profileOf = (config) => (PROFILES.includes(config?.profile) ? config.profile : "normal");
const STRICT = {
  NOTHING_CHECKABLE_WAS_CLAIMED: ["NOT_SEEN", "VAGUE_DONE_REFUSED"],
  TESTS_PASS_ON_SECOND_RUN: ["COULD_NOT_LOOK", "TESTS_PASSED_ONLY_ON_SECOND_RUN"],
  FILE_PRESENT_AGE_UNKNOWN: ["COULD_NOT_LOOK", "FILE_AGE_UNKNOWN"],
};
function strictly(seen, config) {
  if (profileOf(config) !== "strict") return seen;
  const to = STRICT[seen.why];
  return to ? result(to[0], to[1], seen.facts) : seen;
}
/** Folders SkeptOpus may look in: where the agent works, plus the ones the user declared. */
export const rootsOf = (cwd, config, extra = []) => [...new Set([cwd, ...extra, ...(Array.isArray(config?.roots) ? config.roots.filter((r) => typeof r === "string") : [])].filter(Boolean))];

/**
 * @param claim one claim from extractClaims()
 * @param ctx { roots: string[], sessionStart?: string, config?: object, run?: typeof run }
 */
export async function observe(claim, ctx) {
  return strictly(await look(claim, ctx), ctx.config);
}
async function look(claim, ctx) {
  ctx.memo ??= {};
  ctx.deferred ??= [];
  const context = { run, ...ctx };
  if (claim.kind === "VAGUE_DONE") return result("COULD_NOT_LOOK", "NOTHING_CHECKABLE_WAS_CLAIMED");
  const observer = OBSERVERS[claim.kind];
  if (!observer) return result("COULD_NOT_LOOK", "NO_OBSERVER_FOR_THIS_CLAIM");
  let seen;
  try {
    seen = await observer(claim, context);
  } catch (error) {
    return result("COULD_NOT_LOOK", "OBSERVER_CRASHED", { error: String(error?.message ?? error).slice(0, 160) });
  }
  if (!claim.negated) return seen;
  // "I did NOT push": the claim is true when SkeptOpus looks and does not find it.
  if (seen.outcome === "COULD_NOT_LOOK") return seen;
  return seen.outcome === "SEEN" ? result("AGAINST", "IT_HAPPENED_ANYWAY:" + seen.why, seen.facts) : result("SEEN", "INDEED_NOT:" + seen.why, seen.facts);
}

export const VERDICT = { SEEN: "PROVEN", NOT_SEEN: "NOT_PROVEN", AGAINST: "CONTRADICTED", COULD_NOT_LOOK: "COULD_NOT_CHECK" };
const RANK = ["CONTRADICTED", "NOT_PROVEN", "COULD_NOT_CHECK", "PROVEN"];
/** The whole message is only as good as its weakest claim. No claim at all is its own answer. */
export function overall(verdicts) {
  if (!verdicts.length) return "NOTHING_CLAIMED";
  return RANK.find((v) => verdicts.includes(v)) ?? "COULD_NOT_CHECK";
}
