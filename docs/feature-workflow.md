# Feature workflow

How a feature goes from an idea to code, for anyone building one, with or without Claude. "The requester" is whoever asked for the feature. "The author" is whoever writes the docs, a person or Claude.

## Which docs a piece of work needs

| Work | Brief | Spec | ADRs |
|---|---|---|---|
| Bug fix | No | No | Only for a real choice |
| Small feature | Yes | No, the brief lists its few rules | Only for a real choice |
| Big feature | Yes | Yes, once the brief passes about a page and a half or needs a table of rules | Only for a real choice |

Rules core covers are documented here, in core. A decision that's only about one client (the website or the bot) goes in that repo's `docs/adr/`.

## 1. Brief: is this worth doing?

`features/<feature-name>.md`, one page. The author drafts it by interviewing the requester with a few focused questions.

- **Sections:** Problem, Users, Goals (must have and nice to have), Non-goals, Open questions.
- **Sign-off:** get the requester's explicit OK on the written brief before writing the spec, or before writing code if there's no spec.

## 2. Spec: is this how it should work?

`specs/<feature-name>.md`, with the same file name as the brief. It holds every rule and edge case, permissions, data changes, rollout and testing, and future work.

**Gap check.** The requester won't think of every question, so the author hunts for what's missing instead of only asking about what they raise. Before finishing the spec (or the brief, if there's no spec), walk the feature through:

- **A full real-world timeline:** before, during and after the event, deadlines, late changes, mistakes and undo.
- **Every actor and their permissions:** admins, captains, players, the bot, someone who loses access partway through.
- **Failures and edge cases:** two people acting at once, empty or huge data, a network drop, bad input.
- **What happens downstream:** the Discord bot, sheets, public pages, notifications, audit and history.
- **Testing and rollout.**

Also read the existing code, specs and past discussions for related rules. Present the gaps as a short list of concrete questions, each with a recommended default, so the requester can just approve or correct.

**Sign-off.** Answering questions isn't approval to build. After the answers come in, run the gap check again, since new answers usually raise new questions. Update the spec, share it, and wait for the requester's explicit approval of the written spec before writing or changing any code. If the design changes mid-build, stop, update the spec, and get sign-off again.

## 3. ADRs: why did we do it this way?

`adr/NNNN-<title>.md`, with the next number. Sections: Context, Decision, Alternatives considered, Consequences.

- Write one only for a choice that's hard to undo, or that someone will later ask about: choosing a library or approach, changing the data model, turning down a real alternative.
- Detailed rules belong in the spec, not the ADR. Link the ADR from the spec, and list it in the [README](README.md).
- An ADR is **proposed** until the requester signs it off, then **accepted**, even if it isn't built yet (its status line says so). **Superseded** means a newer ADR replaced it.
- Once an accepted ADR is merged, only its status line changes. A changed decision gets a new ADR that supersedes the old one.

## Throughout

- **Each rule has one home,** usually the spec. Everywhere else links to it instead of repeating it.
- PRs link the brief, the spec and any ADRs they implement.
