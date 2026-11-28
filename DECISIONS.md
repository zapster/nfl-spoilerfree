# Project Decisions

This file records product and implementation decisions for the current app.

## Product Structure

- The app provides Schedule, Standings, and Playoffs views for the selected
  season.
- Schedule and Standings use regular-season games; Playoffs uses postseason
  games.
- Standings are grouped by AFC/NFC conference and division.
- The regular-season schedule renders every regular-season week.
- The current week is expanded by default; all other weeks start collapsed as
  compact clickable banners.
- Start each week on the earliest published game date assigned to that week,
  even when that date is not Thursday. Determine the current week by comparing
  those dates with today's date in `America/New_York`, independent of the
  viewer's time zone or whether any results are final. Do not label a week
  current before the season's first game date or after its final game date.
- Outside the season's date range, expand and scroll to the opening week before
  the season, or the final week after it, without a current-week label.
- Interpret published `gameday` and `gametime` values together in
  `America/New_York`, as specified by the nflverse schedule data dictionary.
  Present known kickoffs and their weekday/date labels in the browser's default
  time zone and locale; week date ranges use those local kickoff dates. Keep
  games without a known kickoff time as `Time TBD` and retain their published
  date for date labels. This presentation conversion does not change the
  New York-based current-week calculation above.
- Entering the Schedule view scrolls to the current week.
- Week expansion state is kept in memory across renders, but not persisted.
- A `Manage data` action beside the season picker opens data import, export, and
  reset controls.

## Spoiler Behavior

- Scores are loaded with game data but hidden by default.
- Each completed game has its own centered reveal/hide toggle, affecting only
  that game's score.
- A per-week `Reveal all` control reveals every completed result in that week;
  scheduled games remain untouched.
- The schedule has a season-wide `Reveal all` / `All revealed` toggle for all
  completed games; scheduled games remain untouched.
- Revealed game IDs persist in versioned `localStorage` keys scoped by season.
- Restore only saved IDs that match currently completed games; new and scheduled
  games remain hidden until revealed.
- If local storage is unavailable or invalid, reveal/hide still works in memory.
- Spoiler protection prevents accidental display, not deliberate inspection of
  browser memory, storage, or developer tools.

## User Data Management

- Export a versioned JSON backup containing revealed game IDs grouped by season;
  do not include scores or downloaded NFL data.
- Import merges and deduplicates revealed IDs with existing selections.
- Only IDs matching completed games in the loaded season are restored as
  revealed.
- Reset asks for confirmation and clears this app's reveal selections across all
  seasons and its saved season preference, not unrelated browser storage.
- Clear cache removes the cached manifest and all season snapshots from
  IndexedDB without changing reveal selections or the current page's in-memory
  data.

## Team Game Drilldown

- Clicking a team's identity in Schedule or Standings opens a shared nearly
  full-screen dialog on desktop and mobile.
- The dialog lists that team's regular-season games chronologically in one panel,
  with the week and date shown on each game row; postseason games are excluded.
- Mark the current week in the team's game list when that week is present.
- Open the list scrolled to the current week, or the nearest prior team week
  during a bye. Outside the season date range, use the opening or final focus
  week without marking it current.
- Per-game score controls use the same persisted reveal state as the main views.
- Closing the dialog returns to the originating view, scroll position, and team
  control.
- The dialog also links to that team's conference division standings, focusing
  and highlighting the team's row; this is intentional navigation rather than a
  dialog close that returns to the originating view.

## Partial-Result Standings

- Standings are calculated only from completed games whose results the user has
  revealed.
- Division standings use the NFL division tiebreaking sequence, calculated only
  from revealed results. If the available source data cannot distinguish a tie
  at the final net-touchdown/coin-toss steps, use team-name order as a stable
  fallback; the published schedule contains final scores but not touchdown
  counts.
- Winning percentage gives revealed ties half credit using
  `(wins + 0.5 * ties) / gamesPlayed`.
- A partial record must be labeled as a known or revealed record, not presented
  as the team's complete actual record.
