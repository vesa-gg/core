# Reviewing core pull requests

Review the branch against `main` and confirm it introduces no bugs, no regressions, and stays architecturally clean.

## Context

`@vesa-gg/core` is a library shared by scrim-bot (Node) and VESAWeb's Cloudflare Worker. A merge to `main` tags a release from the `package.json` version, and consumers pin that tag. Nhost deploys `nhost/` to production from `main`, so schema changes go live on merge, before either app upgrades. Business rules, feature specs and ADRs live in [`docs/`](docs/README.md): check a change against the spec and ADRs for its feature. Auth and migration design notes are in `auth-design.md` and `vesa-backend-migration-plan.md`.

## What to check

1. **It builds and passes.** Review the actual branch, test-merged onto current `main`. Run build, lint, `check:web` and tests, and report the results.
2. **It's correct.** The change does what it claims, including edge cases and hostile input. Tests cover the new behaviour.
3. **Nothing regresses.** Existing behaviour, public exports and data still work. Consider both consumers at the versions they pin today, and existing production data under any migration.
4. **It fits the architecture.** Business logic lives in core, never in scrim-bot or VESAWeb, so either app can reuse it; the apps only handle their own I/O (Discord interactions, HTTP routes, UI). When reviewing a bot or website change, flag logic that belongs in core. The change also follows the patterns already in the codebase and the design docs: the runtime-neutral `web` entry stays free of Node-only code, authorization lives in core services, and data access goes through the existing layers. It doesn't add duplication or one-off approaches where a shared helper exists.
5. **It reports outcomes.** Every core service method tells its caller what happened, on success and on failure, so the bot and the website can show the user what went right and what went wrong without re-deriving it. On success, return a result that carries what was done (ids created, rows changed, values that were resolved or defaulted, items skipped and why) rather than `void` or a bare boolean. On failure, throw an error whose message names the item and the reason (which player, which link, which rule) and is fit to show a user as is. Partial outcomes are reported item by item, not collapsed into one pass/fail. Flag a new or changed method that returns nothing useful, swallows an error, or leaves its consumer to look something up again to explain the result.
6. **It ships cleanly.** The version is new and sized to the change, conflicts with `main` or other open branches are called out, and docs that describe the changed behaviour are updated.

   **The version.** Before a PR is opened, an unchanged `package.json` version is expected, not a problem: when the PR is opened, `pr-bump-version.yml` bumps it and pushes the commit to the branch. Don't bump it by hand, or the action bumps again on top. The size comes from the PR title: a title containing `feature` (lowercase) bumps minor, one containing `major` bumps major, and anything else bumps patch. So for a branch with no PR yet, check that the size of the change matches what its title will produce. A breaking change (a minor bump while core is pre-1.0) needs `feature` in the title. Once a PR is open, the version must be new and sized to the change.

## Writing it up

- Lead with a verdict, then a line on what you ran.
- Separate blocking issues from non-blocking ones, and keep it short.
- Verify claims against the code and design docs rather than the PR description. When judging risk, say what could reach the code path, not just what you observed in sample data.
- Draft comments for the maintainer to post; don't post to GitHub unless asked.
