import assert from "node:assert/strict";
import test from "node:test";
import {
  calculatePlayoffSeeding,
  conferenceChampionshipMatchup,
  divisionalMatchups,
  wildCardMatchups,
} from "../nfl-playoff-seeding.mjs";

const conferences = ["AFC", "NFC"];
const divisions = ["East", "North", "South", "West"];

function leagueTeams() {
  return conferences.flatMap((conference) => divisions.flatMap((division) => (
    [1, 2, 3, 4].map((number) => {
      const abbreviation = `${conference === "AFC" ? "A" : "N"}${division[0]}${number}`;
      return {
        abbreviation,
        name: `${conference} ${division} Team ${number}`,
        nickname: `${conference} ${division} ${number}`,
        conference,
        division,
      };
    })
  )));
}

function game(id, awayTeam, homeTeam, awayScore, homeScore, gameType = "REG") {
  return {
    id,
    gameType,
    awayTeam,
    homeTeam,
    awayScore,
    homeScore,
    status: "final",
  };
}

function teamSeed(result, abbreviation, conference = "AFC") {
  return result.seeds.find((seed) => (
    seed.conference === conference && seed.team.abbreviation === abbreviation
  ));
}

function seededLeague(games = [], revealedGameIds = new Set(games.map(({ id }) => id))) {
  return calculatePlayoffSeeding({
    season: 2020,
    teams: leagueTeams(),
    games,
    revealedGameIds,
  });
}

