// When an issue moves to Done, the witness reads what the issue itself points at. Every Bitbucket pull request
// linked from the description or comments must really be merged; claims in the comments are checked again.
// An issue closed with nothing checkable at all is said so: unknown is never counted as done.
import { bitbucketLinks } from "./links.mjs";
import { witness, readClaims } from "./witness.mjs";

const row = (claim, verdict, why, evidence = {}) => ({ claim, verdict, why, evidence });
const ORDER = ["CONTRADICTED", "NOT_FOUND", "COULD_NOT_LOOK", "SEEN"];

export async function doneGate(issue, texts, probe, where = {}) {
  const rows = [];
  const seen = new Set();
  for (const t of texts) for (const l of bitbucketLinks(t)) {
    if (!l.pr) continue;
    const id = `${l.workspace}/${l.repository}#${l.pr}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const label = `linked PR ${id} merged`;
    try {
      const got = await probe.pullRequest(l, l.pr);
      if (got.status === 404) rows.push(row(label, "NOT_FOUND", "No such pull request, or the repository is private."));
      else if (got.status !== 200) rows.push(row(label, "COULD_NOT_LOOK", `Bitbucket answered HTTP ${got.status}.`));
      else if (got.json?.state === "MERGED") rows.push(row(label, "SEEN", "Bitbucket says MERGED.", { state: "MERGED" }));
      else rows.push(row(label, "CONTRADICTED", `${issue} is Done but Bitbucket says this pull request is ${got.json?.state ?? "unknown"}.`, { state: got.json?.state ?? null }));
    } catch (e) {
      rows.push(row(label, "COULD_NOT_LOOK", "The read failed: " + String(e?.message ?? e).slice(0, 120)));
    }
  }
  for (const t of texts) {
    const claims = readClaims(t).filter((c) => !(c.kind === "ISSUE_DONE" && c.issue === issue) && c.kind !== "VAGUE_DONE");
    if (!claims.length) continue;
    const r = await witness(t, where, probe);
    for (const x of r.rows) {
      const m = /^PR (?:#|([\w.-]+\/[\w.-]+)#)(\d+) merged$/.exec(x.claim);
      // Already checked as a linked PR: the very same repository#number. A bare number was read in the issue's
      // repository, so it is that repository's pull request, not one of the same number elsewhere.
      const ctx = where.workspace && where.repository ? `${where.workspace}/${where.repository}` : null;
      const id = m ? (m[1] ?? ctx) : null;
      if (id && seen.has([...seen].find((s) => s.toLowerCase() === `${id}#${m[2]}`.toLowerCase()))) continue;
      // The same words in two comments may point at two commits: a row is dropped only when it says the very same.
      if (!rows.some((y) => y.claim === x.claim && y.verdict === x.verdict && y.evidence?.commit === x.evidence?.commit)) rows.push(x);
    }
  }
  if (!rows.length) rows.push(row(`${issue} done`, "COULD_NOT_LOOK", "Moved to Done with nothing checkable: no pull request, commit or build is linked from the issue."));
  return { overall: ORDER.find((v) => rows.some((r) => r.verdict === v)), rows };
}

// "Is SKEP-5 really done?" is not a claim to check literally: Jira saying Done is the very thing in doubt.
// When a question only asserts that one issue is done, the answer is that issue's done gate, plus the status read.
export function issueDoneQuestion(message, contextKey = null) {
  const claims = readClaims(message);
  if (claims.some((c) => c.kind !== "ISSUE_DONE" && c.kind !== "VAGUE_DONE")) return null;
  const keys = [...new Set(claims.filter((c) => c.kind === "ISSUE_DONE").map((c) => c.issue))];
  if (keys.length > 1) return null;
  return keys[0] ?? contextKey ?? null;
}

export async function checkIssueDone(issue, message, texts, probe, where = {}) {
  const status = await witness(message, where, probe);
  const gate = await doneGate(issue, texts, probe, where);
  const rows = [...status.rows.filter((x) => x.verdict !== "SEEN" || gate.rows.every((g) => g.verdict === "SEEN")), ...gate.rows];
  return { overall: ORDER.find((v) => rows.some((r) => r.verdict === v)), rows };
}
