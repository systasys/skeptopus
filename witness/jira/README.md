# SkeptOpus Witness for Atlassian (Codegeist 2026)

Done? Show me. Every "done" written in Jira, by an AI agent or a person, is checked against Bitbucket and Jira, and sealed in a receipt.

Forge app, Node 24 runtime, deployed to production. Four answers, never upgraded: SEEN, NOT FOUND, CONTRADICTED, COULDN'T LOOK.

## What it reads
- "PR 462 merged", "merged acme/shop#12", a Bitbucket pull request link: the pull request state. A bare number is read in the repository the issue links to.
- "merged PR 7 (merge commit 4f2a9c1)": the merge commit Bitbucket recorded for that pull request.
- "committed ee89a26", "pushed ee89a26": the commit exists on Bitbucket.
- "tests pass", "CI green": Bitbucket build statuses on the named commit, or on the pull request's source commit. Bitbucket ran them, not the agent.
- "PROJ-12 is done": the Jira status category.
- Deployed, or anything else: COULDN'T LOOK. Unknown is never counted as done.

## Modules
- `trigger` on comment created and issue updated: every comment that claims work is done is answered in the thread; every move to Done re-checks the linked pull requests.
- `jira:issuePanel`: the receipts of the issue, chained by SHA-256, and where the chain breaks if one is changed or removed.
- `jira:globalPage` "Who says done": per author, claims seen, contradicted, not found, unwitnessed.
- `rovo:agent` with the action `check-done-claim`, and `rovo:mcp` exposing the same action as a tool.

## Limits, said plainly
- A Jira site app cannot also hold Bitbucket workspace scopes: this app reads public Bitbucket repositories. The companion Bitbucket app (merge check) covers private ones.
- A pull request from a fork may not expose its source commit: its builds are then COULDN'T LOOK.

## Tests
    npm ci
    npm test        # 18 checks, fake Jira and Bitbucket answers

The claim reader `src/claims.mjs` is SkeptOpus's own (github.com/systasys/skeptopus, MIT), version 0.2.7.
