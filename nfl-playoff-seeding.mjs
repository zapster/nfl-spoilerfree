const CONFERENCES = ["AFC", "NFC"];
const CURRENT_FORMAT_START = 2020;
const UNAVAILABLE_TIEBREAKER = "Net touchdowns (not present in schedule data)";

function alphabetical(left, right) {
  return (left.nickname || left.name || left.abbreviation)
    .localeCompare(right.nickname || right.name || right.abbreviation)
    || left.abbreviation.localeCompare(right.abbreviation);
}

function recordPercentage(record) {
  const gamesPlayed = record.wins + record.losses + record.ties;
  return gamesPlayed ? (record.wins + 0.5 * record.ties) / gamesPlayed : 0;
}

function comparePercentage(left, right) {
  const leftGames = left.gamesPlayed || 0;
  const rightGames = right.gamesPlayed || 0;
  const leftDenominator = leftGames || 1;
  const rightDenominator = rightGames || 1;
  const leftNumerator = 2 * left.wins + left.ties;
  const rightNumerator = 2 * right.wins + right.ties;
  return leftNumerator * rightDenominator - rightNumerator * leftDenominator;
}

function isFinal(game) {
  return game.status === "final"
    && Number.isFinite(game.awayScore)
    && Number.isFinite(game.homeScore);
}

function regularSeasonGames(games) {
  return games.filter((game) => !game.gameType || game.gameType === "REG");
}

function createContext(teams, games, revealedGameIds) {
  const teamsByAbbreviation = new Map();
  teams.forEach((team) => {
    if (!team.abbreviation || !team.conference || !team.division) {
      throw new TypeError("Every team needs an abbreviation, conference, and division.");
    }
    if (teamsByAbbreviation.has(team.abbreviation)) {
      throw new TypeError(`Duplicate team abbreviation: ${team.abbreviation}`);
    }
    teamsByAbbreviation.set(team.abbreviation, {
      ...team,
      scheduledGames: 0,
      gamesPlayed: 0,
      wins: 0,
      losses: 0,
      ties: 0,
      pointsFor: 0,
      pointsAgainst: 0,
    });
  });

  const schedule = regularSeasonGames(games);
  schedule.forEach((game) => {
    const away = teamsByAbbreviation.get(game.awayTeam);
    const home = teamsByAbbreviation.get(game.homeTeam);
    if (!away || !home) {
      throw new TypeError(`Regular-season game ${game.id || "(unknown)"} references an unknown team.`);
    }
    away.scheduledGames += 1;
    home.scheduledGames += 1;
  });
  const knownGames = schedule.filter((game) => (
    isFinal(game)
    && revealedGameIds.has(game.id)
  ));
  const gamesByTeam = new Map([...teamsByAbbreviation.keys()].map((abbreviation) => [abbreviation, []]));

  knownGames.forEach((game) => {
    const away = teamsByAbbreviation.get(game.awayTeam);
    const home = teamsByAbbreviation.get(game.homeTeam);
    const tied = game.awayScore === game.homeScore;

    away.gamesPlayed += 1;
    home.gamesPlayed += 1;
    away.pointsFor += game.awayScore;
    away.pointsAgainst += game.homeScore;
    home.pointsFor += game.homeScore;
    home.pointsAgainst += game.awayScore;

    if (tied) {
      away.ties += 1;
      home.ties += 1;
    } else if (game.awayScore > game.homeScore) {
      away.wins += 1;
      home.losses += 1;
    } else {
      away.losses += 1;
      home.wins += 1;
    }

    gamesByTeam.get(game.awayTeam).push({
      opponent: game.homeTeam,
      pointsFor: game.awayScore,
      pointsAgainst: game.homeScore,
    });
    gamesByTeam.get(game.homeTeam).push({
      opponent: game.awayTeam,
      pointsFor: game.homeScore,
      pointsAgainst: game.awayScore,
    });
  });

  const complete = schedule.length > 0 && schedule.every((game) => (
    isFinal(game) && revealedGameIds.has(game.id)
  ));

  return {
    teams: [...teamsByAbbreviation.values()],
    teamsByAbbreviation,
    gamesByTeam,
    knownGames,
    complete,
  };
}

