# Backlog

What is not built yet: what the organiser asked for, known gaps, open decisions, parked ideas. Read it when planning, diagnosing or closing out a build; a build that settles an entry deletes it (its record is the `HANDOFF_LOG.md` entry). How the app behaves today, accepted limits included, is in the other `docs/` files, not here.

Tags: **To do** (asked for by the organiser), **Gap** (a known shortcoming), **Decision pending** (waiting for the organiser), **Idea** (not requested).

## Work queue
The organiser's order. One implementer builds at a time (every build lands on `test` in the same checkout); planning and the organiser's answers run alongside. A finished chunk leaves this list.

1. **I1** and **I2** as one polish pass, the schedule picture's entries first.
2. **B2** (the rest of it), **B6**, **B4**, then **B5**. B6 before B4, which folds upper and lower into the layered bracket.
3. **A2**, once bundle B is done.
4. **I3**, then **I4**: the Setup rework once B and A2 have added to Setup, the texts last. A small Setup change that can't wait is asked for on its own.

**Whenever wanted:** G1 to G3, D2 to D4, E3, E4, H1, H3, H4, J3, J4. **To place:** "Not in a bundle yet" below. **Low priority:** F7, and everything under "Parked".

## Bundles
A bundle groups entries that touch the same files or answer the same question, cut into chunks, each a plan of its own, listed in the order that saves rework. The bundles are a suggestion; the organiser places the chunks in the queue.

### A. Evidence, then the app's recommendation (`scripts/seeding-simulation/`, then Setup)
- **A2. To do — Letting the app choose the best setup for a field.** The app already writes the layered bracket and the ladder side by side, works out "Advance to bracket" and plans to the games in all. Left: recommending the pooling (kind and counted rounds), the recipe and the ending for a mode and a head count, and how many games a stage gets. The pooling evidence is in (`HANDOFF_LOG.md`, "Which pooling system ranks best"); the bracket side is not simulated yet (whole tournaments to the Final, comparing the layered bracket, the ladder, a waterfall with second chances, double elimination and Kings Valley on the same measures). Needs bundle B.

### B. App-written brackets for every format (`layered-*.ts`, `ladder-*.ts`, `upper-lower*.ts`, `kings-valley.ts`, `bracket-versions.ts`)
Built: both recipes for FFA and head to head, the layered bracket for team formats of three or more teams a room (`docs/rules.md`, "Layered bracket", "Ladder").
- **B2. Team formats, what is left** (each a plan of its own):
  - **To do — Team ladder.** A ladder for team formats of three or more teams a room, Kings Valley's team rooms likely folded in (B4). A room ladder for rooms of four whose bottom room closes every round never lets a win gain ground, so the recipe needs other moves or another ending, simulated before any rule is proposed; `LADDER_FORMATS` widens then.
  - **Idea — The versions panel for formats with one app-written bracket**, once team formats have a second recipe (Setup shows it only where two or more app-written brackets are allowed).
  - **To do — Full rooms for a team format's shared-Final double elimination**, which has short rooms after its first round (`docs/rules.md`, `double-elimination-shared-final`); needs a design of its own.
- **B6. To do — A head-to-head layered bracket keeps best losers where a rest would do.** The top level before Semi-Final A may play, then rest a round, its losers joining the level below a round late. Decided and planned in four stages: `plans/2026-12-12-head-to-head-upper-rest.md`.
- **B4. To do — Retiring Kings Valley and the upper and lower bracket** once the recipes cover their formats: Kings Valley into the ladder (the same format with fixed numbers), upper and lower into the layered bracket; stored tournaments stay viewable. It lifts their limits in `docs/rules.md` (Kings Valley's size limit and a removal below the minimum, upper and lower's FFA 17–23 and above 32), and with them:
  - **Gap** — a Kings Valley team ladder plans its last round before the Final as two rooms of one team fewer (2v2v2 2 + 2, 2v2v2v2 3 + 3, 2v2v2v2v2 4 + 4);
  - **Gap** — a 1v1 or 3v3 Setup form left at its defaults shows an upper and lower refusal nobody typed ("Advance to bracket (24) has no upper and lower bracket: use 8.", `upperLowerEntry`);
  - the round fields `kvPromoteCounts`, `kvDemoteCounts` and `kvEliminateCount`, written at generation but read only by `kings-valley.test.ts` and `room-exits.test.ts`.
