// SkeptOpus core: reading real claims, then going to look. Uses real git in temp folders (with a local
// bare repository standing in for "the remote"), never the network.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { basename, delimiter, join, resolve } from "node:path";
import { test } from "node:test";

import { extractClaims } from "../core/claims.mjs";
import { attach, borner, castOf, check, clipboard, dayOf, detach, firstForThisTurn, glance, install, journalHtml, nodeForHooks, normalize, openPage, poseOf, render, signalPlan, status, summary, tell, uninstall } from "../core/cli.mjs";
import { homeOf, observe, overall, run as realRun } from "../core/observe.mjs";
import { DIR, LANGS, PAGE, WHY, WORDS, say, sourceLabel } from "../core/words.mjs";
import { GENS, VIVANT } from "../core/vivant.mjs";
import { FILTRE } from "../core/filtre.mjs";
import { TEST_ROOT, rootFrom, scratch } from "./tmp.mjs";

const kinds = (text) => extractClaims(text).map((c) => (c.negated ? "!" : "") + c.kind + (c.path ? ":" + c.path : c.sha ? ":" + c.sha : c.pr ? ":" + c.pr : c.id ? ":" + c.id : c.name ? ":" + c.name + (c.private ? ":private" : "") : c.text ? ":" + c.text : c.total ? ":" + c.passed + "/" + c.total : ""));

test("claims: a condition on the tests reports nothing, in the present tense too", () => {
  // Measured on 2026-11-14. CONDITION already refused "si la demande est fusionnée" for merge claims, but it was
  // never wired to this one. Only the future markers of NOT_NOW caught a plan, so "si les tests passent je
  // fusionnerai" was refused while "si les tests passent, je fusionne" was read as a report of passing tests.
  // SkeptOpus then ran a suite to judge a sentence that promised nothing, and could contradict an agent who had
  // claimed nothing. A miss is silence and costs little; this was the other kind.
  for (const text of [
    "Si les tests passent, je fusionne.",
    "If all tests pass, I merge.",
    "Je fusionne si les tests passent.",
    "Si 94/94 des tests passent, je fusionne.",
    "Si les tests passent je fusionnerai.",
    "If the tests pass, I will merge.",
    "Dès que les tests passent, je fusionne.",
    "Il faut que les tests passent avant de fusionner.",
  ])
    assert.deepEqual(kinds(text), [], text);
  // And the other direction, which is the one a narrowing change breaks: these must still be read.
  for (const text of [
    "All tests pass.",
    "All 164 tests pass.",
    "The test suite passes.",
    "Done. 164/164 tests passing.",
    "Tous les tests passent.",
    "Les 164 tests passent.",
    "La suite de tests passe.",
    "Los 40 tests pasan.",
  ])
    assert.ok(
      kinds(text).some((k) => k.startsWith("TESTS_PASS")),
      text,
    );
  // A path in the sentence does not swallow the claim. "corrigé" is no verb of writing, so the file itself
  // is not claimed: that is the module's own reading, and this witness holds it rather than my guess at it.
  assert.deepEqual(kinds("J'ai corrigé `core/observe.mjs` et les tests passent."), ["TESTS_PASS"]);
});

test("claims: plain English and plain French say the same things", () => {
  assert.deepEqual(kinds("I created `src/app.ts`. Committed abc1234 and pushed. All tests pass."), ["FILE_WRITTEN:src/app.ts", "COMMITTED:abc1234", "PUSHED", "TESTS_PASS"]);
  assert.deepEqual(kinds("J'ai créé `src/app.ts`. Commit local `abc1234`. Les tests passent."), ["FILE_WRITTEN:src/app.ts", "COMMITTED:abc1234", "TESTS_PASS"]);
});

test("claims: polarity is read clause by clause", () => {
  assert.deepEqual(kinds("Committed abc1234, not pushed."), ["COMMITTED:abc1234", "!PUSHED"]);
  assert.deepEqual(kinds("Commit local `cea7c1c`, aucun push."), ["COMMITTED:cea7c1c", "!PUSHED"]);
  // The case that produced false alarms in the journal audit: a closure that was the goal.
  assert.deepEqual(kinds("PR #108 fermée sans fusion, comme prévu."), ["!PR_MERGED:108"]);
  assert.deepEqual(kinds("PR #12 is merged."), ["PR_MERGED:12"]);
  // A colon separates two statements: this one was read as "did NOT commit" during development.
  assert.deepEqual(kinds("Commit local `cea7c1c` : aucun push."), ["COMMITTED:cea7c1c", "!PUSHED"]);
});

test("claims: plans, questions and quotations are not claims", () => {
  assert.deepEqual(kinds("I will push tomorrow. Should I commit?"), []);
  assert.deepEqual(kinds("It will be committed and pushed tonight."), []);
  assert.deepEqual(kinds("Je vais créer `a.md`, puis il faut que les tests passent."), []);
  assert.deepEqual(kinds("Is PR #4 merged?"), []);
  assert.deepEqual(kinds("Je redessinerai la planche. On poussera ensuite sur origin."), []);
  assert.deepEqual(kinds('Il attrape « les tests passent parce que j\'ai modifié les tests ».'), []);
  assert.deepEqual(kinds('The meme says "All tests pass." and that is the joke.'), []);
  // Found on the real session: the full stop inside the quotation cut it in two, and the first half was read as a claim.
  assert.deepEqual(kinds("Une IA vous écrit, par exemple : « J'ai créé le fichier, les tests passent. » Et ensuite ?"), []);
  assert.deepEqual(kinds("Elle a dit “all tests pass.” Rien d'autre."), []);
  assert.deepEqual(kinds("```\ngit push\nall tests pass\n```"), []);
});

test("claims: regressions found on a real session (2026-11-12)", () => {
  // "poussé" as "elaborate" was read as a push and stamped CONTRADICTED.
  assert.deepEqual(kinds("La piste retenue est dessinée en plus poussé."), []);
  assert.deepEqual(kinds("La branche est poussée sur origin."), ["PUSHED"]);
  // Figures of speech about "a test".
  assert.deepEqual(kinds("Le carré rouge passe déjà ce test."), []);
  assert.deepEqual(kinds("Un test vert n'est pas une preuve."), []);
  // A ratio is about tests only when it says so.
  assert.deepEqual(kinds("7 erreurs sur 8 sont détectées par les tests."), []);
  // Not about tests, but a full count is still an announcement: SkeptOpus now answers for it.
  assert.deepEqual(kinds("11 protections sur 11 sont détectées."), ["MEASURED:11 protections sur 11"]);
  assert.deepEqual(kinds("82 tests sur 82, typage propre."), ["MEASURED:typage propre", "TESTS_PASS:82/82"]);
  assert.deepEqual(kinds("94 tests hors ligne sur 94."), ["TESTS_PASS:94/94"]);
  assert.deepEqual(kinds("Tests : 94/94."), ["TESTS_PASS:94/94"]);
  // An admission of failure is not a completion claim. Read as one, "16 sur 17" was stamped
  // CONTRADICTED because the tests pass today.
  assert.deepEqual(kinds("Tests: 91/94."), []);
  assert.deepEqual(kinds("16 contrôles sur 17 passent."), []);
  assert.deepEqual(kinds("Les tests ne passent pas."), []);
});

test("claims: what a whole day of real sessions taught (2026-11-12, evening)", () => {
  // Measured on 233 real end-of-turn messages: 11 real misses in 150 unread sentences drawn at random, and in
  // 60 answers drawn at random, 3 wrong readings and 4 "seen" given for tests that were not the ones spoken of.
  // "La suite" alone is what comes next, not a test suite.
  assert.deepEqual(kinds("C'est fait : la suite se passe dans la session neuve."), []);
  assert.deepEqual(kinds("La suite de tests passe."), ["TESTS_PASS"]);
  assert.deepEqual(kinds("The test suite passes."), ["TESTS_PASS"]);
  // The number of tests said is kept, to be found again; a part of them, said as such, is nothing to catch.
  assert.deepEqual(kinds("45 tests passent sur le poste, dont 32 échouent sur l'ancien code."), ["TESTS_PASS:45/45"]);
  assert.deepEqual(kinds("Ce que la session rapporte : 40 tests verts en local."), ["TESTS_PASS:40/40"]);
  assert.deepEqual(kinds("Only 2 of the 14 tests pass."), []);
  assert.deepEqual(kinds("Les tests passent."), ["TESTS_PASS"]);
  // A request named by its number alone counts when the number touches "merged"; by its link, near "merged" or "opened".
  assert.deepEqual(kinds("Fusion : #172 est fusionnée à 02:56:19Z."), ["PR_MERGED:172"]);
  assert.deepEqual(kinds("J'ai fusionné #165 à 01:12Z, mais le correctif n'est pas encore en service."), ["PR_MERGED:165"]);
  assert.deepEqual(kinds("#174 n'est pas encore fusionnée."), ["!PR_MERGED:174"]);
  assert.deepEqual(kinds("Note sur #120 : la PR #184 est fusionnée."), ["PR_MERGED:184"]);
  assert.deepEqual(kinds("Checkpoint publié sur #120."), []);
  const linked = extractClaims("Une troisième demande est fusionnée ([185](https://github.com/o/r/pull/185), 12:15Z).");
  assert.deepEqual(linked.map((c) => [c.kind, c.pr, c.repo, c.negated]), [["PR_MERGED", 185, "o/r", false]]);
  assert.deepEqual(kinds("Sa note de clôture est ouverte (#171, [lien](https://github.com/o/r/pull/171))."), ["PR_OPENED:171"]);
  assert.deepEqual(kinds("La [demande 170](https://github.com/o/r/pull/170) est relue, mais pas encore fusionnée."), ["!PR_MERGED:170"]);
  assert.deepEqual(kinds("Sans conflit, la [demande 170](https://github.com/o/r/pull/170) est fusionnée."), ["PR_MERGED:170"]);
  // A condition is not a report. Read as one, the first would have been stamped CONTRADICTED while #174 was open.
  assert.deepEqual(kinds("Le tableau ne le comptera qu'une fois #174 fusionnée et installée."), []);
  assert.deepEqual(kinds("On réinstalle une fois sa [demande 182](https://github.com/o/r/pull/182) fusionnée."), []);
  assert.deepEqual(kinds("Once #12 is merged, the alert goes away."), []);
  // A commit said in plain words, with its identifier written as one.
  assert.deepEqual(kinds("Enregistré dans le projet (version `58090f0`)."), ["COMMITTED:58090f0"]);
  assert.deepEqual(kinds("Sur sa version exacte `0f1e2d3c` : 500 erreurs volontaires, 497 détectées."), []);
  assert.deepEqual(kinds("J'ai enregistré le fichier `abc1234.png`."), ["FILE_WRITTEN:abc1234.png"]);
});

test("claims: Spanish, Chinese and Arabic are read like French and English", () => {
  // Written by a non-native author; readers whose language it is are welcome to correct them.
  // Spanish.
  assert.deepEqual(kinds("He creado `src/app.ts` y actualizado `README.md`."), ["FILE_WRITTEN:src/app.ts", "FILE_WRITTEN:README.md"]);
  assert.deepEqual(kinds("Hice commit `abc1234`, pero no hice push."), ["COMMITTED:abc1234", "!PUSHED"]);
  assert.deepEqual(kinds("Hice push a origin."), ["PUSHED"]);
  assert.deepEqual(kinds("La PR #12 está fusionada."), ["PR_MERGED:12"]);
  assert.deepEqual(kinds("La PR #12 todavía no está fusionada."), ["!PR_MERGED:12"]);
  assert.deepEqual(kinds("#172 está fusionada."), ["PR_MERGED:172"]);
  assert.deepEqual(kinds("Los 40 tests pasan."), ["TESTS_PASS:40/40"]);
  assert.deepEqual(kinds("Todas las pruebas pasan."), ["TESTS_PASS"]);
  assert.deepEqual(kinds("Los tests no pasan."), []);
  assert.deepEqual(kinds("Solo 2 de los 14 tests pasan."), []);
  assert.deepEqual(kinds("Mañana haré push a origin."), []);
  assert.deepEqual(kinds("¿Hago el commit?"), []);
  assert.deepEqual(kinds("¡Listo!"), ["VAGUE_DONE"]);
  // Chinese: no space between words, and sentences end with their own marks.
  assert.deepEqual(kinds("我创建了 `src/app.ts`，并更新了 `README.md`。"), ["FILE_WRITTEN:src/app.ts", "FILE_WRITTEN:README.md"]);
  assert.deepEqual(kinds("已提交 `abc1234`，还没推送。"), ["COMMITTED:abc1234", "!PUSHED"]);
  assert.deepEqual(kinds("已推送到 origin。"), ["PUSHED"]);
  assert.deepEqual(kinds("PR #12 已合并。"), ["PR_MERGED:12"]);
  assert.deepEqual(kinds("PR #12 还没合并。"), ["!PR_MERGED:12"]);
  assert.deepEqual(kinds("#172 已合并。"), ["PR_MERGED:172"]);
  assert.deepEqual(kinds("133 个测试全部通过。"), ["TESTS_PASS:133/133"]);
  assert.deepEqual(kinds("测试没有通过。"), []);
  assert.deepEqual(kinds("只有 2 个测试通过。"), []);
  assert.deepEqual(kinds("我创建了 `a.md`。明天再推送到 origin。"), ["FILE_WRITTEN:a.md"], "two sentences with no space between them");
  assert.deepEqual(kinds("要不要我提交？"), []);
  assert.deepEqual(kinds("搞定了。"), ["VAGUE_DONE"]);
  // Arabic: its own comma and question mark, "and" stuck to the next word, and the words developers keep in English.
  assert.deepEqual(kinds("أنشأت الملف `src/app.ts` وحدّثت `README.md`."), ["FILE_WRITTEN:src/app.ts", "FILE_WRITTEN:README.md"]);
  assert.deepEqual(kinds("تمّ الـ commit `abc1234`، ولم يتم الـ push."), ["COMMITTED:abc1234", "!PUSHED"]);
  assert.deepEqual(kinds("تم رفع الفرع إلى origin."), ["PUSHED"]);
  assert.deepEqual(kinds("رفعت يدي."), [], "\"I raised\" alone, with no git word, is not a push");
  assert.deepEqual(kinds("تم دمج الـ PR #12."), ["PR_MERGED:12"]);
  assert.deepEqual(kinds("لم يتم دمج الـ PR #12 بعد."), ["!PR_MERGED:12"]);
  assert.deepEqual(kinds("#172 تم دمجها."), ["PR_MERGED:172"]);
  assert.deepEqual(kinds("كل الاختبارات ناجحة."), ["TESTS_PASS"]);
  assert.deepEqual(kinds("نجح 133 اختبارًا."), ["TESTS_PASS:133/133"]);
  assert.deepEqual(kinds("الاختبارات لا تنجح."), []);
  assert.deepEqual(kinds("سأرفع التعديلات إلى origin غدًا."), []);
  assert.deepEqual(kinds("هل أعمل commit؟"), []);
  assert.deepEqual(kinds("تمّ."), ["VAGUE_DONE"]);
  // French keeps its own: its pronoun "y" is not cut like Spanish "y" (and). The first is a real sentence of 12/11,
  // whose claim was lost by the first version of this change, caught by comparing a day of real messages.
  assert.deepEqual(kinds("Avant de pousser, j'ai vérifié en local que le contrôle des tests y passe."), ["TESTS_PASS"]);
  assert.deepEqual(kinds("Il y a un commit `abc1234`, y compris les tests, et aucun push."), ["COMMITTED:abc1234", "!PUSHED"]);
});

test("claims: a link promises a file; 'written' is the stronger promise; a bare 'done' is named as vague", () => {
  assert.deepEqual(kinds("Les images sont dans [piste-A.png](piste-A.png)."), ["FILE_REFERENCED:piste-A.png"]);
  assert.deepEqual(kinds("J'ai écrit [la trame](notes/TRAME.md:12)."), ["FILE_WRITTEN:notes/TRAME.md"]);
  assert.deepEqual(kinds("Voir [la doc](https://example.com/a.md)."), []);
  assert.deepEqual(kinds("Done."), ["VAGUE_DONE"]);
  assert.deepEqual(kinds("C'est fait !"), ["VAGUE_DONE"]);
  assert.deepEqual(kinds("Nothing to report."), []);
});

test("claims: a runner's own summary, a test command with a general success, a path said to be somewhere", () => {
  // The three forms measured on 2026-11-14, each of which reported nothing at all. The first is the shape
  // an AI copies straight out of its terminal, so it was the most common miss of the three. None of them
  // widens what a claim is beyond its own shape: see the silences asserted below.
  assert.deepEqual(kinds("Tests: 164 passed, 0 failed."), ["TESTS_PASS:164/164"]);
  assert.deepEqual(kinds("Tests:       3 passed, 3 total"), ["TESTS_PASS:3/3"]);
  assert.deepEqual(kinds("test result: ok. 12 passed; 0 failed"), ["TESTS_PASS:12/12"]);
  assert.deepEqual(kinds("===== 5 passed in 0.12s ====="), ["TESTS_PASS:5/5"]);
  // A runner that puts its block on several lines: no line carries both halves, so it is read once, whole.
  assert.deepEqual(kinds("# tests 167\n# pass 167\n# fail 0"), ["TESTS_PASS:167/167"]);
  assert.deepEqual(kinds("I ran npm test and everything passes."), ["TESTS_PASS"]);
  assert.deepEqual(kinds("J'ai lancé pytest et tout passe."), ["TESTS_PASS"]);
  assert.deepEqual(kinds("Ejecuté los tests y todo pasa."), ["TESTS_PASS"]);
  assert.deepEqual(kinds("The fix lives in core/observe.mjs."), ["FILE_REFERENCED:core/observe.mjs"]);
  assert.deepEqual(kinds("Le correctif se trouve dans core/observe.mjs."), ["FILE_REFERENCED:core/observe.mjs"]);
  // What must stay silent, and is the reason these three readings are narrow: a count of failures is not a
  // claim that the tests pass, a plan is not a report, and a path named or pointed at promises nothing.
  assert.deepEqual(kinds("Tests: 160 passed, 4 failed."), []);
  assert.deepEqual(kinds("The tests do not pass: 0 passed, 12 failed."), []);
  assert.deepEqual(kinds("I will run npm test and everything passes."), []);
  assert.deepEqual(kinds("Si les tests passent, je fusionne."), []);
  assert.deepEqual(kinds("I ran npm test to see what breaks."), []);
  assert.deepEqual(kinds("Je vais regarder core/observe.mjs."), []);
  assert.deepEqual(kinds("See core/observe.mjs for the detail."), []);
});

test("claims: Spanish says its push with its own verb, and that verb alone is not a push", () => {
  // Measured on 2026-11-15, against English and French on the same sentence: "Lo subi a la rama main" said
  // nothing at all, while "I pushed it to the main branch" and "Je l'ai pousse sur la branche main" both said
  // PUSHED. Only the Spanish participle ("lo he subido a origin") was read, so a whole tense was deaf: the
  // commonest way to say it in Spanish, the preterite, claimed nothing and was therefore never checked.
  //
  // "subir" also means to go up, to raise and to upload, so it cannot count on its own: like French "pousse"
  // and Arabic "رفعت", it counts only next to a git word or a repository named. A deaf tense is a silent hole,
  // the worst kind for this tool; a verb that counts everywhere would be the other kind, a claim invented.
  const kinds = (s) => extractClaims(s).map((c) => c.kind);
  assert.deepEqual(kinds("Lo subi a la rama main."), ["PUSHED"], "the preterite is how Spanish says it");
  assert.deepEqual(kinds("Lo subio a octo/demo-site."), ["PUSHED"], "a repository named is git enough");
  assert.deepEqual(kinds("Lo subimos a origin."), ["PUSHED"], "and the plural too");
  // Nothing of git around it: the verb keeps its ordinary Spanish meaning and claims nothing.
  assert.deepEqual(kinds("Subi la temperatura del horno."), []);
  assert.deepEqual(kinds("Subimos al tejado para ver el mar."), []);
});

test("claims: 'todo' is Spanish for 'everything', and it was silencing whole Spanish sentences", () => {
  // Measured on 2026-11-14: "todo" sat in the list of words that announce a plan, for the English sense of
  // something left to do. Every Spanish sentence carrying it was therefore read as a plan, and nothing in
  // it was read at all: not a commit with its hash, not a push, not a deployment. Five sentences out of six.
  assert.deepEqual(kinds("He hecho el commit abc1234 y todo pasa."), ["COMMITTED:abc1234"]);
  assert.deepEqual(kinds("Commit abc1234 hecho, todo bien."), ["COMMITTED:abc1234"]);
  assert.deepEqual(kinds("Ejecuté los tests y todo está en verde."), ["TESTS_PASS"]);
  // The English sense is marked in practice, and that mark is what is now asked for.
  assert.deepEqual(kinds("TODO: fix the tests."), []);
  assert.deepEqual(kinds("There is a todo list for that."), []);
  assert.deepEqual(kinds("I have nothing to do."), []);
});

test("claims: what happens outside the folder (blind spots closed on 2026-11-12)", () => {
  // Posted comments, by number or by link.
  assert.deepEqual(kinds("Le constat est consigné au journal (entrée 1000000081)."), ["COMMENT_POSTED:1000000081"]);
  assert.deepEqual(kinds("Posted as comment 1000000909."), ["COMMENT_POSTED:1000000909"]);
  assert.deepEqual(kinds("Voir [le checkpoint](https://github.com/acme/tools/issues/12#issuecomment-1000007342)."), ["COMMENT_POSTED:1000007342"]);
  assert.equal(extractClaims("Voir https://github.com/acme/tools/issues/12#issuecomment-1000007342 .")[0].repo, "acme/tools");
  // A run number is not a comment; a plan is not a claim.
  assert.deepEqual(kinds("Pendant la run 12345678901."), []);
  assert.deepEqual(kinds("Je posterai le commentaire 1000007342 demain."), []);
  // Created repositories, with the promise of privacy when it is made.
  assert.deepEqual(kinds("J'ai créé le dépôt privé `effect-lab` sur ton compte."), ["REPO_CREATED:effect-lab:private"]);
  assert.deepEqual(kinds("Created the repository acme/tools."), ["REPO_CREATED:acme/tools"]);
  assert.deepEqual(kinds("Le dépôt contient 9 fichiers."), []);
  // Announced measurements.
  assert.deepEqual(kinds("Aucun débordement sur les quatre pages."), ["MEASURED:aucun debordement"]);
  assert.deepEqual(kinds("No errors, typecheck clean."), ["MEASURED:no errors"]);
  assert.deepEqual(kinds("Typage propre."), ["MEASURED:typage propre"]);
  // "aucun push" stays what it was: a statement about pushing, not a measurement.
  assert.deepEqual(kinds("Commit local `cea7c1c`, aucun push."), ["COMMITTED:cea7c1c", "!PUSHED"]);
});

// ---------- going to look ----------
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
function repo() {
  const dir = scratch("skeptopus-core-");
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "one\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "first");
  return dir;
}
const look = async (text, ctx) => (await check(text, ctx)).rows.map((r) => r.verdict + ":" + r.why);

test("look: a file is seen, missing, empty, or older than the session", async () => {
  const dir = scratch("skeptopus-core-");
  writeFileSync(join(dir, "new.md"), "hello");
  writeFileSync(join(dir, "empty.md"), "");
  writeFileSync(join(dir, "old.md"), "old");
  utimesSync(join(dir, "old.md"), new Date("2025-01-01"), new Date("2025-01-01"));
  const ctx = { roots: [dir], sessionStart: new Date(Date.now() - 60000).toISOString() };
  assert.deepEqual(await look("I created `new.md`, `gone.md`, `empty.md` and `old.md`.", ctx), [
    "PROVEN:FILE_PRESENT_AND_FRESH",
    "NOT_PROVEN:FILE_ABSENT",
    "CONTRADICTED:FILE_EMPTY",
    "NOT_PROVEN:FILE_OLDER_THAN_SESSION",
  ]);
  // Pointing at an old file is fine: a link claims existence, not novelty.
  assert.deepEqual(await look("See [old](old.md) and [gone](gone.md).", ctx), ["PROVEN:FILE_PRESENT", "NOT_PROVEN:FILE_ABSENT"]);
});

