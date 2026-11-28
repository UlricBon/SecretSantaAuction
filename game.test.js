const test = require("node:test");
const assert = require("node:assert/strict");
const {
  addParticipant,
  autoAwardRoundTwoAuction,
  cancelAuction,
  canWinGift,
  closeAuction,
  createGame,
  getNextAuctionKind,
  getNextGiftCandidates,
  getRemainingGiftIds,
  getUnassignedParticipants,
  isGameComplete,
  placeBid,
  removeParticipant,
  resetGame,
  setJeopardyHost,
  startAuction,
  startRoundTwo,
  updateParticipantProfile,
} = require("./game");

function makeGame(names) {
  const game = createGame({ salt: "salt", hash: "hash" });
  const participants = names.map((name) =>
    addParticipant(game, { name }),
  );
  if (participants.length > 1) {
    for (const [index, participant] of participants.entries()) {
      updateParticipantProfile(game, participant.id, {
        giftHint: `${participant.name}'s gift`,
        drawnParticipantId: participants[(index + 1) % participants.length].id,
      });
    }
  }
  return game;
}

function forceSingleAuction(game, giftId) {
  const owner = game.participants.find((participant) => participant.id === giftId);
  game.auctions.push({
    id: `auction-${game.auctions.length + 1}`,
    kind: "single",
    giftIds: [giftId],
    auctioneerId: giftId,
    bonusParticipantId: owner?.drawnParticipantId || null,
    bonusAmount: owner ? 200 : 0,
    status: "open",
    bids: [],
    openedAt: new Date().toISOString(),
    closedAt: null,
    results: [],
    penalties: [],
  });
}

test("participants begin with $1,000 and duplicate names are rejected", () => {
  const game = makeGame(["Ari"]);
  assert.equal(game.participants[0].balance, 1000);
  assert.throws(
    () =>
      addParticipant(game, {
        name: 7,
      }),
    /name between/,
  );
  assert.throws(
    () =>
      addParticipant(game, {
        name: "ari",
      }),
    /already in use/,
  );
});

test("only the active auctioneer can close a single-gift auction as a participant", () => {
  const game = makeGame(["Ari", "Bea", "Cal"]);
  const auction = startAuction(game);
  const otherParticipant = game.participants.find(
    (participant) => participant.id !== auction.auctioneerId,
  );

  assert.throws(
    () => closeAuction(game, auction.auctioneerId),
    /At least one bid is required/,
  );
  placeBid(game, otherParticipant.id, auction.giftIds[0], 50);
  assert.throws(
    () => closeAuction(game, otherParticipant.id),
    /Only this gift's auctioneer/,
  );
  assert.equal(closeAuction(game, auction.auctioneerId).status, "closed");
});

test("participants enter their own gift details before auctions can start", () => {
  const game = createGame({ salt: "salt", hash: "hash" });
  const ari = addParticipant(game, { name: "Ari" });
  const bea = addParticipant(game, { name: "Bea" });

  assert.throws(() => startAuction(game), /Every participant must enter/);
  updateParticipantProfile(game, ari.id, {
    giftHint: "A clue",
    drawnParticipantId: bea.id,
  });
  updateParticipantProfile(game, bea.id, {
    giftHint: "Another clue",
    drawnParticipantId: ari.id,
  });
  assert.equal(ari.giftHint, "A clue");
  assert.equal(ari.drawnParticipantId, bea.id);
  assert.equal(startAuction(game).status, "open");
  assert.throws(
    () =>
      updateParticipantProfile(game, ari.id, {
        giftHint: "Changed",
        drawnParticipantId: bea.id,
      }),
    /only be changed before/,
  );
});

test("drawn-person selection must be another participant's ID", () => {
  const game = makeGame(["Ari", "Bea"]);
  const [ari, bea] = game.participants;

  assert.throws(
    () => updateParticipantProfile(game, ari.id, {
      giftHint: "A clue",
      drawnParticipantId: ari.id,
    }),
    /cannot draw yourself/,
  );
  assert.throws(
    () => updateParticipantProfile(game, ari.id, {
      giftHint: "A clue",
      drawnParticipantId: "Bea",
    }),
    /Choose the person you drew from the participant list/,
  );
  assert.equal(ari.drawnParticipantId, bea.id);
});