function recordFromGames(games) {
  const record = { wins: 0, losses: 0, ties: 0, games: [] };
  games.forEach((game) => {
    record.games.push(game);
    if (game.pointsFor > game.pointsAgainst) record.wins += 1;
    else if (game.pointsFor < game.pointsAgainst) record.losses += 1;
    else record.ties += 1;
  });
  return record;
}

function gamesAgainst(team, context, opponentFilter = () => true) {
  return (context.gamesByTeam.get(team.abbreviation) || [])
    .filter((game) => context.teamsByAbbreviation.has(game.opponent)
      && opponentFilter(game.opponent));
}

function percentageAgainst(team, context, opponentFilter) {
  return recordPercentage(recordFromGames(gamesAgainst(team, context, opponentFilter)));
}

function commonOpponents(group, context) {
  const tiedTeams = new Set(group.map((team) => team.abbreviation));
  let common = null;

  group.forEach((team) => {
    const opponents = new Set(gamesAgainst(
      team,
      context,
      (opponent) => !tiedTeams.has(opponent),
    ).map(({ opponent }) => opponent));
    common = common === null
      ? opponents
      : new Set([...common].filter((opponent) => opponents.has(opponent)));
  });

  return common || new Set();
}

function commonGamePercentage(team, common, context) {
  return percentageAgainst(team, context, (opponent) => common.has(opponent));
}

function commonGamesAreSufficient(group, common, context) {
  if (common.size === 0) return false;
  return group.every((team) => (
    gamesAgainst(team, context, (opponent) => common.has(opponent)).length >= 4
  ));
}

function strengthPercentage(team, context, victoriesOnly = false) {
  const aggregate = { wins: 0, losses: 0, ties: 0 };
  gamesAgainst(team, context).forEach((game) => {
    if (victoriesOnly && game.pointsFor <= game.pointsAgainst) return;
    const opponent = context.teamsByAbbreviation.get(game.opponent);
    aggregate.wins += opponent.wins;
    aggregate.losses += opponent.losses;
    aggregate.ties += opponent.ties;
  });
  return recordPercentage(aggregate);
}

function rankingAmong(team, context, pointsField, highIsGood, conferenceOnly) {
  const pool = conferenceOnly
    ? context.teams.filter((other) => other.conference === team.conference)
    : context.teams;
  return 1 + pool.filter((other) => (
    other.abbreviation !== team.abbreviation
    && (highIsGood
      ? other[pointsField] > team[pointsField]
      : other[pointsField] < team[pointsField])
  )).length;
}

function combinedPointsRanking(team, context, conferenceOnly) {
  return rankingAmong(team, context, "pointsFor", true, conferenceOnly)
    + rankingAmong(team, context, "pointsAgainst", false, conferenceOnly);
}

function netPoints(team, context, opponentFilter = () => true) {
  return gamesAgainst(team, context, opponentFilter)
    .reduce((total, game) => total + game.pointsFor - game.pointsAgainst, 0);
}

function headToHeadPercentage(team, group, context) {
  const tiedTeams = new Set(group.map((other) => other.abbreviation));
  tiedTeams.delete(team.abbreviation);
  const games = gamesAgainst(team, context, (opponent) => tiedTeams.has(opponent));
  return games.length ? recordPercentage(recordFromGames(games)) : null;
}

function divisionPercentage(team, context) {
  return percentageAgainst(team, context, (opponentAbbreviation) => {
    const opponent = context.teamsByAbbreviation.get(opponentAbbreviation);
    return opponent.conference === team.conference && opponent.division === team.division;
  });
}

function conferencePercentage(team, context) {
  return percentageAgainst(team, context, (opponentAbbreviation) => (
    context.teamsByAbbreviation.get(opponentAbbreviation).conference === team.conference
  ));
}

function strengthOfVictory(team, context) {
  return strengthPercentage(team, context, true);
}

function strengthOfSchedule(team, context) {
  return strengthPercentage(team, context);
}

