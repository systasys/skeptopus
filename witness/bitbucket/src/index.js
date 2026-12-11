import api, { route, assumeTrustedRoute } from "@forge/api";
import { mergeGate } from "./gate.mjs";

const asResult = async (res) => ({ status: res.status, json: res.ok ? await res.json() : null });
const bb = (path) => api.asApp().requestBitbucket(path);
const probe = {
  pullRequest: async (w, pr) => asResult(await bb(route`/2.0/repositories/${w.workspace}/${w.repository}/pullrequests/${pr}`)),
  commit: async (w, sha) => asResult(await bb(route`/2.0/repositories/${w.workspace}/${w.repository}/commit/${sha}`)),
  // Every page of build statuses, up to 10 pages of 100; past that, "next" stays set and the witness says it could not look.
  statuses: async (w, sha) => {
    let res = await bb(route`/2.0/repositories/${w.workspace}/${w.repository}/commit/${sha}/statuses?pagelen=${"100"}`);
    if (!res.ok) return { status: res.status, json: null };
    const json = await res.json(); const values = [...(json.values ?? [])]; let next = json.next ?? null;
    for (let i = 0; next && i < 9; i++) {
      if (!next.startsWith("https://api.bitbucket.org/2.0/")) break;
      res = await bb(assumeTrustedRoute(next.slice("https://api.bitbucket.org".length)));
      if (!res.ok) return { status: res.status, json: null };
      const page = await res.json(); values.push(...(page.values ?? [])); next = page.next ?? null;
    }
    return { status: 200, json: { values, next } };
  },
  issue: async () => ({ status: 0, json: null }),
};

export async function checkMerge(event) {
  const ws = event?.workspace?.uuid, repo = event?.repository?.uuid, id = event?.pullrequest?.id;
  if (!ws || !repo || !id) return { success: true, message: "SkeptOpus Witness: no pull request in the event." };
  const got = await probe.pullRequest({ workspace: ws, repository: repo }, id);
  if (got.status !== 200) return { success: true, message: `SkeptOpus Witness could not read the pull request (HTTP ${got.status}). Nothing was checked.` };
  const r = await mergeGate(got.json, { workspace: ws, repository: repo }, probe);
  return { success: r.success, message: r.message };
}