test("admin can remove a participant before the first auction", () => {
  const game = makeGame(["Ari", "Bea"]);
  const [ari] = game.participants;

  const removed = removeParticipant(game, ari.id);
  assert.equal(removed.name, "Ari");
  assert.deepEqual(game.participants.map((participant) => participant.name), ["Bea"]);
  assert.throws(() => removeParticipant(game, ari.id), /Participant not found/);
});

test("participants cannot be removed after the first auction starts", () => {
  const game = makeGame(["Ari", "Bea"]);
  const [ari] = game.participants;
  startAuction(game);

  assert.throws(() => removeParticipant(game, ari.id), /only be removed before/);
});

test("only one participant can be selected as Jeopardy host before the game starts", () => {
  const game = makeGame(["Ari", "Bea", "Cal"]);
  const [ari, bea] = game.participants;
  setJeopardyHost(game, ari.id, true);
  assert.equal(ari.isJeopardyHost, true);
  setJeopardyHost(game, bea.id, true);
  assert.equal(ari.isJeopardyHost, false);
  assert.equal(bea.isJeopardyHost, true);
  startAuction(game);
  assert.throws(() => setJeopardyHost(game, ari.id, true), /host can only be changed/);
});

test("spin candidates include unpresented gift owners and exclude the final-pair round", () => {
  const game = makeGame(["Ari", "Bea", "Cal", "Dev"]);
  const [ari, bea, cal, dev] = game.participants;
  assert.equal(getNextAuctionKind(game), "single");
  assert.deepEqual(new Set(getNextGiftCandidates(game)), new Set([ari.id, bea.id, cal.id, dev.id]));

  forceSingleAuction(game, ari.id);
  placeBid(game, bea.id, ari.id, 50);
  closeAuction(game);
  const candidates = getNextGiftCandidates(game);
  assert.ok(candidates.includes(bea.id));
  assert.ok(candidates.includes(cal.id));
  assert.ok(candidates.includes(dev.id));
  assert.ok(!candidates.includes(ari.id));

  bea.wonGiftId = cal.id;
  cal.wonGiftId = bea.id;
  assert.equal(getNextAuctionKind(game), "final");
  assert.deepEqual(getNextGiftCandidates(game), []);
});

test("cancelling an auction clears its bids without charging penalties and restores its spin candidate", () => {
  const game = makeGame(["Ari", "Bea", "Cal"]);
  const auction = startAuction(game);
  const bidder = game.participants.find(
    (participant) => participant.id !== auction.giftIds[0],
  );
  placeBid(game, bidder.id, auction.giftIds[0], 50);

  const cancelled = cancelAuction(game);

  assert.equal(cancelled.id, auction.id);
  assert.equal(cancelled.bids.length, 1);
  assert.deepEqual(game.auctions, []);
  assert.equal(game.round, 0);
  assert.equal(bidder.balance, 1000);
  assert.equal(bidder.consecutiveNoBidRounds, 0);
  assert.ok(getNextGiftCandidates(game).includes(auction.giftIds[0]));
  assert.throws(() => cancelAuction(game), /There is no open auction/);
  assert.equal(startAuction(game).status, "open");
});