- **B5. To do — Single elimination's Semis as a stage of its own**: its own size rules, `semisGames`/`semisBestOf` and the floor `getMinimumBracketUnits`, or one more elimination round, now that the written brackets choose between two endings. With it, **Gap** — a Semis size override smaller than the Final is accepted (FFA at 37 with Semis 6 cuts to 6 players that "advance 8" into an 8-seat Final; only the other direction is checked, `planSizeOverrides`, `generation-plan-bracket.ts`).
- **Gap — Three levels above 48 in the bracket** are built and tested by invariants only; the organiser hasn't seen one.

### D. Points, ties and match results (`match-results.ts`, `round-match-formats.ts`, `scoring.ts`)
- **D2. To do — Tie-margin defaults per mode, target score and in-game scoring type.** The game has three target scores and several in-game scoring types (flat, flattened, percent), and the margin that suits a tie differs by mode. `defaultTieMargin` holds one value (`team-4v4: 100` at target 1400) and isn't adjusted for a team a player short. Needs the target score as a setting the app knows (today free text in round notes), shown and edited in Setup. The organiser is gathering the values.
- **D3. To do — Tie wins and tie losses in every format.** Match results exist for a group stage and for a head-to-head Swiss or qualification table. Format by format, two decisions each: the window (the margin) and how it shows in the points. Open: whether it means anything in multi-unit rooms, in eliminations and in Best-of matches. A design question first.
- **D4. To do — Counting only each unit's best games of a round** (the best x of N, chosen per unit): a third match format beside "N games, summed" and "Best of N", applied by `applyMatchFormats` and read wherever a summed total is (`scoring.ts`, `comparableScore`, the Final's ranking, the game columns showing the dropped games). To decide: every stage or only the Final, and how an absent game counts. With it, `totalScore` of a Best-of pooling round, which sums the games won (nothing reads it today).

