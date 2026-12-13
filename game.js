const { randomInt, randomUUID } = require("node:crypto");
const { createJeopardyState, createMiniJeopardyGame } = require("./jeopardy");
const { createMindGame } = require("./mind");
const { createWerewolfGame } = require("./werewolf");
const { createLetterJamGame } = require("./letterjam");

const STARTING_BALANCE = 1000;
const MINIMUM_BID = 50;
const ROUND_TWO_NO_BID_TIMEOUT_MS = 20_000;

class GameError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = "GameError";
    this.statusCode = statusCode;
  }
}

function createGame() {
  return {
    version: 1,
    participants: [],
    auctions: [],
    round: 0,
    phase: 1,
    jeopardyIntermission: false,
    jeopardy: createJeopardyState([]),
    miniJeopardy: createMiniJeopardyGame(),
    mindGame: createMindGame(),
    werewolf: createWerewolfGame(),
    letterJamGame: createLetterJamGame(),
  };
}

function getGamePhase(game) {
  return game.phase === 2 ? 2 : 1;
}

function getRemainingGiftIds(game) {
  const awarded = new Set(
    game.participants
      .map((participant) => participant.wonGiftId)
      .filter((giftId) => giftId !== null),
  );
  return game.participants
    .map((participant) => participant.id)
    .filter((giftId) => !awarded.has(giftId));
}

function getUnassignedParticipants(game) {
  return game.participants.filter((participant) => participant.wonGiftId === null);
}

function getDrawnParticipantId(game, participant) {
  if (participant.drawnParticipantId) return participant.drawnParticipantId;
  const legacyDrawnName = participant.drawnName?.trim().toLocaleLowerCase();
  return legacyDrawnName
    ? game.participants.find(
      (entry) => entry.name.toLocaleLowerCase() === legacyDrawnName,
    )?.id || null
    : null;
}

function isProfileComplete(game, participant) {
  const drawnParticipantId = getDrawnParticipantId(game, participant);
  return Boolean(
    participant.giftHint &&
      drawnParticipantId &&
      drawnParticipantId !== participant.id &&
      game.participants.some((entry) => entry.id === drawnParticipantId),
  );
}

function getNextAuctionKind(game) {
  return getRemainingGiftIds(game).length === 2 &&
    getUnassignedParticipants(game).length === 2
    ? "final"
    : "single";
}

function canReceiveGift(
  game,
  participantId,
  giftId,
  auction = null,
  allowPreviousGift = false,
) {
  const participant = game.participants.find(
    (entry) => entry.id === participantId,
  );
  if (!participant) return false;
  if (participantId === giftId) return false;
  if (getGamePhase(game) !== 2 || participant.roundOneGiftId !== giftId) {
    return true;
  }
  if (allowPreviousGift) return true;
  return auction?.kind === "single" &&
    auction.auctioneerId === participantId &&
    auction.giftIds[0] === giftId;
}

function canWinGift(game, auction, participantId, giftId) {
  if (
    !auction?.giftIds.includes(giftId) ||
    !canReceiveGift(game, participantId, giftId, auction)
  ) {
    return false;
  }
  const remainingParticipants = getUnassignedParticipants(game)
    .map((participant) => participant.id)
    .filter((id) => id !== participantId);
  const remainingGifts = getRemainingGiftIds(game)
    .filter((id) => id !== giftId);
  return hasValidCompletion(remainingParticipants, remainingGifts, game) ||
    hasValidCompletion(remainingParticipants, remainingGifts, game, true);
}

function hasValidCompletion(
  participantIds,
  giftIds,
  game = null,
  allowPreviousGift = false,
) {
  if (participantIds.length !== giftIds.length) return false;
  if (participantIds.length === 0) return true;

  const giftOwnerByMatch = new Map();

  function matchParticipant(participantId, visitedGiftIds) {
    for (const giftId of giftIds) {
      if (
        (game
            ? !canReceiveGift(
                game,
                participantId,
                giftId,
                null,
                allowPreviousGift,
              )
          : participantId === giftId) ||
        visitedGiftIds.has(giftId)
      ) continue;
      visitedGiftIds.add(giftId);

      const currentOwner = giftOwnerByMatch.get(giftId);
      if (
        currentOwner === undefined ||
        matchParticipant(currentOwner, visitedGiftIds)
      ) {
        giftOwnerByMatch.set(giftId, participantId);
        return true;
      }
    }

    return false;
  }

  return participantIds.every((participantId) =>
    matchParticipant(participantId, new Set()),
  );
}

