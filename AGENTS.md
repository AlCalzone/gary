# Working on Gary

- In a fresh checkout or worktree, run `npm ci` before any test or `bin/gary` call. Without `node_modules`, `gary doctor` and the MCP tests fail with `Cannot find package '@modelcontextprotocol/sdk'`.
- Node.js 24, ES modules, no build step.
- `npm test` runs the offline suites and takes several minutes. `node test/<name>.test.mjs` runs one suite. `npm run test:page` runs the page suites in a headless browser.
- Tests never write to GitHub. They use `test/fake-gh`.
- Never touch `~/.config/gary`, the running instances or port 7878 from a worktree. Tests make their own home with `makeHome` from `test/lib.mjs`.
- `SPEC.md` is the contract. It is larger than the Read tool's limit, so search it and read sections with offset and limit. `board/board.html` and `server/server.mjs` are large too.
- A change to behavior updates `SPEC.md`, the docs in `docs/` and the skills in `skills/` in the same commit.
- The core is public and serves any project. Project names and rules belong in a profile, never in the core.
