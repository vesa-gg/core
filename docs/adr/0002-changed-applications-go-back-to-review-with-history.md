# 0002. A changed application goes back to review, with a change history

_Status: accepted (2026-12-16). Once [0011](0011-edits-after-the-season-starts-depend-on-review-status.md) is built, a waitlisted team's own edit after the season starts keeps it waitlisted and is only flagged. Feature: [signup change requests](../features/signup-change-requests.md)._

## Context

The first version refused edits to an application that had already been reviewed. Free edits before the deadline need to be allowed, but reviewers must not be left with an accepted application whose roster or answers changed underneath them. They need to know what changed, and what status the application had before.

## Decision

- **History:** every signup change records an entry in `league_team_signup_history`. The name says which history this is, so other history tables can follow the same `<thing>_history` pattern later. The entry holds who, when, the source (a direct edit or an approved request), the full before and after snapshots, the changed fields, and the previous review status.
- **Team edits:** a team's own edit to a reviewed application sets it back to `pending`. The website warns the team and asks them to confirm before saving.
- **Approved requests:** an approved request keeps the review status, because an admin has already looked at the change.
- **Review flag:** the review queue flags changed applications. The flag shows the previous status and a diff against the version that was last reviewed, not just the latest change.
- **Who sees it:** the full history is visible to admins and reviewers. Teams see their own requests and outcomes.

## Alternatives considered

- **Keep refusing edits once reviewed:** this contradicts "free rein before the deadline".
- **Keep the status and only flag it:** an accepted team could then swap players with no re-review.
- **Reset silently with no history:** reviewers couldn't tell what changed or what they had decided before.
- **Diff only against the previous change:** several edits between reviews would hide earlier changes.

## Consequences

- One table holds every change, including direct edits, which the requests table alone would miss. It's simple to query, nothing in it is ever overwritten, and it's added alongside the existing tables. The costs are one more table and migration, one more write per save, some duplication with requests, and no history for changes made before it ships.

- There's a new table, `league_team_signup_history`, written in the same transaction as each change. The reviewed version of each changed field comes from the `before` of the first history entry after the review that touched it, and its current value comes from the last one. So the flag needs no extra snapshot at review time.
- Teams may see an accepted application go back to pending, so the warning text matters.