function addParticipant(game, details) {
  if (game.mindGame?.status === "active") {
    throw new GameError("Finish the current mini-game round before changing participants.");
  }
  if (!details || typeof details !== "object" || Array.isArray(details)) {
    throw new GameError("Participant details must be provided as an object.");
  }
  if (game.auctions.length > 0) {
    throw new GameError("Participants can only be added before the first auction.");
  }
  if (game.participants.length >= 50) {
    throw new GameError("A game can have at most 50 participants.");
  }

  const name = typeof details.name === "string" ? details.name.trim() : "";
  if (!name || name.length > 40) {
    throw new GameError("Enter a name between 1 and 40 characters.");
  }
  if (
    game.participants.some(
      (participant) => participant.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
    )
  ) {
    throw new GameError("That participant name is already in use.");
  }

  const participant = {
    id: randomUUID(),
    name,
    giftHint: "",
    drawnName: "",
    drawnParticipantId: null,
    isJeopardyHost: false,
    balance: STARTING_BALANCE,
    wonGiftId: null,
    roundOneGiftId: null,
    consecutiveNoBidRounds: 0,
    nextPenalty: 100,
  };
  game.participants.push(participant);
  if (game.jeopardy?.scores) game.jeopardy.scores[participant.id] = 0;
  if (game.miniJeopardy?.scores) game.miniJeopardy.scores[participant.id] = 0;
  return participant;
}

function updateParticipantProfile(game, participantId, details) {
  if (game.auctions.length > 0) {
    throw new GameError("Gift details can only be changed before the first auction.");
  }
  const participant = game.participants.find((entry) => entry.id === participantId);
  if (!participant) throw new GameError("Participant not found.", 404);
  if (!details || typeof details !== "object" || Array.isArray(details)) {
    throw new GameError("Gift details must be provided as an object.");
  }

  const giftHint =
    typeof details.giftHint === "string" ? details.giftHint.trim() : "";
  const drawnParticipantId =
    typeof details.drawnParticipantId === "string"
      ? details.drawnParticipantId
      : "";
  const drawnParticipant = game.participants.find(
    (entry) => entry.id === drawnParticipantId,
  );
  if (!giftHint || giftHint.length > 160) {
    throw new GameError("Enter a gift hint between 1 and 160 characters.");
  }
  if (!drawnParticipant) {
    throw new GameError("Choose the person you drew from the participant list.");
  }
  if (drawnParticipant.id === participant.id) {
    throw new GameError("You cannot draw yourself.");
  }
  if (drawnParticipant.id !== participant.drawnParticipantId && game.participants.some(
    (entry) => entry.id !== participant.id && entry.drawnParticipantId === drawnParticipant.id,
  )) {
    throw new GameError("That participant has already been drawn by someone else.");
  }

  participant.giftHint = giftHint;
  participant.drawnParticipantId = drawnParticipant.id;
  participant.drawnName = drawnParticipant.name;
  return participant;
}

function removeParticipant(game, participantId) {
  if (game.mindGame?.status === "active") {
    throw new GameError("Finish the current mini-game round before changing participants.");
  }
  if (game.auctions.length > 0) {
    throw new GameError("Participants can only be removed before the first auction.");
  }
  const participantIndex = game.participants.findIndex(
    (participant) => participant.id === participantId,
  );
  if (participantIndex === -1) {
    throw new GameError("Participant not found.", 404);
  }
  const [removed] = game.participants.splice(participantIndex, 1);
  if (game.jeopardy?.scores) delete game.jeopardy.scores[removed.id];
  if (game.miniJeopardy?.scores) delete game.miniJeopardy.scores[removed.id];
  return removed;
}

function setJeopardyHost(game, participantId, isHost) {
  if (game.auctions.length > 0) {
    throw new GameError("The Jeopardy host can only be changed before the first auction.");
  }
  const participant = game.participants.find((entry) => entry.id === participantId);
  if (!participant) throw new GameError("Participant not found.", 404);
  if (typeof isHost !== "boolean") throw new GameError("Choose whether this participant is the Jeopardy host.");
  for (const entry of game.participants) entry.isJeopardyHost = isHost && entry.id === participantId;
  if (game.miniJeopardy) game.miniJeopardy.hostParticipantId = isHost ? participantId : null;
  return participant;
}