test("reset clears auction progress while keeping participants and gift details", () => {
  const game = makeGame(["Ari", "Bea", "Cal"]);
  const participantDetails = game.participants.map(({ id, name, giftHint, drawnParticipantId }) => ({
    id,
    name,
    giftHint,
    drawnParticipantId,
  }));
  const firstAuction = startAuction(game);
  const firstBidder = game.participants.find(
    (participant) => participant.id !== firstAuction.giftIds[0],
  );
  placeBid(game, firstBidder.id, firstAuction.giftIds[0], 50);
  closeAuction(game);

  const finalAuction = startAuction(game);
  assert.equal(finalAuction.kind, "final");
  const [firstParticipant, secondParticipant] = getUnassignedParticipants(game);
  const [firstGift, secondGift] = finalAuction.giftIds;
  const validPairing = [
    [[firstParticipant, firstGift], [secondParticipant, secondGift]],
    [[firstParticipant, secondGift], [secondParticipant, firstGift]],
  ].find((pairing) =>
    pairing.every(([participant, giftId]) => participant.id !== giftId),
  );
  for (const [participant, giftId] of validPairing) {
    placeBid(game, participant.id, giftId, 50);
  }
  closeAuction(game);

  const result = resetGame(game);

  assert.deepEqual(result, { discardedAuctions: 2, discardedBids: 3 });
  assert.equal(game.round, 0);
  assert.equal(game.phase, 1);
  assert.deepEqual(game.auctions, []);
  assert.deepEqual(
    game.participants.map(({ id, name, giftHint, drawnParticipantId }) => ({
      id,
      name,
      giftHint,
      drawnParticipantId,
    })),
    participantDetails,
  );
  assert.ok(
    game.participants.every(
      (participant) =>
        participant.balance === 1000 &&
        participant.wonGiftId === null &&
        participant.roundOneGiftId === null &&
        participant.consecutiveNoBidRounds === 0 &&
        participant.nextPenalty === 100 &&
        participant.giftHint &&
        participant.drawnName,
    ),
  );
  assert.equal(updateParticipantProfile(game, game.participants[0].id, {
    giftHint: "Updated hint",
    drawnParticipantId: game.participants[1].id,
  }).giftHint, "Updated hint");
  assert.equal(removeParticipant(game, game.participants[0].id).name, "Ari");
});

test("first bids must be exactly $50 and later bids can rise by any whole-dollar amount", () => {
  const game = makeGame(["Ari", "Bea", "Cal"]);
  const [ari, , cal] = game.participants;
  forceSingleAuction(game, ari.id);
  assert.throws(() => placeBid(game, ari.id, ari.id, 50), /own gift/);
  assert.throws(() => placeBid(game, cal.id, ari.id, 49), /first bid must be exactly \$50/);
  assert.throws(() => placeBid(game, cal.id, ari.id, 51), /first bid must be exactly \$50/);
  placeBid(game, cal.id, ari.id, 50);
  placeBid(game, cal.id, ari.id, 51);
  assert.throws(() => placeBid(game, cal.id, ari.id, 50), /higher than 51/);
  assert.throws(() => placeBid(game, cal.id, ari.id, 1001), /available balance plus any draw bonus/);
  assert.throws(() => placeBid(game, ari.id, ari.id, 200), /own gift/);
});

test("the auctioneer's drawn person gets a non-carrying $200 advantage on that gift only", () => {
  const game = makeGame(["Ari", "Bea", "Cal"]);
  const [ari, bea, cal] = game.participants;
  forceSingleAuction(game, ari.id);
  bea.balance = 100;
  cal.balance = 100;

  assert.throws(
    () => placeBid(game, cal.id, ari.id, 101),
    /available balance plus any draw bonus/,
  );
  placeBid(game, cal.id, ari.id, 50);
  placeBid(game, bea.id, ari.id, 300);
  assert.throws(() => placeBid(game, bea.id, ari.id, 301), /draw bonus \(\$300\)/);

  const auction = closeAuction(game);
  assert.equal(auction.results[0].participantId, bea.id);
  assert.equal(auction.results[0].winningBid, 300);
  assert.equal(auction.results[0].bonusUsed, 200);
  assert.equal(auction.results[0].amount, 100);
  assert.equal(bea.balance, 0);
});

test("unused draw advantage does not increase a participant's balance", () => {
  const game = makeGame(["Ari", "Bea", "Cal"]);
  const [ari, bea] = game.participants;
  forceSingleAuction(game, ari.id);
  bea.balance = 100;
  placeBid(game, bea.id, ari.id, 50);

  const auction = closeAuction(game);

  assert.equal(auction.results[0].bonusUsed, 50);
  assert.equal(auction.results[0].amount, 0);
  assert.equal(bea.balance, 100);
});

