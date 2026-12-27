# 0003. Requests apply only to the signup version they were made against

_Status: accepted (2026-12-16). Once [0008](0008-league-rule-limits-are-flags-not-refusals.md) is built, a player being on another team is a flag, not something approval refuses. Feature: [signup change requests](../features/signup-change-requests.md)._

## Context

A request stores the whole signup as the team wants it. If something changed between the request and its approval, applying it would quietly undo that change. That could be a teammate's replacement request, an earlier approval, or a direct change.

## Decision

- **Version guard:** each request records the application's `updated_at` it was made against, plus a snapshot of the signup at that time. Approval applies only if `updated_at` still matches, in the same transaction that writes the change.
- **Stale requests:** a stale request can only be denied. The team can send it again.
- **Claim first:** approval claims the request (`pending` to `approved`) before applying it, so a withdraw or another admin's decision can't land at the same moment. If applying fails, the claim is put back to `pending`.
- **Recheck at approval:** roster rules, such as a player being on another team, are checked again when a request is approved.

## Alternatives considered

- **Apply only the fields that changed (a merge):** this is harder to reason about, and conflicting rosters are exactly the case admins must decide.
- **No guard, last write wins:** this risks silent data loss.

## Consequences

- An admin sometimes has to deny a request and ask the team to resend it. The queue marks stale requests so this is obvious.
- The before snapshot doubles as the "before" in the admin's before/after view.