function getNextGiftCandidates(game) {
  const remainingGiftIds = getRemainingGiftIds(game);
  if (getNextAuctionKind(game) === "final") return [];

  const alreadyPresented = new Set(
    game.auctions
      .filter((auction) => (auction.phase ?? 1) === getGamePhase(game))
      .flatMap((auction) => auction.giftIds),
  );
  const notYetPresented = remainingGiftIds.filter(
    (giftId) => !alreadyPresented.has(giftId),
  );
  return notYetPresented.length > 0 ? notYetPresented : remainingGiftIds;
}

function startAuction(game) {
  if (game.jeopardyIntermission) {
    throw new GameError("Finish the Jeopardy intermission before starting Round 2.");
  }
  if (game.auctions.some((auction) => auction.status === "open")) {
    throw new GameError("Close the current auction before starting another.");
  }
  if (game.participants.length < 2) {
    throw new GameError("Add at least two participants before starting.");
  }
  if (
    getGamePhase(game) === 1 &&
    game.participants.some(
      (participant) => !isProfileComplete(game, participant),
    )
  ) {
    throw new GameError("Every participant must enter their gift hint and drawn name before the first auction.");
  }

  const remainingGiftIds = getRemainingGiftIds(game);
  const remainingParticipants = getUnassignedParticipants(game);
  const remainingParticipantIds = remainingParticipants.map(
    (participant) => participant.id,
  );
  if (
    remainingGiftIds.length === 0 ||
    remainingParticipants.length === 0 ||
    (
      !hasValidCompletion(remainingParticipantIds, remainingGiftIds, game) &&
      !hasValidCompletion(remainingParticipantIds, remainingGiftIds, game, true)
    )
  ) {
    throw new GameError("There are no gifts left that can be fairly assigned.");
  }

  const kind = getNextAuctionKind(game);
  let giftIds;
  if (kind === "final") {
    giftIds = remainingGiftIds;
  } else {
    const candidates = getNextGiftCandidates(game);
    giftIds = [candidates[randomInt(candidates.length)]];
  }

  const auction = {
    id: randomUUID(),
    phase: getGamePhase(game),
    kind,
    giftIds,
    auctioneerId: kind === "single"
      ? getGamePhase(game) === 2
        ? game.participants.find(
          (participant) => participant.roundOneGiftId === giftIds[0],
        )?.id || null
        : giftIds[0]
      : null,
    bonusParticipantId:
      kind === "single" && getGamePhase(game) === 1
        ? getDrawnParticipantId(
          game,
          game.participants.find((participant) => participant.id === giftIds[0]),
        )
        : null,
    bonusAmount: kind === "single" && getGamePhase(game) === 1 ? 200 : 0,
    status: "open",
    bids: [],
    openedAt: new Date().toISOString(),
    closedAt: null,
    results: [],
    penalties: [],
  };
  game.auctions.push(auction);
  return auction;
}

function getBidBonus(game, auction, participantId, giftId) {
  if ((auction.phase ?? 1) !== 1 || !auction.giftIds.includes(giftId)) {
    return 0;
  }
  if (auction.kind === "single" && giftId !== auction.auctioneerId) {
    return 0;
  }
  const giftOwner = game.participants.find(
    (participant) => participant.id === giftId,
  );
  const drawnParticipantId = giftOwner
    ? getDrawnParticipantId(game, giftOwner)
    : null;
  if (participantId !== drawnParticipantId) return 0;
  return auction.kind === "single"
    ? auction.bonusAmount ?? 200
    : 200;
}