test("the final paired auction applies the draw advantage only to the gift drawn", () => {
  const game = makeGame(["Ari", "Bea", "Cal", "Dev"]);
  const [ari, bea, cal, dev] = game.participants;
  ari.wonGiftId = cal.id;
  bea.wonGiftId = dev.id;
  const auction = startAuction(game);
  cal.balance = 100;

  assert.throws(
    () => placeBid(game, cal.id, ari.id, 101),
    /available balance plus any draw bonus \(\$100\)/,
  );
  placeBid(game, cal.id, ari.id, 50);
  placeBid(game, cal.id, bea.id, 50);
  placeBid(game, cal.id, bea.id, 300);
  assert.throws(
    () => placeBid(game, cal.id, bea.id, 301),
    /available balance plus any draw bonus \(\$300\)/,
  );

  const closedAuction = closeAuction(game);
  const calResult = closedAuction.results.find(
    (result) => result.participantId === cal.id,
  );
  assert.equal(calResult.giftId, bea.id);
  assert.equal(calResult.bonusUsed, 200);
  assert.equal(calResult.amount, 100);
  assert.equal(cal.balance, 0);
});

test("closing a regular auction charges its winner and preserves a valid final assignment", () => {
  const game = makeGame(["Ari", "Bea", "Cal"]);
  const [ari, bea] = game.participants;
  ari.drawnParticipantId = game.participants[2].id;
  forceSingleAuction(game, ari.id);
  placeBid(game, bea.id, ari.id, 50);
  const result = closeAuction(game);
  assert.equal(result.results[0].participantId, bea.id);
  assert.equal(bea.balance, 950);
  assert.equal(bea.wonGiftId, ari.id);
  assert.equal(getUnassignedParticipants(game).length, 2);
  assert.equal(getRemainingGiftIds(game).length, 2);
});

test("finishing Round 1 pauses for Jeopardy before Round 2", () => {
  const game = makeGame(["Ari", "Bea", "Cal"]);
  const firstAuction = startAuction(game);
  const firstBidder = game.participants.find(
    (participant) =>
      participant.id !== firstAuction.giftIds[0] &&
      participant.id !== firstAuction.bonusParticipantId,
  );
  placeBid(game, firstBidder.id, firstAuction.giftIds[0], 50);
  closeAuction(game);
  const finalAuction = startAuction(game);
  assert.equal(finalAuction.kind, "final");
  assert.throws(
    () => closeAuction(game),
    /At least one bid is required/,
  );
  const finalBid = finalAuction.giftIds.flatMap((giftId) =>
    getUnassignedParticipants(game).map((participant) => ({
      giftId,
      participantId: participant.id,
    })),
  ).find(({ giftId, participantId }) =>
    canWinGift(game, finalAuction, participantId, giftId),
  );
  assert.ok(finalBid);
  placeBid(game, finalBid.participantId, finalBid.giftId, 50);
  closeAuction(game);
  const balancesAfterFinalAuction = game.participants.map(
    (participant) => participant.balance,
  );

  assert.equal(game.phase, 1);
  assert.equal(game.jeopardyIntermission, true);
  assert.deepEqual(
    game.participants.map((participant) => participant.balance),
    balancesAfterFinalAuction,
  );
  assert.ok(game.participants.every((participant) => participant.wonGiftId));
  assert.ok(game.participants.every((participant) => participant.roundOneGiftId === null));
  assert.throws(() => startAuction(game), /Finish the Jeopardy intermission/);
  startRoundTwo(game);
  assert.equal(game.phase, 2);
  assert.ok(game.participants.every((participant) => participant.roundOneGiftId));
  assert.ok(game.participants.every((participant) => participant.wonGiftId === null));

  const roundTwoAuction = startAuction(game);
  assert.equal(roundTwoAuction.phase, 2);
  assert.equal(roundTwoAuction.kind, "single");
  const holder = game.participants.find(
    (participant) => participant.roundOneGiftId === roundTwoAuction.giftIds[0],
  );
  const originalOwner = game.participants.find(
    (participant) => participant.id === roundTwoAuction.giftIds[0],
  );
  assert.equal(roundTwoAuction.auctioneerId, holder.id);
  assert.equal(roundTwoAuction.bonusAmount, 0);

  assert.throws(
    () => placeBid(game, originalOwner.id, roundTwoAuction.giftIds[0], 50),
    /cannot bid on your own gift/,
  );
  placeBid(game, holder.id, roundTwoAuction.giftIds[0], 50);
  const bidder = game.participants.find(
    (participant) =>
      participant.id !== holder.id &&
      participant.id !== originalOwner.id &&
      participant.roundOneGiftId !== roundTwoAuction.giftIds[0],
  );
  placeBid(game, bidder.id, roundTwoAuction.giftIds[0], 51);
  assert.throws(
    () => closeAuction(game, bidder.id),
    /Only the admin can close Round 2 auctions/,
  );
  assert.throws(
    () => closeAuction(game, holder.id),
    /Only the admin can close Round 2 auctions/,
  );
  const balanceBeforeRoundTwoWin = holder.balance;
  placeBid(game, holder.id, roundTwoAuction.giftIds[0], 52);
  closeAuction(game);
  assert.equal(holder.balance, balanceBeforeRoundTwoWin - 52);
  assert.equal(holder.wonGiftId, roundTwoAuction.giftIds[0]);
});