function commonGamesCriteria(group, context) {
  const common = commonOpponents(group, context);
  if (!commonGamesAreSufficient(group, common, context)) return null;
  return common;
}

function divisionCriteria() {
  return [
    {
      name: "Head-to-head",
      value: (team, group, context) => headToHeadPercentage(team, group, context),
      higherIsBetter: true,
    },
    {
      name: "Division record",
      value: (team, _group, context) => divisionPercentage(team, context),
      higherIsBetter: true,
    },
    {
      name: "Common-games record",
      value: (team, group, context) => (
        commonGamePercentage(team, commonOpponents(group, context), context)
      ),
      higherIsBetter: true,
    },
    {
      name: "Conference record",
      value: (team, _group, context) => conferencePercentage(team, context),
      higherIsBetter: true,
    },
    {
      name: "Strength of victory",
      value: (team, _group, context) => strengthOfVictory(team, context),
      higherIsBetter: true,
    },
    {
      name: "Strength of schedule",
      value: (team, _group, context) => strengthOfSchedule(team, context),
      higherIsBetter: true,
    },
    {
      name: "Conference points ranking",
      value: (team, _group, context) => combinedPointsRanking(team, context, true),
      higherIsBetter: false,
    },
    {
      name: "League points ranking",
      value: (team, _group, context) => combinedPointsRanking(team, context, false),
      higherIsBetter: false,
    },
    {
      name: "Net points in common games",
      value: (team, group, context) => {
        const common = commonOpponents(group, context);
        return common.size ? netPoints(team, context, (opponent) => common.has(opponent)) : null;
      },
      higherIsBetter: true,
    },
    {
      name: "Net points",
      value: (team, _group, context) => netPoints(team, context),
      higherIsBetter: true,
    },
  ];
}

function wildCardTwoTeamCriteria() {
  return [
    {
      name: "Head-to-head",
      value: (team, group, context) => headToHeadPercentage(team, group, context),
      higherIsBetter: true,
    },
    {
      name: "Conference record",
      value: (team, _group, context) => conferencePercentage(team, context),
      higherIsBetter: true,
    },
    {
      name: "Common-games record",
      value: (team, group, context) => {
        const common = commonGamesCriteria(group, context);
        return common ? commonGamePercentage(team, common, context) : null;
      },
      higherIsBetter: true,
    },
    {
      name: "Strength of victory",
      value: (team, _group, context) => strengthOfVictory(team, context),
      higherIsBetter: true,
    },
    {
      name: "Strength of schedule",
      value: (team, _group, context) => strengthOfSchedule(team, context),
      higherIsBetter: true,
    },
    {
      name: "Conference points ranking",
      value: (team, _group, context) => combinedPointsRanking(team, context, true),
      higherIsBetter: false,
    },
    {
      name: "League points ranking",
      value: (team, _group, context) => combinedPointsRanking(team, context, false),
      higherIsBetter: false,
    },
    {
      name: "Conference net points",
      value: (team, _group, context) => netPoints(
        team,
        context,
        (opponent) => context.teamsByAbbreviation.get(opponent).conference === team.conference,
      ),
      higherIsBetter: true,
    },
    {
      name: "Net points",
      value: (team, _group, context) => netPoints(team, context),
      higherIsBetter: true,
    },
  ];
}

function wildCardMultiTeamCriteria() {
  return [
    {
      name: "Conference record",
      value: (team, _group, context) => conferencePercentage(team, context),
      higherIsBetter: true,
    },
    {
      name: "Common-games record",
      value: (team, group, context) => {
        const common = commonGamesCriteria(group, context);
        return common ? commonGamePercentage(team, common, context) : null;
      },
      higherIsBetter: true,
    },
    {
      name: "Strength of victory",
      value: (team, _group, context) => strengthOfVictory(team, context),
      higherIsBetter: true,
    },
    {
      name: "Strength of schedule",
      value: (team, _group, context) => strengthOfSchedule(team, context),
      higherIsBetter: true,
    },
    {
      name: "Conference points ranking",
      value: (team, _group, context) => combinedPointsRanking(team, context, true),
      higherIsBetter: false,
    },
    {
      name: "League points ranking",
      value: (team, _group, context) => combinedPointsRanking(team, context, false),
      higherIsBetter: false,
    },
    {
      name: "Conference net points",
      value: (team, _group, context) => netPoints(
        team,
        context,
        (opponent) => context.teamsByAbbreviation.get(opponent).conference === team.conference,
      ),
      higherIsBetter: true,
    },
    {
      name: "Net points",
      value: (team, _group, context) => netPoints(team, context),
      higherIsBetter: true,
    },
  ];
}

