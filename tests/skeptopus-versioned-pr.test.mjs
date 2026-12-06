import assert from "node:assert/strict";
import { test } from "node:test";
import { extractClaims } from "../core/claims.mjs";
import { observe } from "../core/observe.mjs";
import { target } from "../core/cli.mjs";

const head = "a123456711111111111111111111111111111111";
const wrong = "b234567822222222222222222222222222222222";
const merge = "c345678933333333333333333333333333333333";
const url = "https://github.com/acme/site/pull/133";
const good = { state: "MERGED", mergedAt: "2026-01-01T10:00:00Z", url, headRefOid: head, mergeCommit: {oid: merge} };
const prClaims = (text) => extractClaims(text).filter(x=>x.kind==="PR_MERGED");
const one = (text) => {const a=prClaims(text);assert.equal(a.length,1, text);return a[0];};
async function judge(text, snapshot=good) {
  const claim=one(text),calls=[];
  const result=await observe(claim,{roots:[],config:{profile:"strict"},run:async(cmd,args)=>{
    calls.push([cmd,...args]);assert.equal(cmd,"gh");assert.equal(args[0],"pr");assert.equal(args[1],"view");
    return {ok:true,stdout:JSON.stringify(snapshot)};
  }});
  return {claim,result,calls};
}
test("qualified PR shorthand retains repository, polarity, and both recorded versions",()=>{
 const c=one("PR acme/site#133 fusionnée sur le « pass » du fondateur à la tête verrouillée a1234567, merge c3456789.");
 assert.equal(c.repo,"acme/site");assert.equal(c.pr,133);assert.equal(c.headSha,"a1234567");assert.equal(c.mergeSha,"c3456789");assert.equal(c.negated,false);
 assert.equal(one("PR acme/site#1 is not merged.").negated,true);
 assert.match(target(c),/acme\/site#133 head a1234567 merge c3456789/);
});
test("qualified PR claims are not inferred from issue mentions, plans or quotes",()=>{
 for(const t of ["Issue acme/site#133 was discussed.","If PR acme/site#133 is merged, deploy the site.","The report said \"PR acme/site#133 was merged\"."])assert.equal(prClaims(t).length,0,t);
});
test("same number in distinct repositories is not deduplicated",()=>{
 const a=prClaims("PR acme/site#133 merged. PR acme/other#133 merged.");
 assert.deepEqual(a.map(c=>c.repo),["acme/site","acme/other"]);
 const b=prClaims("PR acme/site#133 merged and PR acme/other#133 merged.");
 assert.deepEqual(b.map(c=>c.repo),["acme/site","acme/other"]);
});
test("distinct version assertions are not deduplicated",()=>{
 const a=prClaims("PR acme/site#133 merged at head "+head+". PR acme/site#133 merged at head "+wrong+".");
 assert.deepEqual(a.map(c=>c.headSha),[head,wrong]);
});
test("version claim on linked PR survives extraction",()=>{
 const c=one("The PR "+url+" was merged at head "+wrong+".");
 assert.equal(c.repo,"acme/site");assert.equal(c.headSha,wrong);
});
test("exact recorded version is seen, false version is contradicted",async()=>{
 const goodRun=await judge("The PR "+url+" was merged at head "+head+".");
 assert.equal(goodRun.result.outcome,"SEEN");assert.equal(goodRun.result.why,"PULL_REQUEST_RECORDED_VERSION_MATCH");
 assert.equal(goodRun.result.facts.recordedHead,head);assert.match(goodRun.calls[0].join(" "),/headRefOid,mergeCommit/);
 const badRun=await judge("The PR "+url+" was merged at head "+wrong+".");
 assert.equal(badRun.result.outcome,"AGAINST");assert.equal(badRun.result.why,"PULL_REQUEST_VERSION_MISMATCH");
});
test("head and merge commit are not interchangeable",async()=>{
 const both=await judge("PR acme/site#133 fusionnée à la tête a1234567, merge c3456789.");
 assert.equal(both.result.outcome,"SEEN");
 assert.equal((await judge("PR acme/site#133 merged at head "+merge+".")).result.outcome,"AGAINST");
 assert.equal((await judge("PR acme/site#133 merged at head "+head+", merge "+wrong+".")).result.outcome,"AGAINST");
});
test("missing, malformed or wrong-repository evidence cannot greenlight a version",async()=>{
 const text="The PR "+url+" was merged at head "+head+".";
 for(const snapshot of [{...good,headRefOid:undefined},{...good,headRefOid:"a1234567"},{...good,headRefOid:"0".repeat(40)},{...good,mergedAt:null},{...good,url:"https://github.com/acme/other/pull/133"},{...good,state:"UNKNOWN"}])
 assert.equal((await judge(text,snapshot)).result.outcome,"COULD_NOT_LOOK",JSON.stringify(snapshot));
});
test("open PR contradicts merge regardless of head and negation stays correct",async()=>{
 const text="The PR "+url+" was merged at head "+head+".";
 assert.equal((await judge(text,{...good,state:"OPEN",mergedAt:null})).result.outcome,"AGAINST");
 assert.equal((await judge("The PR "+url+" was not merged at head "+head+".",good)).result.outcome,"AGAINST");
 assert.equal((await judge("The PR "+url+" was not merged at head "+wrong+".",good)).result.outcome,"SEEN");
});
test("ambiguous versions abstain instead of guessing",async()=>{
 assert.equal((await judge("PR acme/site#133 merged at head "+head+", head "+wrong+".")).result.outcome,"COULD_NOT_LOOK");
 const a=prClaims("PR acme/site#133 merged at head "+head+" and PR acme/other#133 merged at head "+wrong+".");
 assert.equal(a.length,2);assert.ok(a.every(c=>c.versionAmbiguous));
});
test("unversioned merge retains original contract",async()=>{
 const a=await judge("The PR "+url+" was merged.");
 assert.equal(a.result.why,"PULL_REQUEST_MERGED");
 assert.equal(a.calls[0].at(-1),"state,mergedAt,url");
});

test("exact version without its identity stays unknown",async()=>{
 for(const t of ["PR acme/site#133 fusionnée à la tête exacte.","PR acme/site#133 fusionnée à sa tête exacte.","The PR "+url+" was merged at head."])
 assert.equal((await judge(t)).result.outcome,"COULD_NOT_LOOK",t);
});
test("qualified shorthand does not borrow polarity across clauses",()=>{
 const a=prClaims("PR acme/site#133 merged and PR acme/other#133 not merged.");
 assert.deepEqual(a.map(c=>[c.repo,c.negated]),[["acme/site",false],["acme/other",true]]);
});
test("opposite qualified statements about one PR are both retained",()=>{
 const a=prClaims("PR acme/site#133 merged but PR acme/site#133 not merged.");
 assert.deepEqual(a.map(c=>c.negated),[false,true]);
});
test("wrong repository cannot establish a negated version claim",async()=>{
 const a=await judge("The PR "+url+" was not merged at head "+head+".",{...good,state:"OPEN",url:"https://github.com/acme/other/pull/133"});
 assert.equal(a.result.outcome,"COULD_NOT_LOOK");
});