function placeBid(game, participantId, giftId, amount) {
  const auction = game.auctions.find((entry) => entry.status === "open");
  if (!auction) throw new GameError("There is no open auction.");
  if (!auction.giftIds.includes(giftId)) {
    throw new GameError("That gift is not part of the current auction.");
  }

  const participant = game.participants.find((entry) => entry.id === participantId);
  if (!participant) throw new GameError("Participant not found.", 404);
  if (participant.wonGiftId !== null) {
    throw new GameError("You have already won a gift.");
  }
  if (!canReceiveGift(game, participant.id, giftId, auction)) {
    if (participant.id === giftId) {
      throw new GameError("You cannot bid on your own gift.");
    }
    if (getGamePhase(game) === 2) {
      throw new GameError("You cannot bid on the gift you received in Round 1.");
    }
    throw new GameError("You cannot bid on your own gift.");
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new GameError("Enter a whole-dollar bid.");
  }
  const bidBonus = getBidBonus(game, auction, participantId, giftId);
  if (amount > participant.balance + bidBonus) {
    throw new GameError(
      `Your bid cannot be higher than your available balance plus any draw bonus ($${participant.balance + bidBonus}).`,
    );
  }

  const highestBid = auction.bids
    .filter((bid) => bid.giftId === giftId)
    .reduce((highest, bid) => Math.max(highest, bid.amount), 0);
  const minimumBid = highestBid === 0 ? MINIMUM_BID : highestBid + 1;
  if (amount < minimumBid || (highestBid === 0 && amount !== MINIMUM_BID)) {
    throw new GameError(
      highestBid === 0
        ? `The first bid must be exactly $${MINIMUM_BID}.`
        : `The next bid must be higher than ${highestBid}.`,
    );
  }

  if (!canWinGift(game, auction, participantId, giftId)) {
    throw new GameError(
      "Winning that gift would leave no valid way to assign the remaining gift.",
    );
  }

  const bid = {
    participantId,
    giftId,
    amount,
    placedAt: new Date().toISOString(),
  };
  auction.bids.push(bid);
  return bid;
}

function highestBidPerParticipant(auction, giftId) {
  const highestByParticipant = new Map();
  for (const bid of auction.bids) {
    if (bid.giftId !== giftId) continue;
    const current = highestByParticipant.get(bid.participantId);
    if (!current || bid.amount > current.amount) {
      highestByParticipant.set(bid.participantId, bid);
    }
  }
  return [...highestByParticipant.values()].sort(
    (left, right) =>
      right.amount - left.amount ||
      left.placedAt.localeCompare(right.placedAt),
  );
}

function finalAssignments(game, auction) {
  const participants = getUnassignedParticipants(game);
  const [firstGiftId, secondGiftId] = auction.giftIds;
  const highestBid = auction.bids.reduce(
    (highest, bid) => !highest || bid.amount > highest.amount ? bid : highest,
    null,
  );

  if (highestBid) {
    const losingParticipant = participants.find(
      (participant) => participant.id !== highestBid.participantId,
    );
    const remainingGiftId = auction.giftIds.find(
      (giftId) => giftId !== highestBid.giftId,
    );
    const assignment = [
      { participantId: highestBid.participantId, giftId: highestBid.giftId },
      { participantId: losingParticipant?.id, giftId: remainingGiftId },
    ];
    const assignable = (allowPreviousGift) =>
      losingParticipant &&
      assignment.every((result) =>
        canReceiveGift(
          game,
          result.participantId,
          result.giftId,
          null,
          allowPreviousGift,
        ),
      );
    if (assignable(false) || assignable(true)) {
      return assignment;
    }
    throw new GameError(
      "The highest bid cannot be assigned without breaking the gift restrictions.",
      500,
    );
  }

  const assignments = [
    [
      { participantId: participants[0].id, giftId: firstGiftId },
      { participantId: participants[1].id, giftId: secondGiftId },
    ],
    [
      { participantId: participants[1].id, giftId: firstGiftId },
      { participantId: participants[0].id, giftId: secondGiftId },
    ],
  ].filter((assignment) =>
    assignment.every((result) =>
      canReceiveGift(game, result.participantId, result.giftId),
    ),
  );
  if (assignments.length === 0) {
    assignments.push(
      ...[
        [
          { participantId: participants[0].id, giftId: firstGiftId },
          { participantId: participants[1].id, giftId: secondGiftId },
        ],
        [
          { participantId: participants[1].id, giftId: firstGiftId },
          { participantId: participants[0].id, giftId: secondGiftId },
        ],
      ].filter((assignment) =>
        assignment.every((result) =>
          canReceiveGift(game, result.participantId, result.giftId, null, true),
        ),
      ),
    );
  }

  const bidAmount = (participantId, giftId) =>
    auction.bids
      .filter(
        (bid) => bid.participantId === participantId && bid.giftId === giftId,
      )
      .reduce((highest, bid) => Math.max(highest, bid.amount), 0);

  for (const assignment of assignments) {
    assignment.total = assignment.reduce(
      (sum, result) => sum + bidAmount(result.participantId, result.giftId),
      0,
    );
    assignment.acceptedBids = assignment.filter(
      (result) => bidAmount(result.participantId, result.giftId) > 0,
    ).length;
  }
  if (assignments.length === 0) {
    throw new GameError("The final gifts cannot be assigned without a participant winning their own gift.", 500);
  }

  assignments.sort(
    (left, right) =>
      right.total - left.total || right.acceptedBids - left.acceptedBids,
  );
  const tied = assignments.filter(
    (assignment) =>
      assignment.total === assignments[0].total &&
      assignment.acceptedBids === assignments[0].acceptedBids,
  );
  return tied[randomInt(tied.length)];
}