test("an empty Round 2 single auction awards the gift to its auctioneer after 20 seconds", () => {
  const game = makeGame(["Ari", "Bea", "Cal"]);
  const auctioneer = game.participants[0];
  const giftOwner = game.participants[1];
  game.phase = 2;
  auctioneer.roundOneGiftId = giftOwner.id;
  giftOwner.roundOneGiftId = game.participants[2].id;
  game.participants[2].roundOneGiftId = auctioneer.id;
  forceSingleAuction(game, giftOwner.id);
  const auction = game.auctions.at(-1);
  auction.phase = 2;
  auction.auctioneerId = auctioneer.id;
  assert.throws(
    () => autoAwardRoundTwoAuction(game, auction.id),
    /no-bid period has not ended/,
  );
  auction.openedAt = new Date(Date.now() - 20_001).toISOString();

  assert.throws(
    () => closeAuction(game),
    /Wait for a bid or the Round 2 auctioneer/,
  );
  const result = autoAwardRoundTwoAuction(game, auction.id);
  assert.equal(result.results[0].participantId, auctioneer.id);
  assert.equal(result.results[0].giftId, giftOwner.id);
  assert.equal(result.results[0].amount, 0);
  assert.equal(auctioneer.balance, 1000);
  const finalAuction = startAuction(game);
  assert.equal(finalAuction.kind, "final");
  closeAuction(game);
  assert.equal(isGameComplete(game), true);
});

test("the Round 2 final pair excludes both original owners and Round 1 recipients", () => {
  const game = makeGame(["Ari", "Bea", "Cal", "Dev"]);
  const [ari, bea, cal, dev] = game.participants;
  game.phase = 2;
  ari.roundOneGiftId = bea.id;
  bea.roundOneGiftId = cal.id;
  cal.roundOneGiftId = dev.id;
  dev.roundOneGiftId = ari.id;
  ari.wonGiftId = cal.id;
  bea.wonGiftId = dev.id;

  const roundTwoFinal = startAuction(game);
  assert.equal(roundTwoFinal.kind, "final");
  assert.deepEqual(
    new Set(roundTwoFinal.giftIds),
    new Set([ari.id, bea.id]),
  );
  assert.equal(getNextGiftCandidates(game).length, 0);
  placeBid(game, cal.id, ari.id, 50);
  placeBid(game, dev.id, bea.id, 50);
  closeAuction(game);

  assert.ok(isGameComplete(game));
  assert.ok(
    game.participants.every(
      (participant) =>
        participant.wonGiftId !== null &&
        participant.wonGiftId !== participant.id &&
        participant.wonGiftId !== participant.roundOneGiftId,
    ),
  );
});

