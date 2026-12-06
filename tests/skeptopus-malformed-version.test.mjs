import assert from "node:assert/strict";
import { test } from "node:test";
import { extractClaims } from "../core/claims.mjs";
import { observe } from "../core/observe.mjs";

const head = "71754fafd4ab7fc7a40da662a1bcc532773fcb4d";
const merge = "aa08c183a0aa64e7f520e22fc7e312a0debb6666";
const snapshot = {state:"MERGED", mergedAt:"2026-11-21T08:03:52Z", url:"https://github.com/systasys/skeptopus/pull/3",headRefOid:head,mergeCommit:{oid:merge}};
const prefix = "PR systasys/skeptopus#3 ";
async function judge(s) {
  const claims=extractClaims(prefix+s).filter(c=>c.kind==="PR_MERGED");
  assert.equal(claims.length,1,s);
  const c=claims[0], calls=[];
  const r=await observe(c,{roots:[],config:{profile:"strict"},run:async(cmd,args)=>{
    assert.equal(cmd,"gh");assert.deepEqual(args.slice(0,5),["pr","view","3","--repo","systasys/skeptopus"]);
    calls.push(args);
    return {ok:true,stdout:JSON.stringify(snapshot)};
  }});
  return {c,r,calls};
}
for(const [name,s] of [
  ["short merge commit","merged with merge commit deadbe."],
  ["short head","merged with head abc123."],
  ["valid head plus invalid merge","merged at head "+head+", merge commit deadbe."],
  ["unknown merge commit","merged with merge commit unknown."],
  ["invalid labelled merge hash","merged at merge SHA z1234567."],
  ["overlong head","merged at head "+head+"a."],
  ["malformed suffix","merged at head "+head+"-invalid."],
  ["valid merge plus invalid head","merged with head unknown, merge "+merge+"."],
  ["valid head plus invalid repeated head","merged at head "+head+", head abc123."],
  ["short bare merge hash","merged with merge deadbe."],
  ["negated malformed merge","was not merged with merge commit deadbe."],
  ["empty head","merged at head."],
  ["empty merge","merged with merge commit."],
]) test("malformed version must abstain: "+name,async()=>{
  const {c,r,calls}=await judge(s);
  assert.equal(r.outcome,"COULD_NOT_LOOK",s);
  assert.equal(r.why,"PULL_REQUEST_VERSION_AMBIGUOUS",s);
  assert.equal(c.versionAmbiguous,true,s);
  assert.match(calls[0].at(-1),/headRefOid,mergeCommit/);
});
test("ordinary merge and valid recorded versions keep their verdicts",async()=>{
  for(const [s,outcome,why] of [
    ["was merged.","SEEN","PULL_REQUEST_MERGED"],
    ["merged at head "+head+".","SEEN","PULL_REQUEST_RECORDED_VERSION_MATCH"],
    ["merged with merge commit "+merge+".","SEEN","PULL_REQUEST_RECORDED_VERSION_MATCH"],
    ["merged at head "+head.slice(0,7)+", merge "+merge.slice(0,8)+".","SEEN","PULL_REQUEST_RECORDED_VERSION_MATCH"],
    ["merged at head "+merge+".","AGAINST","PULL_REQUEST_VERSION_MISMATCH"]
  ]){
    const {r}=await judge(s);assert.equal(r.outcome,outcome,s);assert.equal(r.why,why,s);
  }
});