function closeAuction(game, closingParticipantId = null) {
  const auction = game.auctions.find((entry) => entry.status === "open");
  if (!auction) throw new GameError("There is no open auction.");
  if (closingParticipantId && (auction.phase ?? 1) !== 1) {
    throw new GameError("Only the admin can close Round 2 auctions.", 403);
  }
  if (
    closingParticipantId &&
    (auction.kind !== "single" || auction.auctioneerId !== closingParticipantId)
  ) {
    throw new GameError("Only this gift's auctioneer can close the auction.", 403);
  }
  const automaticRoundTwoAward =
    auction.autoAwardedToAuctioneer && (auction.phase ?? 1) === 2;
  if (
    auction.bids.length === 0 &&
    ((auction.phase ?? 1) === 1 ||
      (auction.kind === "single" && !automaticRoundTwoAward))
  ) {
    if ((auction.phase ?? 1) === 1) {
      throw new GameError("At least one bid is required before closing this auction.");
    }
    throw new GameError("Wait for a bid or the Round 2 auctioneer's 20-second no-bid award.");
  }

  const remainingGiftIds = getRemainingGiftIds(game);
  const remainingParticipantIds = getUnassignedParticipants(game).map(
    (participant) => participant.id,
  );
  let results = [];

  if (auction.kind === "single") {
    const giftId = auction.giftIds[0];
    if (automaticRoundTwoAward) {
      results = [{
        participantId: auction.auctioneerId,
        giftId,
        amount: 0,
      }];
    } else {
      for (const bid of highestBidPerParticipant(auction, giftId)) {
        if (canWinGift(game, auction, bid.participantId, giftId)) {
          results = [
            {
              participantId: bid.participantId,
              giftId,
              amount: bid.amount,
            },
          ];
          break;
        }
      }
    }
  } else {
    const winningBid = auction.bids.reduce(
      (highest, bid) => !highest || bid.amount > highest.amount ? bid : highest,
      null,
    );
    results = finalAssignments(game, auction).map((result) => ({
      ...result,
      amount:
        winningBid?.participantId === result.participantId &&
        winningBid.giftId === result.giftId
          ? winningBid.amount
          : 0,
    }));
  }

  for (const result of results) {
    const winner = game.participants.find(
      (participant) => participant.id === result.participantId,
    );
    const winningBid = result.amount;
    const bonusUsed = Math.min(
      winningBid,
      getBidBonus(game, auction, result.participantId, result.giftId),
    );
    const amountPaid = winningBid - bonusUsed;
    if (!winner || winner.wonGiftId !== null || winner.balance < amountPaid) {
      throw new GameError("The auction result is no longer valid.", 500);
    }
    winner.balance -= amountPaid;
    winner.wonGiftId = result.giftId;
    result.winningBid = winningBid;
    result.bonusUsed = bonusUsed;
    result.amount = amountPaid;
  }

  const bidders = new Set(auction.bids.map((bid) => bid.participantId));
  for (const participant of game.participants) {
    if (participant.wonGiftId !== null && !remainingParticipantIds.includes(participant.id)) {
      continue;
    }
    if (bidders.has(participant.id)) {
      participant.consecutiveNoBidRounds = 0;
      participant.nextPenalty = 100;
      continue;
    }

    participant.consecutiveNoBidRounds += 1;
    if (participant.consecutiveNoBidRounds % 3 === 0) {
      const penalty = participant.nextPenalty;
      participant.balance = Math.max(0, participant.balance - penalty);
      auction.penalties.push({
        participantId: participant.id,
        amount: penalty,
        balanceAfter: participant.balance,
      });
      participant.nextPenalty += 100;
    }
  }

  game.round += 1;
  auction.status = "closed";
  auction.closedAt = new Date().toISOString();
  auction.results = results;
  if (
    getGamePhase(game) === 1 &&
    getRemainingGiftIds(game).length === 0 &&
    getUnassignedParticipants(game).length === 0
  ) {
    game.jeopardyIntermission = true;
    const host = game.participants.find((participant) => participant.isJeopardyHost);
    game.jeopardy = createJeopardyState(
      game.participants.map((participant) => participant.id),
      host?.id || null,
    );
  }
  return auction;
}

