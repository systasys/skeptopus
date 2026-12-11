import api, { route } from "@forge/api";
import { mergeGate } from "./gate.mjs";

const asResult = async (res) => ({ status: res.status, json: res.ok ? await res.json() : null });
const bb = (path) => api.asApp().requestBitbucket(path);
const probe = {
  pullRequest: async (w, pr) => asResult(await bb(route`/2.0/repositories/${w.workspace}/${w.repository}/pullrequests/${pr}`)),
  commit: async (w, sha) => asResult(await bb(route`/2.0/repositories/${w.workspace}/${w.repository}/commit/${sha}`)),
  statuses: async (w, sha) => asResult(await bb(route`/2.0/repositories/${w.workspace}/${w.repository}/commit/${sha}/statuses`)),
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
