// Merge check: before a pull request merges, what its description says is done is read against Bitbucket.
// A claim Bitbucket contradicts blocks the merge with the reason. Unknown never blocks and never passes as seen:
// it is named in the message, so a reviewer sees what nobody checked.
import { witness, readClaims, isFork } from "./witness.mjs";

export async function mergeGate(pr, where, probe) {
  const text = [pr.title ?? "", pr.description ?? ""].join("\n");
  if (!readClaims(text).length) return { success: true, message: "SkeptOpus Witness: this pull request claims nothing checkable." };
  // Claims about this very PR being merged are moot before merge; tests are read on its own source commit.
  const head = pr.source?.commit?.hash;
  // A pull request from a fork is built in the fork: its head is named there, so its builds are read there.
  const from = pr.source?.repository?.full_name;
  // Undecidable counts as a fork: green is then never taken as seen.
  const fork = isFork(pr.source?.repository, pr.destination?.repository, where) !== false;
  const headRef = fork && from ? `https://bitbucket.org/${from}/commits/${head}` : head;
  const body = head && /\b(tests?|ci|build|pipeline|checks?)\b/i.test(text) ? `${text}\nCommitted ${headRef}.` : text;
  const r = await witness(body, where, probe);
  // Anyone who owns a fork can post a green status on it: green there is never taken as seen.
  const rows = r.rows.map((x) => (fork && x.verdict === "SEEN" && /^tests pass/.test(x.claim) ? { ...x, verdict: "COULD_NOT_LOOK", why: `Every build is green, but the pull request comes from ${from ? `the fork ${from}` : "a repository this witness cannot identify"}, whose owner reports its own builds.` } : x)).filter((x) => !new RegExp(`^PR #${pr.id} merged$`).test(x.claim) && !(head && (x.claim === `committed ${head}` || x.claim.startsWith(`committed ${head} to `))));
  const bad = rows.filter((x) => x.verdict === "CONTRADICTED" || x.verdict === "NOT_FOUND");
  const unknown = rows.filter((x) => x.verdict === "COULD_NOT_LOOK");
  const line = (x) => `${x.claim}: ${x.why}`;
  const tail = unknown.length ? ` Not checked: ${unknown.map(line).join(" ")}` : "";
  if (bad.length) return { success: false, message: `SkeptOpus Witness: this pull request claims what Bitbucket contradicts. ${bad.map(line).join(" ")}${tail}`.slice(0, 1000), rows };
  return { success: true, message: `SkeptOpus Witness: ${rows.length - unknown.length} claim(s) seen.${tail}`.slice(0, 1000), rows };
}
