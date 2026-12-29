# Feature workflow

How a feature goes from an idea to code, for anyone building one, with or without an AI agent. "The requester" is whoever asked for the feature. "The author" is whoever writes the docs, a person or an agent.

## Which docs a piece of work needs

| Work | Brief | Spec | ADRs |
|---|---|---|---|
| Bug fix | No | No | Only for a real choice |
| Small feature | Yes | No, the brief lists its few rules | Only for a real choice |
| Big feature | Yes | Yes, once the brief passes about a page and a half or needs a table of rules | Only for a real choice |

### What belongs in core's docs

**Core's docs say what is presented, not how.** Data, permissions and rules belong here, including what someone can see and do. Layout, columns, sorting and filter controls, buttons, wording on screen and navigation belong in the docs of the repo that shows them: the website or the bot.

- **Belongs in core:** "Reviewers see which players are also on another active team."
- **Belongs in the client:** "A blue label under the team name shows it, and clicking the label opens the other team."

A feature that needs both gets a brief in each repo, linked to each other. A decision that's only about one client goes in that repo's `docs/adr/`.

## 1. Brief: is this worth doing?

`features/<feature-name>.md`, one page. The author drafts it by interviewing the requester with a few focused questions.

- **Sections:** Depends on (other features it needs first), Problem, Users, Goals (must have and nice to have), Non-goals, Open questions.
- **Size:** check it's one feature (below) before sign-off.
- **Sign-off:** get the requester's explicit OK on the written brief before writing the spec, or before writing code if there's no spec.

### Is it one feature?

Small features are easier to review, sign off and ship. Before the brief is signed off, check:

- **Does it do one thing?** If you can't describe it in one sentence without joining two separate things, split it.
- **Could one part ship, or be delayed, without the other?** If so, they're separate features.
- **Is each part useful on its own?** If not, it's split too far. Don't split by core, website and bot, since a feature usually needs all three.

When you split a feature:

- Each part gets its own brief, and its own spec if it needs one, and is signed off on its own.
- "Depends on" gives the build order.
- If the parts share rules, the one that ships first owns them, and the others link to it.

A change to rules an existing feature already has goes in that feature's spec, even if it ships later. Otherwise people have to read two specs to know what's allowed. The exception is a rule several features share: it can get its own brief and spec, and each of those features' specs links to it where the rule applies (for example, [players on two teams](specs/players-on-two-teams.md)).

## 2. Spec: is this how it should work?

`specs/<feature-name>.md`, with the same file name as the brief. It holds every rule and edge case, permissions, data changes, rollout and testing, and future work.

**If it passes about 1,500 words,** stop and check again that it's [one feature](#is-it-one-feature). That's a prompt to check, not a limit.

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