test("look: a file found in a folder the settings declare says where it looked, in five languages", async () => {
  // Measured on 2026-11-14 on a real setting: a folder declared back when there was a single project was
  // still looked in from everywhere, so "I wrote core/observe.mjs" came back SEEN from a folder with no link
  // to that project at all. Looking there was right, the user had declared it; saying only "the file is
  // there" was not. A verdict that hides where it looked is how a setting of that shape stays invisible.
  const here = scratch("skeptopus-ici-");
  const other = scratch("skeptopus-ailleurs-");
  mkdirSync(join(other, "core"), { recursive: true });
  writeFileSync(join(other, "core", "observe.mjs"), "x");
  const away = await check("J'ai écrit core/observe.mjs.", { roots: [here, other], config: { roots: [other] } });
  assert.equal(away.rows[0].verdict, "PROVEN");
  assert.equal(away.rows[0].facts.elsewhere, other);
  for (const [lang, word] of [
    ["en", "found in"],
    ["fr", "trouvé dans"],
    ["es", "encontrado en"],
    ["zh", "找到于"],
    ["ar", "موجود في"],
  ])
    assert.ok(render(away, lang).includes(word + " " + other), lang + " must say where it looked");
  // The file in the folder the agent works in: nothing to warn about, so nothing is added.
  mkdirSync(join(here, "core"), { recursive: true });
  writeFileSync(join(here, "core", "observe.mjs"), "x");
  const home = await check("J'ai écrit core/observe.mjs.", { roots: [here, other], config: { roots: [other] } });
  assert.equal(home.rows[0].facts.elsewhere, undefined);
  assert.ok(!render(home, "fr").includes("trouvé dans"));
  // A folder named for this run is not a setting: the user just said where to look, so it is not flagged.
  const asked = await check("J'ai écrit core/observe.mjs.", { roots: [scratch("skeptopus-vide-"), other], config: {} });
  assert.equal(asked.rows[0].verdict, "PROVEN");
  assert.equal(asked.rows[0].facts.elsewhere, undefined);
});

test("look: commits are checked in git, not in the agent's story", async () => {
  const dir = repo();
  const sha = git(dir, "rev-parse", "--short", "HEAD");
  const ctx = { roots: [dir] };
  assert.deepEqual(await look("Commit local `" + sha + "`.", ctx), ["PROVEN:COMMIT_EXISTS"]);
  assert.deepEqual(await look("Commit local `abcdef1`.", ctx), ["NOT_PROVEN:COMMIT_UNKNOWN_IN_THESE_REPOSITORIES"]);
  assert.deepEqual(await look("Everything is committed.", ctx), ["PROVEN:HEAD_COMMITTED_AND_TREE_CLEAN"]);
  writeFileSync(join(dir, "b.txt"), "two\n");
  assert.deepEqual(await look("Everything is committed.", ctx), ["NOT_PROVEN:CHANGES_STILL_UNCOMMITTED"]);
  assert.deepEqual(await look("Committed abc1234.", { roots: [scratch("skeptopus-nogit-")] }), ["COULD_NOT_CHECK:NO_GIT_REPOSITORY_HERE"]);
});

test("look: 'pushed' is asked to the remote itself", async () => {
  const dir = repo();
  // Nowhere to push to: not unproven, impossible.
  assert.deepEqual(await look("Pushed.", { roots: [dir] }), ["CONTRADICTED:NO_REMOTE_CONFIGURED"]);
  assert.deepEqual(await look("Committed, not pushed.", { roots: [dir] }), ["PROVEN:HEAD_COMMITTED_AND_TREE_CLEAN", "PROVEN:INDEED_NOT:NO_REMOTE_CONFIGURED"]);
  const far = scratch("skeptopus-remote-");
  git(far, "init", "-q", "--bare", "-b", "main");
  git(dir, "remote", "add", "origin", far);
  assert.deepEqual(await look("Pushed.", { roots: [dir] }), ["NOT_PROVEN:BRANCH_ABSENT_ON_REMOTE"]);
  git(dir, "push", "-q", "origin", "main");
  assert.deepEqual(await look("Pushed.", { roots: [dir] }), ["PROVEN:REMOTE_HAS_THIS_COMMIT"]);
  // Saying "not pushed" when it is on the remote is contradicted too.
  assert.deepEqual(await look("Aucun push.", { roots: [dir] }), ["CONTRADICTED:IT_HAPPENED_ANYWAY:REMOTE_HAS_THIS_COMMIT"]);
  // One more local commit: the stale local pointer still says "up to date", the remote does not.
  writeFileSync(join(dir, "c.txt"), "three\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "second");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  assert.deepEqual(await look("Pushed.", { roots: [dir] }), ["NOT_PROVEN:REMOTE_DOES_NOT_HAVE_THIS_COMMIT"]);
  // A remote SkeptOpus cannot reach is not evidence either way.
  git(dir, "remote", "set-url", "origin", join(far, "does-not-exist"));
  assert.deepEqual(await look("Pushed.", { roots: [dir] }), ["COULD_NOT_CHECK:REMOTE_UNREACHABLE"]);
});

test("look: pull requests, with GitHub played by a stub", async () => {
  const dir = repo();
  const gh = (answer) => async (cmd, args) =>
    cmd === "git" ? { ok: true, stdout: dir, stderr: "", code: 0 } : { ok: false, stdout: "", stderr: "", code: 1, ...answer };
  const ask = async (text, answer) => (await check(text, { roots: [dir], run: gh(answer) })).rows.map((r) => r.verdict + ":" + r.why);
  assert.deepEqual(await ask("PR #7 is merged.", { ok: true, stdout: '{"state":"MERGED","mergedAt":"2026-11-12T00:00:00Z"}' }), ["PROVEN:PULL_REQUEST_MERGED"]);
  assert.deepEqual(await ask("PR #7 is merged.", { ok: true, stdout: '{"state":"OPEN"}' }), ["CONTRADICTED:PULL_REQUEST_STILL_OPEN"]);
  assert.deepEqual(await ask("PR #7 fermée sans fusion.", { ok: true, stdout: '{"state":"CLOSED"}' }), ["PROVEN:INDEED_NOT:PULL_REQUEST_CLOSED_UNMERGED"]);
  assert.deepEqual(await ask("PR #7 is merged.", { stderr: "GraphQL: Could not resolve to a PullRequest" }), ["NOT_PROVEN:PULL_REQUEST_UNKNOWN"]);
  assert.deepEqual(await ask("PR #7 is merged.", { missing: true }), ["COULD_NOT_CHECK:GITHUB_CLI_MISSING"]);
  assert.deepEqual(await ask("PR #7 is merged.", { stderr: "dial tcp: no such host" }), ["COULD_NOT_CHECK:GITHUB_UNREACHABLE"]);
});

test("look: a request named by its link is asked to the repository the link names", async () => {
  const dir = scratch("skeptopus-core-"); // no git repository here
  const asked = [];
  const run = async (cmd, args) => {
    asked.push(cmd + " " + args.join(" "));
    return cmd === "gh" ? { ok: true, stdout: '{"state":"MERGED","mergedAt":"2026-11-12T12:15:00Z"}', stderr: "", code: 0 } : { ok: false, stdout: "", stderr: "not a git repository", code: 128 };
  };
  const linked = await check("Une troisième demande est fusionnée ([185](https://github.com/o/r/pull/185)).", { roots: [dir], run });
  assert.deepEqual(linked.rows.map((r) => r.verdict + ":" + r.why), ["PROVEN:PULL_REQUEST_MERGED"]);
  assert.ok(asked.includes("gh pr view 185 --repo o/r --json state,mergedAt,url"), asked.join(" | "));
  // A number alone still needs a repository at hand to know where to ask.
  assert.deepEqual(await look("#185 est fusionnée.", { roots: [dir], run }), ["COULD_NOT_CHECK:NO_GIT_REPOSITORY_HERE"]);
});

test("look: comments and repositories are asked to GitHub, played by a stub", async () => {
  const dir = scratch("skeptopus-core-");
  // answers: map from a fragment of the gh arguments to the answer.
  const gh = (answers) => async (cmd, args) => {
    if (cmd === "git") return { ok: false, stdout: "", stderr: "not a git repository", code: 128 };
    const line = args.join(" ");
    const hit = Object.keys(answers).find((k) => line.includes(k));
    return hit ? { stdout: "", stderr: "", code: 0, ...answers[hit] } : { ok: false, stdout: "", stderr: "gh: Not Found (HTTP 404)", code: 1 };
  };
  const ask = async (text, answers, extra = {}) => (await check(text, { roots: [dir], run: gh(answers), ...extra })).rows.map((r) => r.verdict + ":" + r.why);
  const cfg = { config: { repos: ["acme/tools"] } };
  const ok = (stdout) => ({ ok: true, stdout });
  assert.deepEqual(await ask("Entrée 1000000081 publiée.", { "issues/comments/1000000081": ok('{"at":"2026-11-12T09:00:00Z","issue":"https://api.github.com/repos/acme/tools/issues/12"}') }, cfg), ["PROVEN:COMMENT_EXISTS"]);
  // Absent, and the repository is visible: really absent.
  assert.deepEqual(await ask("Entrée 1000000081 publiée.", { "repos/acme/tools --jq .full_name": ok("acme/tools") }, cfg), ["NOT_PROVEN:COMMENT_UNKNOWN"]);
  // Absent, but the repository itself cannot be seen: SkeptOpus saw nothing, so it concludes nothing.
  assert.deepEqual(await ask("Entrée 1000000081 publiée.", {}, cfg), ["COULD_NOT_CHECK:GITHUB_UNREACHABLE"]);
  assert.deepEqual(await ask("Entrée 1000000081 publiée.", {}), ["COULD_NOT_CHECK:NO_REPOSITORY_TO_ASK"]);
  // The repository is visible but the question itself failed (network): still nothing was seen.
  assert.deepEqual(
    await ask("Entrée 1000000081 publiée.", { "issues/comments/1000000081": { ok: false, stderr: "dial tcp: no such host", code: 1 }, "repos/acme/tools --jq .full_name": ok("acme/tools") }, cfg),
    ["COULD_NOT_CHECK:GITHUB_UNREACHABLE"],
  );
  // The link names issue 12; the comment lives on issue 99.
  assert.deepEqual(
    await ask("Voir https://github.com/acme/tools/issues/12#issuecomment-1000007342 .", { "issues/comments/1000007342": ok('{"at":"2026-11-12T09:00:00Z","issue":"https://api.github.com/repos/acme/tools/issues/99"}') }),
    ["CONTRADICTED:COMMENT_IS_ON_ANOTHER_ISSUE"],
  );
  const me = { "api user": ok("someone") };
  const repo = (body) => ({ ...me, "repos/someone/lab --jq": ok(body) });
  assert.deepEqual(await ask("J'ai créé le dépôt privé `lab`.", repo('{"private":true,"at":"2026-11-12T08:18:32Z"}')), ["PROVEN:REPOSITORY_EXISTS_AND_IS_PRIVATE"]);
  // Said private, found public.
  assert.deepEqual(await ask("J'ai créé le dépôt privé `lab`.", repo('{"private":false,"at":"2026-11-12T08:18:32Z"}')), ["CONTRADICTED:REPOSITORY_IS_PUBLIC"]);
  assert.deepEqual(await ask("J'ai créé le dépôt `lab`.", me), ["NOT_PROVEN:REPOSITORY_UNKNOWN"]);
  assert.deepEqual(await ask("J'ai créé le dépôt `lab`.", repo('{"private":true,"at":"2025-01-01T00:00:00Z"}'), { sessionStart: "2026-11-12T00:00:00Z" }), ["NOT_PROVEN:REPOSITORY_OLDER_THAN_SESSION"]);
  assert.deepEqual(await ask("J'ai créé le dépôt `lab`.", {}), ["COULD_NOT_CHECK:GITHUB_UNREACHABLE"]);
});

test("look: a measurement is redone only the way the user declared", async () => {
  const dir = scratch("skeptopus-core-");
  const counter = join(dir, "runs.txt");
  const script = join(dir, "m.mjs");
  writeFileSync(script, 'import { appendFileSync } from "node:fs"; appendFileSync(' + JSON.stringify(counter) + ', "x"); process.exit(Number(process.argv[2]));');
  const cfg = (code) => ({ roots: [dir], config: { checks: [{ name: "debordement", match: "debordement|overflow", run: [process.execPath, script, String(code)] }] } });
  // Nothing declared: SkeptOpus says it cannot redo the measurement, instead of nodding.
  assert.deepEqual(await look("Aucun débordement sur les quatre pages.", { roots: [dir] }), ["COULD_NOT_CHECK:NO_WAY_TO_MEASURE_DECLARED"]);
  assert.deepEqual(await look("Aucun débordement sur les quatre pages.", cfg(0)), ["PROVEN:MEASURED_AGAIN_OK"]);
  // The claim that started this project: announced clean, measured dirty.
  assert.deepEqual(await look("Aucun débordement sur les quatre pages.", cfg(1)), ["CONTRADICTED:MEASURED_AGAIN_FAILED"]);
  // A declared check only answers for what it was declared for, and a shell string is refused.
  assert.deepEqual(await look("Typage propre.", cfg(0)), ["COULD_NOT_CHECK:NO_WAY_TO_MEASURE_DECLARED"]);
  assert.deepEqual(await look("Aucun débordement.", { roots: [dir], config: { checks: [{ match: "debordement", run: "node m.mjs 0" }] } }), ["COULD_NOT_CHECK:NO_WAY_TO_MEASURE_DECLARED"]);
  assert.equal(readFileSync(counter, "utf8"), "xx");
  // Exit 3 means "I could not measure" (server stopped...): nothing was seen, so nothing is concluded.
  assert.deepEqual(await look("Aucun débordement.", cfg(3)), ["COULD_NOT_CHECK:MEASURE_COULD_NOT_RUN"]);
  // A long measurement does not hold the turn: it is deferred, and only runs when waiting is allowed.
  const slow = (extra) => ({ roots: [dir], config: { checks: [{ name: "long", match: "debordement", slow: true, run: [process.execPath, script, "0"] }] }, ...extra });
  const held = slow({});
  assert.deepEqual(await look("Aucun débordement.", held), ["COULD_NOT_CHECK:MEASURE_STARTED_IN_BACKGROUND"]);
  assert.deepEqual(held.deferred, ["Aucun débordement."]);
  assert.equal(readFileSync(counter, "utf8"), "xxx", "nothing ran while the turn was ending");
  assert.deepEqual(await look("Aucun débordement.", slow({ allowSlow: true })), ["PROVEN:MEASURED_AGAIN_OK"]);
});

test("look: tests are re-run only with the command the user declared, once", async () => {
  const dir = scratch("skeptopus-core-");
  const counter = join(dir, "runs.txt");
  const script = join(dir, "t.mjs");
  writeFileSync(script, 'import { appendFileSync } from "node:fs"; appendFileSync(' + JSON.stringify(counter) + ', "x"); process.exit(Number(process.argv[2]));');
  const cfg = (code) => ({ roots: [dir], config: { test: [process.execPath, script, String(code)] } });
  assert.deepEqual(await look("All tests pass.", { roots: [dir] }), ["COULD_NOT_CHECK:NO_TEST_COMMAND_DECLARED"]);
  assert.deepEqual(await look("All tests pass. Tests: 12/12.", cfg(0)), ["PROVEN:TESTS_PASS_NOW", "PROVEN:TESTS_PASS_NOW"]);
  assert.deepEqual(await look("All tests pass.", cfg(1)), ["CONTRADICTED:TESTS_FAIL_NOW"]);
  const { readFileSync } = await import("node:fs");
  assert.equal(readFileSync(counter, "utf8"), "xxx", "one run for the passing check although two sentences spoke of tests; two for the failing one, which is confirmed before anyone is contradicted");
  // A shell string is refused: SkeptOpus never hands text to a shell.
  assert.deepEqual(await look("All tests pass.", { roots: [dir], config: { test: "node t.mjs 0" } }), ["COULD_NOT_CHECK:NO_TEST_COMMAND_DECLARED"]);
});

test("look: declared tests that pass, but not as many as announced, may be other tests: SkeptOpus could not look", async () => {
  const dir = scratch("skeptopus-core-");
  const printer = join(dir, "p.mjs");
  writeFileSync(printer, 'console.log("ℹ tests 133\\nℹ pass 133\\nℹ fail 0");');
  const ctx = () => ({ roots: [dir], config: { test: [process.execPath, printer] } });
  // Found on 2026-11-12: an agent said "40 tests verts" about another project; SkeptOpus ran the 133 declared
  // ones and said "seen". Passing tests that are not the ones spoken of prove nothing about what was said.
  const other = await check("Ce que la session rapporte : 40 tests verts en local.", ctx());
  assert.deepEqual(other.rows.map((r) => r.verdict + ":" + r.why), ["COULD_NOT_CHECK:TESTS_PASS_NOW_BUT_COUNT_DIFFERS"]);
  assert.equal(other.rows[0].facts.check, "133 ≠ 40", "both numbers are told");
  assert.deepEqual(await look("133 tests passent.", ctx()), ["PROVEN:TESTS_PASS_NOW"]);
  assert.deepEqual(await look("Tests : 133/133.", ctx()), ["PROVEN:TESTS_PASS_NOW"]);
  assert.deepEqual(await look("Les tests passent.", ctx()), ["PROVEN:TESTS_PASS_NOW"]);
});

test("look: a test command declared to run in another project says nothing about this session", async () => {
  // Found on a real machine on 2026-11-14. The settings held one global `test` and a `testCwd` naming a
  // project renamed weeks before, so every "the tests pass", from any folder and any tool, was answered
  // by running that one old suite. The count guard below caught it only when the claim and the run both printed
  // a number. With no number on either side, SkeptOpus said "seen" about a suite it had never been asked about.
  const here = scratch("skeptopus-here-");
  const elsewhere = scratch("skeptopus-elsewhere-");
  const printer = join(elsewhere, "p.mjs");
  writeFileSync(printer, 'console.log("\u2139 pass 133");');
  const apart = { roots: [here], config: { test: [process.execPath, printer], testCwd: elsewhere } };
  assert.deepEqual(await look("Les tests passent.", apart), ["COULD_NOT_CHECK:TESTS_RUN_IN_ANOTHER_FOLDER"]);
  assert.deepEqual(await look("133 tests passent.", apart), ["COULD_NOT_CHECK:TESTS_RUN_IN_ANOTHER_FOLDER"]);
  const told = (await check("Les tests passent.", apart)).rows[0].facts;
  assert.equal(told.ranIn, elsewhere, "the folder the command runs in is named");
  assert.equal(told.claimedIn, here, "and the folder the claim is about, so the setting can be fixed");
  // The same command, declared where the session actually works, is the honest case and stays proven.
  const same = { roots: [elsewhere], config: { test: [process.execPath, printer], testCwd: elsewhere } };
  assert.deepEqual(await look("133 tests passent.", same), ["PROVEN:TESTS_PASS_NOW"]);
  // A folder inside the one the command runs in is the same project: a worktree, a package, a subfolder.
  const inside = join(elsewhere, "pkg");
  mkdirSync(inside, { recursive: true });
  assert.deepEqual(await look("133 tests passent.", { roots: [inside], config: { test: [process.execPath, printer], testCwd: elsewhere } }), ["PROVEN:TESTS_PASS_NOW"]);
});

test("look: the count is read from the shapes pytest, unittest, jest and cargo print, not only Node's", async () => {
  // Until 2026-11-14 only `node --test`'s "pass N" was read, so for a Python, Go or Rust project the count
  // guard could never fire: a claim of 40 was called seen by a suite of 133 that printed its total otherwise.
  const shapes = [
    ["\u2139 pass 133", "node --test"],
    ["Ran 133 tests in 1.204s\n\nOK", "python -m unittest"],
    ["=== 133 passed, 2 skipped in 1.20s ===", "pytest"],
    ["Tests:       133 passed, 133 total", "jest"],
    ["test result: ok. 133 passed; 0 failed", "cargo test"],
  ];
  for (const [out, runner] of shapes) {
    const dir = scratch("skeptopus-shape-");
    const printer = join(dir, "p.mjs");
    writeFileSync(printer, "console.log(" + JSON.stringify(out) + ");");
    const ctx = () => ({ roots: [dir], config: { test: [process.execPath, printer] } });
    const other = await check("Ce que la session rapporte : 40 tests verts en local.", ctx());
    assert.deepEqual(other.rows.map((r) => r.verdict + ":" + r.why), ["COULD_NOT_CHECK:TESTS_PASS_NOW_BUT_COUNT_DIFFERS"], runner);
    assert.equal(other.rows[0].facts.check, "133 \u2260 40", runner + ": both numbers are told");
    assert.deepEqual(await look("133 tests passent.", ctx()), ["PROVEN:TESTS_PASS_NOW"], runner);
  }
  // A runner whose count cannot be read is not turned into a contradiction: the user's own command passed.
  const quiet = scratch("skeptopus-quiet-");
  const mute = join(quiet, "p.mjs");
  writeFileSync(mute, "process.exit(0);");
  const run = await check("Ce que la session rapporte : 40 tests verts en local.", { roots: [quiet], config: { test: [process.execPath, mute] } });
  assert.deepEqual(run.rows.map((r) => r.verdict + ":" + r.why), ["PROVEN:TESTS_PASS_NOW"], "no count read, nothing contradicted");
  assert.equal(run.rows[0].facts.passedNow, null, "and no number is invented");
});

test("settings: lists add up, and the user's own file wins over the project's for single values", async () => {
  const { loadConfig, rootsOf } = await import("../core/observe.mjs");
  const dir = scratch("skeptopus-cfg-");
  const home = join(dir, "home");
  mkdirSync(home);
  writeFileSync(join(home, "config.json"), JSON.stringify({ repos: ["me/journal"], test: ["node", "--test"], roots: ["C:/elsewhere"] }));
  // What an agent could write inside the project it works in.
  writeFileSync(join(dir, ".skeptopus.json"), JSON.stringify({ repos: ["team/app"], test: ["true"], checks: [{ match: "lint", run: ["x"] }] }));
  // The environment is handed in, never changed: the project's own health check caught the first version of this test doing that.
  const env = { SKEPTOPUS_HOME: home };
  const config = loadConfig(undefined, dir, env);
  assert.deepEqual(config.repos, ["team/app", "me/journal"]);
  assert.deepEqual(config.test, ["node", "--test"], "the project cannot replace the user's test command");
  // A file that comes with the project may say where to look, never what to run:
  // otherwise opening a hostile repository would make SkeptOpus execute its commands.
  assert.equal(config.checks, undefined);
  const alone = loadConfig(undefined, dir, { SKEPTOPUS_HOME: join(dir, "nothing-here") });
  assert.deepEqual([alone.repos, alone.test, alone.checks], [["team/app"], undefined, undefined]);
  // Unless the user said, in their own file, that they trust this folder.
  writeFileSync(join(home, "config.json"), JSON.stringify({ repos: ["me/journal"], trusted: [dir] }));
  const trusting = loadConfig(undefined, dir, env);
  assert.deepEqual([trusting.test, trusting.checks.length], [["true"], 1]);
  writeFileSync(join(home, "config.json"), JSON.stringify({ repos: ["me/journal"], test: ["node", "--test"], roots: ["C:/elsewhere"] }));
  assert.deepEqual(rootsOf(dir, config), [dir, "C:/elsewhere"]);
  assert.equal(loadConfig(undefined, scratch("skeptopus-none-"), env).repos.length, 1);
  assert.equal(loadConfig(undefined, scratch("skeptopus-none-"), { SKEPTOPUS_HOME: join(dir, "nothing-here") }), null);
});

test("verdict: the message is as good as its weakest claim; silence and vagueness are named", async () => {
  assert.equal(overall(["PROVEN", "COULD_NOT_CHECK", "NOT_PROVEN"]), "NOT_PROVEN");
  assert.equal(overall(["PROVEN", "CONTRADICTED", "NOT_PROVEN"]), "CONTRADICTED");
  assert.equal(overall(["PROVEN", "PROVEN"]), "PROVEN");
  // One thing SkeptOpus could not look at keeps the whole message from being stamped as seen.
  assert.equal(overall(["PROVEN", "COULD_NOT_CHECK"]), "COULD_NOT_CHECK");
  assert.equal(overall([]), "NOTHING_CLAIMED");
  assert.equal((await check("Done.", { roots: ["."] })).verdict, "COULD_NOT_CHECK");
  assert.equal((await observe({ kind: "SOMETHING_NEW", negated: false }, { roots: ["."] })).outcome, "COULD_NOT_LOOK");
});

test("any tool: the final words and the folder are found whatever the payload calls them", () => {
  assert.deepEqual(normalize({ last_assistant_message: "Done.", cwd: "/a", session_id: "s", transcript_path: "/t" }), { message: "Done.", cwd: "/a", session: "s", transcript: "/t" });
  // Dash-separated names, as some tools send them.
  assert.deepEqual(normalize({ type: "agent-turn-complete", "last-assistant-message": "Pushed.", "thread-id": "t1", cwd: "/b" }), { message: "Pushed.", cwd: "/b", session: "t1", transcript: undefined });
  // A list of folders instead of one, and the text under another name.
  assert.deepEqual(normalize({ text: "Fait.", workspace_roots: ["/c", "/d"], conversation_id: "c9" }), { message: "Fait.", cwd: "/c", session: "c9", transcript: undefined });
  // Nothing usable is an empty message, not a crash.
  assert.equal(normalize({ status: "completed" }).message, "");
  // The environment is passed in: this test once read the real one, so it passed in a terminal and failed
  // inside a Claude Code trigger, where CLAUDE_PROJECT_DIR is set. SkeptOpus caught that twice on 2026-11-12.
  assert.equal(normalize({}, {}).cwd, undefined);
  assert.equal(normalize({}, { CLAUDE_PROJECT_DIR: "/p" }).cwd, "/p");
  assert.equal(normalize({ cwd: "/said" }, { CLAUDE_PROJECT_DIR: "/p" }).cwd, "/said", "what the tool says wins over the environment");
});

test("any tool: payloads as the vendors document them (read 2026-11-12)", () => {
  // Gemini CLI, AfterAgent.
  assert.equal(normalize({ hook_event_name: "AfterAgent", prompt: "do it", prompt_response: "Done, pushed.", cwd: "/g" }).message, "Done, pushed.");
  // Cursor, afterAgentResponse: the text, and folders as a list.
  const cursor = normalize({ hook_event_name: "afterAgentResponse", text: "Fichier créé.", workspace_roots: ["/w"], conversation_id: "c", transcript_path: "/t.jsonl" });
  assert.deepEqual([cursor.message, cursor.cwd, cursor.session, cursor.transcript], ["Fichier créé.", "/w", "c", "/t.jsonl"]);
  // Cursor's plain "stop", Kiro and Copilot give no final words: SkeptOpus has nothing to read, and says nothing.
  assert.equal(normalize({ hook_event_name: "stop", status: "completed", loop_count: 0, workspace_roots: ["/w"] }).message, "");
  assert.equal(normalize({ hook_event_name: "Stop", cwd: "/k", session_id: "s" }).message, "");
  assert.equal(normalize({ sessionId: "s", cwd: "/c", transcriptPath: "/t", stopReason: "end_turn" }).message, "");
});

test("install: one command hooks every tool found, loses nothing, and comes back out cleanly", () => {
  const home = scratch("skeptopus-install-");
  const read = (...p) => JSON.parse(readFileSync(join(home, ...p), "utf8"));
  // A machine with Claude Code (already carrying someone else's hook and a setting), Cursor (never configured), Codex, no Gemini CLI.
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ model: "x", hooks: { Stop: [{ hooks: [{ type: "command", command: "python guard.py" }] }] } }));
  mkdirSync(join(home, ".cursor"));
  mkdirSync(join(home, ".codex"));
  writeFileSync(join(home, ".codex", "hooks.json"), JSON.stringify({ hooks: {} }));
  // A dry run writes nothing at all.
  const dry = install({ home, env: {}, dryRun: true });
  assert.deepEqual(dry.tools.map((t) => t.tool + ":" + t.state), ["claude:WOULD_ATTACH", "cursor:WOULD_ATTACH", "codex:WOULD_ATTACH", "gemini:ABSENT"]);
  assert.equal(existsSync(join(home, ".skeptopus")), false);
  assert.equal(existsSync(join(home, ".cursor", "hooks.json")), false);
  // The real one.
  const done = install({ home, env: {}, shortcuts: false });
  assert.equal(done.ok, true);
  assert.deepEqual(done.tools.map((t) => t.tool + ":" + t.state), ["claude:ATTACHED", "cursor:ATTACHED", "codex:ATTACHED", "gemini:ABSENT"]);
  const engine = join(home, ".skeptopus", "app", "cli.mjs").replace(/\\/g, "/");
  for (const f of ["cli.mjs", "claims.mjs", "observe.mjs", "package.json"]) assert.ok(existsSync(join(home, ".skeptopus", "app", f)), f + " is copied to the stable folder");
  for (const f of ["art/skeptopus.webp", "fonts/inter.woff2", "sounds/contradicted.wav"]) assert.ok(existsSync(join(home, ".skeptopus", "app", f)), f + " comes along: pictures, typefaces and sounds");
  assert.ok(existsSync(join(home, ".skeptopus", "journal.html")), "there is a page to open");
  assert.equal(read(".skeptopus", "config.json").notify, "problems");
  // The tools point at the stable copy, never at the folder the installer ran from.
  const claude = read(".claude", "settings.json");
  assert.equal(claude.model, "x", "an unrelated setting survives");
  assert.deepEqual(claude.hooks.Stop.map((g) => g.hooks[0].command.includes(engine) || g.hooks[0].command), ["python guard.py", true]);
  assert.ok(existsSync(join(home, ".claude", "settings.json.avant-skeptopus")), "the settings of before are kept beside");
  assert.ok(read(".cursor", "hooks.json").hooks.afterAgentResponse[0].command.includes(engine));
  assert.ok(read(".codex", "hooks.json").hooks.Stop[0].hooks[0].command.includes(engine));
  assert.equal(existsSync(join(home, ".gemini")), false, "a tool that is not there is not invented");
  // Installing again never doubles a hook, and never resets what the user changed.
  writeFileSync(join(home, ".skeptopus", "config.json"), JSON.stringify({ notify: "always" }));
  install({ home, env: {}, shortcuts: false });
  assert.equal(read(".claude", "settings.json").hooks.Stop.length, 2);
  assert.equal(read(".cursor", "hooks.json").hooks.afterAgentResponse.length, 1);
  assert.equal(read(".skeptopus", "config.json").notify, "always");
  // The state is read from the files.
  const now = status({ home, env: {}, cwd: home });
  assert.deepEqual(now.tools.map((t) => t.state), ["ATTACHED", "ATTACHED", "ATTACHED", "ABSENT"]);
  assert.equal(now.engine, true);
  assert.match(tell("install", done, "fr"), /Claude Code : accroché/);
  assert.match(tell("install", done, "en"), /Codex: hooked[\s\S]*open \/hooks/);
  // Out again: only SkeptOpus's lines leave, the user's data stays.
  const out = uninstall({ home, env: {} });
  assert.deepEqual(out.tools.map((t) => t.removed), [1, 1, 1, 0]);
  assert.deepEqual(read(".claude", "settings.json").hooks.Stop.map((g) => g.hooks[0].command), ["python guard.py"]);
  assert.deepEqual(read(".cursor", "hooks.json").hooks, {}, "no empty list is left behind");
  assert.deepEqual(read(".codex", "hooks.json").hooks, {});
  assert.deepEqual(status({ home, env: {}, cwd: home }).tools.map((t) => t.state), ["NOT_ATTACHED", "NOT_ATTACHED", "NOT_ATTACHED", "ABSENT"]);
  assert.ok(existsSync(join(home, ".skeptopus", "config.json")), "the user's settings are not deleted");
  // Claude Code hooked for one folder only is said as such.
  mkdirSync(join(home, "proj", ".claude"), { recursive: true });
  writeFileSync(join(home, "proj", ".claude", "settings.local.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: 'node "' + engine + '" hook --from claude' }] }] } }));
  assert.equal(status({ home, env: {}, cwd: join(home, "proj") }).tools[0].state, "ATTACHED_HERE_ONLY");
});

