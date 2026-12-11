// Witness receipts: one per check, chained per issue by SHA-256. Rewriting or deleting an old receipt
// breaks every hash after it, and verifyChain says exactly where. Pure apart from the injected kv store.
import { createHash } from "node:crypto";

const canon = (x) => (Array.isArray(x) ? `[${x.map(canon).join(",")}]`
  : x && typeof x === "object" ? `{${Object.keys(x).sort().filter((k) => x[k] !== undefined).map((k) => JSON.stringify(k) + ":" + canon(x[k])).join(",")}}`
  : JSON.stringify(x ?? null));
export const hashOf = (body) => createHash("sha256").update(canon(body)).digest("hex");
const pad = (n) => String(n).padStart(8, "0");

export function makeReceipt(prev, fields) {
  const body = { v: 1, seq: prev ? prev.seq + 1 : 1, prev: prev ? prev.hash : "GENESIS", ...fields };
  return { ...body, hash: hashOf(body) };
}

/** Walks a chain in order: the first receipt whose hash or link does not hold is named. */
export function verifyChain(receipts) {
  let prev = null;
  for (const r of receipts) {
    const { hash, ...body } = r;
    if (hashOf(body) !== hash) return { ok: false, at: r.seq, why: "This receipt was changed after it was sealed." };
    if (r.prev !== (prev ? prev.hash : "GENESIS") || r.seq !== (prev ? prev.seq + 1 : 1)) return { ok: false, at: r.seq, why: "A receipt before this one is missing or was replaced." };
    prev = r;
  }
  return { ok: true, count: receipts.length, head: prev?.hash ?? null };
}

const EMPTY = { SEEN: 0, NOT_FOUND: 0, CONTRADICTED: 0, COULD_NOT_LOOK: 0 };

/** kv: { get(key), set(key, value), list(prefix) -> [{key, value}] }. */
export function ledger(kv) {
  return {
    async append(issue, fields) {
      const head = await kv.get(`head:${issue}`);
      const r = makeReceipt(head, { issue, ...fields });
      await kv.set(`rcpt:${issue}:${pad(r.seq)}`, r);
      await kv.set(`head:${issue}`, { seq: r.seq, hash: r.hash });
      if (fields.author?.id) {
        const key = `author:${fields.author.id}`;
        const s = (await kv.get(key)) ?? { name: fields.author.name, kind: fields.author.kind ?? "user", claims: 0, checks: 0, ...EMPTY };
        s.name = fields.author.name ?? s.name;
        s.checks += 1;
        for (const row of fields.rows ?? []) { s.claims += 1; s[row.verdict] = (s[row.verdict] ?? 0) + 1; }
        s.last = { issue, seq: r.seq, at: fields.at, overall: fields.overall };
        await kv.set(key, s);
      }
      return r;
    },
    async receipts(issue) {
      return (await kv.list(`rcpt:${issue}:`)).sort((a, b) => (a.key < b.key ? -1 : 1)).map((x) => x.value);
    },
    async authors() {
      return (await kv.list("author:")).map((x) => ({ id: x.key.slice(7), ...x.value }));
    },
  };
}
