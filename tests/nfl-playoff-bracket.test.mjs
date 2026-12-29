import assert from "node:assert/strict";
import test from "node:test";
import {
  calculatePlayoffSeeding,
  wildCardMatchups,
} from "../nfl-playoff-seeding.mjs";
import { buildPlayoffBracket } from "../nfl-playoff-bracket.mjs";

const conferences = ["AFC", "NFC"];
const divisions = ["East", "North", "South", "West"];

function makeTeams() {
  return conferences.flatMap((conference) => divisions.flatMap((division) => (
    [1, 2, 3, 4].map((number) => {
      const abbreviation = `${conference[0]}${division[0]}${number}`;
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

function completedRegularSeason(teams) {
  return Array.from({ length: teams.length / 2 }, (_, index) => ({
    id: `REG-${index}`,
    gameType: "REG",
    awayTeam: teams[index].abbreviation,
    homeTeam: teams[index + teams.length / 2].abbreviation,
    awayScore: 10,
    homeScore: 10,
    status: "final",
  }));
}

function postseasonGame(id, gameType, home, away, homeScore = 20, awayScore = 10) {
  return {
    id,
    gameType,
    homeTeam: home.team.abbreviation,
    awayTeam: away.team.abbreviation,
    homeScore,
    awayScore,
    status: "final",
  };
}

function playoffFixture() {
  const teams = makeTeams();
  const regularSeasonGames = completedRegularSeason(teams);
  const revealedGameIds = new Set(regularSeasonGames.map(({ id }) => id));
  const seeding = calculatePlayoffSeeding({
    season: 2024,
    teams,
    games: regularSeasonGames,
    revealedGameIds,
  });
  const postseasonGames = [];

  conferences.forEach((conference) => {
    wildCardMatchups(seeding.seeds, conference).forEach(({ home, away }, index) => {
      postseasonGames.push(postseasonGame(`${conference}-WC-${index}`, "WC", home, away, 21, 14));
    });
  });

  let bracket = buildPlayoffBracket({
    season: 2024,
    teams,
    regularSeasonGames,
    postseasonGames,
    revealedGameIds,
  });
  conferences.forEach((conference) => {
    bracket.conferences[conference].wildCard.matchups.forEach(({ game }) => {
      revealedGameIds.add(game.id);
    });
  });

  bracket = buildPlayoffBracket({
    season: 2024,
    teams,
    regularSeasonGames,
    postseasonGames,
    revealedGameIds,
  });
  conferences.forEach((conference) => {
    bracket.conferences[conference].divisional.matchups.forEach(({ home, away }, index) => {
      postseasonGames.push(postseasonGame(`${conference}-DIV-${index}`, "DIV", home, away, 24, 17));
    });
  });

  bracket = buildPlayoffBracket({
    season: 2024,
    teams,
    regularSeasonGames,
    postseasonGames,
    revealedGameIds,
  });
  conferences.forEach((conference) => {
    bracket.conferences[conference].divisional.matchups.forEach(({ game }) => {
      revealedGameIds.add(game.id);
    });
  });
  bracket = buildPlayoffBracket({
    season: 2024,
    teams,
    regularSeasonGames,
    postseasonGames,
    revealedGameIds,
  });

  conferences.forEach((conference) => {
    const matchup = bracket.conferences[conference].championship.matchup;
    postseasonGames.push(postseasonGame(`${conference}-CON`, "CON", matchup.home, matchup.away, 28, 21));
  });

  return { teams, regularSeasonGames, postseasonGames, revealedGameIds };
}

function build(fixture) {
  return buildPlayoffBracket({
    season: 2024,
    ...fixture,
  });
}

test("passes each conference's hunt list through without using postseason results", () => {
  const fixture = playoffFixture();
  const postseasonIds = fixture.postseasonGames.map(({ id }) => id);
  const hidden = build({ ...fixture, revealedGameIds: new Set(postseasonIds) });
  const revealedGameIds = new Set([fixture.regularSeasonGames[0].id]);
  const revealed = build({ ...fixture, revealedGameIds });
  const withPostseason = build({
    ...fixture,
    revealedGameIds: new Set([...revealedGameIds, ...postseasonIds]),
  });
  const seeding = calculatePlayoffSeeding({
    season: 2024,
    teams: fixture.teams,
    games: fixture.regularSeasonGames,
    revealedGameIds,
  });

  for (const conference of conferences) {
    assert.deepEqual(hidden.conferences[conference].inTheHunt, []);
    assert.equal(revealed.conferences[conference].inTheHunt.length, 3);
    assert.deepEqual(revealed.conferences[conference].inTheHunt, seeding.inTheHunt[conference]);
    assert.deepEqual(withPostseason.conferences[conference].inTheHunt, seeding.inTheHunt[conference]);
  }
});

test("keeps the bracket provisional for either an unfinished or a hidden regular-season game", () => {
  const teams = makeTeams();
  const firstGames = completedRegularSeason(teams);
  const lastGame = { ...firstGames[0], id: "last-regular-season-game", awayScore: 0, homeScore: 0 };
  const regularSeasonGames = [...firstGames, lastGame];
  const partialIds = new Set(firstGames.map(({ id }) => id));
  const allIds = new Set([...partialIds, lastGame.id]);

  const unfinished = build({
    teams,
    regularSeasonGames: [...firstGames, { ...lastGame, status: "scheduled", awayScore: null, homeScore: null }],
    revealedGameIds: allIds,
  });
  const hidden = build({ teams, regularSeasonGames, revealedGameIds: partialIds });
  const complete = build({ teams, regularSeasonGames, revealedGameIds: allIds });
  assert.equal(unfinished.provisional, true);
  assert.equal(hidden.provisional, true);
  assert.equal(complete.provisional, false);

  for (const conference of conferences) {
    const wildCardParticipants = ({ conferences: panels }) => {
      const { topSeed, wildCard } = panels[conference];
      return [topSeed, ...wildCard.matchups.flatMap(({ away, home }) => [away, home])];
    };
    const records = (bracket) => wildCardParticipants(bracket).map(({ record }) => record.ties);
    assert.deepEqual(records(unfinished), records(hidden));
    assert.deepEqual(records(hidden), Array(7).fill(1));
    assert.deepEqual(records(complete).sort(), [1, 1, 1, 1, 1, 1, 2]);
  }
});

test("keeps later-round teams hidden until each previous round is revealed", () => {
  const fixture = playoffFixture();
  const wildCardIds = fixture.postseasonGames
    .filter(({ gameType }) => gameType === "WC")
    .map(({ id }) => id);
  const divisionalIds = fixture.postseasonGames
    .filter(({ gameType }) => gameType === "DIV")
    .map(({ id }) => id);
  const championshipIds = fixture.postseasonGames
    .filter(({ gameType }) => gameType === "CON")
    .map(({ id }) => id);
  [...divisionalIds, ...championshipIds]
    .forEach((id) => fixture.revealedGameIds.delete(id));

  fixture.revealedGameIds.delete(wildCardIds[0]);
  let bracket = build(fixture);
  assert.equal(bracket.conferences.AFC.divisional.matchups, null);
  assert.equal(bracket.conferences.AFC.championship.matchup, null);
  assert.equal(bracket.superBowl.matchup.away, null);

  fixture.revealedGameIds.add(wildCardIds[0]);
  bracket = build(fixture);
  assert.ok(bracket.conferences.AFC.divisional.matchups);
  assert.equal(bracket.conferences.AFC.championship.matchup, null);

  divisionalIds.forEach((id) => fixture.revealedGameIds.add(id));
  bracket = build(fixture);
  assert.ok(bracket.conferences.AFC.championship.matchup);
  assert.equal(bracket.superBowl.matchup.away, null);

  championshipIds.forEach((id) => fixture.revealedGameIds.add(id));
  bracket = build(fixture);
  assert.ok(bracket.superBowl.matchup.away);
  assert.ok(bracket.superBowl.matchup.home);
});

test("ignores revealed future-round scores until their participants are unlocked", () => {
  const fixture = playoffFixture();
  fixture.postseasonGames
    .filter(({ gameType }) => gameType === "WC")
    .forEach(({ id }) => fixture.revealedGameIds.delete(id));
  fixture.postseasonGames
    .filter(({ gameType }) => gameType !== "WC")
    .forEach(({ id }) => fixture.revealedGameIds.add(id));

  const bracket = build(fixture);
  assert.equal(bracket.conferences.AFC.divisional.matchups, null);
  assert.equal(bracket.conferences.AFC.championship.matchup, null);
  assert.equal(bracket.superBowl.matchup.away, null);
});

test("does not use downloaded postseason participants while regular-season seeds are provisional", () => {
  const fixture = playoffFixture();
  fixture.revealedGameIds.clear();

  const bracket = build(fixture);

  assert.equal(bracket.provisional, true);
  conferences.forEach((conference) => {
    assert.ok(bracket.conferences[conference].wildCard.matchups.every(({ game }) => game === null));
  });
});