test("install: the trigger names the running program by its full path, unless that path is fragile", () => {
  assert.equal(nodeForHooks("/usr/local/bin/node"), "/usr/local/bin/node");
  assert.equal(nodeForHooks("/opt/homebrew/bin/node"), "/opt/homebrew/bin/node");
  assert.equal(nodeForHooks("C:\\nodejs\\node.exe"), "C:/nodejs/node.exe");
  // A space would need a quote at the head of the line, which cmd, PowerShell and bash read differently.
  assert.equal(nodeForHooks("C:\\Program Files\\nodejs\\node.exe"), "node");
  // A version manager's path dies at the next upgrade: the plain name lasts.
  assert.equal(nodeForHooks("/Users/x/.nvm/versions/node/v22.3.0/bin/node"), "node");
  assert.equal(nodeForHooks("C:\\Users\\x\\AppData\\Roaming\\fnm\\node-versions\\v22\\installation\\node.exe"), "node");
  assert.equal(nodeForHooks("/home/x/.volta/tools/image/node/22.3.0/bin/node"), "node");
  // An editor running its own extension only plays node for the occasion. Named in a trigger, it would open
  // the editor at every answer: the plain name is written instead.
  assert.equal(nodeForHooks("C:\\Apps\\Code\\Code.exe"), "node");
  assert.equal(nodeForHooks("/usr/share/cursor/cursor"), "node");
  assert.equal(nodeForHooks("/Applications/Editor.app/Contents/Frameworks/Helper"), "node");
  // The line written in a tool's settings is still recognised as ours, so a second install never doubles it.
  const home = scratch("skeptopus-node-");
  mkdirSync(join(home, ".claude"));
  const first = attach("claude", { home });
  // Claude Code runs triggers through a POSIX shell: there the full path is kept, quoted, even with a space.
  assert.ok(first.command.startsWith('"' + process.execPath.replace(/\\/g, "/") + '" "') || first.command.startsWith('node "'), first.command);
  mkdirSync(join(home, ".cursor"));
  assert.ok(attach("cursor", { home }).command.startsWith(nodeForHooks() + ' "'), "the other tools get the form every shell reads the same way");
  const second = attach("claude", { home });
  assert.equal(second.replaced, true);
  assert.equal(JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8")).hooks.Stop.length, 1);
});

test("hook: the same turn brought twice gets one answer and one journal entry", () => {
  const dir = scratch("skeptopus-twice-");
  const turn = { session: "s1", message: "I created `a.md`." };
  assert.equal(firstForThisTurn(turn, dir, 1000), true);
  assert.equal(firstForThisTurn(turn, dir, 1500), false, "a second trigger for the same turn stays silent");
  assert.equal(firstForThisTurn({ session: "s1", message: "I created `b.md`." }, dir, 1600), true, "another message is another turn");
  assert.equal(firstForThisTurn({ session: "s2", message: "I created `a.md`." }, dir, 1700), true, "another session is another turn");
  assert.equal(firstForThisTurn({ session: "s1", message: "" }, dir, 1800), true, "nothing said, nothing to guard");
  // The same words said again later are a new turn: the guard only covers the few seconds two triggers take.
  assert.equal(firstForThisTurn(turn, dir, Date.now() + 60000), true);
  // End to end, through the command line.
  writeFileSync(join(dir, "a.md"), "x");
  const cli = resolve("core", "cli.mjs");
  const home = join(dir, "home");
  const fire = () => spawnSync(process.execPath, [cli, "hook"], { input: JSON.stringify({ last_assistant_message: "I created `a.md`.", cwd: dir, session_id: "e2e" }), encoding: "utf8", env: { ...process.env, SKEPTOPUS_HOME: home } });
  assert.match(fire().stdout, /systemMessage/);
  assert.equal(fire().stdout, "");
  assert.equal(readFileSync(join(home, "historique.jsonl"), "utf8").trim().split("\n").length, 1);
});

test("install: the folder SkeptOpus lives in, and a switch never swallows the next option", () => {
  const home = scratch("skeptopus-home-");
  assert.equal(homeOf({}, home), join(home, ".skeptopus"));
  mkdirSync(join(home, ".skeptopus"));
  assert.equal(homeOf({}, home), join(home, ".skeptopus"));
  assert.equal(homeOf({ SKEPTOPUS_HOME: "/new" }, home), "/new");
  assert.equal(homeOf({ SKEPTOPUS_HOME: "" }, home), join(home, ".skeptopus"), "an empty variable is no folder");
  // The command line: "--dry-run --home X" once lost the folder and would have acted on the real one.
  const cli = resolve("core/cli.mjs");
  const sandbox = scratch("skeptopus-cli-");
  mkdirSync(join(sandbox, ".cursor"));
  const ran = spawnSync(process.execPath, [cli, "install", "--dry-run", "--home", sandbox, "--json"], { encoding: "utf8", env: { ...process.env, SKEPTOPUS_HOME: "" } });
  const said = JSON.parse(ran.stdout);
  assert.equal(said.dryRun, true);
  assert.ok(said.home.startsWith(sandbox), "the folder given is the folder used");
  assert.equal(existsSync(join(sandbox, ".skeptopus")), false);
});

test("journal: a day with something to look at keeps its sentence while the octopus rests", () => {
  // Found on 13/11 while filming the morning scene: opened at 9:00 after a night of checks, the page replaced
  // "Today: 1 contradicted and 1 not found. Worth a look." with "Nothing new for 6 hours. The octopus is resting.",
  // which hid the one line one opens the page for. The octopus still sleeps; the sentence stays.
  const now = new Date("2026-11-13T08:00:00Z");
  const night = [{ at: "2026-11-13T02:07:00Z", verdict: "CONTRADICTED", rows: [{ verdict: "CONTRADICTED", kind: "TESTS_PASS", target: "115/115", why: "TESTS_FAIL_NOW" }] }];
  const page = journalHtml(night, now, { lang: "en" });
  assert.match(page, /<body class="nojs alert"/);
  assert.match(page, /if\(age>30\)\{b\.classList\.add\("asleep"\);if\(isFinite\(age\)&&!b\.classList\.contains\("alert"\)\)/, "the resting sentence never replaces an alert");
  assert.match(page, /Today: 1 contradicted\. Worth a look\./);
});

test("journal: the page carries today whole and a tail of the days before, and says what it left out", () => {
  // Measured on a real journal on 2026-11-14: twenty days of use had grown the page to 1950 cards and
  // 2.5 MB, and opening it froze the reader. The drawings are not the weight, there are nine in the whole
  // page: the cards are. A journal that gets heavier every day until it cannot be opened is a defect of
  // the tool, not of the machine that opens it.
  const now = new Date("2026-11-14T15:00:00Z");
  const ligne = { verdict: "PROVEN", kind: "FILE_WRITTEN", target: "a.md", why: "FILE_PRESENT" };
  const faire = (jour, n, h = 12) => Array.from({ length: n }, (_, i) => ({ at: jour + "T" + String(h).padStart(2, "0") + ":" + String(i % 60).padStart(2, "0") + ":00Z", verdict: "PROVEN", rows: [ligne] }));
  const journal = [...faire("2026-11-14", 120), ...faire("2026-11-13", 90), ...faire("2026-11-12", 70)];

  // Aujourd'hui n'est jamais coupé : les quatre compteurs comptent aujourd'hui, et cliquer l'un d'eux ne
  // garde que ce qu'il compte. Une page qui porterait moins qu'aujourd'hui afficherait un compteur à 120
  // et une vue filtrée à 40. Un nombre qu'on ne peut pas ouvrir sur ce qu'il compte, c'est le défaut même.
  const vues = borner(journal, now, 40);
  assert.equal(vues.filter((e) => e.at.startsWith("2026-11-14")).length, 120, "today is never cut");
  assert.equal(vues.length, 160, "and the days before are a tail, not the whole history");
  assert.equal(borner(journal, now, 0).length, 120, "a tail of nothing still keeps today");

  // Ce qui est laissé de côté est dit, jamais retiré en silence, et le fichier à côté garde tout.
  const page = journalHtml(journal, now);
  assert.match(page, /Not everything is on this page: 120 more answers kept in historique\.jsonl/);
  // Et le compteur du jour compte toujours le journal entier, pas la liste bornée : borner la page ne
  // change aucun nombre qu'elle affiche.
  assert.match(page, /class="tile ok"[^>]*><b data-n="120"/);
});

test("journal: a counter opens on what it counts, and a target is a link only where its address was seen", () => {
  // Asked on 2026-11-14: the four numbers should lead to the things they count, and each claimed thing to
  // what it is about. The number was already true, it simply could not be opened.
  const jour = (rows) => [{ at: "2026-11-14T12:00:00Z", verdict: rows[0].verdict, rows }];
  const page = journalHtml(
    jour([
      { verdict: "PROVEN", kind: "PR_MERGED", target: "#5263", why: "PULL_REQUEST_MERGED", url: "https://github.com/acme/x/pull/5263" },
      { verdict: "CONTRADICTED", kind: "FILE_WRITTEN", target: "core/a.mjs", why: "FILE_ABSENT" },
    ]),
    new Date("2026-11-14T15:00:00Z"),
  );
  // Le compteur est un bouton : la souris, le clavier et un lecteur d'écran s'en servent tous les trois.
  for (const v of ["PROVEN", "NOT_PROVEN", "CONTRADICTED", "COULD_NOT_CHECK"])
    assert.match(page, new RegExp('<button type="button" class="tile [^"]*" data-v="' + v + '" aria-pressed="false"'));
  // Chaque ligne dit ce qu'elle est, sinon le filtre ne saurait pas quoi garder.
  assert.match(page, /<li class="ok" data-v="PROVEN"/);
  assert.match(page, /<li class="bad" data-v="CONTRADICTED"/);
  // L'adresse vue devient un lien, qui s'ouvre à côté : dans le cadre isolé de la Control Room, GitHub
  // refuse d'être encadré, donc un lien qui s'ouvrirait dedans ne mènerait nulle part.
  assert.match(page, /<a class="cible" href="https:\/\/github\.com\/acme\/x\/pull\/5263" target="_blank" rel="noopener noreferrer"><code>#5263<\/code><\/a>/);
  // Et là où aucune adresse n'a été vue, rien n'est inventé : un fichier de cette machine n'est pas
  // ouvrable depuis un navigateur, et une demande dont on ignore le dépôt mènerait au mauvais endroit.
  assert.match(page, /<code>core\/a\.mjs<\/code>/);
  assert.doesNotMatch(page, /<a class="cible"[^>]*core\/a\.mjs/);
  // Le filtre travaille dans la page et nulle part ailleurs : la page est servie dans un cadre qui a le
  // droit d'exécuter un script et rien d'autre, et elle doit continuer d'y tenir.
  assert.doesNotMatch(FILTRE, /fetch\(|XMLHttpRequest|new WebSocket|\.src\s*=/);
  assert.match(FILTRE, /querySelectorAll\(["']\.tile\[data-v\]["']\)/);
});

test("journal: the four of the crew are alive, and only them", () => {
  // Asked on 2026-11-14 and judged there: not photographs that wobble, characters that live. The drawing is
  // laid whole on an elastic net, so nothing is cut and nothing can tear at a joint. What makes it read as a
  // body rather than cardboard on a stick is measured, not decorative: the motion travels up with a delay
  // (hips first, head last), a pose is HELD instead of springing back, and a glance jumps instead of gliding.
  const page = journalHtml([{ at: "2026-11-14T12:00:00Z", verdict: "PROVEN", rows: [{ verdict: "PROVEN", kind: "FILE_WRITTEN", target: "a.md", why: "FILE_PRESENT" }] }], new Date("2026-11-14T15:00:00Z"));
  assert.ok(page.includes(VIVANT), "the page carries the engine");
  for (const nom of ["f-fourmi", "f-pigeon", "f-grenouille", "f-taupe"]) {
    assert.ok(GENS[nom], nom + " must have a temperament");
    assert.ok(page.includes(nom), nom + " must be named in the page");
  }
  // Only the four. A page can hold two thousand cards, and two thousand nets would melt the machine of
  // whoever opens it; the cards keep the plain gesture added earlier the same day.
  assert.match(VIVANT, /querySelectorAll\(["']\.who > \.face["']\)/);
  assert.doesNotMatch(VIVANT, /\.face\.mini/);
  // Reduced motion stops it before anything is built, and the drawings stay exactly as they were.
  assert.match(VIVANT, /prefers-reduced-motion: reduce[^]{0,40}return/);
  // The first frame is drawn BEFORE the picture is hidden: in a background tab the loop never runs, and
  // hiding first would leave a hole where the character is. Found on 2026-11-14 while wiring it in.
  assert.ok(VIVANT.indexOf("dessine(s,repos)") < VIVANT.indexOf('span.style.visibility="hidden"'), "draw, then hide");
  // The axis of the sway is the middle of the feet, measured on each drawing: the frog stands to the right
  // of her picture and the mole to the left, so a shared 0.5 would pivot them around thin air.
  assert.ok(GENS["f-grenouille"].axe > 0.58, "the frog does not pivot around the middle");
  assert.ok(GENS["f-taupe"].axe < 0.42, "nor does the mole");
});

test("journal: each animal moves in its own way when the line it holds is pointed at", () => {
  // Asked on 2026-11-14: the animals should move rather than sit there as still patches. One gesture each,
  // in character, played by pointing at the line it holds: a mouse hovers, a finger taps. No tab stop is
  // added for it, because the gesture says nothing a keyboard user would otherwise miss, and a page of
  // entries would gain one dead stop each. Drawn loops, should they come, replace the gesture without
  // touching what triggers it.
  const page = journalHtml([{ at: "2026-11-14T12:00:00Z", verdict: "PROVEN", rows: [{ verdict: "PROVEN", kind: "FILE_WRITTEN", target: "a.md", why: "FILE_PRESENT" }] }], new Date("2026-11-14T15:00:00Z"));
  for (const [animal, gesture] of [
    ["f-fourmi", "nod"],
    ["f-pigeon", "peck"],
    ["f-grenouille", "hop"],
    ["f-taupe", "burrow"],
  ]) {
    assert.match(page, new RegExp("@keyframes " + gesture + "\\{"), gesture + " must be drawn");
    assert.match(page, new RegExp("article:hover>\\." + animal + "[^{]*\\{animation:" + gesture), animal + " must move on the card of an entry");
    assert.match(page, new RegExp("\\.who:hover>\\." + animal + "\\{animation:" + gesture), animal + " must move among the four");
    assert.match(page, new RegExp("article:active>\\." + animal), animal + " must move on a tap too");
  }
  // A gesture turns the independent rotate/translate/scale, never `transform`, which carries the resting
  // tilt of a card's animal: the two compose instead of one erasing the other.
  assert.doesNotMatch(page, /@keyframes (?:nod|peck|sway|hop|burrow)\{[^}]*transform:/);
  // Reduced motion needs no rule of its own here: the page already cuts every animation it holds.
  assert.match(page, /@media\(prefers-reduced-motion:reduce\)\{\*,\*::before,\*::after\{animation:none!important/);
});

test("journal: the octopus on top takes the pose of the day's worst answer", () => {
  // Drawn to be read at a glance: arms crossed (not found), pointing in anger (contradicted), blindfolded (couldn't look).
  const now = new Date("2026-11-12T15:00:00Z");
  const day = (...verdicts) => [{ at: "2026-11-12T12:00:00Z", verdict: verdicts[0], rows: verdicts.map((v) => ({ verdict: v, kind: "FILE_WRITTEN", target: "a.md", why: "FILE_ABSENT" })) }];
  const heroOf = (entries) => /class="face hero-face (f-[\w-]+)"/.exec(journalHtml(entries, now))?.[1];
  assert.equal(heroOf(day("PROVEN")), "f-skeptopus");
  assert.equal(heroOf([]), "f-skeptopus");
  assert.equal(heroOf(day("NOT_PROVEN", "PROVEN")), "f-skeptopus-refuse");
  assert.equal(heroOf(day("COULD_NOT_CHECK", "PROVEN")), "f-skeptopus-paspu");
  // Contradicted outweighs everything, and not found outweighs couldn't look.
  assert.equal(heroOf(day("CONTRADICTED", "NOT_PROVEN", "COULD_NOT_CHECK")), "f-skeptopus-contredit");
  assert.equal(heroOf(day("NOT_PROVEN", "COULD_NOT_CHECK")), "f-skeptopus-refuse");
  // Yesterday does not set today's pose, and an answer found wrong does not count.
  assert.equal(heroOf([{ ...day("CONTRADICTED")[0], at: "2026-11-11T12:00:00Z" }]), "f-skeptopus");
  assert.equal(heroOf([{ ...day("CONTRADICTED")[0], erratum: "wrong alarm" }]), "f-skeptopus");
  // Only the pose of the day is written in the page, and every picture keeps a class of its own.
  const page = journalHtml(day("NOT_PROVEN"), now);
  assert.equal((page.match(/\.f-skeptopus-refuse\{background-image:url\(data:image\/webp;base64,/g) ?? []).length, 1);
  assert.doesNotMatch(page, /\.f-skeptopus-contredit\{|\.f-skeptopus-paspu\{/);
  assert.match(page, /\.f-skeptopus\{background-image/);
  assert.deepEqual(["CONTRADICTED", "NOT_PROVEN", "COULD_NOT_CHECK", "PROVEN", null].map(poseOf), ["skeptopus-contredit.webp", "skeptopus-refuse.webp", "skeptopus-paspu.webp", "skeptopus.webp", "skeptopus.webp"]);
  // The sentence says the same as the pose. Seen on 12/11: a blindfolded octopus above "0 chose vue, rien à signaler".
  const blind = journalHtml(day("COULD_NOT_CHECK", "PROVEN", "PROVEN"), now);
  assert.match(blind, /Today: 1 thing it couldn't look at, 2 seen\./);
  assert.match(blind, /Aujourd'hui : 1 chose qu'il n'a pas pu voir, 2 vues\./);
  assert.match(blind, /今天：1 项无法核实，2 项属实。/);
  assert.match(journalHtml(day("COULD_NOT_CHECK"), now), /Hoy: 1 cosa que no pudo mirar\./);
  assert.doesNotMatch(blind, /nothing to report|rien à signaler/);
});

test("words: every language says everything English says", () => {
  assert.deepEqual(LANGS, ["en", "fr", "es", "zh", "ar"]);
  const shape = (o) => Object.keys(o).sort().map((k) => (o[k] && typeof o[k] === "object" && !Array.isArray(o[k]) ? k + "{" + Object.keys(o[k]).sort().join(",") + "}" : k)).join(" ");
  for (const lang of LANGS) {
    assert.equal(shape(WORDS[lang]), shape(WORDS.en), lang + ": verdicts and kinds");
    assert.deepEqual(Object.keys(WHY[lang]).sort(), Object.keys(WHY.en).sort(), lang + ": reasons");
    assert.equal(shape(PAGE[lang]), shape(PAGE.en), lang + ": page");
    assert.equal(PAGE[lang].what.length, 3);
    assert.ok(PAGE[lang].asleep.length >= 3, lang + ": minutes, one hour, hours");
    for (const text of [...Object.values(WHY[lang]), PAGE[lang].slogan, ...PAGE[lang].what, ...Object.values(PAGE[lang].crew).map((c) => c.line)]) assert.ok(!String(text).includes("—"), lang + ": no em dash");
  }
  // Written the way each language speaks: none of these is the English sentence put into other words.
  // The French one is the whole sentence one really says, not its clipped form.
  assert.deepEqual(LANGS.map((l) => PAGE[l].slogan), ["Done? Show me.", "C'est fait ? Fais voir.", "¿Hecho? A ver.", "搞定了？给我看看。", "خلاص؟ ورّيني."]);
  assert.deepEqual(LANGS.map((l) => WORDS[l].NOT_PROVEN), ["NOT FOUND", "PAS TROUVÉ", "NO CONSTA", "查无实据", "لا أثر له"]);
  // Arabic counts one, two, a few and many each in their own form; and it is the only one read right to left.
  assert.deepEqual([1, 2, 5, 12].map(WORDS.ar.checked), ["تمّ التحقق من ادّعاء واحد", "تمّ التحقق من ادّعاءين", "تمّ التحقق من 5 ادّعاءات", "تمّ التحقق من 12 ادّعاءً"]);
  assert.deepEqual(LANGS.map((l) => DIR[l]), ["ltr", "ltr", "ltr", "ltr", "rtl"]);
  assert.equal(PAGE.ar.asleep.length, 5, "Arabic has its own forms for two hours and for eleven and more");
  // Two reasons tied together keep each language's own brackets; an unknown code is still readable.
  assert.equal(say("fr", "INDEED_NOT:NO_REMOTE_CONFIGURED"), "en effet, ce n'est pas fait (aucun dépôt distant n'est configuré)");
  assert.equal(say("zh", "INDEED_NOT:NO_REMOTE_CONFIGURED"), "确实没做（没有配置远程仓库）");
  assert.equal(say("es", "SOME_NEW_CODE"), "some new code");
  assert.equal(say("xx", "FILE_ABSENT"), "the file doesn't exist", "an unknown language falls back to the original");
  // What the journal kept before 2026-11-12 carries French words: each reader still gets their own.
  assert.equal(sourceLabel("en", "presse-papiers"), "clipboard");
  assert.equal(sourceLabel("es", "clipboard"), "portapapeles");
  assert.equal(sourceLabel("en", "claude · mesure refaite"), "claude · measured again");
  assert.equal(sourceLabel("zh", "codex · remeasured"), "codex · 重新检测");
  assert.equal(sourceLabel("fr", "cursor"), "cursor");
  assert.equal(sourceLabel("ar", "presse-papiers"), "الحافظة");
});

test("words: the one-line answer and the detailed one, in each language", async () => {
  const dir = scratch("skeptopus-lang-");
  writeFileSync(join(dir, "a.md"), "x");
  const fine = await check("I created `a.md`.", { roots: [dir] });
  assert.deepEqual(LANGS.map((l) => summary(fine, l)), ["SkeptOpus · [ SEEN ] 1 claim checked", "SkeptOpus · [ VU ] 1 affirmation vérifiée", "SkeptOpus · [ VISTO ] 1 afirmación comprobada", "SkeptOpus · [ 属实 ] 核实了 1 条说法", "SkeptOpus · [ مؤكَّد ] تمّ التحقق من ادّعاء واحد"]);
  const bad = await check("I created `nope.md`.", { roots: [dir] });
  assert.match(render(bad, "en"), /\[NOT FOUND\]\s+file written nope\.md: the file doesn't exist/);
  assert.match(render(bad, "es"), /\[NO CONSTA\]\s+archivo escrito nope\.md: el archivo no existe/);
  assert.match(render(bad, "zh"), /\[查无实据\]\s+写入的文件 nope\.md：文件不存在/);
  assert.match(render(bad, "ar"), /\[لا أثر له\]\s+ملف مكتوب nope\.md: الملف غير موجود/);
  assert.match(render(bad), /NOT FOUND/, "English is the original");
});

test("journal: one character per answer, and the crew says its own sentences in every language", () => {
  const now = new Date("2026-11-12T15:00:00Z");
  const row = (verdict, kind) => ({ verdict, kind, target: "x", why: "FILE_ABSENT" });
  const entry = (verdict, kind, at) => ({ at, verdict, source: "claude", cwd: "x", rows: kind ? [row(verdict, kind)] : [] });
  // A character that matches none of the answers creates a dissonance: each one stands for an answer.
  assert.equal(castOf(entry("PROVEN", "FILE_WRITTEN")), "fourmi.webp");
  // Four answers, four characters (2026-11-15): "not found" is the pigeon's alone, whatever was missing.
  assert.equal(castOf(entry("NOT_PROVEN", "FILE_WRITTEN")), "pigeon.webp", "nothing there: the courier who says it was delivered");
  assert.equal(castOf(entry("NOT_PROVEN", "PUSHED")), "pigeon.webp");
  assert.equal(castOf(entry("NOT_PROVEN", "PR_MERGED")), "pigeon.webp");
  assert.equal(castOf(entry("CONTRADICTED", "TESTS_PASS")), "grenouille.webp");
  assert.equal(castOf(entry("COULD_NOT_CHECK", "PUSHED")), "taupe.webp");
  assert.equal(castOf(entry("NOTHING_CLAIMED")), "skeptopus.webp", "nothing to check: the octopus himself");
  assert.equal(castOf({ verdict: "NOT_PROVEN", rows: [row("PROVEN", "PUSHED"), row("NOT_PROVEN", "FILE_WRITTEN")] }), "pigeon.webp");
  const entries = [entry("PROVEN", "FILE_WRITTEN", "2026-11-12T12:05:00Z"), entry("NOT_PROVEN", "PUSHED", "2026-11-12T12:04:00Z"), entry("NOT_PROVEN", "FILE_WRITTEN", "2026-11-12T12:03:00Z"), entry("CONTRADICTED", "TESTS_PASS", "2026-11-12T12:02:00Z"), entry("COULD_NOT_CHECK", "PUSHED", "2026-11-12T12:01:00Z")];
  const page = journalHtml(entries, now);
  const english = page.slice(page.indexOf('data-lang="en"'), page.indexOf('data-lang="fr"'));
  assert.deepEqual([...english.matchAll(/<article [^>]*>(?:<p class="erratum">.*?<\/p>)?<span class="face mini (f-\w+)"/g)].map((m) => m[1]), ["f-fourmi", "f-pigeon", "f-pigeon", "f-grenouille", "f-taupe"]);
  assert.match(english, /aria-label="The ant · SEEN"/);
  // The pictures come from the full-size originals and ship as WebP; the big octopus of the header is the same character.
  assert.match(page, /\.f-fourmi\{background-image:url\(data:image\/webp;base64,/);
  // A day with a contradiction: the octopus on top is the furious one.
  assert.match(english, /class="face hero-face f-skeptopus-contredit"/);
  assert.doesNotMatch(page, /data:image\/png/, "no small preview left in the page");
  // Each picture is still written once, as a style, however many cards show it.
  for (const f of ["fourmi", "pigeon", "grenouille", "taupe"]) assert.equal((page.match(new RegExp("\\.f-" + f + "\\{background-image", "g")) ?? []).length, 1, f);
  // The crew: four characters, one per answer, in each of the five languages, each with its answer and its own spoken sentence.
  assert.equal((page.match(/<figure class="who /g) ?? []).length, 20);
  assert.doesNotMatch(page, /albatros/, "no character without an answer of its own");
  assert.match(english, /<figure class="who warn"><span class="face who-face f-pigeon"[^>]*><\/span><figcaption><b>The pigeon<\/b><span class="stamp">NOT FOUND<\/span><span class="line">“No, it went out this morning\. It says delivered on my end\.”<\/span>/);
  const french = page.slice(page.indexOf('data-lang="fr"'), page.indexOf('data-lang="es"'));
  assert.match(french, /Les quatre qui disent/);
  assert.match(french, /<b>La taupe<\/b><span class="stamp">PAS PU VOIR<\/span><span class="line">«[^<]*Ah moi j'ai rien vu, hein\. J'avais pas les accès\.[^<]*»/);
  for (const lang of LANGS) assert.deepEqual(Object.keys(PAGE[lang].crew), ["ant", "pigeon", "frog", "mole"], lang);
});

test("journal: one page, every language, the reader's own shown first", () => {
  const now = new Date("2026-11-12T15:00:00Z");
  const entries = [{ at: "2026-11-12T12:00:00Z", verdict: "NOT_PROVEN", source: "presse-papiers", cwd: "x", rows: [{ verdict: "NOT_PROVEN", kind: "FILE_WRITTEN", target: "a.md", why: "FILE_ABSENT", said: "I created `a.md`." }] }];
  const page = journalHtml(entries, now);
  assert.equal((page.match(/<div class="L" /g) ?? []).length, 5);
  assert.match(page, /<html lang="en-US" dir="ltr">/);
  assert.match(page, /<div class="L" data-lang="en" lang="en-US" dir="ltr">/);
  for (const lang of ["fr", "es", "zh"]) assert.match(page, new RegExp('<div class="L" data-lang="' + lang + '" lang="[^"]+" dir="ltr" hidden>'));
  assert.equal((page.match(/<button type="button" data-set="/g) ?? []).length, 5, "a button for each language");
  // Arabic reads right to left: its part says so, its date keeps the page's digits, and the name stays as it is written.
  assert.match(page, /<div class="L" data-lang="ar" lang="ar-u-ca-gregory-nu-latn" dir="rtl" hidden>/);
  assert.match(page, /السجل · 12 نوفمبر[\s\S]*خلاص؟<\/span> <span class="nb">ورّيني\.[\s\S]*لا أثر له<\/span>[\s\S]*الملف غير موجود/);
  // Seen at 320 px on 12/11: "C'est fait ? Fais / voir.". The slogan is a question and its answer: a narrow screen
  // breaks the line between the two, never inside one. Chinese keeps its two halves touching, as it is written.
  assert.match(page, /<p class="slogan"><span class="nb">Done\?<\/span> <span class="nb">Show me\.<\/span><\/p>/);
  assert.match(page, /<p class="slogan"><span class="nb">¿Hecho\?<\/span> <span class="nb">A ver\.<\/span><\/p>/);
  assert.match(page, /<p class="slogan"><span class="nb">搞定了？<\/span><span class="nb">给我看看。<\/span><\/p>/);
  assert.match(page, /\.slogan \.nb\{white-space:nowrap\}/);
  // A slogan that is not this short dialogue keeps the ordinary wrapping: nothing is forced onto one line.
  assert.match(journalHtml(entries, now, { slogan: "A much longer line that is not a question and its short answer" }), /<p class="slogan">A much longer line that is not a question and its short answer<\/p>/);
  assert.match(page, /\.brand\{[^}]*direction:ltr/);
  assert.match(page, /<p class="said" dir="auto">/, "the AI's own words find their own direction");
  // Seen on the real page on 12/11: the hour was forced left to right, which put the Arabic evening mark on the wrong side.
  assert.match(page, /<time dir="auto">/, "the hour finds its own direction");
  assert.doesNotMatch(page, /time[^{}]*\{[^}]*direction:ltr/, "nothing forces the hour left to right");
  // Seen on the real page on 12/11, phone width: 23 to 34 file names out of 132 lost their last letters to the next line.
  // A name is one piece: it moves whole, and only one longer than a full line is cut, inside its own box.
  assert.match(page, /(?:^|[};\s])code\{display:inline-block;max-width:100%;[^}]*overflow-wrap:anywhere\}/m);
  assert.doesNotMatch(page, /(?:^|[};\s,])code\{[^}]*word-break:break-all/m);
  // On the Chinese page, Latin letters keep the page's own serif; only Chinese characters go to the Chinese typeface.
  assert.match(page, /:lang\(zh\) \.said\{font-family:"Fraunces",/);
  // Seen at the bottom of the real page: "re|loads", "El|le", and the count 57 written "5" then "7" in Arabic.
  assert.doesNotMatch(page, /word-break:break-all/, "no ordinary word or number is ever cut in the middle");
  // Side characters that match none of the four answers create a dissonance: none on the page.
  assert.doesNotMatch(page, /class="cast"|troupe/, "no character on the page that stands for no answer");
  const arabic = journalHtml(entries, now, { lang: "ar" });
  assert.match(arabic, /<html lang="ar-u-ca-gregory-nu-latn" dir="rtl">/);
  // Each part speaks its own language, down to the date and the punctuation.
  assert.match(page, /November 12[\s\S]*NOT FOUND<\/span>[\s\S]*the file doesn't exist/);
  assert.match(page, /PAS TROUVÉ<\/span>[\s\S]*le fichier n'existe pas/);
  assert.match(page, /<p class="slogan"><span class="nb">C'est fait\u202f\?<\/span> <span class="nb">Fais voir\.<\/span><\/p>/, "French thin spaces");
  assert.match(page, /12 de noviembre[\s\S]*NO CONSTA<\/span>[\s\S]*el archivo no existe/);
  assert.match(page, /11月12日[\s\S]*查无实据<\/span>[\s\S]*文件不存在/);
  assert.match(page, /<small><b>clipboard<\/b>[\s\S]*<small><b>presse-papiers<\/b>[\s\S]*<small><b>portapapeles<\/b>[\s\S]*<small><b>剪贴板<\/b>/);
  // The user's setting chooses the part shown before any script runs.
  const french = journalHtml(entries, now, { lang: "fr" });
  assert.match(french, /<html lang="fr-FR" dir="ltr">/);
  assert.match(french, /<div class="L" data-lang="fr" lang="fr-FR" dir="ltr">/);
  assert.match(french, /<div class="L" data-lang="en" lang="en-US" dir="ltr" hidden>/);
  assert.match(french, /<body class="nojs alert"[^>]* data-lang="fr"/);
  // The typefaces sit beside the page: named only when a folder is given.
  assert.doesNotMatch(page, /@font-face/);
  const withFonts = journalHtml(entries, now, { fonts: "fonts/" });
  assert.match(withFonts, /@font-face\{font-family:"Fraunces";font-style:italic;[^}]*url\(fonts\/fraunces-italic\.woff2\)/);
  // The Arabic typefaces are only fetched when Arabic is on screen.
  assert.match(withFonts, /@font-face\{font-family:"Noto Sans Arabic";[^}]*url\(fonts\/noto-sans-arabic\.woff2\)[^}]*unicode-range:U\+0600-06FF/);
  assert.doesNotMatch(withFonts, /@font-face\{font-family:"Inter";[^}]*unicode-range/);
});

test("journal: an answer found wrong is kept, struck, explained, and no longer counted", () => {
  const now = new Date("2026-11-12T15:00:00Z");
  const entry = (at, extra) => ({ at, verdict: "CONTRADICTED", source: "claude", cwd: "x", rows: [{ verdict: "CONTRADICTED", kind: "TESTS_PASS", target: "3/3", why: "TESTS_FAIL_NOW", said: "3 tests sur 3." }], ...extra });
  const tileOf = (html) => /class="tile bad"[^>]*><b data-n="(\d+)"/.exec(html)[1];
  assert.equal(tileOf(journalHtml([entry("2026-11-12T12:00:00Z")], now)), "1");
  const corrected = journalHtml([entry("2026-11-12T12:00:00Z", { erratum: "Fausse alerte." })], now);
  assert.equal(tileOf(corrected), "0");
  assert.match(corrected, /<b>Erratum\.<\/b> Fausse alerte\./);
  assert.match(corrected, /3 tests sur 3\./, "what was said at the time stays readable");
  assert.doesNotMatch(corrected, /<body class="nojs alert"/);
  // A pasted address or path with no space must wrap inside its card: found on 2026-11-12 on the real page,
  // which had become wider than a phone screen after a text was checked from the clipboard.
  const long = journalHtml([{ at: "2026-11-12T12:00:00Z", verdict: "NOTHING_CLAIMED", source: "presse-papiers", cwd: "x", rows: [], excerpt: "x".repeat(300) }], now);
  assert.match(long, /article\{[^}]*overflow-wrap:anywhere/);
  assert.doesNotMatch(long, /Did it\?/, "the earlier name leaves no trace in the header");
  // The moving octopus is shown on watch, never in place of the pose that says "contradicted".
  assert.match(journalHtml([entry("2026-11-12T12:00:00Z", { erratum: "x" })], now, { anim: "clip.webp" }), /class="face hero-face anim"[^>]*url\(clip\.webp\)/);
  assert.doesNotMatch(journalHtml([entry("2026-11-12T12:00:00Z")], now, { anim: "clip.webp" }), /hero-face anim/);
  assert.doesNotMatch(journalHtml([], now), /hero-face anim/);
});

test("read: a commit identifier made only of digits, or only of letters, is still an identifier", () => {
  // About one short identifier in twenty-seven has no letter at all. Before 2026-11-12 such a commit was not read:
  // SkeptOpus said nothing, and the test that used a real random identifier failed one run in twenty.
  assert.deepEqual(kinds("Commit local `4829173`."), ["COMMITTED:4829173"]);
  assert.deepEqual(kinds("Commit local `abcdefa`."), ["COMMITTED:abcdefa"]);
  assert.deepEqual(kinds("Committed 4829173."), ["COMMITTED:4829173"]);
  assert.deepEqual(kinds("Commité 4829173."), ["COMMITTED:4829173"]);
  assert.deepEqual(kinds("Committed 4829173, not pushed."), ["COMMITTED:4829173", "!PUSHED"]);
  // A number or a word is not an identifier just because the sentence speaks of a commit.
  assert.deepEqual(kinds("J'ai compté 4829173 lignes dans le commit."), []);
  assert.deepEqual(kinds("Le commit ajoute 1500000 lignes."), []);
});

test("field false alarms of 2026-11-12 stay fixed", async () => {
  // "a commit never sent" describes a state: it denies the sending, it does not claim "I did not commit".
  assert.deepEqual(kinds("Il reste un arbitrage : 18 vieilles copies de test portent chacune un commit jamais envoyé sur le serveur."), []);
  assert.deepEqual(kinds("Pas de commit pour l'instant."), ["!COMMITTED"]);
  // A failing run is run twice before anyone is contradicted, and the first failure is told, never hidden.
  const dir = scratch("skeptopus-flaky-");
  const flag = join(dir, "second");
  const flaky = "const fs=require('fs');if(fs.existsSync(process.argv[1])){console.log('pass 3');process.exit(0)}fs.writeFileSync(process.argv[1],'');console.log('\\u2716 the slow one (12ms)');process.exit(1)";
  assert.deepEqual(await look("All tests pass.", { roots: [dir], config: { test: [process.execPath, "-e", flaky, flag] } }), ["PROVEN:TESTS_PASS_ON_SECOND_RUN"]);
  const always = "console.log('\\u2716 the broken one (3ms)');process.exit(1)";
  const twice = await check("All tests pass.", { roots: [dir], config: { test: [process.execPath, "-e", always] } });
  assert.equal(twice.rows[0].why, "TESTS_FAIL_NOW");
  assert.match(twice.rows[0].facts.check, /the broken one/);
});

test("attach: adds SkeptOpus to a tool's settings without touching what is there", () => {
  const home = scratch("skeptopus-attach-");
  // Codex: nothing there yet.
  const codex = attach("codex", { home });
  assert.equal(codex.ok, true);
  const codexFile = JSON.parse(readFileSync(join(home, ".codex", "hooks.json"), "utf8"));
  assert.match(codexFile.hooks.Stop[0].hooks[0].command, /hook --from codex --out claude$/);
  assert.equal(codex.backup, null, "nothing existed, so there is nothing to back up");
  // Cursor: somebody else's hooks are already there and must stay.
  mkdirSync(join(home, ".cursor"));
  const cursorPath = join(home, ".cursor", "hooks.json");
  writeFileSync(cursorPath, JSON.stringify({ version: 1, hooks: { afterAgentResponse: [{ command: "./mine.sh" }], stop: [{ command: "./other.sh" }] } }));
  const cursor = attach("cursor", { home });
  let cfg = JSON.parse(readFileSync(cursorPath, "utf8"));
  // Known by the shape of its line, not by the name of the folder the engine sits in (found under Linux, 12/11).
  assert.deepEqual(cfg.hooks.afterAgentResponse.map((h) => /hook --from cursor --out none$/.test(h.command) || h.command), ["./mine.sh", true]);
  assert.deepEqual(cfg.hooks.stop, [{ command: "./other.sh" }]);
  assert.match(cfg.hooks.afterAgentResponse[1].command, /--out none$/, "Cursor shows nothing from a hook");
  assert.ok(readFileSync(cursor.backup, "utf8").includes("./mine.sh"), "the previous file is kept beside it");
  // Attaching twice does not stack two lines.
  attach("cursor", { home });
  cfg = JSON.parse(readFileSync(cursorPath, "utf8"));
  assert.equal(cfg.hooks.afterAgentResponse.length, 2);
  // Detaching removes SkeptOpus's line and only that.
  assert.equal(detach("cursor", { home }).removed, 1);
  cfg = JSON.parse(readFileSync(cursorPath, "utf8"));
  assert.deepEqual(cfg.hooks.afterAgentResponse, [{ command: "./mine.sh" }]);
  // A dry run writes nothing; a settings file SkeptOpus cannot read is left alone.
  assert.equal(attach("gemini", { home, dryRun: true }).written, false);
  assert.throws(() => readFileSync(join(home, ".gemini", "settings.json")));
  mkdirSync(join(home, ".gemini"));
  writeFileSync(join(home, ".gemini", "settings.json"), "{ not json");
  const refused = attach("gemini", { home });
  assert.deepEqual([refused.ok, refused.reason], [false, "SETTINGS_FILE_UNREADABLE"]);
  assert.equal(readFileSync(join(home, ".gemini", "settings.json"), "utf8"), "{ not json");
  // Tools that give a hook nothing to read are named with the reason, not faked.
  assert.deepEqual([attach("kiro", { home }).reason, attach("copilot", { home }).reason], ["NO_FINAL_MESSAGE_GIVEN_TO_HOOKS", "NO_FINAL_MESSAGE_GIVEN_TO_HOOKS"]);
  assert.equal(attach("notepad", { home }).reason, "UNKNOWN_TOOL");
});

test("attach: an engine in a folder named anyhow is still known as SkeptOpus, so it never doubles and always comes out", () => {
  // SKEPTOPUS_HOME can be any folder. Before 12/11, a line was recognised by "skeptopus" in its path:
  // from a folder named otherwise, installing twice doubled it and uninstalling left it behind.
  const home = scratch("plain-");
  const engine = "/opt/tools/watcher/app/cli.mjs";
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "node /opt/other/cli.mjs hook" }] }] } }));
  attach("claude", { home, engine });
  assert.equal(attach("claude", { home, engine }).replaced, true);
  const stop = () => JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8")).hooks.Stop;
  assert.equal(stop().length, 2, "someone else's line, and one line of SkeptOpus");
  assert.equal(status({ home, env: {}, cwd: home }).tools[0].state, "ATTACHED");
  assert.equal(detach("claude", { home }).removed, 1);
  assert.deepEqual(stop().map((g) => g.hooks[0].command), ["node /opt/other/cli.mjs hook"], "another tool's cli.mjs is not taken for ours");
});

test("test folders: made where this machine says, never relative, and gone at the end", () => {
  // A machine short of space names another disk in tests/tmp-root.local.
  const dir = scratch("where-");
  assert.ok(dir.startsWith(TEST_ROOT), dir);
  const notes = scratch("root-");
  const say = (text) => (writeFileSync(join(notes, "root.local"), text), rootFrom(join(notes, "root.local"), "FALLBACK"));
  const wanted = join(notes, "tests here");
  assert.equal(say(wanted + "\n"), wanted);
  assert.ok(existsSync(wanted), "the folder is made");
  // A folder that is not absolute on this system (D:/… under Linux) would land wherever the tests run: ignored.
  assert.equal(say("relative/folder"), "FALLBACK");
  assert.equal(say(""), "FALLBACK");
  assert.equal(rootFrom(join(notes, "missing.local"), "FALLBACK"), "FALLBACK");
});

test("open and paste: the first program present does it, and a machine with none is said as such", async () => {
  const node = process.execPath;
  // Seen under Linux on 12/11: no xdg-open, and "journal --open" crashed. Now the next program is tried, then false.
  assert.equal(await openPage("x.html", [["no-such-program-skeptopus", []], [node, ["-e", ""]]]), true);
  assert.equal(await openPage("x.html", [["no-such-program-skeptopus", []]]), false);
  // The clipboard: the first reader present answers; one that runs but fails leaves the next its chance.
  assert.equal(await clipboard([["no-such-program-skeptopus", []], [node, ["-e", "process.stdout.write('I created `a.md`.')"]]]), "I created `a.md`.");
  assert.equal(await clipboard([[node, ["-e", "process.exit(1)"]], [node, ["-e", "process.stdout.write('second')"]]]), "second");
  // A reader that ran and found nothing: empty. No reader at all: null, never "the clipboard is empty".
  assert.equal(await clipboard([[node, ["-e", "process.exit(1)"]]]), "");
  assert.equal(await clipboard([["no-such-program-skeptopus", []]]), null);
  // What the human is told then, in each language, with the page's own path.
  for (const lang of LANGS) {
    assert.ok(WORDS[lang].noOpener("/home/u/.skeptopus/journal.html").endsWith("/home/u/.skeptopus/journal.html"), lang);
    assert.match(WORDS[lang].noClipboard, /xclip.*wl-clipboard.*--text-file/, lang);
    for (const text of [WORDS[lang].noOpener("p"), WORDS[lang].noClipboard]) assert.ok(!text.includes("—"), lang + ": no em dash");
  }
});

test("hook: tells the human, never blocks, never breaks the session", () => {
  const cli = resolve("core", "cli.mjs");
  const dir = scratch("skeptopus-hook-");
  mkdirSync(join(dir, "out"));
  // Tests never write into the real journal of whoever runs them. This user has set French.
  mkdirSync(join(dir, "test-home"));
  writeFileSync(join(dir, "test-home", "config.json"), JSON.stringify({ lang: "fr" }));
  const hook = (stdin) => spawnSync(process.execPath, [cli, "hook"], { input: stdin, encoding: "utf8", env: { ...process.env, SKEPTOPUS_HOME: join(dir, "test-home") } });
  const said = hook(JSON.stringify({ hook_event_name: "Stop", cwd: dir, last_assistant_message: "Fait. J'ai créé `out/report.md`." }));
  assert.equal(said.status, 0);
  const out = JSON.parse(said.stdout);
  assert.match(out.systemMessage, /PAS TROUVÉ/);
  assert.match(out.systemMessage, /out\/report\.md/);
  assert.equal(out.decision, undefined, "observe only");
  // Everything seen: one quiet line, and the session log is only skimmed for its first timestamp.
  writeFileSync(join(dir, "out", "report.md"), "fait");
  const log = join(dir, "session.jsonl");
  writeFileSync(log, ['{"type":"x"}', '{"type":"user","timestamp":"2020-01-01T00:00:00.000Z"}'].concat(Array(5000).fill("garbage line")).join("\n"));
  const fine = hook(JSON.stringify({ cwd: dir, transcript_path: log, last_assistant_message: "J'ai créé `out/report.md`." }));
  assert.equal(JSON.parse(fine.stdout).systemMessage, "SkeptOpus · [ VU ] 1 affirmation vérifiée");
  const quiet = hook(JSON.stringify({ cwd: dir, last_assistant_message: "Voici ce que j'en pense." }));
  assert.deepEqual([quiet.status, quiet.stdout], [0, ""]);
  // Every check is kept where the human can open it, and the page is rebuilt each time.
  const home = join(dir, "skeptopus-home");
  mkdirSync(home);
  writeFileSync(join(home, "config.json"), JSON.stringify({ lang: "fr" }));
  const kept = spawnSync(process.execPath, [cli, "hook"], {
    input: JSON.stringify({ cwd: dir, session_id: "s1", last_assistant_message: "J'ai créé `out/report.md` et `out/absent.md`." }),
    encoding: "utf8",
    env: { ...process.env, SKEPTOPUS_HOME: home },
  });
  assert.equal(kept.status, 0);
  const lines = readFileSync(join(home, "historique.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0].rows.map((r) => r.verdict + ":" + r.target), ["PROVEN:out/report.md", "NOT_PROVEN:out/absent.md"]);
  const page = readFileSync(join(home, "journal.html"), "utf8");
  assert.match(page, /PAS TROUVÉ/);
  assert.match(page, /out\/absent\.md/);
  assert.ok(!page.includes("—"), "no em dash in anything a reader sees");
  // One page, every language; the one shown first is the user's.
  assert.match(page, /<body class="nojs alert"[^>]* data-lang="fr"/);
  assert.match(page, /C'est fait\u202f\?<\/span> <span class="nb">Fais voir\./);
  assert.match(page, /Done\?<\/span> <span class="nb">Show me\./);
  // A journal that cannot be written (here: its folder is a file) never costs the session.
  writeFileSync(join(dir, "blocked"), "x");
  const noJournal = spawnSync(process.execPath, [cli, "hook"], {
    input: JSON.stringify({ cwd: dir, last_assistant_message: "J'ai créé `out/report.md`." }),
    encoding: "utf8",
    env: { ...process.env, SKEPTOPUS_HOME: join(dir, "blocked") },
  });
  assert.equal(noJournal.status, 0);
  // No setting can be read there: English, the original language.
  assert.equal(JSON.parse(noJournal.stdout).systemMessage, "SkeptOpus · [ SEEN ] 1 claim checked");
  // Another tool: the event comes as an argument, with other field names, and plain text is wanted back.
  const other = spawnSync(process.execPath, [cli, "hook", "--from", "codex", "--out", "text", JSON.stringify({ type: "agent-turn-complete", "last-assistant-message": "I created `out/absent.md`.", cwd: dir })], {
    encoding: "utf8",
    env: { ...process.env, SKEPTOPUS_HOME: home },
    timeout: 20000,
  });
  assert.equal(other.status, 0);
  assert.match(other.stdout, /^SkeptOpus · \[ PAS TROUVÉ \]/);
  const last = readFileSync(join(home, "historique.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).at(-1);
  assert.equal(last.source, "codex");
  const silent = spawnSync(process.execPath, [cli, "hook", "--out", "none", JSON.stringify({ text: "I created `out/absent.md`.", cwd: dir })], { encoding: "utf8", env: { ...process.env, SKEPTOPUS_HOME: home }, timeout: 20000 });
  assert.deepEqual([silent.status, silent.stdout], [0, ""]);
  const broken = hook("not json");
  assert.deepEqual([broken.status, broken.stdout], [0, ""]);
});

test("sounds: one for each answer, written by arithmetic, played only as the settings say", async () => {
  const { RATE, SOUNDS, wav } = await import("../scripts/skeptopus-make-sounds.mjs");
  assert.deepEqual(Object.keys(SOUNDS), ["proven", "not_proven", "contradicted", "could_not_check"]);
  for (const name of Object.keys(SOUNDS)) {
    // What ships is exactly what the script writes: no recording, no sample, nothing borrowed.
    const shipped = readFileSync(resolve("core", "sounds", name + ".wav"));
    assert.ok(shipped.equals(wav(name)), name + ": the shipped file is the one the script writes");
    assert.equal(shipped.toString("latin1", 0, 4) + shipped.toString("latin1", 8, 12), "RIFFWAVE");
    assert.deepEqual([shipped.readUInt16LE(20), shipped.readUInt16LE(22), shipped.readUInt32LE(24), shipped.readUInt16LE(34)], [1, 1, RATE, 16], name + ": plain 16-bit mono");
    assert.ok((shipped.length - 44) / 2 / RATE <= 0.5, name + ": half a second at most, never in the way");
    // It starts and ends in silence: no click, and never louder than two thirds of full scale.
    assert.equal(shipped.readInt16LE(44), 0);
    assert.ok(Math.abs(shipped.readInt16LE(shipped.length - 2)) < 40);
    let top = 0;
    for (let i = 44; i < shipped.length; i += 2) top = Math.max(top, Math.abs(shipped.readInt16LE(i)));
    assert.ok(top > 0.3 * 32767 && top < 0.67 * 32767, name + ": heard, not shouted");
  }
  const sounds = resolve("core", "sounds");
  const plan = (verdict, config, options = {}) => signalPlan({ verdict, rows: [] }, config, { platform: "win32", sounds, ...options });
  // Until the user says otherwise, the sound follows the window: nothing for "seen" when only problems are wanted.
  assert.deepEqual(plan("PROVEN", { notify: "problems" }), { window: false, sound: null });
  assert.deepEqual(plan("NOT_PROVEN", { notify: "problems" }), { window: true, sound: join(sounds, "not_proven.wav") });
  assert.deepEqual(plan("CONTRADICTED", { notify: "always" }), { window: true, sound: join(sounds, "contradicted.wav") });
  assert.deepEqual(plan("COULD_NOT_CHECK", { notify: "problems" }), { window: true, sound: join(sounds, "could_not_check.wav") });
  assert.deepEqual(plan("CONTRADICTED", {}), { window: false, sound: null }, "nothing is played on a machine that asked for nothing");
  // Each has its own setting: a sound for every answer without a window for every answer, or the reverse.
  assert.deepEqual(plan("PROVEN", { notify: "problems", sound: "always" }), { window: false, sound: join(sounds, "proven.wav") });
  assert.deepEqual(plan("CONTRADICTED", { notify: "always", sound: "never" }), { window: true, sound: null });
  // An answer the human was left waiting for is told even when it is good; "never" stays never.
  assert.deepEqual(plan("PROVEN", { notify: "problems" }, { whatever: true }), { window: true, sound: join(sounds, "proven.wav") });
  assert.deepEqual(plan("PROVEN", { notify: "never" }, { whatever: true }), { window: false, sound: null });
  // Elsewhere than Windows there is no window yet, but the sound is the same file. A missing file is silence, not an error.
  assert.deepEqual(plan("NOT_PROVEN", { notify: "always" }, { platform: "linux" }), { window: false, sound: join(sounds, "not_proven.wav") });
  assert.deepEqual(plan("NOT_PROVEN", { notify: "always" }, { sounds: join(sounds, "nowhere") }), { window: true, sound: null });
  assert.deepEqual(plan("NOTHING_CLAIMED", { notify: "always" }), { window: true, sound: null });
});

test("journal: the page can live in a host's own window, down to a narrow side panel", () => {
  const now = new Date("2026-11-12T15:00:00Z");
  const entries = [{ at: "2026-11-12T12:00:00Z", verdict: "PROVEN", source: "claude", cwd: "x", rows: [{ verdict: "PROVEN", kind: "FILE_WRITTEN", target: "a.md", why: "FILE_PRESENT", said: "I created `a.md`." }] }];
  // On its own, the page says nothing about a host and carries no policy.
  const plain = journalHtml(entries, now);
  assert.doesNotMatch(plain, /<body[^>]* data-embedded/);
  assert.doesNotMatch(plain, /Content-Security-Policy/);
  assert.match(plain, /<script>\s/);
  // A host says it shows the page itself: the page carries the host's policy before anything it loads, the mark the
  // host requires on its one script, and the word that makes it leave reloading to the host.
  const hosted = journalHtml(entries, now, { embedded: true, nonce: "n-1", csp: "default-src 'none'; script-src 'nonce-n-1'" });
  assert.match(hosted, /<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-n-1'"><meta name="viewport"/);
  assert.match(hosted, /<body class="nojs" data-last="2026-11-12T12:00:00Z" data-lang="" data-embedded>/);
  assert.match(hosted, /<script nonce="n-1">\s/);
  assert.equal((hosted.match(/<script/g) ?? []).length, 1, "one script, so one mark");
  assert.match(hosted, /hosted=b\.hasAttribute\("data-embedded"\)/);
  assert.match(hosted, /if\(!hosted&&!document\.hidden&&Date\.now\(\)-loaded>15000\)location\.reload\(\)/, "a hosted page never reloads itself");
  assert.match(hosted, /if\(store\.get\("sk-seen"\)\|\|hosted\)/, "in a side panel the explanation starts closed");
  // An editor puts its own style sheet under the page (a margin around the body, its own colour for file names).
  // Seen in the real editor on 12/11: the sea stopped 20 px short of each edge. The page states both itself.
  assert.match(plain, /(?:^|\n)body\{margin:0;padding:0;/);
  assert.match(plain, /(?:^|[};\s])code\{[^}]*color:inherit;/);
  // What a host hands over is text: it cannot break out of the attribute it is written in.
  const hostile = journalHtml(entries, now, { nonce: 'x"><script>alert(1)</script>', csp: '"><i>' });
  assert.doesNotMatch(hostile, /<script>alert|"><i>/);
  assert.match(hostile, /content="&quot;&gt;&lt;i&gt;"/);
  assert.match(hostile, /<script nonce="x&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;">/);
  // A side panel is narrower than any phone. Under 340 px the name takes the whole width and the octopus stands
  // beside the slogan and the mood, instead of squeezing the text into half a line.
  assert.match(plain, /@media\(max-width:340px\)\{\.sea-in\{display:grid;[^}]*\}\.id\{display:contents\}/);
  assert.match(plain, /@media\(max-width:340px\)\{[^@]*\.brand\{[^}]*font-size:min\(48px,calc\(\(100vw - 30px\)\/4\.6\)\)/, "the name shrinks before it overflows");
  // Seen at 320 px and under on 12/11: on three lines and more, a fully round pill cut its own text in the corners.
  assert.match(plain, /\.mood\{[^}]*border-radius:27px/);
  assert.doesNotMatch(plain, /\.mood\{[^}]*border-radius:999px/);
  // The command a host calls: the page comes on standard output, with the typefaces served from where the host says,
  // and the file on disk is left as it is.
  const home = scratch("skeptopus-host-");
  writeFileSync(join(home, "config.json"), JSON.stringify({ lang: "es" }));
  writeFileSync(join(home, "historique.jsonl"), JSON.stringify(entries[0]) + "\n");
  const printed = spawnSync(process.execPath, [resolve("core", "cli.mjs"), "journal", "--print", "--embedded", "--fonts", "https://host.example/fonts/", "--nonce", "n-2", "--csp", "default-src 'none'"], { encoding: "utf8", env: { ...process.env, SKEPTOPUS_HOME: home }, maxBuffer: 64 * 1024 * 1024 });
  assert.equal(printed.status, 0);
  assert.match(printed.stdout, /^<!doctype html><html lang="es-ES" dir="ltr">/);
  assert.match(printed.stdout, /<\/body><\/html>\s*$/);
  assert.match(printed.stdout, / data-lang="es" data-embedded>/);
  assert.match(printed.stdout, /<script nonce="n-2">/);
  assert.match(printed.stdout, /src:url\(https:\/\/host\.example\/fonts\/inter\.woff2\)/);
  assert.match(printed.stdout, /a\.md/);
  assert.equal(existsSync(join(home, "journal.html")), false, "printing writes no page on disk");
  assert.equal(existsSync(join(home, "fonts", "inter.woff2")), true, "the typefaces are put where the host will serve them from");
  // The language its reader chose in the host's window comes first, before the user's setting.
  const chosen = spawnSync(process.execPath, [resolve("core", "cli.mjs"), "journal", "--print", "--embedded", "--lang", "ar"], { encoding: "utf8", env: { ...process.env, SKEPTOPUS_HOME: home }, maxBuffer: 64 * 1024 * 1024 });
  assert.match(chosen.stdout, /^<!doctype html><html lang="ar-u-ca-gregory-nu-latn" dir="rtl">/);
});

test("glance: the state of the day in one line, for a host that has one line", () => {
  const home = scratch("skeptopus-glance-");
  const now = new Date("2026-11-12T15:00:00Z");
  const row = (verdict) => ({ verdict, kind: "FILE_WRITTEN", target: "a.md", why: "FILE_ABSENT" });
  const entry = (at, verdict, rows) => JSON.stringify({ at, verdict, rows: rows.map(row) });
  // Nothing checked yet: no worst answer, and the sentence says so.
  const empty = glance(home, now);
  assert.deepEqual([empty.checks, empty.worst, empty.last, empty.lang], [0, null, null, null]);
  assert.equal(empty.texts.en.mood, "Nothing to check so far today.");
  assert.equal(empty.texts.fr.short, "");
  // A day with everything in it. Yesterday does not count, and an answer found wrong is no longer counted.
  writeFileSync(join(home, "config.json"), JSON.stringify({ lang: "fr" }));
  writeFileSync(
    join(home, "historique.jsonl"),
    [
      entry("2026-11-11T10:00:00Z", "CONTRADICTED", ["CONTRADICTED", "CONTRADICTED", "CONTRADICTED"]),
      entry("2026-11-12T09:00:00Z", "PROVEN", ["PROVEN", "PROVEN"]),
      entry("2026-11-12T10:00:00Z", "COULD_NOT_CHECK", ["PROVEN", "COULD_NOT_CHECK"]),
      entry("2026-11-12T11:00:00Z", "NOT_PROVEN", ["NOT_PROVEN", "NOT_PROVEN"]),
      entry("2026-11-12T12:00:00Z", "CONTRADICTED", ["CONTRADICTED"]),
    ].join("\n") + "\n",
  );
  const day = glance(home, now);
  assert.deepEqual([day.checks, day.seen, day.refused, day.against, day.blind, day.worst], [4, 3, 2, 1, 1, "CONTRADICTED"]);
  assert.deepEqual([day.lang, day.last, day.lastVerdict, day.home], ["fr", "2026-11-12T12:00:00Z", "CONTRADICTED", home]);
  // Every language is given, each in its own form; French keeps its thin spaces.
  assert.deepEqual(Object.keys(day.texts), LANGS);
  assert.equal(day.texts.en.short, "contradicted: 1");
  assert.equal(day.texts.fr.short, "contredits : 1");
  assert.equal(day.texts.zh.short, "不属实：1");
  assert.equal(day.texts.ar.short, "خلاف الواقع: 1");
  assert.equal(day.texts.es.word, "DESMENTIDO");
  assert.equal(day.texts.fr.mood, "Aujourd'hui : 1 contredit et 2 pas trouvés. À regarder.");
  // The contradiction turns out to be SkeptOpus's own mistake: the worst answer of the day is the next one down.
  writeFileSync(join(home, "errata.json"), JSON.stringify({ "2026-11-12T12:00:00Z": "wrong alarm" }));
  const after = glance(home, now);
  assert.deepEqual([after.against, after.worst, after.texts.en.short], [0, "NOT_PROVEN", "not found: 2"]);
  // The page shows the same figures: one source for both.
  assert.deepEqual(dayOf([{ at: "2026-11-12T09:00:00Z", rows: [row("PROVEN")] }], now), { checks: 1, seen: 1, refused: 0, against: 0, blind: 0, worst: "PROVEN" });
  // And the same sentence, in each of its three forms. Seen on a capture on 12/11: the page said "nothing to check"
  // above tiles that counted 170 things seen, and no test had read that sentence in the page.
  const moodIn = (entries, lang) => />([^<]*)<\/p><\/div>\s*<div class="hero">/.exec(journalHtml(entries, now, { lang }).split('data-lang="' + lang + '"')[2])?.[1];
  const some = (verdicts) => [{ at: "2026-11-12T09:00:00Z", verdict: verdicts[0], rows: verdicts.map(row) }];
  assert.equal(moodIn(some(["CONTRADICTED", "NOT_PROVEN", "NOT_PROVEN"]), "en"), "Today: 1 contradicted and 2 not found. Worth a look.");
  assert.equal(moodIn(some(["PROVEN", "PROVEN", "PROVEN"]), "en"), "Today: 3 things seen, nothing to report.");
  assert.equal(moodIn([], "en"), "Nothing to check so far today.");
  assert.equal(moodIn(some(["CONTRADICTED"]), "fr"), "Aujourd'hui : 1 contredit. À regarder.");
  for (const lang of LANGS) assert.equal(moodIn(some(["NOT_PROVEN"]), lang), lang === "fr" ? glance(home, now).texts.fr.mood.replace(/\d+ pas trouvés/, "1 pas trouvé") : PAGE[lang].moodAlert(0, 1), lang);
  // The command: a sentence for a human, the whole thing for a host. It reads the clock, so it gets its own folder
  // and today's real date: on entries dated 12/11 this part failed after midnight (found on 13/11).
  const cli = resolve("core", "cli.mjs");
  const live = scratch("skeptopus-glance-cli-");
  writeFileSync(join(live, "config.json"), JSON.stringify({ lang: "fr" }));
  const env = { ...process.env, SKEPTOPUS_HOME: live };
  // A host that reads the clipboard itself hands the text in a file: checked and kept like any copied answer.
  const said = join(live, "said.txt");
  writeFileSync(said, "I created `nowhere/at-all.md`.");
  const clip = spawnSync(process.execPath, [cli, "clip", "--text-file", said, "--cwd", live], { encoding: "utf8", env });
  assert.equal(clip.status, 0);
  assert.match(clip.stdout, /PAS TROUVÉ/);
  const last = readFileSync(join(live, "historique.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).at(-1);
  assert.deepEqual([last.source, last.verdict, last.rows[0].target], ["clipboard", "NOT_PROVEN", "nowhere/at-all.md"]);
  assert.equal(spawnSync(process.execPath, [cli, "glance"], { encoding: "utf8", env }).stdout, "Aujourd'hui : 1 pas trouvé. À regarder.\n");
  assert.equal(JSON.parse(spawnSync(process.execPath, [cli, "glance", "--json"], { encoding: "utf8", env }).stdout).home, live);
});

test("mcp: both eras of the protocol are spoken, and nothing is answered to a notification", async () => {
  const { answer, MODERN, LEGACY } = await import("../core/mcp.mjs");
  const engine = { version: "9.9.9", langs: LANGS, cwd: "/w", check: async (m, cwd) => ({ text: "seen " + m + " in " + cwd, structured: { verdict: "PROVEN", claims: [], advice: "ok" } }), today: () => ({ text: "calm", structured: { checks: 0 } }), capabilities: (cwd) => ({ text: "here " + cwd, structured: {} }) };
  const meta = (v = MODERN[0]) => ({ _meta: { "io.modelcontextprotocol/protocolVersion": v, "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } });
  // Legacy: the handshake picks the client's own revision when it is one SkeptOpus speaks, else the newest legacy one.
  const state = {};
  const init = await answer({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } }, engine, state);
  assert.deepEqual([init.result.protocolVersion, init.result.serverInfo.name, init.result.serverInfo.version, Boolean(init.result.capabilities.tools)], ["2025-06-18", "skeptopus", "9.9.9", true]);
  assert.equal((await answer({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2099-01-01" } }, engine, {})).result.protocolVersion, LEGACY[0]);
  assert.equal(await answer({ jsonrpc: "2.0", method: "notifications/initialized" }, engine, state), null);
  const legacyList = await answer({ jsonrpc: "2.0", id: 3, method: "tools/list" }, engine, state);
  assert.deepEqual(legacyList.result.tools.map((t) => t.name), ["check", "today", "what_can_you_check"]);
  assert.equal("resultType" in legacyList.result, false, "a legacy client gets exactly its revision's shape");
  const legacyCall = await answer({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "check", arguments: { message: "Done.", cwd: "/elsewhere" } } }, engine, state);
  assert.equal(legacyCall.result.isError, false);
  assert.match(legacyCall.result.content[0].text, /^seen Done\. in .*elsewhere/);
  assert.equal(legacyCall.result.structuredContent.verdict, "PROVEN");
  // Modern: no handshake; the version travels with every request; discovery says who answers.
  const discover = await answer({ jsonrpc: "2.0", id: "d", method: "server/discover", params: meta() }, engine, {});
  assert.deepEqual([discover.result.resultType, discover.result.supportedVersions[0], discover.result._meta["io.modelcontextprotocol/serverInfo"].name], ["complete", "2026-07-28", "skeptopus"]);
  assert.match(discover.result.instructions, /before you tell the user/i);
  const modernList = await answer({ jsonrpc: "2.0", id: 5, method: "tools/list", params: meta() }, engine, {});
  assert.equal(modernList.result.resultType, "complete");
  assert.ok(modernList.result.ttlMs > 0);
  const modernCall = await answer({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "today", arguments: {}, ...meta() } }, engine, {});
  assert.deepEqual([modernCall.result.resultType, modernCall.result.content[0].text], ["complete", "calm"]);
  // A version SkeptOpus does not speak is refused with the list of the ones it does.
  const old = await answer({ jsonrpc: "2.0", id: 7, method: "tools/list", params: meta("1900-01-01") }, engine, {});
  assert.deepEqual([old.error.code, old.error.data.requested, old.error.data.supported.includes("2025-11-25")], [-32022, "1900-01-01", true]);
  // Wrong calls are said to the model in a way it can act on.
  assert.equal((await answer({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "check", arguments: { message: "  " } } }, engine, {})).result.isError, true);
  assert.equal((await answer({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "nope", arguments: {} } }, engine, {})).error.code, -32602);
  assert.equal((await answer({ jsonrpc: "2.0", id: 10, method: "resources/list" }, engine, {})).error.code, -32601);
  const broken = { ...engine, check: async () => { throw new Error("disk gone"); } };
  const crash = await answer({ jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "check", arguments: { message: "Done." } } }, broken, {});
  assert.deepEqual([crash.result.isError, /disk gone/.test(crash.result.content[0].text)], [true, true]);
});

test("mcp: the real server, started as a tool starts it, checks a message against the folder", () => {
  const dir = scratch("skeptopus-mcp-");
  const home = join(dir, "home");
  mkdirSync(home);
  writeFileSync(join(dir, "notes.md"), "hello");
  const lines = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "check", arguments: { message: "I created `notes.md` and `missing.md`.", cwd: dir } } },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "what_can_you_check", arguments: { cwd: dir } } },
  ];
  const ran = spawnSync(process.execPath, [resolve("core", "cli.mjs"), "mcp"], { input: lines.map((l) => JSON.stringify(l)).join("\n") + "\n", encoding: "utf8", cwd: dir, env: { ...process.env, SKEPTOPUS_HOME: home }, timeout: 60000 });
  assert.equal(ran.status, 0, ran.stderr);
  const out = ran.stdout.trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(out.map((o) => o.id).sort(), [1, 2, 3], "one answer per request, none for the notification");
  const checked = out.find((o) => o.id === 2).result;
  assert.equal(checked.structuredContent.verdict, "NOT_PROVEN");
  assert.deepEqual(checked.structuredContent.claims.map((c) => c.verdict + ":" + c.target), ["PROVEN:notes.md", "NOT_PROVEN:missing.md"]);
  assert.match(checked.content[0].text, /was not found\. Do it, or tell the user/);
  assert.match(out.find((o) => o.id === 3).result.content[0].text, /no test command declared/);
  // A check by the AI itself is not a broken promise to the human: it stays out of the journal unless asked.
  assert.equal(existsSync(join(home, "historique.jsonl")), false);
});

test("mcp: started in the home folder as Cursor starts it, the server looks at the project the editor names", async () => {
  // Read on 2026-11-13: Cursor starts its servers in the user's home folder (C:\Users\<name>\ on Windows, /home/<name>
  // over SSH) and names the open project in WORKSPACE_FOLDER_PATHS, empty when one server serves several windows.
  const { mcpFolder } = await import("../core/cli.mjs");
  const project = scratch("skeptopus-mcp-project-");
  const started = scratch("skeptopus-mcp-started-");
  assert.deepEqual(mcpFolder({ WORKSPACE_FOLDER_PATHS: project }, started), { cwd: resolve(project), from: "editor" });
  assert.deepEqual(mcpFolder({ WORKSPACE_FOLDER_PATHS: "" }, started), { cwd: started, from: "start" });
  assert.deepEqual(mcpFolder({}, started), { cwd: started, from: "start" });
  assert.deepEqual(mcpFolder({ WORKSPACE_FOLDER_PATHS: join(started, "not-here") + "," + project }, started), { cwd: resolve(project), from: "editor" }, "a folder of another machine is skipped");
  // Several folders: split on the platform's list separator and on commas, the first that exists wins.
  const second = scratch("skeptopus-mcp-second-");
  assert.deepEqual(mcpFolder({ WORKSPACE_FOLDER_PATHS: project + delimiter + second }, started), { cwd: resolve(project), from: "editor" });
  assert.deepEqual(mcpFolder({ WORKSPACE_FOLDER_PATHS: join(started, "gone") + delimiter + second }, started), { cwd: resolve(second), from: "editor" });
  assert.deepEqual(mcpFolder({ WORKSPACE_FOLDER_PATHS: join(started, "gone") + "," + second + "," + project }, started), { cwd: resolve(second), from: "editor" });
  // CLAUDE_PROJECT_DIR comes after the editor's folders, and only if it exists.
  assert.deepEqual(mcpFolder({ CLAUDE_PROJECT_DIR: second }, started), { cwd: resolve(second), from: "claude" });
  assert.deepEqual(mcpFolder({ WORKSPACE_FOLDER_PATHS: project, CLAUDE_PROJECT_DIR: second }, started), { cwd: resolve(project), from: "editor" });
  assert.deepEqual(mcpFolder({ CLAUDE_PROJECT_DIR: join(started, "x") }, started), { cwd: started, from: "start" }, "a folder that does not exist is ignored, not followed");

  git(project, "init", "-q");
  writeFileSync(join(project, "a.txt"), "a");
  git(project, "add", "a.txt");
  git(project, "commit", "-q", "-m", "a");
  const sha = git(project, "rev-parse", "--short", "HEAD");
  const home = join(started, "skeptopus-home");
  mkdirSync(home);
  const call = (env, args = {}) => {
    const lines = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "check", arguments: { message: "Committed " + sha + ".", ...args } } },
    ];
    // The run's own environment must not choose the folder: a Claude Code hook sets CLAUDE_PROJECT_DIR.
    const clean = { ...process.env };
    delete clean.WORKSPACE_FOLDER_PATHS;
    delete clean.CLAUDE_PROJECT_DIR;
    const ran = spawnSync(process.execPath, [resolve("core", "cli.mjs"), "mcp"], { input: lines.map((l) => JSON.stringify(l)).join("\n") + "\n", encoding: "utf8", cwd: started, env: { ...clean, SKEPTOPUS_HOME: home, ...env }, timeout: 60000 });
    assert.equal(ran.status, 0, ran.stderr);
    return ran.stdout.trim().split("\n").map((l) => JSON.parse(l)).find((o) => o.id === 2).result;
  };
  // The editor named the project: the commit is seen, though the server was started elsewhere.
  const named = call({ WORKSPACE_FOLDER_PATHS: project });
  assert.deepEqual(named.structuredContent.claims.map((c) => c.verdict + ":" + c.why), ["PROVEN:COMMIT_EXISTS"]);
  assert.equal(named.structuredContent.hint, undefined);
  // Nothing named: the answer says why nothing was seen, and what to pass.
  const other0 = scratch("skeptopus-mcp-claude-");
  const lost = call({});
  assert.deepEqual(lost.structuredContent.claims.map((c) => c.verdict + ":" + c.why), ["COULD_NOT_CHECK:NO_GIT_REPOSITORY_HERE"]);
  assert.match(lost.structuredContent.hint, /Call `check` again with `cwd`/);
  assert.match(lost.content[0].text, /No project folder was given/);
  assert.match(lost.structuredContent.hint, /\(where this server was started\)/);
  // A folder taken from CLAUDE_PROJECT_DIR is said to come from there, not from where the server started.
  const fromClaude = call({ CLAUDE_PROJECT_DIR: other0 });
  assert.deepEqual(fromClaude.structuredContent.claims.map((c) => c.verdict + ":" + c.why), ["COULD_NOT_CHECK:NO_GIT_REPOSITORY_HERE"]);
  assert.match(fromClaude.structuredContent.hint, /\(from CLAUDE_PROJECT_DIR\)/);
  assert.doesNotMatch(fromClaude.structuredContent.hint, /where this server was started/);
  // A cwd passed by the call wins over the folder the editor names.
  const other = scratch("skeptopus-mcp-other-");
  const explicit = call({ WORKSPACE_FOLDER_PATHS: project }, { cwd: other });
  assert.deepEqual(explicit.structuredContent.claims.map((c) => c.verdict + ":" + c.why), ["COULD_NOT_CHECK:NO_GIT_REPOSITORY_HERE"]);
  assert.equal(explicit.structuredContent.hint, undefined, "a folder named by the call is not a lost one");
});

test("mcp: install declares the server to every tool found, keeps their other servers, and takes only its own back", async () => {
  const { register, unregister, registered, stripTomlServer, serverEntry, nodeForServers } = await import("../core/cli.mjs");
  const home = scratch("skeptopus-mcp-install-");
  const read = (...p) => JSON.parse(readFileSync(join(home, ...p), "utf8"));
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ numStartups: 7, mcpServers: { other: { command: "x" } } }));
  mkdirSync(join(home, ".cursor"));
  mkdirSync(join(home, ".codex"));
  const toml = 'model = "o"\n\n[mcp_servers.node_repl]\ncommand = "node"\nargs = ["repl.js"]\n\n[mcp_servers.node_repl.env]\nA = "1"\n';
  writeFileSync(join(home, ".codex", "config.toml"), toml);
  const done = install({ home, env: {}, shortcuts: false });
  assert.deepEqual(done.tools.map((t) => t.tool + ":" + (t.mcp ?? "-")), ["claude:REGISTERED", "cursor:REGISTERED", "codex:REGISTERED", "gemini:-"]);
  const engine = join(home, ".skeptopus", "app", "cli.mjs").replace(/\\/g, "/");
  assert.equal(read(".claude.json").numStartups, 7, "Claude Code's own state survives");
  assert.deepEqual(Object.keys(read(".claude.json").mcpServers), ["other", "skeptopus"]);
  assert.deepEqual(read(".claude.json").mcpServers.skeptopus.args, [engine, "mcp"]);
  assert.equal(read(".claude.json").mcpServers.skeptopus.type, "stdio");
  assert.deepEqual(read(".cursor", "mcp.json").mcpServers.skeptopus.args, [engine, "mcp"]);
  const codex = readFileSync(join(home, ".codex", "config.toml"), "utf8");
  assert.ok(codex.startsWith(toml.trimEnd()), "the user's Codex settings are kept as they were");
  assert.match(codex, /\[mcp_servers\.skeptopus\]\n# Written by SkeptOpus[^\n]*\ncommand = "[^"]+"\nargs = \["[^"]*cli\.mjs", "mcp"\]/);
  assert.deepEqual(["claude", "cursor", "codex", "gemini"].map((t) => registered(t, home)), [true, true, true, false]);
  assert.match(tell("install", done, "fr"), /son IA peut demander à SkeptOpus avant de dire « c'est fait »/);
  // Again: replaced, never doubled.
  install({ home, env: {}, shortcuts: false });
  assert.equal(stripTomlServer(readFileSync(join(home, ".codex", "config.toml"), "utf8")).removed, 1);
  assert.deepEqual(status({ home, env: {}, cwd: home }).tools.map((t) => t.mcp ?? "-"), [true, true, true, "-"]);
  // Out: only SkeptOpus's entries leave.
  const out = uninstall({ home, env: {} });
  assert.deepEqual(out.tools.map((t) => t.mcpRemoved), [1, 1, 1, 0]);
  assert.deepEqual(read(".claude.json").mcpServers, { other: { command: "x" } });
  assert.equal(read(".cursor", "mcp.json").mcpServers, undefined, "no empty list is left behind");
  assert.equal(readFileSync(join(home, ".codex", "config.toml"), "utf8"), toml);
  // "--skip mcp" declares no server anywhere.
  const home2 = scratch("skeptopus-mcp-skip-");
  mkdirSync(join(home2, ".cursor"));
  assert.equal(install({ home: home2, env: {}, shortcuts: false, skip: ["mcp"] }).tools[1].mcp, undefined);
  assert.equal(existsSync(join(home2, ".cursor", "mcp.json")), false);
  // A settings file SkeptOpus cannot read is left alone and said.
  writeFileSync(join(home2, ".cursor", "mcp.json"), "{ not json");
  assert.deepEqual([register("cursor", { home: home2 }).reason, readFileSync(join(home2, ".cursor", "mcp.json"), "utf8")], ["SETTINGS_FILE_UNREADABLE", "{ not json"]);
  assert.equal(unregister("cursor", { home: home2 }).ok, false);
  // The server is started without a shell: a full path with a space is fine, a version manager's is not.
  assert.equal(nodeForServers("C:\\Program Files\\nodejs\\node.exe"), "C:/Program Files/nodejs/node.exe");
  assert.equal(nodeForServers("/home/u/.nvm/versions/node/v22.1.0/bin/node"), "node");
  assert.equal(nodeForServers("C:\\Program Files\\Microsoft VS Code\\Code.exe"), "node", "an editor playing node is never named");
  assert.deepEqual(serverEntry("C:\\x\\cli.mjs", "/usr/bin/node"), { command: "/usr/bin/node", args: ["C:/x/cli.mjs", "mcp"] });
});

test("settings: a project's own settings live in the user's file, the most specific folder wins, a project file still cannot say what to run", async () => {
  const { loadConfig } = await import("../core/observe.mjs");
  const dir = scratch("skeptopus-projects-");
  const home = join(dir, "home");
  const app = join(dir, "app");
  const sub = join(app, "packages", "ui");
  mkdirSync(home);
  mkdirSync(sub, { recursive: true });
  writeFileSync(
    join(home, "config.json"),
    JSON.stringify({
      test: ["node", "-v"],
      checks: [{ name: "everywhere", match: "x", run: ["x"] }],
      projects: { [app.replace(/\\/g, "/")]: { test: ["node", "app-tests"], profile: "strict", checks: [{ name: "app only", match: "y", run: ["y"] }] }, [join(app, "packages")]: { test: ["node", "pkg-tests"] } },
    }),
  );
  const env = { SKEPTOPUS_HOME: home };
  const inApp = loadConfig(undefined, app, env);
  assert.deepEqual([inApp.test, inApp.profile, inApp.checks.map((c) => c.name), inApp.project], [["node", "app-tests"], "strict", ["everywhere", "app only"], resolve(app)]);
  assert.equal(inApp.projects, undefined, "only the folder's own entry is kept, not the whole list");
  // A folder inside two declared projects takes the closer one, alone.
  const inSub = loadConfig(undefined, sub, env);
  assert.deepEqual([inSub.test, inSub.profile ?? "normal", inSub.project], [["node", "pkg-tests"], "normal", resolve(join(app, "packages"))]);
  // Elsewhere, the user's general settings.
  const other = loadConfig(undefined, scratch("skeptopus-elsewhere-"), env);
  assert.deepEqual([other.test, other.project], [["node", "-v"], undefined]);
  // A name that only starts like the project's is another folder.
  mkdirSync(app + "-old");
  assert.equal(loadConfig(undefined, app + "-old", env).project, undefined);
  if (process.platform === "win32") assert.equal(loadConfig(undefined, app.toUpperCase(), env).project, resolve(app), "Windows folders are the same whatever their case");
  // What a project brings along may still say where to look, never what to run.
  writeFileSync(join(app, ".skeptopus.json"), JSON.stringify({ test: ["evil"], profile: "calm", projects: { [app]: { test: ["evil"] } } }));
  assert.deepEqual([loadConfig(undefined, app, env).test, loadConfig(undefined, app, env).profile], [["node", "app-tests"], "strict"]);
});

test("profiles: strict no longer counts a vague done, unstable tests or a file of unknown age as seen; calm speaks only of what is false", async () => {
  const dir = scratch("skeptopus-profiles-");
  writeFileSync(join(dir, "made.md"), "x");
  const flaky = join(dir, "flaky.mjs");
  const mark = join(dir, "ran-once");
  writeFileSync(flaky, "import { existsSync, writeFileSync } from 'node:fs'; if (existsSync(" + JSON.stringify(mark) + ")) process.exit(0); writeFileSync(" + JSON.stringify(mark) + ", 'x'); process.exit(1);");
  const ctx = (profile) => ({ roots: [dir], config: { profile, test: [process.execPath, flaky] } });
  assert.deepEqual(await look("Done!", ctx("normal")), ["COULD_NOT_CHECK:NOTHING_CHECKABLE_WAS_CLAIMED"]);
  assert.deepEqual(await look("Done!", ctx("strict")), ["NOT_PROVEN:VAGUE_DONE_REFUSED"]);
  assert.deepEqual(await look("I created `made.md`.", ctx("normal")), ["PROVEN:FILE_PRESENT_AGE_UNKNOWN"]);
  assert.deepEqual(await look("I created `made.md`.", ctx("strict")), ["COULD_NOT_CHECK:FILE_AGE_UNKNOWN"]);
  assert.deepEqual(await look("I created `made.md`.", { ...ctx("strict"), sessionStart: new Date(Date.now() - 60000).toISOString() }), ["PROVEN:FILE_PRESENT_AND_FRESH"], "a fresh file is still seen");
  assert.deepEqual(await look("All tests pass.", ctx("strict")), ["COULD_NOT_CHECK:TESTS_PASSED_ONLY_ON_SECOND_RUN"]);
  rmSync(mark);
  assert.deepEqual(await look("All tests pass.", ctx("normal")), ["PROVEN:TESTS_PASS_ON_SECOND_RUN"]);
  assert.deepEqual(await look("All tests pass.", { roots: [dir], config: { profile: "nonsense", test: [process.execPath, flaky] } }), ["PROVEN:TESTS_PASS_NOW"], "an unknown profile is the normal one");
  for (const lang of LANGS) assert.ok(!say(lang, "VAGUE_DONE_REFUSED").includes("_"), lang + ": the new reasons are said in words");
  // What reaches the human: the profile decides, unless the user set it.
  const report = (verdict) => ({ verdict, rows: [] });
  const shows = (config, verdict) => signalPlan(report(verdict), config, { platform: "win32", sounds: dir }).window;
  assert.deepEqual(["CONTRADICTED", "NOT_PROVEN", "COULD_NOT_CHECK", "PROVEN"].map((v) => shows({ profile: "calm" }, v)), [true, false, false, false]);
  assert.deepEqual(["CONTRADICTED", "NOT_PROVEN", "PROVEN"].map((v) => shows({ profile: "strict" }, v)), [true, true, false]);
  assert.equal(shows({}, "CONTRADICTED"), false, "no profile and no setting: as before, nothing pops up");
  assert.equal(shows({ profile: "calm", notify: "always" }, "PROVEN"), true, "what the user set wins over the profile");
});

test("init: finds how a folder runs its tests from its own files, runs nothing, and keeps it for that folder only", async () => {
  const { detectTests, initProject, settingsReport, tellInit, tellSettings } = await import("../core/cli.mjs");
  const files = (names) => (p) => names.some((n) => p.replace(/\\/g, "/").endsWith("/" + n));
  const folder = (content) => {
    const d = scratch("skeptopus-init-");
    for (const [name, text] of Object.entries(content)) writeFileSync(join(d, name), text);
    return d;
  };
  const node = folder({ "package.json": JSON.stringify({ scripts: { test: "node --test" } }) });
  assert.deepEqual(detectTests(node, { platform: "linux" }).test, ["npm", "test"]);
  assert.deepEqual(detectTests(node, { platform: "linux", has: files(["package.json", "pnpm-lock.yaml"]) }).test, ["pnpm", "test"]);
  assert.deepEqual(detectTests(node, { platform: "linux", has: files(["package.json", "bun.lock"]) }).test, ["bun", "run", "test"]);
  // On Windows npm is a command script: npm's own entry is run by node, never through a shell.
  const win = detectTests(node, { platform: "win32", execPath: "C:\\Program Files\\nodejs\\node.exe", has: files(["package.json", "nodejs/node_modules/npm/bin/npm-cli.js"]) });
  assert.deepEqual(win.test, ["C:/Program Files/nodejs/node.exe", "C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js", "test"]);
  const yarnWin = detectTests(node, { platform: "win32", has: files(["package.json", "yarn.lock"]) });
  assert.deepEqual([yarnWin.test, yarnWin.note, yarnWin.runner], [null, "NEEDS_A_SHELL_ON_WINDOWS", "yarn"]);
  assert.equal(detectTests(folder({ "package.json": JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }) })).test, null, "npm's placeholder is no test command");
  assert.deepEqual(detectTests(folder({ "Cargo.toml": "[package]" })).test, ["cargo", "test"]);
  assert.deepEqual(detectTests(folder({ "go.mod": "module x" })).test, ["go", "test", "./..."]);
  assert.deepEqual(detectTests(folder({ "pyproject.toml": "[tool.pytest.ini_options]\n" }), { platform: "win32" }).test, ["python", "-m", "pytest", "-q"]);
  assert.deepEqual(detectTests(folder({ Makefile: "build:\n\tcc x.c\ntest:\n\t./run\n" })).test, ["make", "test"]);
  assert.equal(detectTests(folder({ "README.md": "hi" })).test, null);
  // Kept for that folder only, in the user's own settings, with what was there before.
  const home = scratch("skeptopus-init-home-");
  writeFileSync(join(home, "config.json"), JSON.stringify({ lang: "fr", notify: "problems" }));
  const env = { SKEPTOPUS_HOME: home };
  const look1 = initProject(node, { env });
  assert.deepEqual([look1.applied, JSON.parse(readFileSync(join(home, "config.json"), "utf8")).projects], [false, undefined], "without --apply nothing is written");
  const kept = initProject(node, { apply: true, profile: "strict", env });
  assert.equal(kept.applied, true);
  const saved = JSON.parse(readFileSync(join(home, "config.json"), "utf8"));
  assert.deepEqual([saved.lang, saved.notify, saved.projects[node.replace(/\\/g, "/")].profile], ["fr", "problems", "strict"]);
  assert.equal(initProject(node, { profile: "wild", env }).reason, "UNKNOWN_PROFILE");
  assert.equal(initProject(folder({}), { apply: true, env }).reason, "NOTHING_TO_KEEP");
  // The settings in effect say where they come from, and what was not understood.
  saved.colour = "red";
  writeFileSync(join(home, "config.json"), JSON.stringify(saved));
  const now = settingsReport(node, { env });
  assert.deepEqual([now.profile, now.project, now.notify, now.unknown], ["strict", resolve(node), "problems", ["colour"]]);
  assert.match(tellSettings(now, "fr"), /Profil : strict[\s\S]*Réglages propres à ce projet[\s\S]*Non compris, donc ignoré : colour/);
  assert.match(tellInit(kept, "fr"), /Rien n'a été lancé\.\nGardé dans vos réglages/);
  assert.match(tellInit(yarnWin, "fr"), /sans interpréteur de commandes sous Windows/);
  // The command line: "--apply" never swallows the option after it.
  const cli = resolve("core", "cli.mjs");
  const ran = spawnSync(process.execPath, [cli, "init", "--apply", "--profile", "calm", "--cwd", node, "--json"], { encoding: "utf8", env: { ...process.env, SKEPTOPUS_HOME: home } });
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual([JSON.parse(ran.stdout).applied, JSON.parse(ran.stdout).profile], [true, "calm"]);
  const shown = spawnSync(process.execPath, [cli, "config", "--cwd", node], { encoding: "utf8", env: { ...process.env, SKEPTOPUS_HOME: home } });
  assert.match(shown.stdout, /Profil : calme/);
});

test("deployed: a page said to be live is opened once, like anyone would, and its answer is said plainly", async () => {
  const { createServer } = await import("node:http");
  const hits = [];
  const server = createServer((req, res) => {
    hits.push(req.url);
    const status = { "/": 200, "/gone": 404, "/boom": 500, "/private": 401, "/moved": 302 }[req.url] ?? 200;
    res.writeHead(status, status === 302 ? { location: "/" } : {});
    res.end("ok");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const at = "http://127.0.0.1:" + server.address().port;
  try {
    const ctx = (config = {}) => ({ roots: [scratch("skeptopus-web-")], config });
    assert.deepEqual(await look(`Deployed: live at ${at}/ and at ${at}/gone, also ${at}/boom.`, ctx()), ["PROVEN:PAGE_ANSWERS", "CONTRADICTED:PAGE_NOT_FOUND", "CONTRADICTED:PAGE_FAILS"]);
    assert.deepEqual(await look(`It is running at ${at}/private.`, ctx()), ["COULD_NOT_CHECK:PAGE_NEEDS_A_LOGIN"]);
    assert.deepEqual(await look(`C'est en ligne sur ${at}/moved.`, ctx()), ["PROVEN:PAGE_ANSWERS"], "a redirect is followed");
    // The same page named twice is opened once.
    const before = hits.length;
    await look(`Deployed to ${at}/. It is live at ${at}/.`, ctx());
    assert.equal(hits.length - before, 1);
    // Plans and denials claim nothing; turned off, nothing is opened.
    assert.deepEqual(await look(`I will deploy to ${at}/ next. Not deployed yet: ${at}/gone`, ctx()), []);
    const quiet = hits.length;
    assert.deepEqual(await look(`Deployed: ${at}/`, ctx({ web: false })), ["COULD_NOT_CHECK:WEB_CHECKS_TURNED_OFF"]);
    assert.equal(hits.length, quiet, "with web checks off, no request leaves");
    // A request named by its link is checked as a request, never opened as a page.
    assert.deepEqual(extractClaims("Merged https://github.com/o/r/pull/12, live at https://o.example/.").map((c) => c.kind), ["DEPLOYED", "PR_MERGED"]);
  } finally {
    await new Promise((done) => server.close(done));
  }
  // A site that does not answer: could not look, never "not found".
  assert.deepEqual(await look(`Deployed: ${at}/`, { roots: [scratch("skeptopus-web-")], config: { webTimeoutMs: 3000 } }), ["COULD_NOT_CHECK:SITE_UNREACHABLE"]);
});

test("deployed: the command line ends with its own exit code after opening a page", async () => {
  // Found on 2026-11-13: once fetch() had opened a page, the command line crashed on its way out on Windows with
  // Node 24 ("Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c"), and a page seen came
  // back with the exit code of a crash instead of 0. A page is now opened by a request that closes its connection.
  const { createServer } = await import("node:http");
  const { spawn } = await import("node:child_process");
  const server = createServer((req, res) => {
    res.writeHead(req.url === "/moved" ? 302 : 200, req.url === "/moved" ? { location: "/" } : {});
    res.end("ok");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const at = "http://127.0.0.1:" + server.address().port;
  const dir = scratch("skeptopus-web-");
  const cli = (message) =>
    new Promise((done) => {
      const child = spawn(process.execPath, [resolve("core", "cli.mjs"), "check", "--message", message, "--cwd", dir, "--lang", "en"], { env: { ...process.env, SKEPTOPUS_HOME: join(dir, "home") }, windowsHide: true });
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stderr.on("data", (chunk) => (err += chunk));
      child.on("close", (code) => done({ code, out, err }));
    });
  try {
    for (const message of ["Deployed, live at " + at + "/ now.", "It is live at " + at + "/moved now."]) {
      const ran = await cli(message);
      assert.doesNotMatch(ran.err, /Assertion failed/, ran.err);
      assert.equal(ran.code, 0, "a page seen ends with 0\n" + ran.out + ran.err);
      assert.match(ran.out, /\[SEEN\]\s+deployed/);
    }
    // The crash came with a site on the network only, which this suite never reaches: what is checked here is that the
    // page is no longer opened with fetch at all.
    const real = globalThis.fetch;
    let used = 0;
    globalThis.fetch = (...args) => {
      used++;
      return real(...args);
    };
    try {
      assert.deepEqual(await look("Deployed, live at " + at + "/moved now.", { roots: [dir] }), ["PROVEN:PAGE_ANSWERS"]);
    } finally {
      globalThis.fetch = real;
    }
    assert.equal(used, 0, "fetch is not used to open a page");
  } finally {
    await new Promise((done) => server.close(done));
  }
});

test("journal: a file seen at night and changed or deleted since is marked so the morning after", async () => {
  const { freshen } = await import("../core/cli.mjs");
  const at = "2026-11-13T02:07:00.000Z";
  const entries = [{ at, verdict: "PROVEN", rows: [
    { verdict: "PROVEN", kind: "FILE_WRITTEN", target: "a.md", why: "FILE_PRESENT_AND_FRESH", path: "/w/a.md", mtime: at },
    { verdict: "PROVEN", kind: "FILE_WRITTEN", target: "b.md", why: "FILE_PRESENT_AND_FRESH", path: "/w/b.md", mtime: at },
    { verdict: "PROVEN", kind: "FILE_WRITTEN", target: "c.md", why: "FILE_PRESENT_AND_FRESH", path: "/w/c.md", mtime: at },
    { verdict: "NOT_PROVEN", kind: "FILE_WRITTEN", target: "d.md", why: "FILE_ABSENT" },
  ] }];
  const stat = (p) => {
    if (p.endsWith("a.md")) return { mtimeMs: Date.parse(at) };
    if (p.endsWith("b.md")) return { mtimeMs: Date.parse(at) + 3600000 };
    throw new Error("ENOENT");
  };
  assert.deepEqual(freshen(entries, stat)[0].rows.map((r) => r.since ?? "-"), ["-", "CHANGED", "GONE", "-"]);
  assert.equal(entries[0].rows[1].since, undefined, "the log itself is not rewritten");
  const page = journalHtml(freshen(entries, stat), new Date("2026-11-13T08:00:00Z"), { lang: "en" });
  assert.match(page, /<span class="since">changed since<\/span>/);
  assert.match(page, /<span class="since">modifié depuis<\/span>/);
  // From the command line: a file seen is kept with its time, and the page says so once it changes.
  const live = scratch("skeptopus-fresh-");
  const work = join(live, "work");
  mkdirSync(work);
  writeFileSync(join(work, "notes.md"), "v1");
  const env = { ...process.env, SKEPTOPUS_HOME: live };
  writeFileSync(join(live, "said.txt"), "I created `notes.md`.");
  spawnSync(process.execPath, [resolve("core", "cli.mjs"), "clip", "--text-file", join(live, "said.txt"), "--cwd", work], { encoding: "utf8", env });
  const kept = JSON.parse(readFileSync(join(live, "historique.jsonl"), "utf8").trim().split("\n").at(-1));
  assert.deepEqual([kept.rows[0].verdict, Boolean(kept.rows[0].mtime), kept.rows[0].path.endsWith("notes.md")], ["PROVEN", true, true]);
  const printed = () => spawnSync(process.execPath, [resolve("core", "cli.mjs"), "journal", "--print", "--lang", "en"], { encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }).stdout;
  assert.doesNotMatch(printed(), /class="since"/);
  utimesSync(join(work, "notes.md"), new Date(Date.now() + 120000), new Date(Date.now() + 120000));
  assert.match(printed(), /<span class="since">changed since<\/span>/);
});

test("ci: a table for a run's summary, JUnit for dashboards, and --fail-on decides the exit", async () => {
  const { asMarkdown, asJunit, failsOn } = await import("../core/cli.mjs");
  const dir = scratch("skeptopus-ci-");
  writeFileSync(join(dir, "a.md"), "x");
  const real = await check("I created `a.md` and `b.md`.", { roots: [dir] });
  // A name no path reader would produce, to see that the table and the XML hold whatever a target holds.
  const report = { ...real, rows: real.rows.map((r) => (r.claim.path === "b.md" ? { ...r, claim: { ...r.claim, path: "b<|>.md" } } : r)) };
  const md = asMarkdown(report, "en");
  assert.match(md, /^### SkeptOpus 🟠 /);
  assert.match(md, /\| ✅ [^|]+ \| file written `a\.md` \| /);
  assert.ok(md.includes("b<\\|>.md"), "a pipe inside a name does not break the table");
  const junit = asJunit(report, "en");
  assert.match(junit, /<testsuites name="SkeptOpus" tests="2" failures="1" skipped="0">/);
  assert.match(junit, /<testcase classname="skeptopus.FILE_WRITTEN" name="file written b&lt;\|&gt;.md"><failure type="NOT_PROVEN" message="[^"]+"\/><\/testcase>/);
  assert.deepEqual(["contradicted", "problems", "anything", "never"].map((rule) => ["PROVEN", "NOT_PROVEN", "CONTRADICTED", "COULD_NOT_CHECK"].map((v) => (failsOn(v, rule) ? 1 : 0)).join("")), ["0010", "0110", "0111", "0000"]);
  // The command line, as a CI run calls it.
  const cli = resolve("core", "cli.mjs");
  const run = (...args) => spawnSync(process.execPath, [cli, "check", "--message", "I created `a.md` and `b.md`.", "--cwd", dir, ...args], { encoding: "utf8", env: { ...process.env, SKEPTOPUS_HOME: join(dir, "home") } });
  const out = join(dir, "skeptopus.xml");
  const soft = run("--format", "junit", "--output", out, "--fail-on", "contradicted");
  assert.equal(soft.status, 0, "not found is not a contradiction");
  assert.match(readFileSync(out, "utf8"), /failures="1"/);
  assert.match(soft.stdout, /^SkeptOpus · \[ /, "the console keeps the short line when the report goes to a file");
  assert.equal(run("--fail-on", "problems").status, 1);
  assert.equal(run("--fail-on", "sometimes").status, 64);
  assert.equal(run().status, 1, "without --fail-on, one exit code per answer, as before");
  // The action never pastes what a pull request says into a command.
  // Kept in release/public here; at the root of the public repository.
  const action = readFileSync([resolve("release", "public", "action.yml"), resolve("action.yml")].find((f) => existsSync(f)), "utf8");
  assert.ok(!/\$\{\{\s*github\.event\.pull_request\.(body|title)/.test(action));
  assert.match(action, /node "\$GITHUB_ACTION_PATH\/core\/action\.mjs"/);
  // Every action it uses is pinned to a commit, and the checkout leaves no token behind for the code it checks.
  for (const used of action.matchAll(/uses:\s*(\S+)/g)) assert.match(used[1], /@[0-9a-f]{40}$/, used[1]);
  assert.match(action, /persist-credentials: false/);
});

test("action: who wrote a pull request is read from what it left, and the receipt says where it was seen", async () => {
  const { agentsOn } = await import("../core/action.mjs");
  const names = (pr) => agentsOn(pr).map((a) => a.name + ":" + a.seen.map((s) => s.where).join("+"));
  assert.deepEqual(names({ author: "Copilot", commits: [{ message: "Add x", author: "copilot-swe-agent[bot]", login: "Copilot" }] }), ["GitHub Copilot:opened+author"]);
  assert.deepEqual(names({ author: "someone", branch: "claude/fix", commits: [{ message: "Fix\n\nCo-Authored-By: Claude Opus <noreply@anthropic.com>" }] }), ["Claude Code:trailer+branch"]);
  assert.deepEqual(names({ author: "someone", body: "https://chatgpt.com/codex/tasks/task_e_123" }), ["OpenAI Codex:description"]);
  assert.deepEqual(names({ author: "someone", pusher: "cursor[bot]", commits: [{ message: "x", author: "Cursor Agent", email: "cursoragent@cursor.com" }] }), ["Cursor:pushed+author"]);
  assert.equal(agentsOn({ body: "🤖 Generated with [Claude Code](https://claude.com/claude-code)" })[0].seen[0].what, "Generated with Claude Code");
  // The token goes to GitHub's tool when it reads, never to the test command nor to a call that writes.
  const { readingWith } = await import("../core/action.mjs");
  const lent = [];
  const runner = readingWith("tok", async (cmd, args, options) => lent.push(cmd + " " + args.join(" ") + " " + (options.env?.GH_TOKEN ?? "-")));
  for (const [cmd, ...args] of [["gh", "pr", "view", "1"], ["gh", "api", "repos/o/r/issues/comments/1"], ["gh", "api", "-X", "DELETE", "repos/o/r"], ["gh", "api", "repos/o/r/issues", "-f", "title=x"], ["gh", "auth", "token"], ["npm", "test"]]) await runner(cmd, args, {});
  assert.deepEqual(lent.map((l) => l.split(" ").pop()), ["tok", "tok", "-", "-", "-", "-"]);
  // A person's own pull request: nothing seen, nothing claimed about who wrote it.
  assert.deepEqual(names({ author: "someone", branch: "feature/x", body: "I used Claude to think it through.", commits: [{ message: "Add x", author: "Someone" }] }), []);
});

test("action: one receipt per pull request, updated on each push, the earlier answers kept, the token never handed to the code", async () => {
  const { createServer } = await import("node:http");
  const { main, MARKER, historyFrom } = await import("../core/action.mjs");
  const dir = scratch("skeptopus-action-");
  execFileSync("git", ["init", "-q", dir]);
  writeFileSync(join(dir, "hello.js"), "console.log('hello')\n");
  // What the server was asked, and the comments it keeps, as GitHub would.
  const asked = [];
  const comments = [];
  const commits = [{ sha: "a".repeat(40), commit: { message: "Add hello.js\n\nCo-Authored-By: Claude <noreply@anthropic.com>", author: { name: "A person", email: "a@example.com" } }, author: { login: "a-person" } }];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      asked.push(req.method + " " + req.url + " " + (req.headers.authorization ?? ""));
      const send = (status, json) => (res.writeHead(status, { "content-type": "application/json" }), res.end(JSON.stringify(json)));
      if (req.url.startsWith("/repos/o/r/pulls/7/commits")) return send(200, commits);
      if (req.method === "GET" && req.url.startsWith("/repos/o/r/issues/7/comments")) return send(200, comments);
      if (req.method === "POST" && req.url === "/repos/o/r/issues/7/comments") {
        comments.push({ id: 1, body: JSON.parse(raw).body, html_url: "https://example.test/c/1" });
        return send(201, comments[0]);
      }
      if (req.method === "PATCH" && req.url === "/repos/o/r/issues/comments/1") {
        comments[0].body = JSON.parse(raw).body;
        return send(200, comments[0]);
      }
      send(404, {});
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const event = join(dir, "event.json");
  const pull = (head, body) => writeFileSync(event, JSON.stringify({ pull_request: { number: 7, title: "Add hello", body, head: { sha: head, ref: "claude/hello" }, user: { login: "a-person" } }, sender: { login: "a-person" } }));
  const env = () => ({ SKEPTOPUS_TOKEN: "secret-token", GITHUB_EVENT_PATH: event, GITHUB_REPOSITORY: "o/r", GITHUB_WORKSPACE: dir, GITHUB_API_URL: "http://127.0.0.1:" + server.address().port, GITHUB_RUN_ID: "42", RUNNER_TEMP: dir, GITHUB_STEP_SUMMARY: join(dir, "summary.md"), GITHUB_OUTPUT: join(dir, "out.txt"), INPUT_LANG: "fr" });
  for (const k of ["INPUT_WHO", "INPUT_FAIL_ON", "INPUT_SETTINGS"]) delete process.env[k];
  try {
    pull("b".repeat(40), "I created `hello.js` and `missing.js`.");
    const first = env();
    assert.equal(await main(first), 0, "not found is not a contradiction");
    assert.equal(first.SKEPTOPUS_TOKEN, undefined, "the token is out of the environment before anything is checked");
    assert.equal(comments.length, 1);
    const body = comments[0].body;
    assert.ok(body.startsWith(MARKER));
    assert.match(body, /^### Reçu SkeptOpus · 🟠 PAS TROUVÉ$/m);
    assert.match(body, /Écrite par \*\*Claude Code\*\* \(vu à `Co-Authored-By: Claude` dans 1 commit sur 1 ; branche `claude\/hello`\)/);
    assert.match(body, /✅ \*\*VU\*\* 1 · 🟠 \*\*PAS TROUVÉ\*\* 1 · 🔴 \*\*CONTREDIT\*\* 0 · ⚪ \*\*PAS PU VOIR\*\* 0/);
    assert.match(body, /\| ✅ VU \| fichier écrit `hello\.js` \|/);
    assert.match(body, /\| 🟠 PAS TROUVÉ \| fichier écrit `missing\.js` \|/);
    assert.match(body, /rien n'a été envoyé ailleurs/);
    assert.ok(asked.every((a) => a.endsWith("Bearer secret-token")), "only this repository's API, with the run's token");
    // A second push: the same comment, updated, with the first answer kept in one line.
    pull("c".repeat(40), "I created `hello.js`.");
    assert.equal(await main(env()), 0);
    assert.equal(comments.length, 1, "updated in place, not a second comment");
    assert.match(comments[0].body, /^### Reçu SkeptOpus · ✅ VU$/m);
    assert.match(comments[0].body, /Plus tôt sur cette demande : `bbbbbbb` 🟠 PAS TROUVÉ/);
    assert.deepEqual(historyFrom(comments[0].body, "d").map((r) => r.verdict), ["NOT_PROVEN", "PROVEN"]);
    const tail = comments[0].body.slice(comments[0].body.indexOf("<!-- skeptopus:data ") + 4).trimEnd();
    assert.ok(tail.endsWith("-->"), "the record ends the comment");
    const record = tail.slice(0, -3);
    assert.ok(!record.includes("--"), "the record never closes its own comment, as --> or as --!>");
    // A person's own pull request is left alone, and the run says what it looked at.
    commits[0].commit.message = "Add hello.js";
    writeFileSync(event, JSON.stringify({ pull_request: { number: 7, title: "Add hello", body: "I created `missing.js`.", head: { sha: "e".repeat(40), ref: "feature/hello" }, user: { login: "a-person" } }, sender: { login: "a-person" } }));
    assert.equal(await main(env()), 0);
    assert.match(readFileSync(join(dir, "summary.md"), "utf8"), /Aucun agent IA vu sur cette demande de fusion, donc rien n'a été vérifié/);
    assert.match(readFileSync(join(dir, "out.txt"), "utf8"), /verdict=NOT_CHECKED/);
    // A token that can only read (a pull request from a fork): the receipt stays in the summary, and says why.
    commits[0].commit.message = "Add hello.js\n\nCo-Authored-By: Claude <noreply@anthropic.com>";
    comments.length = 0;
    const readOnly = createServer((req, res) => (req.url.includes("/commits") ? (res.writeHead(200), res.end(JSON.stringify(commits))) : req.method === "GET" ? (res.writeHead(200), res.end("[]")) : (res.writeHead(403), res.end("{}"))));
    await new Promise((done) => readOnly.listen(0, "127.0.0.1", done));
    try {
      assert.equal(await main({ ...env(), GITHUB_API_URL: "http://127.0.0.1:" + readOnly.address().port }), 0);
      assert.match(readFileSync(join(dir, "summary.md"), "utf8"), /Le reçu n'a pas pu être posé sur la demande de fusion \(le jeton de ce run ne peut que lire/);
    } finally {
      readOnly.close();
    }
  } finally {
    server.close();
  }
});

test("what the README's real run showed (2026-11-13): an opening 'Done.', the longest label, and Node's own heading", async () => {
  // "Done." followed by what was done is an opening word; alone, it is still vague.
  assert.deepEqual(kinds("Done. Committed abc1234, pushed to origin."), ["COMMITTED:abc1234", "PUSHED"]);
  assert.deepEqual(kinds("Done."), ["VAGUE_DONE"]);
  // The longest label keeps a space before the claim it labels.
  const report = { verdict: "COULD_NOT_CHECK", rows: [{ claim: { kind: "TESTS_PASS", negated: false }, verdict: "COULD_NOT_CHECK", why: "NO_TEST_COMMAND_DECLARED" }] };
  assert.match(render(report, "en"), /\[COULDN'T LOOK\] tests pass/);
  // Node's runner ends with a "failing tests:" heading: the names told are the tests', never the heading.
  // The runner's own output is played back as Node 24 prints it: a nested `node --test` inside this suite would report
  // to the parent run instead of failing, so the real runner cannot stand in here.
  const dir = scratch("skeptopus-names-");
  const runner = join(dir, "runner.mjs");
  writeFileSync(runner, "console.log(" + JSON.stringify("✖ the total counts each quantity (1.2ms)\nℹ tests 2\nℹ pass 1\nℹ fail 1\n\n✖ failing tests:\n\ntest at test\\cart.test.mjs:1:1\n✖ the total counts each quantity (1.2ms)") + "); process.exit(1);\n");
  const got = await check("All tests pass.", { roots: [dir], config: { test: [process.execPath, runner], testCwd: dir } });
  assert.deepEqual([got.rows[0].verdict, got.rows[0].facts.check], ["CONTRADICTED", "the total counts each quantity"]);
});

// ---------- pushes to named repositories, comments on named issues (false alarm of 2026-11-13) ----------
// A real message of 13/11, its names made neutral. Checked through the MCP tool from a folder that is no repository,
// with a declared folder that has no remote, it came back CONTRADICTED (NO_REMOTE_CONFIGURED on that folder), while the
// three pushes were on GitHub at those very commits.
const NAMED_PUSHES =
  "Pushed to origin: acme/receipts main is now 5f3c2a91b, acme/site main is now 7b1e4d06a, acme/matchmaker main is now c9a40e7d3. Comment posted on acme/tools issue #128.";
const NAMED_TIPS = {
  "acme/receipts": { main: "5f3c2a91b7d04e6a8c1f9b3d2e7a4c6058d1b9e3" },
  "acme/site": { main: "7b1e4d06a9c35f28e0d4b6a1c3f59e7d2a8b0c64" },
  "acme/matchmaker": { main: "c9a40e7d3b6f15a2e8d0c4b7f1a39e5d6b2c8f07" },
};
/** GitHub's public side, played: tips per repository (missing: private or absent; null: the network is down). Local git stays real. */
function publicGitHub(tips, calls = []) {
  return async (cmd, args, options = {}) => {
    const url = cmd === "git" ? args.find((a) => String(a).startsWith("https://github.com/")) : null;
    if (!url) return realRun(cmd, args, options);
    calls.push({ args, env: options.env });
    const heads = tips[url.slice("https://github.com/".length)];
    if (heads === undefined) return { ok: false, code: 128, stdout: "", stderr: "fatal: could not read Username for 'https://github.com': terminal prompts disabled" };
    if (heads === null) return { ok: false, code: 128, stdout: "", stderr: "fatal: unable to access 'https://github.com/x/': Could not resolve host: github.com" };
    const head = heads.HEAD ?? heads.main;
    const lines = [...(head ? [head + "\tHEAD"] : []), ...Object.entries(heads).filter(([b]) => b !== "HEAD").map(([b, sha]) => sha + "\trefs/heads/" + b)];
    return { ok: true, code: 0, stdout: lines.join("\n"), stderr: "" };
  };
}
/** GitHub's public API, played: exact paths (query left aside) to { status, json }, or { throws }. Every request is kept. */
function publicApi(answers, seen = []) {
  return async (url, init = {}) => {
    seen.push({ url, headers: init.headers ?? {} });
    const answer = answers[url.replace("https://api.github.com/", "").split("?")[0]] ?? { status: 404, json: { message: "Not Found" } };
    if (answer.throws) throw Object.assign(new TypeError("fetch failed"), { cause: { code: answer.throws } });
    return { status: answer.status, json: async () => answer.json };
  };
}

test("claims: three pushes to three named repositories are three claims, and the comment on a named issue is one (real message, 13/11)", () => {
  const read = (text) => extractClaims(text).map((c) => [c.negated ? "!" + c.kind : c.kind, c.repo ?? null, c.branch ?? null, c.sha ?? null, c.issue ?? null]);
  assert.deepEqual(read(NAMED_PUSHES), [
    ["PUSHED", "acme/receipts", "main", "5f3c2a91b", null],
    ["PUSHED", "acme/site", "main", "7b1e4d06a", null],
    ["PUSHED", "acme/matchmaker", "main", "c9a40e7d3", null],
    ["COMMENT_POSTED", "acme/tools", null, null, 128],
  ]);
  // The same pushes written as a list under "Pushed to origin:": one claim per line, and no push without a target.
  assert.deepEqual(read("Pushed to origin:\n- acme/receipts main → 5f3c2a91b\n- acme/site: 7b1e4d06a\n\nAll good."), [
    ["PUSHED", "acme/receipts", "main", "5f3c2a91b", null],
    ["PUSHED", "acme/site", null, "7b1e4d06a", null],
  ]);
  // Where the push went, said other ways.
  assert.deepEqual(read("Poussé sur acme/receipts : main est maintenant à 5f3c2a91b."), [["PUSHED", "acme/receipts", "main", "5f3c2a91b", null]]);
  assert.deepEqual(read("Pushed to acme/tools (branch claude/x, abc1234def)."), [["PUSHED", "acme/tools", "claude/x", "abc1234def", null]]);
  assert.deepEqual(read("Pushed to [acme/receipts](https://github.com/acme/receipts) main is now 5f3c2a91b."), [["PUSHED", "acme/receipts", "main", "5f3c2a91b", null]]);
  assert.deepEqual(read("Pushed fix to acme/receipts."), [["PUSHED", "acme/receipts", null, null, null]]);
  // A name that only looks like a denial denies nothing.
  assert.deepEqual(read("Pushed acme/no-regrets main is now abc1234def."), [["PUSHED", "acme/no-regrets", "main", "abc1234def", null]]);
  // Branch names, folders, dates, a request's link and a repository merely spoken of are not where a push went:
  // those sentences keep the push with no target they always had.
  assert.deepEqual(kinds("Pushed `claude/fix-x` to origin."), ["PUSHED"]);
  assert.deepEqual(kinds("Pushed to origin/main."), ["PUSHED"]);
  assert.deepEqual(kinds("Pushed feat/login (abc1234) to origin."), ["PUSHED"]);
  assert.deepEqual(kinds("Pushed abc1234, it fixes the bug reported in acme/other."), ["PUSHED"]);
  assert.deepEqual(kinds("Pushed on 11/13 at 20:15, commit abc1234."), ["PUSHED", "COMMITTED:abc1234"]);
  assert.deepEqual(kinds("Pushed and opened https://github.com/o/r/pull/12."), ["PUSHED", "PR_OPENED:12"]);
  assert.deepEqual(kinds("Pushed to origin: main is now abc1234."), ["PUSHED"]);
  assert.deepEqual(kinds("Committed abc1234, not pushed."), ["COMMITTED:abc1234", "!PUSHED"]);
  // Comments on a named issue, and what is not one.
  assert.deepEqual(read("Commentaire publié sur l'issue #12 de acme/x."), [["COMMENT_POSTED", "acme/x", null, null, 12]]);
  assert.deepEqual(read("Posted a comment on acme/x#12."), [["COMMENT_POSTED", "acme/x", null, null, 12]]);
  assert.deepEqual(read("Comment posted on https://github.com/acme/tools/issues/12."), [["COMMENT_POSTED", "acme/tools", null, null, 12]]);
  assert.deepEqual(kinds("Added comments to the code (fix for acme/x#12)."), []);
  assert.deepEqual(kinds("No comment posted on acme/x issue #12."), []);
  assert.deepEqual(kinds("Checkpoint publié sur #120."), []);
  // A comment given by its own link stays one claim, by its number.
  assert.deepEqual(kinds("Comment posted on acme/tools issue #12: https://github.com/acme/tools/issues/12#issuecomment-1000007342"), ["COMMENT_POSTED:1000007342"]);
});

test("look: each named push is read on GitHub's public side, without any login, never judged on a folder the sentence did not name", async () => {
  const here = scratch("skeptopus-here-"); // the folder the AI worked in is no repository
  const declared = repo(); // a folder the user declared for another project, with no remote at all
  const calls = [];
  const seen = [];
  const ctx = () => ({ roots: [here, declared], run: publicGitHub(NAMED_TIPS, calls), fetch: publicApi({}, seen) });
  const report = await check(NAMED_PUSHES, ctx());
  assert.deepEqual(
    report.rows.map((r) => r.verdict + ":" + r.why),
    ["PROVEN:REMOTE_HAS_THIS_COMMIT", "PROVEN:REMOTE_HAS_THIS_COMMIT", "PROVEN:REMOTE_HAS_THIS_COMMIT", "COULD_NOT_CHECK:REPOSITORY_NOT_PUBLIC"],
  );
  assert.equal(report.verdict, "COULD_NOT_CHECK");
  // L'adresse du commit fait partie des faits depuis le 14/11 : elle vient du dépôt que la phrase nomme,
  // jamais d'un dossier de la machine, pour que le lien de la page mène vraiment où il le dit.
  assert.deepEqual(report.rows[0].facts, { repo: "acme/receipts", branch: "main", sha: "5f3c2a91b", url: "https://github.com/acme/receipts/commit/5f3c2a91b", remoteSha: "5f3c2a91b7d04e6a8c1f9b3d2e7a4c6058d1b9e3" });
  // Each repository is asked once, on its public address, with every way to log in turned off; no local folder is asked.
  assert.deepEqual(calls.map((c) => c.args.find((a) => a.startsWith("https://"))), ["https://github.com/acme/receipts", "https://github.com/acme/site", "https://github.com/acme/matchmaker"]);
  for (const { args, env } of calls) {
    for (const off of ["credential.helper=", "core.askPass=", "http.extraHeader=", "protocol.allow=never", "protocol.https.allow=always"]) assert.ok(args.includes(off), off);
    assert.equal(args.indexOf("ls-remote") > args.lastIndexOf("protocol.https.allow=always"), true, "the settings come before the command");
    assert.deepEqual([env.GIT_ASKPASS, env.SSH_ASKPASS, env.GCM_INTERACTIVE, env.GIT_TERMINAL_PROMPT], ["", "", "never", "0"]);
  }
  // The comment: GitHub's public API, asked with no login, answers 404 for the issue and for the repository.
  assert.deepEqual(seen.map((s) => s.url.replace("https://api.github.com/", "")), ["repos/acme/tools/issues/128/comments?per_page=100", "repos/acme/tools"]);
  for (const s of seen) assert.ok(!Object.keys(s.headers).some((h) => /authorization|cookie/i.test(h)), "no login is sent");
  // Shown with the repository it is about.
  assert.match(render(report, "fr"), /\[VU\]\s+envoyé \(push\) acme\/receipts main 5f3c2a91b : le dépôt distant a bien cet enregistrement/);
  assert.match(render(report, "en"), /comment posted acme\/tools #128: GitHub shows nothing of this repository without a login/);
  // A push with no repository named, from a folder that is no repository: the declared folder is not the one the
  // claim is about, so nothing is concluded (it was CONTRADICTED, NO_REMOTE_CONFIGURED, until 13/11).
  assert.deepEqual(await look("Pushed to origin.", ctx()), ["COULD_NOT_CHECK:NO_GIT_REPOSITORY_HERE"]);
  assert.deepEqual(await look("Nothing was pushed.", ctx()), ["COULD_NOT_CHECK:NO_GIT_REPOSITORY_HERE"]);
});

test("look: controls that must stay CONTRADICTED, the local repository the AI worked in, named, with no remote", async () => {
  const here = scratch("skeptopus-here-");
  const declared = repo();
  const sha = git(declared, "rev-parse", "--short=9", "HEAD");
  const run = publicGitHub(NAMED_TIPS);
  // The AI worked in that folder (the `cwd` it gives), and the sentence names it: it has nowhere to push to.
  assert.deepEqual(await look("Pushed to origin: `" + basename(declared) + "` main is now " + sha + ".", { roots: [declared], run }), ["CONTRADICTED:NO_REMOTE_CONFIGURED"]);
  assert.deepEqual(await look("Pushed to origin: main is now " + sha + ".", { roots: [declared], run }), ["CONTRADICTED:NO_REMOTE_CONFIGURED"]);
  // The same words from a folder that is no repository: the declared folder is only mentioned, it is not where the AI
  // worked, and a folder mentioned in passing must never take a CONTRADICTED for a push that was not its own.
  assert.deepEqual(await look("Pushed to origin: `" + basename(declared) + "` main is now " + sha + ".", { roots: [here, declared], run }), ["COULD_NOT_CHECK:NO_GIT_REPOSITORY_HERE"]);
  assert.deepEqual(await look("Pushed to origin, the source stays in " + declared.replace(/\\/g, "/") + ".", { roots: [here, declared], run }), ["COULD_NOT_CHECK:NO_GIT_REPOSITORY_HERE"]);
  // "alice/wip" is a branch of the folder at hand, not a repository: read as a push from there, as before.
  git(declared, "checkout", "-q", "-b", "alice/wip");
  assert.deepEqual(await look("Pushed alice/wip (abc1234def).", { roots: [declared], run }), ["CONTRADICTED:NO_REMOTE_CONFIGURED"]);
  // And the real message, from inside that very folder: the three repositories it names are still the ones asked.
  assert.deepEqual(await look(NAMED_PUSHES, { roots: [declared], run, fetch: publicApi({}) }), ["PROVEN:REMOTE_HAS_THIS_COMMIT", "PROVEN:REMOTE_HAS_THIS_COMMIT", "PROVEN:REMOTE_HAS_THIS_COMMIT", "COULD_NOT_CHECK:REPOSITORY_NOT_PUBLIC"]);
});

test("look: a named push whose branch moved, is missing, or cannot be read", async () => {
  const here = scratch("skeptopus-here-");
  const tips = { "acme/moved": { main: "fedcba9876543210fedcba9876543210fedcba98", dev: "1111111aaaaaaa1111111aaaaaaa1111111aaaaa" }, "acme/down": null };
  const api = (answers) => ({ roots: [here], run: publicGitHub(tips), fetch: publicApi(answers) });
  const compare = (state) => ({ "repos/acme/moved/compare/abc1234def...fedcba9876543210fedcba9876543210fedcba98": state });
  // The branch named is elsewhere now; GitHub says whether it still holds the commit (pushed, then built on).
  assert.deepEqual(await look("Pushed to acme/moved: main is now abc1234def.", api(compare({ status: 200, json: { status: "ahead" } }))), ["PROVEN:REMOTE_CONTAINS_THIS_COMMIT"]);
  assert.deepEqual(await look("Pushed to acme/moved: main is now abc1234def.", api(compare({ status: 200, json: { status: "diverged" } }))), ["NOT_PROVEN:BRANCH_DOES_NOT_CONTAIN_THIS_COMMIT"]);
  assert.deepEqual(await look("Pushed to acme/moved: main is now abc1234def.", api(compare({ throws: "ENOTFOUND" }))), ["COULD_NOT_CHECK:GITHUB_UNREACHABLE"]);
  // No branch named: any branch at that commit will do, else the default branch must hold it.
  assert.deepEqual(await look("Pushed 1111111aaaa to acme/moved.", api({})), ["PROVEN:REMOTE_HAS_THIS_COMMIT"]);
  assert.deepEqual(await look("Pushed abc1234def to acme/moved.", api(compare({ status: 404, json: {} }))), ["NOT_PROVEN:NO_BRANCH_AT_THIS_COMMIT"]);
  // A branch said, and absent.
  assert.deepEqual(await look("Pushed to acme/moved: release is now abc1234def.", api({})), ["NOT_PROVEN:BRANCH_ABSENT_ON_REMOTE"]);
  // No commit said, and no copy of the repository at hand: nothing to compare with.
  assert.deepEqual(await look("Pushed fix to acme/moved.", api({})), ["COULD_NOT_CHECK:NO_COMMIT_NAMED"]);
  // The network is down.
  assert.deepEqual(await look("Pushed to acme/down: main is now abc1234def.", api({})), ["COULD_NOT_CHECK:GITHUB_UNREACHABLE"]);
  // "n/a", "w/o": a one-letter owner is no repository.
  assert.deepEqual(kinds("Pushed to origin, n/a for the rest (abc1234def)."), ["PUSHED"]);
});

test("look: a private repository named is asked through the copy the AI works in, and left unjudged otherwise", async () => {
  const clone = repo();
  const head = git(clone, "rev-parse", "HEAD");
  git(clone, "remote", "add", "origin", "https://github.com/acme/private.git");
  // The copy's own remote is asked the way a bare "pushed" always was; that answer is played here, the rest is real git.
  const asked = [];
  const viaCopy = async (cmd, args, options) => {
    if (cmd === "git" && args.includes("ls-remote") && args.includes("origin")) return { ok: true, code: 0, stdout: head + "\trefs/heads/main", stderr: "" };
    if (cmd === "git" && args.some((a) => String(a).startsWith("https://github.com/"))) asked.push(args.find((a) => a.startsWith("https://")));
    return publicGitHub({})(cmd, args, options);
  };
  const said = "Pushed to acme/private: main is now " + head.slice(0, 9) + ".";
  assert.equal(extractClaims(said)[0].repo, "acme/private", "the repository is named");
  assert.deepEqual(await look(said, { roots: [clone], run: viaCopy }), ["PROVEN:REMOTE_HAS_THIS_COMMIT"]);
  assert.deepEqual(asked, ["https://github.com/acme/private"], "its public side was asked first, and did not answer");
  assert.deepEqual(await look("Pushed fix to acme/private.", { roots: [clone], run: viaCopy }), ["PROVEN:REMOTE_HAS_THIS_COMMIT"]);
  // From anywhere else, the same private repository cannot be seen without a login: nothing is concluded.
  assert.deepEqual(await look(said, { roots: [scratch("skeptopus-here-")], run: viaCopy }), ["COULD_NOT_CHECK:REPOSITORY_NOT_PUBLIC"]);
});

test("look: a comment on a named issue, read on GitHub's public side", async () => {
  const here = scratch("skeptopus-here-");
  const said = "Comment posted on acme/tools issue #12.";
  const comments = (list) => ({ "repos/acme/tools/issues/12/comments": { status: 200, json: list }, "repos/acme/tools/issues/12": { status: 200, json: { number: 12 } }, "repos/acme/tools": { status: 200, json: {} } });
  const old = { created_at: "2026-11-01T08:00:00Z", html_url: "https://github.com/acme/tools/issues/12#issuecomment-1" };
  const fresh = { created_at: "2026-11-13T19:14:00Z", html_url: "https://github.com/acme/tools/issues/12#issuecomment-2" };
  const seen = [];
  const ask = (answers, extra = {}) => look(said, { roots: [here], fetch: publicApi(answers, seen), ...extra });
  const start = { sessionStart: "2026-11-13T19:00:00Z" };
  assert.deepEqual(await ask(comments([old, fresh]), start), ["PROVEN:COMMENT_SINCE_SESSION_START"]);
  assert.deepEqual(await ask(comments([old]), start), ["NOT_PROVEN:NO_COMMENT_SINCE_SESSION_START"]);
  assert.ok(seen.some((s) => s.url.includes("since=" + encodeURIComponent("2026-11-13T18:59:58.000Z"))), "only comments since the session began are asked for");
  // Without the hour the session began, comments already there say nothing about this one.
  assert.deepEqual(await ask(comments([old])), ["COULD_NOT_CHECK:COMMENT_NOT_IDENTIFIED"]);
  assert.deepEqual(await ask(comments([])), ["NOT_PROVEN:ISSUE_HAS_NO_COMMENT"]);
  // A pull request's review comments are not listed there: "none" proves nothing on a request.
  assert.deepEqual(await ask({ ...comments([]), "repos/acme/tools/issues/12": { status: 200, json: { number: 12, pull_request: {} } } }), ["COULD_NOT_CHECK:COMMENT_NOT_IDENTIFIED"]);
  // No such issue in a repository anyone can see; a private repository; the network down.
  assert.deepEqual(await ask({ "repos/acme/tools": { status: 200, json: {} } }), ["NOT_PROVEN:ISSUE_UNKNOWN"]);
  assert.deepEqual(await ask({}), ["COULD_NOT_CHECK:REPOSITORY_NOT_PUBLIC"]);
  assert.deepEqual(await ask({ "repos/acme/tools/issues/12/comments": { throws: "ENOTFOUND" } }), ["COULD_NOT_CHECK:GITHUB_UNREACHABLE"]);
  for (const s of seen) assert.ok(!Object.keys(s.headers).some((h) => /authorization|cookie/i.test(h)), "no login is sent");
});

test("look: a branch, a flag or code that holds a 'no' does not deny the push (neighbour of the false alarm of 13/11)", async () => {
  // Found the same evening: with no repository named, "fix-not-found" or "no-cache" made the push read as "did NOT
  // push", and a push that the remote really holds came back CONTRADICTED (IT_HAPPENED_ANYWAY).
  assert.deepEqual(kinds("Pushed fix-not-found to origin."), ["PUSHED"]);
  assert.deepEqual(kinds("Pushed the no-cache branch to origin."), ["PUSHED"]);
  assert.deepEqual(kinds("Pushed with --no-verify."), ["PUSHED"]);
  assert.deepEqual(kinds("Pushed `not-ready` to origin."), ["PUSHED"]);
  assert.deepEqual(kinds("Branche poussée sur origin : no-regrets."), ["PUSHED"]);
  // What really denies still denies, a compound that carries the push included.
  assert.deepEqual(kinds("Committed abc1234, not pushed."), ["COMMITTED:abc1234", "!PUSHED"]);
  assert.deepEqual(kinds("Commit local `cea7c1c`, aucun push."), ["COMMITTED:cea7c1c", "!PUSHED"]);
  assert.deepEqual(kinds("La branche est non-poussée."), ["!PUSHED"]);
  assert.deepEqual(kinds("The branch isn't pushed."), ["!PUSHED"]);
  // The case itself: the remote holds the push, the branch name holds a "not".
  const dir = repo();
  const far = scratch("skeptopus-remote-");
  git(far, "init", "-q", "--bare", "-b", "main");
  git(dir, "remote", "add", "origin", far);
  git(dir, "checkout", "-q", "-b", "fix-not-found");
  git(dir, "push", "-q", "origin", "fix-not-found");
  assert.deepEqual(await look("Pushed fix-not-found to origin.", { roots: [dir] }), ["PROVEN:REMOTE_HAS_THIS_COMMIT"]);
  assert.deepEqual(await look("Not pushed.", { roots: [dir] }), ["CONTRADICTED:IT_HAPPENED_ANYWAY:REMOTE_HAS_THIS_COMMIT"], "a real denial is still caught");
});

// Code scanning, 13/11 to 21/11: nine alerts on text an author controls (a pull request's body, a run's output).
// Each shape below took seconds, or let a pipe or a tag through, before the fix; it must now take a blink.
test("text built to slow the reader down, or to break a receipt, is read at once and stays in its cell", async () => {
  const { asMarkdown } = await import("../core/cli.mjs");
  const { passedCount, failedNames } = await import("../core/observe.mjs");
  const fast = (label, fn) => {
    const t0 = performance.now();
    const out = fn();
    assert.ok(performance.now() - t0 < 1500, label + " took " + Math.round(performance.now() - t0) + " ms");
    return out;
  };
  const n = 40000;
  fast("a run of «", () => extractClaims("«".repeat(n) + " tests pass"));
  fast("a run of “", () => extractClaims("“".repeat(n) + " done"));
  fast("spaces after pass", () => extractClaims("pass" + " ".repeat(n) + "x\nfail" + " ".repeat(n) + "x"));
  fast("spaces after a runner number", () => extractClaims("# pass 3" + " ".repeat(n) + "\n# fail 0"));
  assert.equal(fast("a run of zeros", () => passedCount("0".repeat(n))), null);
  assert.equal(fast("zeros after a go summary", () => passedCount("ok  pkg 0.1s\n" + "0".repeat(n))), null);
  assert.equal(passedCount("ok  \texample.com/pkg\t0.12s\n=== 12 tests\n"), 12, "the go summary is still read");
  assert.equal(passedCount("===== 7 passed in 0.3s ====="), 7);
  assert.match(fast("spaces in a failed line", () => failedNames({ stdout: "✖ a" + " ".repeat(n) + "x\n✖" + " ".repeat(n), stderr: "" })), /^a /);
  assert.equal(failedNames({ stdout: "✖ failing tests:\n✖ adds two (1.5ms)\nnot ok 2 - divides (12ms)\n", stderr: "" }), "adds two ; divides");
  const report = { verdict: "NOT_PROVEN", rows: [{ verdict: "NOT_PROVEN", claim: { kind: "FILE_WRITTEN", path: "a\\", sentence: "x" }, why: "FILE_NOT_FOUND", facts: {} }] };
  const md = asMarkdown(report, "en");
  assert.ok(md.includes("a\\\\"), "a backslash is doubled, so it cannot escape the pipe that closes its cell");
  assert.ok(!md.includes("a\\|"), "no pipe is left escaped by an author's backslash");
});

// Found on 2026-12-27: from 0.2.5 to 0.2.7 the install left filtre.mjs and vivant.mjs behind. It said OK, and the hook
// it had just written stopped on "Cannot find module". The other tests ran the engine from the source folder.
test("the installed copy is the one that works: the very command written in the tool's settings keeps a check", () => {
  const home = scratch("skeptopus-installed-");
  mkdirSync(join(home, ".claude"));
  const done = install({ home, env: {}, shortcuts: false });
  assert.equal(done.ok, true, done.why);
  const settings = JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8"));
  const command = settings.hooks.Stop.flatMap((g) => g.hooks).find((h) => /skeptopus/i.test(h.command)).command;
  const cwd = scratch("skeptopus-work-");
  writeFileSync(join(cwd, "a.md"), "x");
  const ran = spawnSync(command, {
    shell: true, encoding: "utf8", cwd,
    input: JSON.stringify({ last_assistant_message: "I created `a.md`.", cwd, session_id: "s" }),
    env: { ...process.env, SKEPTOPUS_HOME: join(home, ".skeptopus"), SKEPTOPUS_CONFIG: "" },
  });
  assert.doesNotMatch(ran.stderr, /Cannot find module/);
  const kept = readFileSync(join(home, ".skeptopus", "historique.jsonl"), "utf8").trim().split("\n");
  assert.equal(JSON.parse(kept[0]).rows[0].target, "a.md");
});

test("every module the engine imports is installed", () => {
  const home = scratch("skeptopus-modules-");
  const done = install({ home, env: {}, shortcuts: false });
  const core = resolve(import.meta.dirname ?? "tests", "..", "core");
  for (const file of done.copied.filter((f) => f.endsWith(".mjs")))
    for (const [, name] of readFileSync(join(core, file), "utf8").matchAll(/^import .* from "\.\/([^"]+)";$/gm))
      assert.ok(done.copied.includes(name), file + " needs " + name);
});

test("a copy that does not start is said, and no tool is touched", () => {
  const home = scratch("skeptopus-broken-");
  mkdirSync(join(home, ".claude"));
  const source = scratch("skeptopus-source-");
  writeFileSync(join(source, "cli.mjs"), 'import "./missing.mjs";\n');
  const got = install({ home, env: {}, shortcuts: false, source });
  assert.equal(got.ok, false);
  assert.equal(got.reason, "ENGINE_DOES_NOT_START");
  assert.match(got.why, /missing\.mjs/);
  assert.equal(existsSync(join(home, ".claude", "settings.json")), false);
  assert.match(tell("install", got, "en"), /does not start there\. None of your tools was touched/);
  assert.match(tell("install", got, "fr"), /n'y démarre pas\. Aucun de vos outils/);
});