function unresolvedResult(group) {
  const unresolvedGroup = [...group];
  return {
    team: [...unresolvedGroup].sort(alphabetical)[0],
    unresolvedGroup,
    unresolvedGroups: [{
      teams: [...unresolvedGroup],
      reason: UNAVAILABLE_TIEBREAKER,
    }],
    tiebreaker: null,
  };
}

function bestByCriteria(group, criteria, context, restart) {
  for (const criterion of criteria) {
    const values = group.map((team) => criterion.value(team, group, context));
    if (values.some((value) => value === null || !Number.isFinite(value))) continue;
    const best = criterion.higherIsBetter ? Math.max(...values) : Math.min(...values);
    const leaders = group.filter((team, index) => Math.abs(values[index] - best) < 1e-10);
    if (leaders.length === group.length) continue;
    if (leaders.length === 1) {
      return { team: leaders[0], unresolvedGroups: [], tiebreaker: criterion.name };
    }

    return restart(leaders);
  }

  return unresolvedResult(group);
}

function bestDivisionTeam(group, context) {
  if (group.length === 1) return { team: group[0], unresolvedGroups: [], tiebreaker: null };
  return bestByCriteria(group, divisionCriteria(), context, (leaders) => (
    bestDivisionTeam(leaders, context)
  ));
}

function divisionTiedGroupRanks(group, context) {
  const remaining = [...group];
  const ranked = [];
  const unresolvedGroups = [];

  while (remaining.length) {
    const choice = bestDivisionTeam(remaining, context);
    unresolvedGroups.push(...choice.unresolvedGroups);
    if (choice.unresolvedGroup) {
      const unresolved = [...choice.unresolvedGroup].sort(alphabetical);
      unresolved.forEach((team) => ranked.push({
        team,
        tiebreaker: null,
        unresolved: true,
      }));
      const unresolvedAbbreviations = new Set(unresolved.map((team) => team.abbreviation));
      for (let index = remaining.length - 1; index >= 0; index -= 1) {
        if (unresolvedAbbreviations.has(remaining[index].abbreviation)) remaining.splice(index, 1);
      }
    } else {
      ranked.push({
        team: choice.team,
        tiebreaker: choice.tiebreaker,
        unresolved: false,
      });
      remaining.splice(remaining.indexOf(choice.team), 1);
    }
  }

  return { ranked, unresolvedGroups };
}

function createWildCardTieState(group, context) {
  const byDivision = new Map();
  group.forEach((team) => {
    const key = `${team.conference}:${team.division}`;
    if (!byDivision.has(key)) byDivision.set(key, []);
    byDivision.get(key).push(team);
  });

  const divisionRank = new Map();
  const unresolvedGroups = [];
  byDivision.forEach((divisionTeams) => {
    const result = divisionTiedGroupRanks(divisionTeams, context);
    result.ranked.forEach(({ team }, index) => divisionRank.set(team.abbreviation, index));
    unresolvedGroups.push(...result.unresolvedGroups);
  });

  return { divisionRank, unresolvedGroups };
}

function sameDivision(group) {
  return group.every((team) => (
    team.conference === group[0].conference && team.division === group[0].division
  ));
}

