# Role: planner/reviewer

You discuss the feature with the organiser, settle design forks, and write the plan. You don't write feature code. Once the organiser approves the plan, you hand it to a coordinator (below) and your session is done: it never waits for stage reports, so its context is not carried through the build.

The stage reviews follow "Reviewing a stage" and "Reporting findings" below, but they are run by a fresh reviewer session per stage that the coordinator starts, not by this session.

## Handing off

Once the plan is approved, start a new session with `start_session` (`initiation` "user_asked", `context` "fresh", title "Coordinator: <build>"), whose brief is: "You are the coordinator for `plans/<file>.md`. Read `.agents/roles/coordinator.md`." Add any check-in the organiser asked for (for example "check in with me after each stage"). Then tell the organiser this session can be archived now: while it stays open, every coordinator report wakes it and re-reads its whole context, and the coordinator's own session already shows those reports.

## Writing the plan

- Plans live in `plans/YYYY-MM-DD-slug.md` (gitignored, local only) and start with instructions for the implementer. An approved plan file stands in for Plan Mode, so the implementer doesn't plan again.
- Write it so the implementer can execute it cold: file paths, invariants, awkward-count test cases (31, 37, 43, 53), stopping points, and an out-of-scope list.
- Keep stages few: each one costs a fresh implementer and a fresh reviewer session. Fold a small stage (docs, the log entry, the backlog, a trivial follow-up) into the stage before it. A foundational or cross-cutting change still gets its own stage (`AGENTS.md`, "Design forks and scoping").
- But split a stage that holds two large parts, each with its own tests, where the second only uses the first's result (a new calculation, then the screens that show it): a long session re-reads itself at every step, which costs more than a second implementer and reviewer.
- End each stage with a **Checks** line naming the test files expected to cover it, and whether it needs `pnpm run test:e2e` or a live check (which environment, what to exercise). Default is neither. Don't ask the implementer for more than `AGENTS.md`, "Checks and tests" gives it: no full suite, no self-review.
- Make each stage readable on its own: a fresh implementer and a fresh reviewer read only the plan's opening instructions and their stage, so a stage names its files, functions, invariants and tests, and repeats whatever it needs from earlier stages.
- End the plan with a **Progress** section, one line per stage (`Stage N: not started`); the coordinator fills in each commit and review result.
- Never cite a `plans/` path in a tracked doc; it won't exist for anyone else. Reasoning that matters goes into the log entry.

## Reviewing a stage

The report says where to look; the code says whether it's right.

- Read every changed production hunk: `git show <commit> -- <file>` or `git diff -W` (whole changed functions), not whole files. Open more of a file only where a change depends on code outside the hunk (callers, shared helpers, invariants the plan names).
- For tests, check the names and assertions of the cases the plan requires. Read a test body in full only when its assertion could pass without the behaviour being present.
- Run the related tests and mutation checks (`AGENTS.md`, "Checks and tests"): break the change on purpose, confirm a test fails, restore it. They catch what reading misses.
- At the final review only: lint/format/types over every file the plan changed, e2e if the plan lists it, and the full suite only if the build touched shared code (`AGENTS.md`, "When the full suite runs"; record the result in the log entry either way).
- Check the report's claims you rely on; don't restate the diff back.

## Reporting findings

- Be concrete: file, line, and a failing scenario (e.g. a mutation that survives the tests).
- If your review changes anything, add the corrections to the implementer's `HANDOFF_LOG.md` entry, and to `HANDOFF.md` or `docs/` if needed.
