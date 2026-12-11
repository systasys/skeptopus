// Bitbucket links an agent pastes ("merged https://bitbucket.org/ws/repo/pull-requests/12") name the repository
// and often the pull request. Pure: no reads.
const BB = /https?:\/\/bitbucket\.org\/([\w.-]+)\/([\w.-]+)(?:\/(?:pull-requests|pullrequests)\/(\d+)|\/commits?\/([0-9a-f]{7,40}))?/gi;

export function bitbucketLinks(text) {
  const out = [];
  for (const m of String(text ?? "").matchAll(BB)) {
    out.push({ workspace: m[1], repository: m[2].replace(/\.git$/, ""), pr: m[3] ? Number(m[3]) : null, sha: m[4] ?? null, index: m.index });
  }
  return out;
}

/** The repository a message is about: the explicit one, else the first linked one. */
export function whereFrom(text, given = {}) {
  if (given.workspace && given.repository) return { workspace: given.workspace, repository: given.repository };
  const l = bitbucketLinks(text)[0];
  return l ? { workspace: l.workspace, repository: l.repository } : {};
}