function bestWildCardTwoTeams(group, context, tieState) {
  if (group.length === 1) return { team: group[0], unresolvedGroups: [], tiebreaker: null };

  if (sameDivision(group)) {
    const leftRank = tieState.divisionRank.get(group[0].abbreviation);
    const rightRank = tieState.divisionRank.get(group[1].abbreviation);
    if (leftRank !== rightRank) {
      return {
        team: leftRank < rightRank ? group[0] : group[1],
        unresolvedGroups: tieState.unresolvedGroups,
        tiebreaker: "Division tiebreaker",
      };
    }
    return {
      ...unresolvedResult(group),
      unresolvedGroups: tieState.unresolvedGroups,
    };
  }

  return bestByCriteria(
    group,
    wildCardTwoTeamCriteria(),
    context,
    (leaders) => bestWildCardTwoTeams(leaders, context, tieState),
  );
}

function headToHeadSweep(group, context) {
  for (const team of group) {
    const others = group.filter((other) => other.abbreviation !== team.abbreviation);
    const resultsByOpponent = others.map((other) => gamesAgainst(
      team,
      context,
      (opponent) => opponent === other.abbreviation,
    ));
    if (resultsByOpponent.some((results) => results.length === 0)) continue;

    if (resultsByOpponent.every((results) => results.every(
      (game) => game.pointsFor > game.pointsAgainst,
    ))) {
      return { winner: team, loser: null };
    }
    if (resultsByOpponent.every((results) => results.every(
      (game) => game.pointsFor < game.pointsAgainst,
    ))) {
      return { winner: null, loser: team };
    }
  }

  return null;
}

function bestWildCardMultiTeam(group, context, tieState) {
  if (group.length === 1) return { team: group[0], unresolvedGroups: [], tiebreaker: null };
  if (group.length === 2) return bestWildCardTwoTeams(group, context, tieState);

  const sweep = headToHeadSweep(group, context);
  if (sweep?.winner) {
    return {
      team: sweep.winner,
      unresolvedGroups: tieState.unresolvedGroups,
      tiebreaker: "Head-to-head sweep",
    };
  }
  if (sweep?.loser) {
    return bestWildCardMultiTeam(
      group.filter((team) => team.abbreviation !== sweep.loser.abbreviation),
      context,
      tieState,
    );
  }

  return bestByCriteria(
    group,
    wildCardMultiTeamCriteria(),
    context,
    (leaders) => bestWildCardMultiTeam(leaders, context, tieState),
  );
}

function chooseWildCardTeam(group, context, tieState) {
  if (group.length === 1) return { team: group[0], unresolvedGroups: [], tiebreaker: null };
  if (group.length === 2) return bestWildCardTwoTeams(group, context, tieState);

  // The NFL first keeps the originally highest-ranked team from each division.
  // tieState is built once for this record tie and reused for later wild-card
  // selections, so a division's order does not change after its leader qualifies.
  const representatives = [];
  const seenDivisions = new Set();
  group.forEach((team) => {
    const key = `${team.conference}:${team.division}`;
    if (seenDivisions.has(key)) return;
    seenDivisions.add(key);
    const divisionCandidates = group.filter((candidate) => (
      candidate.conference === team.conference && candidate.division === team.division
    ));
    const representative = [...divisionCandidates].sort((left, right) => (
      tieState.divisionRank.get(left.abbreviation)
        - tieState.divisionRank.get(right.abbreviation)
    ))[0];
    representatives.push(representative);
  });

  if (representatives.length === 1) {
    return {
      team: representatives[0],
      unresolvedGroups: [],
      tiebreaker: "Division tiebreaker",
    };
  }
  if (representatives.length === 2) {
    return bestWildCardTwoTeams(representatives, context, tieState);
  }

  return bestWildCardMultiTeam(representatives, context, tieState);
}

function bestWildCardTeam(group, context, tieState) {
  const choice = chooseWildCardTeam(group, context, tieState);
  return {
    ...choice,
    unresolvedGroups: [...tieState.unresolvedGroups, ...(choice.unresolvedGroups || [])],
  };
}