- If the latest completed game is unrevealed, show the last known streak with a
  trailing `?`; show `?` alone when every completed result is unrevealed.
- If the latest result is known but an unrevealed game prevents confirming where
  the streak began, show `W?` or `L?` instead of a numeric streak.
- Show a numeric streak only when its boundary is known: the preceding game is
  revealed as the opposite result, or the streak reaches the start of the
  season. Add a trailing `?` when newer completed results are unrevealed.
- For chronological results `? W W`, show `W?`, not `W2`, because the first
  result could extend or break the visible streak.
- For chronological results `L W W ?`, show `W2?`: the known run is visible,
  but hidden newer results could extend or break it.

## Playoff Seeding Algorithm

- Calculate playoff seeds for the 2020-present NFL format only: four division
  winners and three wild cards per conference, with seeds 1–7.
- Apply the current NFL division and wild-card tiebreaking procedures, including
  multi-team selection, repeated wild-card selection, and division winners'
  cross-division seeding.
- Use only revealed, final regular-season results. Return provisional seeds
  while any regular-season game in the supplied schedule is unfinished or
  unrevealed; callers must pass the full selected-season schedule.
- Reseed after the Wild Card round: seed 1 hosts the lowest-seeded survivor, and
  the other two survivors play at the higher seed.
- The published game data has no touchdown totals. If a fully revealed season
  remains tied after available tiebreakers, expose the unresolved net-touchdown
  step and use a stable display order without claiming it is the official NFL
  tiebreak result.
- Historical playoff formats and tiebreaking procedures before 2020 are out of
  scope for this algorithm.
- The Playoffs view uses provisional seeds until every regular-season result is
  final and revealed. In the mobile layout, AFC/NFC tabs switch conference
  brackets; desktop shows both conferences side by side, with one shared Super
  Bowl section below.
- Do not show a later-round participant until the result that advances that team
  has been revealed. Apply this dependency successively from Wild Card to
  Divisional, Conference Championship, and Super Bowl.
- Reuse the selected season's saved reveal IDs for postseason scores. Historical
  seasons before 2020 show that playoff seeding is unsupported.

## Schedule Records

- Show each team's W-L record immediately before each game in the schedule and
  team game dialog. Include only earlier completed results the user has
  revealed; an asterisk marks a partial record when earlier results are hidden.
- Do not show a streak in the matchup row, to keep team identities clear on
  small screens.

## Data Loading and Caching

- Show a first-use notice describing `localStorage` preferences, the IndexedDB
  data cache, external resource requests, and the absence of analytics or
  advertising trackers. Wait for Continue before reading saved preferences or
  loading app data; Leave exits. Remember acceptance in `localStorage` when
  available; if storage is unavailable, allow the current visit and show the
  notice again next time. Per the owner's product decision, there is no in-app
  cache opt-out. Resetting saved selections does not remove the notice
  acknowledgment.
- Keep the deployed app static. Read immutable, hash-versioned season and team
  CSV snapshots from the published data repository; source URLs and attribution
  are in `README.md`.
- Build the season picker from manifest entries with regular-season records,
  newest first. Default to the newest season and persist the selection.
- Load only the selected season. Use `REG` games for the Schedule and Standings
  views and postseason game types for Playoffs. Derive standings and seeds
  rather than persisting them.
- Cache the manifest and season CSVs in IndexedDB; keep the season preference
  and revealed game IDs in separate `localStorage` keys.
- Revalidate the manifest hourly and refresh CSVs when their digest changes.
  Use the digest as a cache version identifier, not as client-side verification
  of downloaded bytes. Keep cached snapshots usable offline or after a failed
  refresh.
- Use `cache: "no-store"` for source requests, allow users to clear the cache,
  and fall back to network loading if IndexedDB is unavailable.

## Team Presentation

- Use logo URLs from nflverse team metadata where available.
- Keep team identity available through text and team-color abbreviations when an
  image is unavailable.

## Open Decisions

- Whether team logo assets should eventually be mirrored locally.
