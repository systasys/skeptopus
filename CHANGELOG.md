# What changed

The engine, its command line, its MCP server and the GitHub action. The editor extension carries the same engine and keeps its own list in `extension/CHANGELOG.md`.

## 0.2.8

**If you ran `skeptopus install` with 0.2.5, 0.2.6 or 0.2.7, run it again.** Those versions left two files out of the copy they install: the install said it was done, and the checks after it never ran.

- **The installed copy starts.** The two missing files are there.
- **The install looks before it says "done".** The copy is started first. If it does not start, the install says so and touches none of your tools.

## 0.2.7

"Contradicted" now needs a real failure, and a pull request is checked on the repository and the version the sentence names.

- **No exit code is not a failure.** When the test command was stopped by a signal, refused at launch, or cut for printing too much, SkeptOpus answered "contradicted" although no test had failed. It now says "couldn't look". The same holds for a declared measurement.
- **One failure that could not be confirmed is told as such.** When the first run fails and the second gives no result, the answer is "couldn't look", with the first exit code and the names of what failed. Two failing runs are still "contradicted".
- **A pull request said with its repository or its commit** is read on that repository and compared with that commit. A version written in a way that cannot be read is no longer guessed.

## 0.2.6

- The editor extension has a new icon: SkeptOpus in close-up, his monocle on what he reads.
- Hardened against crafted text: a message, a pull request body or a test run built to slow the reader down (long runs of one character) is now read at once, a backslash can no longer escape a cell of the receipt, and tags are stripped until none is left. This closes the nine code-scanning alerts open since 13/11.
- The answers themselves are those of 0.2.5.

## 0.2.5

A receipt on every pull request an AI agent writes, four answers with four characters, and more of what an AI says is read.

- **A receipt on the pull request.** The GitHub action now reads what a pull request written by an AI agent says it did (title, description, commit messages), goes and looks, and leaves one comment: the four answers, each with what was seen. It names the agent and where that was seen: the account, a commit trailer, a line in the description, the branch. The comment is updated on every push, with the earlier answers kept in one line. A person's own pull request is left alone unless you set `who: everyone`. Three lines to install, no telemetry: nothing leaves the run but the comment. The run's token is lent to GitHub's own tool only when it reads, never to the test command.
- **Four answers, four characters.** One character per answer everywhere: the ant is SEEN, the pigeon NOT FOUND, the frog CONTRADICTED, the mole COULDN'T LOOK. In French, REFUSÉ becomes PAS TROUVÉ.
- **A verdict says where it looked**, when that is not the folder the agent worked in. A folder declared long ago could answer "seen" for a file in another project, and nothing said which folder had answered.
- **More ways of saying it are read.** A runner's own summary ("Tests: 164 passed, 0 failed", cargo, pytest), a test command followed by "everything passes", a file said to live somewhere, and a push said in the Spanish preterite ("lo subí a la rama main"), which claimed nothing until now.
- **"Couldn't look" says why when GitHub's tool has no login**, instead of saying GitHub could not be reached.
- **The journal page.** The four counters open on what they count; an address seen when a claim was checked becomes a link; the characters move when the line they hold is pointed at; the page keeps today whole and a tail of the days before, so it no longer grows until it cannot be opened; it reads well at phone width.

## 0.2.4

Three ways SkeptOpus could say something it had not seen. All three are now closed, and it says "couldn't look" instead.

- **A condition is not a claim.** "If the tests pass, I merge" was read as a claim that they pass, in English and in French, and in the present tense only: the future already said nothing. On a machine with a test command declared, SkeptOpus then ran the suite and could answer "contradicted" to an agent that had promised nothing. It now reports nothing on a condition.
- **A test run that cannot be tied to the claim is not proof of it.** When the folder the command runs in is neither the one the claim is about nor around it, the answer is "couldn't look", and names both folders so the setting can be repaired. A subfolder or a worktree of that folder is the same project and still counts.
- **The number of tests is read from more runners.** It was read in Node's shape only, so for a Python, Go or Rust project the guard added on 12 November could never bite: a claim of 40 was called seen by a suite of 133 that printed its total another way. `unittest`, `pytest`, `jest`, `vitest`, `cargo` and `go` are read too. A runner whose count stays unreadable is not contradicted for it, and no number is invented.

## 0.2.3

- The package carries `mcpName`, and `server.json` describes the MCP server, so the official MCP registry can check that the same owner holds both and list SkeptOpus under `io.github.systasys/skeptopus`.
- Nothing else changes: the engine, its answers and the editor extension are those of 0.2.2.

## 0.2.2

- A push is checked on the repository the sentence names. Each GitHub repository named with its branch or its commit (`owner/name`) is a push of its own, read on GitHub's public side, with no login. A private one stays "couldn't look".
- A push that names no repository is judged on the folder the AI worked in, and on no other. Before, it could be called contradicted on a folder nobody pushed from.
- A branch, a flag or code that holds a "no" (`fix-not-found`, `--no-verify`) no longer reads as "not pushed". A real "not pushed" still does.
- A comment said to be posted on `owner/name` issue #N, without its own link, is looked for on GitHub's public side.
- Under Cursor, the MCP server looks in the open project, not in your home folder. When it cannot tell which project, the answer says so and asks for `cwd`.
- On Windows with Node.js 24, the command line no longer crashes on its way out after it opened a page on the network. It ends with the verdict's own code.

## 0.2.1

- The engine has its npm package: `npx skeptopus install`.
- In a remote window (SSH, WSL, a container), the editor extension runs where the work happens.

## 0.2.0

- An AI can ask SkeptOpus itself before it says "done": an MCP server with three tools, `check`, `today` and `what_can_you_check`.
- Settings per project, and three profiles: calm, normal, strict.
- "Deployed, live at …" is checked by opening the page once.
- A file seen and changed or deleted since is marked so in the journal.
- In continuous integration: a GitHub action, and `--format md` or `--format junit`.

## 0.1.0

First public version.

- It reads what an AI coding agent claims, and goes to look: commits, pushes, merges, tests, files, comments.
- One command hooks Claude Code, Codex, Cursor and Gemini CLI. Any other AI works through the clipboard.
- The journal page reads in English, French, Spanish, Chinese and Arabic.
- An extension for VS Code and Cursor.