test("assigns four division-winner seeds and three wild-card seeds per conference", () => {
  const result = seededLeague();

  assert.equal(result.seeds.length, 14);
  conferences.forEach((conference) => {
    const conferenceSeeds = result.seeds.filter((seed) => seed.conference === conference);
    assert.deepEqual(conferenceSeeds.map(({ seed }) => seed), [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(conferenceSeeds.filter(({ berth }) => berth === "division-winner").length, 4);
    assert.equal(conferenceSeeds.filter(({ berth }) => berth === "wild-card").length, 3);
  });
  assert.equal(result.provisional, true);
});

test("rejects seasons before the 2020 playoff format", () => {
  assert.throws(
    () => calculatePlayoffSeeding({
      season: 2019,
      teams: leagueTeams(),
      games: [],
      revealedGameIds: new Set(),
    }),
    /supported from 2020 onward/,
  );
});

test("uses division head-to-head to decide a tied division title", () => {
  const games = [
    game("east-head-to-head", "AE2", "AE1", 10, 20),
    game("north-over-east", "AE1", "AN1", 10, 20),
    game("east-over-north", "AN1", "AE2", 10, 20),
  ];
  const result = seededLeague(games);

  assert.equal(teamSeed(result, "AE1").berth, "division-winner");
  assert.notEqual(teamSeed(result, "AE2").berth, "division-winner");
  assert.equal(teamSeed(result, "AE1").record.wins, 1);
  assert.equal(teamSeed(result, "AE1").record.losses, 1);
});

test("uses wild-card tiebreakers to rank division winners from different divisions", () => {
  const games = [
    game("east-over-north", "AN1", "AE1", 10, 20),
    game("south-over-east", "AE1", "AS1", 10, 20),
    game("north-over-south", "AS1", "AN1", 10, 20),
    game("south-over-south", "AS3", "AS2", 10, 20),
    { id: "unfinished", gameType: "REG", awayTeam: "AE3", homeTeam: "AE4", status: "scheduled" },
  ];
  const result = seededLeague(games, new Set(games.filter(({ status }) => status === "final").map(({ id }) => id)));

  assert.equal(teamSeed(result, "AS2").seed, 1);
  assert.equal(teamSeed(result, "AE1").seed, 2);
  assert.equal(teamSeed(result, "AN1").seed, 3);
  assert.equal(result.provisional, true);
});

test("uses head-to-head for a two-team wild-card tie across divisions", () => {
  const games = [
    game("east-over-north", "AN2", "AE2", 10, 20),
    game("east-leader-over-east", "AE2", "AE1", 10, 20),
    game("north-over-north", "AN3", "AN2", 10, 20),
    game("north-leader-over-north", "AN4", "AN1", 10, 20),
  ];
  const result = seededLeague(games);

  assert.equal(teamSeed(result, "AE1").berth, "division-winner");
  assert.equal(teamSeed(result, "AN1").berth, "division-winner");
  assert.equal(teamSeed(result, "AE2").seed, 5);
  assert.equal(teamSeed(result, "AN2").seed, 6);
});

test("uses a multi-team head-to-head sweep, then restarts as a two-team tie", () => {
  const games = [
    game("east-over-north", "AN2", "AE2", 10, 20),
    game("east-over-south", "AS2", "AE2", 10, 20),
    game("north-over-south", "AS2", "AN2", 10, 20),
    game("east-leader-beats-east", "AE2", "AE1", 10, 20),
    game("west-over-east", "AE2", "AW2", 10, 20),
    game("north-leader-beats-north", "AN4", "AN1", 10, 20),
    game("north-beats-west", "AW1", "AN2", 10, 20),
    game("west-beats-north", "AN2", "AW2", 10, 20),
    game("south-beats-south", "AS3", "AS2", 10, 20),
    game("south-beats-south-2", "AS4", "AS2", 10, 20),
    game("south-leader-beats-south", "AS4", "AS1", 10, 20),
  ];
  const result = seededLeague(games);

  assert.equal(teamSeed(result, "AE2").seed, 5);
  assert.equal(teamSeed(result, "AN2").seed, 6);
  assert.equal(teamSeed(result, "AS2").seed, 7);
});

test("hidden final scores do not affect the provisional seeds or records", () => {
  const firstSchedule = [game("hidden-game", "AE1", "AE2", 7, 21)];
  const secondSchedule = [game("hidden-game", "AE1", "AE2", 30, 0)];
  const first = seededLeague(firstSchedule, new Set());
  const second = seededLeague(secondSchedule, new Set());

  assert.deepEqual(
    first.seeds.map(({ conference, seed, team }) => [conference, seed, team.abbreviation]),
    second.seeds.map(({ conference, seed, team }) => [conference, seed, team.abbreviation]),
  );
  assert.equal(teamSeed(first, "AE1").record.gamesPlayed, 0);
  assert.equal(teamSeed(first, "AE1").provisional, true);
});

test("continues the wild-card ranking for the three teams just outside the bracket", () => {
  const games = [
    game("east-leader", "AE2", "AE1", 10, 20),
    game("west-leader", "AW4", "AW1", 10, 20),
    game("east-west-tiebreaker", "AW2", "AE2", 10, 20),
    game("west-win", "AW3", "AW2", 10, 20),
    game("north-leader", "AN2", "AN1", 10, 20),
    game("north-win-one", "NE1", "AN2", 10, 20),
    game("north-win-two", "NE2", "AN2", 10, 20),
    game("south-leader", "AS2", "AS1", 10, 20),
    game("south-win-one", "NS1", "AS2", 10, 20),
    game("south-win-two", "NS2", "AS2", 10, 20),
    game("north-chaser-loss", "AN3", "AN1", 10, 20),
    game("north-chaser-tie", "NN1", "AN3", 10, 10),
    game("south-chaser-loss-one", "AS3", "AS1", 10, 20),
    game("south-chaser-loss-two", "AS3", "AE1", 10, 20),
    game("south-chaser-tie", "NS3", "AS3", 10, 10),
  ];
  const hidden = game("hidden-rematch", "AE2", "AW2", 10, 20);
  const revealed = new Set(games.map(({ id }) => id));
  const result = seededLeague([...games, hidden], revealed);

  assert.equal(teamSeed(result, "AE2").seed, 7);
  assert.deepEqual(result.inTheHunt.AFC.map(({ team, record }) => [team.abbreviation, record]), [
    ["AW2", { wins: 1, losses: 1, ties: 0 }],
    ["AN3", { wins: 0, losses: 1, ties: 1 }],
    ["AS3", { wins: 0, losses: 2, ties: 1 }],
  ]);
  for (const conference of conferences) {
    assert.equal(result.inTheHunt[conference].length, 3);
    for (const { team } of result.inTheHunt[conference]) {
      assert.equal(team.conference, conference);
      assert.equal(teamSeed(result, team.abbreviation, conference), undefined);
    }
  }

  const changedHidden = { ...hidden, awayScore: hidden.homeScore, homeScore: hidden.awayScore };
  assert.deepEqual(seededLeague([...games, changedHidden], revealed).inTheHunt, result.inTheHunt);

  revealed.add(hidden.id);
  const updated = seededLeague([...games, hidden], revealed);
  assert.equal(teamSeed(updated, "AW2").berth, "wild-card");
  assert.equal(updated.inTheHunt.AFC[0].team.abbreviation, "AE2");
  assert.deepEqual(updated.inTheHunt.AFC[0].record, { wins: 1, losses: 2, ties: 0 });
});

test("does not list teams in the hunt without a usable revealed regular-season result", () => {
  const games = [
    game("hidden-regular", "AE1", "AE2", 10, 20),
    { ...game("unfinished", "AE3", "AE4", 10, 20), status: "scheduled" },
    game("revealed-postseason", "AN1", "AN2", 10, 20, "WC"),
  ];
  assert.deepEqual(
    seededLeague(games, new Set(["unfinished", "revealed-postseason"])).inTheHunt,
    { AFC: [], NFC: [] },
  );
});

test("counts a revealed tie as half a win and half a loss", () => {
  const result = seededLeague([game("revealed-tie", "AE1", "AE2", 17, 17)]);
  const tiedTeam = teamSeed(result, "AE1");

  assert.equal(tiedTeam.record.ties, 1);
  assert.equal(tiedTeam.record.wins, 0);
  assert.equal(tiedTeam.record.losses, 0);
  assert.equal(tiedTeam.record.gamesPlayed, 1);
});

test("reports a final tie that reaches the unavailable net-touchdown tiebreaker", () => {
  const result = seededLeague([game("unresolved-division-tie", "AE1", "AE2", 10, 10)]);
  const unresolvedTie = result.unresolvedTies.find((tie) => (
    tie.stage === "division-winner"
    && tie.division === "East"
    && tie.teams.includes("AE1")
    && tie.teams.includes("AE2")
  ));

  assert.equal(result.provisional, false);
  assert.ok(unresolvedTie);
  assert.match(unresolvedTie.reason, /Net touchdowns/);
});

test("builds Wild Card matchups and reseeds the Divisional round", () => {
  const result = seededLeague();
  const wildCardGames = wildCardMatchups(result.seeds, "AFC");

  assert.deepEqual(wildCardGames.map(({ home, away }) => [home.seed, away.seed]), [
    [2, 7],
    [3, 6],
    [4, 5],
  ]);

  const winners = [5, 6, 7].map((seed) => result.seeds.find(
    (entry) => entry.conference === "AFC" && entry.seed === seed,
  ).team.abbreviation);
  const divisionalGames = divisionalMatchups(result.seeds, "AFC", winners);
  assert.deepEqual(divisionalGames.map(({ home, away }) => [home.seed, away.seed]), [
    [1, 7],
    [5, 6],
  ]);

  const conferenceGame = conferenceChampionshipMatchup(
    result.seeds,
    "AFC",
    [teamSeed(result, "AE1").team.abbreviation, teamSeed(result, "AN1").team.abbreviation],
  );
  assert.ok(conferenceGame.home.seed < conferenceGame.away.seed);
});