### E. Swiss and draws (`swiss-pairing.ts`, `roomHistory`, the draws of `docs/seeding.md`)
- **E2. To do — Swiss as a system for the whole tournament**, its standings the result. Today Swiss is a head-to-head pooling phase only. To decide: head to head only or multi-unit rooms (an FFA Swiss has no standard pairing rule); how many rounds a count needs (about log2 of the field finds one unbeaten winner; the first real Swiss, 12 teams, needed all 6: `HANDOFF_LOG.md`, "Audit of the first Swiss on production"); whether a short bracket may follow; Buchholz as a tie-break (a simulation put room share ahead of the Buchholz family on every measure: "The Swiss tie-break compared"). No rematch while a pairing without one exists is already built.
- **E3. To do — A level per unit, for the draw.** The organiser grades units into levels, typed where the roster is managed (F1 left room for a level column), and the draw uses them: a room or group with one unit of each level, a draft tour, seeds for a Swiss (top half against bottom half in round 1, score groups ordered by seed). Today round 1 is a random shuffle and later draws use results only. To decide: what levels do after round 1, and whether the roster's order shows and can be changed as a seed (the group stage's snake already reads the loaded order as pots). Evidence: a seed helps only if every round's pairing uses it (`plans/2026-12-12-swiss-vs-groups-seeding-study.md`; `HANDOFF_LOG.md`, "Studies kept only in session memory").
- **E4. Draw studies with the simulation:**
  - **Decision pending — Double elimination draw weights.** Its rounds use the generic warm-up and Semis weights (`DIVERSITY_PRIORITY_WEIGHT_*`, `BALANCE_PRIORITY_WEIGHT_*`, `wave-draw.ts`), moved along each side by `doubleEliminationApproachProgress`; the generic curve was confirmed, this per-side curve never was.
  - **Gap — In FFA and multi-team brackets a best-of-a-place pick is drawn with its source room's seed**, level with the units that made their place outright. Wanted: as in rooms of two, the picks in a tier of their own after the round's other arrivals, in race order (`drawCustomBracketPool`).
  - **Gap — The structural preview does not follow "best losers are seeded last"** (`projectFutureRoundSlots`). Wanted: the preview gated by `bestPickSeedVersion`, so stored tournaments' previews don't change.
  - **Decision pending — Searching every wave combination together in small waterfall and double-elimination draws.** `tieredBracketSeed` places one wave at a time and never revisits a choice; scoring every combination with the same cost finds draws it misses (one repeat fewer in tournament `1792339397443`'s Round 5-1). Small rounds only. Low impact; the organiser asked for the details before deciding.
  - **To do — Review the audit observations of tournament `1792339397443`**: shared points deciding a qualifying cut, a late joiner seeded slightly below the room average, lower-band units playing more rounds to reach the Final (`HANDOFF_LOG.md`, "Audit of tournament 1792339397443").
  - **Idea — Project single elimination, Semis and double elimination through their real draw**, as the Custom bracket is (`drawPoolAsRealDraw`), instead of the approximation `distributeTierMajorPool`. Needs their history (and a tier for double elimination's `round-edge` slots) first.

### F. The roster (`RankingsRoster.tsx`, `roster-edits.ts`, `reserves.ts`, `confirmations.ts`)
- **F7. To do — Players confirm their own participation, and the schedule follows confirmations.** Long term, both parts together: (1) generating with confirmed units only (in a team format, every member or enough to play), with a "remove unconfirmed" button; (2) a player confirms themselves, which needs a signed-in account tied to a roster name, a write path that isn't admin-only, and a rule for an unconfirmed player at the deadline. Today only an admin marks a player, and generation reads no confirmation.

### G. Custom bracket editing and double elimination (`waterfall-*.ts`, the graph editor, `double-elimination*.ts`)
- **G1. Uneven wins:**
  - **To do — The uneven wins typed on the round that plays them.** The graph editor shows each finalist's target as "Wins needed in Final" under its source round (`WinsNeededBox`, `WaterfallRoundEditor.tsx`); wanted on the `WINS` round itself, one box per arriving band, named by its source ("From Semi A: wins needed"). The graph text doesn't change.
  - **Gap — A drawn round's uneven wins can't change before it has a score.** A drawn `WINS` round keeps the targets its seats were stamped with (`RoundAssignment.winsNeeded`) and refuses a change. Wanted: a drawn round with no score takes any format change, its targets restamped from the new graph; the seat must then keep its source round after the draw (`seedRoundFromPendingPool` deletes it). To check in the plan: the same for "Correct current round" → "Match format", and whether upper and lower's uneven-wins Final can change live.
  - **To do — The race Grand Final on the uneven-wins format** (`WINS`).
- **G2. The live graph edit:**
  - **Gap — A live graph edit can move a Qual or Groups band boundary into an unresolved tie**, which the default order then decides silently (kept tie resolutions cover only the old boundaries).
  - **Gap — Copy settings moves pictures by the rename map over all of `info/notePictures`** (`renameNotePictureRounds`), so a picture the tournament already had under a copied round's name moves too. A precise move needs the copy to return the ids it placed.
  - **Gap — A `COLUMN` number holds a round back in dependency play, and the Bracket doesn't say why** (decided: a layout change only).
- **G3. To do — Double elimination after a pooling phase, entering by place**: the top qualifiers into the Winners bracket, the lower ones straight into the Losers bracket (today every qualifier enters the Winners bracket; in head to head the two-level layered bracket already covers it). Raised on test tournament `1793550672870`, whose double-elimination columns were also found poorly organised: to look at with the organiser. Touches `double-elimination.ts`, `double-elimination-shared-final.ts`, `seedFromPoolingExit`.
- **G4. Ideas for the graph editor**: named saved templates; a starter wizard (a shape and a count in, a graph that adds up out); a drag-and-drop canvas; every validation problem at once (`validateAndOrderWaterfallGraph` reports the first); rank-order seating inside a destination, or a band routed to a given room; the qualification table drawn as a node; a warning for a round no one reaches (`docs/rules.md`, "A short entry round").

### H. Safety on a tournament day, and the tournament's lifecycle (`live-sync.ts`, `tournaments/`, the permission check)
- **H1. To do on request — Several admins at once**: lift the limits in `docs/platform.md`, "Sync and persistence" (Next Round can advance without a score still on its way; the last Setup save wins; the rules text is sent when its box is left).
- **H3. To do — "Unofficial" tournaments, and admins limited to them**: a visible, listed mark for a tournament outside the official tour; later, a role below Tour Host with admin rights on Unofficial tournaments only, checked per tournament on the server (`requireTourAdminPermission`). With it, "Login tokens" under "Waiting on CFP".
- **H4. To do — Export and import a tournament**, for safety. To decide: what an import does to an existing id (a copy under a new id is safest), who may import (admins, server-validated), and whether an editable text view of a Custom bracket graph comes back with it.

### I. Screens and texts
- **I1. Bracket, Standings and Rankings** (the schedule picture's two entries first):
  - **To do — The schedule picture**: the pooling block shows only rounds and games ("Round 1–4, 2 games each"), which rounds count and a group stage's number of groups (no notes, no matches per round); the title and format line move to the left, since they are hidden when the bracket extends right; explore fitting the whole picture in its window with no sideways scroll.
  - **To do — One schedule preview for Info and the Bracket**, reused rather than built per place. Which Bracket view is meant (the viewer's draw-free preview, `draw-preview.ts`, or the admin's drawn rounds) is asked when planned.
  - **Gap — The viewer's Bracket preview doesn't show the qualification phase**: wanted, its kind (Swiss, table, groups, warm-ups), its rounds and which places go on. Meets the previous entry.
  - **To do — Score tables with too much space**: the admin's room row puts the score input on a line of its own, doubling each row; a more compact row (the input in the score's place, or beside it).
  - **To do — The lucky-loser race box doesn't say who makes it**: each candidate marked Through, Undecided or Out, in the Bracket's colours.
  - **To do — Settings pictures: reuse and limits**: one stored picture shared by several boxes (each box stores its own today, each counting towards the 24). Also open: a viewer's picture cache is never trimmed; no pictures in the Rankings export image or the Info rules text; no per-room settings.
  - **To do — One page width for every tab.**
  - **To do — The browser's Back button leaves the site**: a history entry per tab change and per tournament opened (`shell/`, `src/routes/`).
  - **To do — A tab opens at its top**, wherever the previous one was scrolled.
  - **Gap — Per-match averages that differ by less than a tenth read the same** ("2.3" for 7/3 and 9/4); the rank and tie-break still tell them apart.
  - **Gap — The Next Round bar names every round it sends on**: a head-to-head ladder column of 13 matches fills a quarter of a phone screen; a count or the column's name instead.
  - **Decision pending — Two levels of "where do I stand"**: the Bracket's standings column and Rankings both say where a unit stands; are both needed?
  - **Decision pending — Waterfall depth in Rankings**: units out of a waterfall are ordered like any round (play order, place, relative share, pooling standings), not by graph depth; no single depth order fits every graph.
- **I2. Phone and narrow windows:**
  - **To do — The phone design looks very dark** (a player's screenshot of the Bracket, near-black background): compare with the same page on a desktop, possibly the phone's own dark mode.
  - **To do — The header in a narrow window** (two windows side by side on a 13-inch laptop): drop "Signed in · <role>" for a circle with the account's initial that opens the account menu; when only a few tabs fit, a drop-down of the tabs instead of the sideways scroll.
  - **Gap — Phone layout gaps**: the "Delete screenshot" ✕ on a lobby thumbnail is 26 px, not 44 (a row under the picture is not designed); at 360 px the admin's five tabs scroll sideways (they fit from 375 px); links inside a sentence aren't 44 px targets.
- **I3. To do — A full rework of the Setup screen**, after B and A2 have added to Setup. With it: the layered bracket's small Setup changes (collected from the organiser when planned); moving the roster's loading (Setup's ROSTER panel) into the Players tab; as a starting point, the redesign leftovers (the exit icon's glyph, the emoji marks ✋ ⚖ ⚠, the Q17 board's Setup controls: toggles, steppers, a roster list; the folded-round ideas "your place, big" and "standings after the round").
- **I4. To do — Review the texts on the whole website**, last. Already found: `waterfall-best.ts` ("room(s)" and "--"), `roster.ts` ("team(s)"), the head-count check's "players are registered --" in a team format, the other "--" in the Custom bracket checks, a built-in Final or Semis that messages through `plainRoundName` as "Round N", and `waterfall-graph-check.ts`'s "The Qual line sends no qualification rank on" under an entry round, where the editor says "Entry round".
- **Ideas, not requested**: the Final as a live leaderboard (reordering after each game, likely with a "next game" step); a tie for 3rd on the Rankings podium (a fourth or a shared card); game scores outside the Bracket (Rankings, the export image, which game each unit won); the header band (no direction yet); gold, silver and bronze on the Final's rows; "ABS?" on the admin's EXPECTED rows and team member lines, with a legend row.

### J. Tests and code health
- **J3. Gap — Partial automated test coverage**: see `docs/platform.md`, "Tests", "Not covered". Not live-tested: refusing a screenshot upload or delete on a finished tournament.
- **J4. To do if wanted — A pass on long screen components**, after I3: `DraftEditor`, `BracketRounds`, `BracketView`, `WaterfallGraphEditor`, `RunningWaterfallPanel`, `ManageRoster`, `AppShell`, `RoomRow`, `waterfall-draft.ts` and `layered-search.ts`'s `createBracketSearch`.
- **J5. To do — One rules version instead of a field per rule change**: one number stamped on every new tournament, raised by one per rule change, each helper in `rule-versions.ts` reading "at least N"; a stored tournament without it keeps reading its own fields (`pointsVersion`, `absenceVersion`, `vacantSlotVersion`, `dependencyPlayVersion`, `upperLowerVersion`, `roomSizeCutVersion`, the unread `cutVersion` and `groupAverageVersion`). No visible change; a cleanup pass of its own.

## Not in a bundle yet
- **Gap — Round 1's bye goes to the first unit of the roster.** When round 1 needs a bye (an odd head-to-head field in a table or a Swiss), `startTournament` (`generation-start.ts`) gives it to `rosterKeys(players)[0]` and shuffles the rest, so the first name pasted or signed up gets a free win. Not in `docs/rules.md`. Group membership and fixed draws follow roster order by design.
- **Gap — A unit absent from round 1 that the draw gives the bye earns the bye's points** (from round 2 a likely absentee's bye earns nothing, `absentBye`). Not decided (`HANDOFF_LOG.md`, "D1, three decisions on points").
- **Gap — Custom bracket rounds with lines of their own per room keep fixed places.** The fair cut covers Custom bracket rounds of one boundary; a round whose rooms have lines of their own, more than one boundary or a BEST line (among them the full-room layered level rounds that send on the best of a place) keeps fixed places whatever the rooms hold.
- **To do — Counting how many times a pair met.** `state.roomHistory` keeps only the last round a pair shared, so in a long FFA pooling a third meeting costs no more than a second (`wave-fill.ts`). A count beside the last round, rebuilt by `rewindRoomHistory` too. FFA draws only: the Swiss counts its own meetings.

## Parked
Not built unless the organiser brings it back.
- **A Setup lock for FFA rooms**: a switch keeping rooms to one size (all 8s). Open: only 8, or 6–8; what the table does with a count that isn't a multiple of 8; which brackets it covers. Touches `roomSize`, `distributeRooms`, `getMinimumBracketUnits` and every reader of `roomSize.min`/`max` as a hard limit.
- **Match results for Best of 5 and 7**: only a Best of 3 is mapped; `bestOfCode` already reads any length, only generation and Setup refuse 5 and 7. A win by one game would be a Tie Win.
- **Seeding qualification rounds by results**: the tiered draw seats one unit of each place tier per room, so a room winner meets weaker opponents next. The organiser wants to take it up with the community (`HANDOFF_LOG.md`, "Smaller-room seats spread evenly, places-only placeholders, the "Expected" draw, and a seeding simulation").
- **A best of a place read as the fair cut** (each place's units judged by percentile among rooms of their own size, not raw share): hard to follow for little gain.
- **"What do I need?" for a followed player during pooling**: needs a definition first (guaranteed or likely) and wording that never promises more than the standings know.
- **A presentation mode for the Bracket**: no score inputs or follow bar, for a shared screen.
- **Typing a ladder's moves**: who plays, the ladder's size, its rounds and the number out typed; how many go up and down stays the app's.

## Waiting on CFP
- **Login tokens, and silent renewal**: how long a token lives, whether a new login elsewhere ends older ones, whether test and production issue separate tokens, what a refresh looks like. `/auth/logintoken` returns a fresh `accessToken` that `AuthProvider.restoreSession` stores but `requireTourAdminPermission` never does; if tokens are short-lived, refresh them before they end, on the client and in the server's cache.
- **Round notes from CFP room settings**, if CFP ever exposes them (check whether the target score is the setting that changes most).
- **Rooms ready between rounds**: players wait for someone to create the next round's CFP rooms; rooms pre-created per Bracket room would help. The app's part, if any: names players can find in the game, or a link per room.