test("no-bid penalties escalate after each three-round streak and reset after a bid", () => {
  const game = makeGame(["Ari", "Bea", "Cal"]);
  const [ari, bea, cal] = game.participants;

  for (let round = 0; round < 6; round += 1) {
    forceSingleAuction(game, ari.id);
    placeBid(game, bea.id, ari.id, 50);
    closeAuction(game);
    bea.wonGiftId = null;
  }
  assert.equal(ari.balance, 700);
  assert.equal(ari.nextPenalty, 300);
  assert.equal(ari.consecutiveNoBidRounds, 6);

  forceSingleAuction(game, bea.id);
  placeBid(game, ari.id, bea.id, 50);
  closeAuction(game);
  assert.equal(ari.consecutiveNoBidRounds, 0);
  assert.equal(ari.nextPenalty, 100);
  assert.equal(ari.balance, 650);
});

test("final pair assigns the last Round 1 gifts and advances to Round 2", () => {
  const game = makeGame(["Ari", "Bea", "Cal", "Dev"]);
  const [ari, bea, cal, dev] = game.participants;
  ari.wonGiftId = cal.id;
  bea.wonGiftId = dev.id;

  const auction = startAuction(game);
  assert.equal(auction.kind, "final");
  assert.deepEqual(new Set(auction.giftIds), new Set([ari.id, bea.id]));

  const calGift = auction.giftIds[0];
  const devGift = auction.giftIds[1];
  placeBid(game, cal.id, calGift, 50);
  placeBid(game, dev.id, devGift, 50);
  placeBid(game, cal.id, calGift, 51);
  closeAuction(game);

  assert.equal(game.phase, 1);
  assert.equal(game.jeopardyIntermission, true);
  assert.equal(cal.roundOneGiftId, null);
  assert.equal(dev.roundOneGiftId, null);
  assert.equal(cal.wonGiftId, calGift);
  assert.equal(dev.wonGiftId, devGift);
  startRoundTwo(game);
  assert.equal(game.phase, 2);
  assert.equal(cal.roundOneGiftId, calGift);
  assert.equal(dev.roundOneGiftId, devGift);
  assert.equal(cal.wonGiftId, null);
  assert.equal(dev.wonGiftId, null);
  assert.equal(cal.balance, 949);
  assert.equal(dev.balance, 1000);
  assert.equal(auction.results.find((result) => result.participantId === dev.id).amount, 0);
  assert.equal(getRemainingGiftIds(game).length, 4);
});

test("the top final-pair bidder gets their chosen gift and the other participant gets the leftover", () => {
  const game = makeGame(["Ari", "Bea", "Cal", "Dev"]);
  const [ari, bea, cal, dev] = game.participants;
  ari.wonGiftId = cal.id;
  bea.wonGiftId = dev.id;

  const auction = startAuction(game);
  const [firstGiftId, secondGiftId] = auction.giftIds;
  placeBid(game, cal.id, firstGiftId, 50);
  placeBid(game, dev.id, firstGiftId, 99);
  placeBid(game, cal.id, firstGiftId, 100);
  placeBid(game, cal.id, secondGiftId, 50);
  placeBid(game, dev.id, secondGiftId, 80);
  placeBid(game, cal.id, secondGiftId, 90);

  closeAuction(game);

  assert.equal(game.phase, 1);
  assert.equal(game.jeopardyIntermission, true);
  startRoundTwo(game);

  assert.equal(cal.roundOneGiftId, firstGiftId);
  assert.equal(dev.roundOneGiftId, secondGiftId);
  assert.equal(cal.balance, 900);
  assert.equal(dev.balance, 1000);
});

test("final pair rejects a bid that would force the other participant to win their own gift", () => {
  const game = makeGame(["Ari", "Bea", "Cal", "Dev"]);
  const [ari, bea, cal, dev] = game.participants;
  ari.wonGiftId = bea.id;
  bea.wonGiftId = dev.id;
  const auction = {
    id: "final",
    kind: "final",
    giftIds: [ari.id, cal.id],
    status: "open",
    bids: [],
    openedAt: new Date().toISOString(),
    closedAt: null,
    results: [],
    penalties: [],
  };
  game.auctions.push(auction);

  assert.equal(canWinGift(game, auction, dev.id, ari.id), false);
  assert.throws(
    () => placeBid(game, dev.id, ari.id, 50),
    /no valid way/,
  );
});