function autoAwardRoundTwoAuction(game, auctionId) {
  const auction = game.auctions.find(
    (entry) => entry.id === auctionId && entry.status === "open",
  );
  if (
    !auction ||
    (auction.phase ?? 1) !== 2 ||
    auction.kind !== "single" ||
    auction.bids.length > 0
  ) {
    throw new GameError("This auction is no longer eligible for an automatic award.");
  }
  const openedAt = Date.parse(auction.openedAt);
  if (!Number.isFinite(openedAt) || Date.now() - openedAt < ROUND_TWO_NO_BID_TIMEOUT_MS) {
    throw new GameError("The Round 2 no-bid period has not ended.");
  }
  auction.autoAwardedToAuctioneer = true;
  return closeAuction(game);
}

function startRoundTwo(game) {
  if (getGamePhase(game) !== 1) {
    throw new GameError("Round 2 has already started.");
  }
  if (
    game.participants.length < 2 ||
    game.participants.some((participant) => participant.wonGiftId === null) ||
    new Set(game.participants.map((participant) => participant.wonGiftId)).size !==
      game.participants.length ||
    game.auctions.some((auction) => auction.status === "open")
  ) {
    throw new GameError("Round 1 must assign every participant a gift first.");
  }
  if (!game.jeopardyIntermission) {
    throw new GameError("The Jeopardy intermission is not ready to finish.");
  }
  for (const participant of game.participants) {
    participant.roundOneGiftId = participant.wonGiftId;
    participant.wonGiftId = null;
  }
  game.phase = 2;
  game.jeopardyIntermission = false;
  game.jeopardy = createJeopardyState(
    game.participants.map((participant) => participant.id),
    game.participants.find((participant) => participant.isJeopardyHost)?.id || null,
  );
  game.miniJeopardy = createMiniJeopardyGame(
    game.participants.map((participant) => participant.id),
    game.participants.find((participant) => participant.isJeopardyHost)?.id || null,
  );
}

function isGameComplete(game) {
  return getGamePhase(game) === 2 &&
    getRemainingGiftIds(game).length === 0 &&
    getUnassignedParticipants(game).length === 0;
}

function cancelAuction(game) {
  const auctionIndex = game.auctions.findIndex(
    (entry) => entry.status === "open",
  );
  if (auctionIndex === -1) throw new GameError("There is no open auction.");
  return game.auctions.splice(auctionIndex, 1)[0];
}

function resetGame(game) {
  const result = {
    discardedAuctions: game.auctions.length,
    discardedBids: game.auctions.reduce(
      (total, auction) => total + auction.bids.length,
      0,
    ),
  };

  for (const participant of game.participants) {
    participant.balance = STARTING_BALANCE;
    participant.wonGiftId = null;
    participant.roundOneGiftId = null;
    participant.consecutiveNoBidRounds = 0;
    participant.nextPenalty = 100;
  }
  game.auctions = [];
  game.round = 0;
  game.phase = 1;
  game.jeopardyIntermission = false;
  game.jeopardy = createJeopardyState(
    game.participants.map((participant) => participant.id),
    game.participants.find((participant) => participant.isJeopardyHost)?.id || null,
  );
  game.mindGame = createMindGame();
  game.werewolf = createWerewolfGame();
  game.letterJamGame = createLetterJamGame();
  return result;
}

module.exports = {
  GameError,
  MINIMUM_BID,
  STARTING_BALANCE,
  ROUND_TWO_NO_BID_TIMEOUT_MS,
  addParticipant,
  cancelAuction,
  closeAuction,
  autoAwardRoundTwoAuction,
  createGame,
  getNextGiftCandidates,
  getNextAuctionKind,
  getDrawnParticipantId,
  getBidBonus,
  isProfileComplete,
  getRemainingGiftIds,
  getGamePhase,
  getUnassignedParticipants,
  hasValidCompletion,
  canReceiveGift,
  canWinGift,
  placeBid,
  removeParticipant,
  setJeopardyHost,
  resetGame,
  startAuction,
  startRoundTwo,
  isGameComplete,
  updateParticipantProfile,
};
