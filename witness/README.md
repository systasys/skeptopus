# SkeptOpus Witness for Atlassian

The SkeptOpus check, inside Jira and Bitbucket, as two Forge apps (Codegeist 2026 entry).

- [`jira/`](jira/): the Jira app. Answers every comment that says work is done, re-checks the linked pull requests when an issue moves to Done, seals each answer in a SHA-256 chained receipt, shows "Who says done" per author, and exposes the check as a Rovo agent and an MCP tool.
- [`bitbucket/`](bitbucket/): the companion Bitbucket app. A merge check that fails a pull request whose description claims something Bitbucket contradicts.

Two apps because one Forge app cannot hold Jira site scopes and Bitbucket workspace scopes together.

Each app carries its own copy of the claim reader (`src/claims.mjs`), taken from [`core/claims.mjs`](../core/claims.mjs): a Forge app bundles only what is inside its own folder. MIT, like the rest of this repository.

    cd witness/jira && npm ci && npm test