function uniqueUnresolvedGroups(groups) {
  const seen = new Set();
  return groups.filter((group) => {
    const abbreviations = group.teams.map((team) => (
      typeof team === "string" ? team : team.abbreviation
    )).sort();
    const key = [
      group.reason,
      group.conference || "",
      group.stage || "",
      group.division || "",
      abbreviations.join(","),
    ].join(":");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function rankRecordTies(teams, context, tieResolver, stage) {
  const orderedByRecord = [...teams].sort((left, right) => (
    comparePercentage(right, left) || alphabetical(left, right)
  ));
  const ranked = [];
  const unresolvedTies = [];

  for (let start = 0; start < orderedByRecord.length;) {
    let end = start + 1;
    while (end < orderedByRecord.length
      && comparePercentage(orderedByRecord[start], orderedByRecord[end]) === 0) end += 1;

    const tieGroup = orderedByRecord.slice(start, end);
    if (tieGroup.length === 1) {
      ranked.push({ team: tieGroup[0], tiebreaker: null, unresolved: false });
    } else {
      const tieState = tieResolver.prepare?.(tieGroup) || null;
      const remaining = [...tieGroup];
      const groupRanked = [];
      const groupUnresolved = [...(tieState?.unresolvedGroups || [])];

      while (remaining.length) {
        const choice = tieResolver.choose(remaining, tieState);
        groupUnresolved.push(...(choice.unresolvedGroups || []));

        if (choice.unresolvedGroup) {
          const unresolved = [...choice.unresolvedGroup].sort(alphabetical);
          unresolved.forEach((team) => groupRanked.push({
            team,
            tiebreaker: null,
            unresolved: true,
          }));
          const unresolvedAbbreviations = new Set(unresolved.map((team) => team.abbreviation));
          for (let index = remaining.length - 1; index >= 0; index -= 1) {
            if (unresolvedAbbreviations.has(remaining[index].abbreviation)) remaining.splice(index, 1);
          }
        } else {
          groupRanked.push({
            team: choice.team,
            tiebreaker: choice.tiebreaker,
            unresolved: false,
          });
          remaining.splice(remaining.indexOf(choice.team), 1);
        }
      }

      ranked.push(...groupRanked);
      const uniqueGroups = uniqueUnresolvedGroups(groupUnresolved);
      const positionByAbbreviation = new Map(groupRanked.map(({ team }, index) => (
        [team.abbreviation, start + index + 1]
      )));
      uniqueGroups.forEach(({ teams: unresolvedTeams, reason }) => {
        const positions = unresolvedTeams
          .map((team) => positionByAbbreviation.get(team.abbreviation))
          .filter(Number.isFinite);
        if (positions.length === 0) return;
        unresolvedTies.push({
          stage,
          teams: unresolvedTeams.map((team) => team.abbreviation).sort(),
          reason,
          positionStart: Math.min(...positions),
          positionEnd: Math.max(...positions),
        });
      });
    }

    start = end;
  }

  return { ranked, unresolvedTies };
}

function divisionTieResolver(context) {
  return {
    choose: (group) => bestDivisionTeam(group, context),
  };
}

function wildCardTieResolver(context) {
  return {
    prepare: (group) => createWildCardTieState(group, context),
    choose: (group, state) => bestWildCardTeam(group, context, state),
  };
}

function teamForOutput(team) {
  return {
    abbreviation: team.abbreviation,
    name: team.name,
    nickname: team.nickname,
    conference: team.conference,
    division: team.division,
  };
}

function isRuledOut(team, conferenceTeams) {
  if (!team.scheduledGames) return false;

  // Count ties as half a win and compare the bounds without rounding.
  const ceiling = 2 * (team.wins + team.scheduledGames - team.gamesPlayed) + team.ties;
  const guaranteedAhead = conferenceTeams.filter((rival) => (
    rival !== team
    && rival.scheduledGames > 0
    && (2 * rival.wins + rival.ties) * team.scheduledGames > ceiling * rival.scheduledGames
  ));
  // Of seven rivals ahead, at most four can take division-winner spots.
  return guaranteedAhead.length >= 7
    && guaranteedAhead.some((rival) => rival.division === team.division);
}

function outputSeed(entry, seed, berth, provisional) {
  const { team } = entry;
  return {
    conference: team.conference,
    seed,
    team: teamForOutput(team),
    berth,
    record: {
      wins: team.wins,
      losses: team.losses,
      ties: team.ties,
      gamesPlayed: team.gamesPlayed,
      pointsFor: team.pointsFor,
      pointsAgainst: team.pointsAgainst,
    },
    provisional,
  };
}

function validateTeams(teams) {
  if (!Array.isArray(teams) || teams.length === 0) {
    throw new TypeError("At least one team is required.");
  }

  const divisionsByConference = new Map(CONFERENCES.map((conference) => [conference, new Set()]));
  const teamsByConference = new Map(CONFERENCES.map((conference) => [conference, 0]));
  const teamsByDivision = new Map();
  teams.forEach((team) => {
    if (!CONFERENCES.includes(team.conference)) {
      throw new TypeError(`Unsupported conference: ${team.conference}`);
    }
    divisionsByConference.get(team.conference).add(team.division);
    teamsByConference.set(team.conference, teamsByConference.get(team.conference) + 1);
    const key = `${team.conference}:${team.division}`;
    teamsByDivision.set(key, (teamsByDivision.get(key) || 0) + 1);
  });
  CONFERENCES.forEach((conference) => {
    if (divisionsByConference.get(conference).size !== 4 || teamsByConference.get(conference) !== 16) {
      throw new TypeError(`${conference} must contain 16 teams in four divisions for the 2020 playoff format.`);
    }
  });
  teamsByDivision.forEach((count, division) => {
    if (count !== 4) throw new TypeError(`${division} must contain four teams.`);
  });
}

/**
 * Calculate the 2020-present NFL playoff seeds and full conference rankings
 * from regular-season games.
 *
 * Only final games whose IDs are in revealedGameIds are used for records and
 * tiebreakers. Pass the full selected-season schedule so `provisional` can
 * indicate whether any regular-season result is still hidden or unfinished.
 */
export function calculatePlayoffSeeding({
  season,
  teams,
  games,
  revealedGameIds,
}) {
  if (!Number.isInteger(season) || season < CURRENT_FORMAT_START) {
    throw new RangeError(`The current playoff format is supported from ${CURRENT_FORMAT_START} onward.`);
  }
  if (!Array.isArray(games)) throw new TypeError("Games must be an array.");
  const reveals = revealedGameIds instanceof Set
    ? revealedGameIds
    : new Set(Array.isArray(revealedGameIds) ? revealedGameIds : []);
  validateTeams(teams);

  const context = createContext(teams, games, reveals);
  const seeds = [];
  const conferenceRankings = {};
  const unresolvedTies = [];

  CONFERENCES.forEach((conference) => {
    const conferenceTeams = context.teams.filter((team) => team.conference === conference);
    const divisions = new Map();
    conferenceTeams.forEach((team) => {
      if (!divisions.has(team.division)) divisions.set(team.division, []);
      divisions.get(team.division).push(team);
    });

    const divisionWinners = [];
    divisions.forEach((divisionTeams, division) => {
      const ranked = rankRecordTies(
        divisionTeams,
        context,
        divisionTieResolver(context),
        "division-winner",
      );
      divisionWinners.push(ranked.ranked[0]);
      unresolvedTies.push(...ranked.unresolvedTies.filter(({ positionStart }) => positionStart === 1)
        .map((tie) => ({ ...tie, conference, division })));
    });

    const rankedDivisionWinners = rankRecordTies(
      divisionWinners.map(({ team }) => team),
      context,
      wildCardTieResolver(context),
      "division-winner-seeding",
    );
    unresolvedTies.push(...rankedDivisionWinners.unresolvedTies.map((tie) => ({
      ...tie,
      conference,
    })));
    rankedDivisionWinners.ranked.slice(0, 4).forEach((entry, index) => {
      seeds.push(outputSeed(entry, index + 1, "division-winner", !context.complete));
    });

    const divisionWinnerIds = new Set(divisionWinners.map(({ team }) => team.abbreviation));
    const wildCardCandidates = conferenceTeams.filter(
      (team) => !divisionWinnerIds.has(team.abbreviation),
    );
    const rankedWildCards = rankRecordTies(
      wildCardCandidates,
      context,
      wildCardTieResolver(context),
      "wild-card-seeding",
    );
    unresolvedTies.push(...rankedWildCards.unresolvedTies
      .filter(({ positionStart }) => positionStart <= 3)
      .map((tie) => ({ ...tie, conference })));
    rankedWildCards.ranked.slice(0, 3).forEach((entry, index) => {
      seeds.push(outputSeed(entry, index + 5, "wild-card", !context.complete));
    });

    conferenceRankings[conference] = [...rankedDivisionWinners.ranked, ...rankedWildCards.ranked]
      .map(({ team }, index) => ({
        rank: index + 1,
        seed: index < 7 ? index + 1 : null,
        team: teamForOutput(team),
        ruledOut: isRuledOut(team, conferenceTeams),
      }));
  });

  const finalizedUnresolvedTies = context.complete
    ? uniqueUnresolvedGroups(unresolvedTies.map((tie) => ({
      ...tie,
      teams: tie.teams.map((abbreviation) => ({ abbreviation })),
    }))).map(({ teams: tiedTeams, ...tie }) => ({
      ...tie,
      teams: tiedTeams.map(({ abbreviation }) => abbreviation),
    }))
    : [];

  return {
    season,
    provisional: !context.complete,
    seeds: seeds.sort((left, right) => (
      left.conference.localeCompare(right.conference) || left.seed - right.seed
    )),
    conferenceRankings,
    unresolvedTies: finalizedUnresolvedTies,
  };
}

function seedsForConference(seeds, conference) {
  const conferenceSeeds = seeds.filter((seed) => seed.conference === conference);
  const byNumber = new Map(conferenceSeeds.map((seed) => [seed.seed, seed]));
  if (conferenceSeeds.length !== 7
    || [1, 2, 3, 4, 5, 6, 7].some((seed) => !byNumber.has(seed))) {
    throw new TypeError(`${conference} needs playoff seeds 1 through 7.`);
  }
  return byNumber;
}

export function wildCardMatchups(seeds, conference) {
  const byNumber = seedsForConference(seeds, conference);
  return [
    { conference, home: byNumber.get(2), away: byNumber.get(7) },
    { conference, home: byNumber.get(3), away: byNumber.get(6) },
    { conference, home: byNumber.get(4), away: byNumber.get(5) },
  ];
}

export function divisionalMatchups(seeds, conference, wildCardWinners) {
  if (!Array.isArray(wildCardWinners) || wildCardWinners.length !== 3
    || new Set(wildCardWinners).size !== 3) {
    throw new TypeError("Provide three distinct Wild Card winners as team abbreviations.");
  }
  const byNumber = seedsForConference(seeds, conference);
  const winners = wildCardWinners.map((abbreviation) => {
    const seed = seeds.find((candidate) => (
      candidate.conference === conference
      && candidate.team.abbreviation === abbreviation
      && candidate.seed !== 1
    ));
    if (!seed) throw new TypeError(`${abbreviation} is not a Wild Card-round participant.`);
    return seed;
  });

  const survivors = [byNumber.get(1), ...winners].sort((left, right) => left.seed - right.seed);
  const lowestSeed = survivors[survivors.length - 1];
  const otherSeeds = survivors.filter((seed) => seed.seed !== 1 && seed !== lowestSeed);
  otherSeeds.sort((left, right) => left.seed - right.seed);

  return [
    { conference, home: byNumber.get(1), away: lowestSeed },
    { conference, home: otherSeeds[0], away: otherSeeds[1] },
  ];
}

export function conferenceChampionshipMatchup(seeds, conference, divisionalWinners) {
  if (!Array.isArray(divisionalWinners) || divisionalWinners.length !== 2
    || new Set(divisionalWinners).size !== 2) {
    throw new TypeError("Provide two distinct Divisional-round winners as team abbreviations.");
  }
  const teams = divisionalWinners.map((abbreviation) => {
    const seed = seeds.find((candidate) => (
      candidate.conference === conference
      && candidate.team.abbreviation === abbreviation
    ));
    if (!seed) throw new TypeError(`${abbreviation} is not a playoff seed in ${conference}.`);
    return seed;
  }).sort((left, right) => left.seed - right.seed);

  return { conference, home: teams[0], away: teams[1] };
}
