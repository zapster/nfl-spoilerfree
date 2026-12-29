import {
  calculatePlayoffSeeding,
  conferenceChampionshipMatchup,
  divisionalMatchups,
  wildCardMatchups,
} from "./nfl-playoff-seeding.mjs";

const CONFERENCES = ["AFC", "NFC"];
const PLAYOFF_GAME_TYPES = new Set(["WC", "DIV", "CON", "SB"]);

function seedAbbreviation(seed) {
  return seed?.team?.abbreviation || "";
}

function sameTeams(game, first, second) {
  const firstAbbreviation = seedAbbreviation(first);
  const secondAbbreviation = seedAbbreviation(second);
  return (game.homeTeam === firstAbbreviation && game.awayTeam === secondAbbreviation)
    || (game.homeTeam === secondAbbreviation && game.awayTeam === firstAbbreviation);
}

function orderedGames(games) {
  return [...games].sort((left, right) => (
    `${left.date || ""} ${left.time || ""} ${left.id || ""}`
      .localeCompare(`${right.date || ""} ${right.time || ""} ${right.id || ""}`)
  ));
}

function teamConference(game, teamsByAbbreviation) {
  return teamsByAbbreviation.get(game.homeTeam)?.conference
    || teamsByAbbreviation.get(game.awayTeam)?.conference
    || "";
}

function finalWinner(game, revealedGameIds) {
  if (!game || game.status !== "final" || !revealedGameIds.has(game.id)
    || !Number.isFinite(game.homeScore) || !Number.isFinite(game.awayScore)
    || game.homeScore === game.awayScore) return "";
  return game.homeScore > game.awayScore ? game.homeTeam : game.awayTeam;
}

function winnerForMatchup(matchup, revealedGameIds) {
  const winner = finalWinner(matchup.game, revealedGameIds);
  if (!winner) return null;
  if (seedAbbreviation(matchup.home) === winner) return matchup.home;
  if (seedAbbreviation(matchup.away) === winner) return matchup.away;
  return null;
}

function entryForAbbreviation(seeds, abbreviation, conference) {
  return seeds.find((seed) => (
    seed.conference === conference && seed.team.abbreviation === abbreviation
  )) || null;
}

function matchupFromGame(game, seeds, conference) {
  return {
    conference,
    home: entryForAbbreviation(seeds, game.homeTeam, conference),
    away: entryForAbbreviation(seeds, game.awayTeam, conference),
    game,
  };
}

function matchupGame(games, matchup) {
  return games.find((game) => sameTeams(game, matchup.home, matchup.away)) || null;
}

function makeMatchup(matchup, games) {
  return { ...matchup, game: matchupGame(games, matchup) };
}

/**
 * Build the spoiler-aware playoff bracket from revealed regular-season records
 * and the selected season's postseason schedule.
 *
 * A later round's participants are only attached after every feeder game has
 * been explicitly revealed. This prevents downloaded future-round schedules
 * from exposing who advanced.
 */
export function buildPlayoffBracket({
  season,
  teams,
  regularSeasonGames,
  postseasonGames = [],
  revealedGameIds = new Set(),
}) {
  const seeding = calculatePlayoffSeeding({
    season,
    teams,
    games: regularSeasonGames,
    revealedGameIds,
  });
  const teamsByAbbreviation = new Map(teams.map((team) => [team.abbreviation, team]));
  const playoffGames = postseasonGames.filter((game) => PLAYOFF_GAME_TYPES.has(game.gameType));

  const conferences = Object.fromEntries(CONFERENCES.map((conference) => {
    const conferenceGames = (type) => orderedGames(playoffGames.filter((game) => (
      game.gameType === type && teamConference(game, teamsByAbbreviation) === conference
    )));
    const wildCardSchedule = conferenceGames("WC");
    const divisionalSchedule = conferenceGames("DIV");
    const championshipSchedule = conferenceGames("CON");
    const seeds = seeding.seeds.filter((seed) => seed.conference === conference);
    const topSeed = seeds.find((seed) => seed.seed === 1) || null;
    const hasUnresolvedConferenceTie = seeding.unresolvedTies.some(
      (tie) => tie.conference === conference,
    );

    let wildCard = wildCardMatchups(seeding.seeds, conference).map((matchup) => ({
      ...matchup,
      // Actual playoff participants must not override projected seeds while
      // regular-season results are still hidden or unfinished.
      game: seeding.provisional ? null : matchupGame(wildCardSchedule, matchup),
    }));
    if (!seeding.provisional && hasUnresolvedConferenceTie
      && wildCardSchedule.length === 3 && wildCard.some(({ game }) => !game)) {
      wildCard = wildCardSchedule.map((game) => matchupFromGame(game, seeding.seeds, conference));
    }
    wildCard.sort((left, right) => {
      if (!left.game || !right.game) return 0;
      return `${left.game.date || ""} ${left.game.time || ""}`
        .localeCompare(`${right.game.date || ""} ${right.game.time || ""}`);
    });

    const wildCardWinners = wildCard.map((matchup) => (
      winnerForMatchup(matchup, revealedGameIds)
    ));
    const wildCardResolved = wildCardWinners.length === 3
      && wildCardWinners.every(Boolean);

    let divisional = wildCardResolved
      ? divisionalMatchups(
        seeding.seeds,
        conference,
        wildCardWinners.map(seedAbbreviation),
      ).map((matchup) => makeMatchup(matchup, divisionalSchedule))
      : null;
    if (divisional && hasUnresolvedConferenceTie && divisionalSchedule.length === 2
      && divisional.some(({ game }) => !game)) {
      divisional = divisionalSchedule.map((game) => (
        matchupFromGame(game, seeding.seeds, conference)
      ));
    }
    const divisionalWinners = divisional?.map((matchup) => (
      winnerForMatchup(matchup, revealedGameIds)
    )) || [];
    const divisionalResolved = divisionalWinners.length === 2
      && divisionalWinners.every(Boolean);

    let championship = divisionalResolved
      ? makeMatchup(
        conferenceChampionshipMatchup(
          seeding.seeds,
          conference,
          divisionalWinners.map(seedAbbreviation),
        ),
        championshipSchedule,
      )
      : null;
    if (championship && hasUnresolvedConferenceTie && !championship.game
      && championshipSchedule.length === 1) {
      championship = matchupFromGame(championshipSchedule[0], seeding.seeds, conference);
    }
    const champion = championship
      ? winnerForMatchup(championship, revealedGameIds)
      : null;

    return [conference, {
      conference,
      seeds,
      topSeed,
      wildCard: {
        matchups: wildCard,
        scheduleGames: wildCardSchedule,
      },
      divisional: {
        matchups: divisional,
        scheduleGames: divisionalSchedule,
      },
      championship: {
        matchup: championship,
        scheduleGames: championshipSchedule,
      },
      champion,
      inTheHunt: seeding.inTheHunt[conference],
    }];
  }));

  const superBowlSchedule = orderedGames(playoffGames.filter((game) => game.gameType === "SB"));
  const superBowlMatchup = {
    conference: "SB",
    away: conferences.AFC.champion,
    home: conferences.NFC.champion,
  };
  const superBowlGame = superBowlMatchup.away && superBowlMatchup.home
    ? superBowlSchedule.find((game) => sameTeams(
      game,
      superBowlMatchup.home,
      superBowlMatchup.away,
    )) || null
    : null;

  return {
    season,
    provisional: seeding.provisional,
    unresolvedTies: seeding.unresolvedTies,
    conferences,
    superBowl: {
      matchup: superBowlMatchup,
      game: superBowlGame,
      scheduleGames: superBowlSchedule,
    },
  };
}
