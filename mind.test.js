const test = require("node:test");
const assert = require("node:assert/strict");
const { canStartMindRound, createMindGame, numberLimitForParticipants, playMindCard, startMindRound, useMindShuriken } = require("./mind");

test("Mind rounds deal one additional unique card per player and scale the number range", () => {
  const participants = Array.from({ length: 6 }, (_, index) => ({ id: `player-${index}`, name: `Player ${index + 1}` }));
  const mindGame = createMindGame();
  assert.equal(numberLimitForParticipants(4), 100);
  assert.equal(numberLimitForParticipants(5), 120);
  assert.equal(numberLimitForParticipants(6), 140);

  const dealtNumbers = new Set();
  for (let round = 1; round <= 3; round += 1) {
    if (round === 1) assert.equal(startMindRound(mindGame, participants).round, round);
    else assert.equal(mindGame.round, round);
    assert.equal(mindGame.status, "active");
    for (const participant of participants) {
      const hand = mindGame.hands[participant.id];
      assert.equal(hand.length, round);
      assert.ok(hand.every((number) => number >= 1 && number <= 140));
      for (const number of hand) {
        assert.equal(dealtNumbers.has(number), false);
        dealtNumbers.add(number);
      }
    }

    const plays = participants.flatMap((participant) => mindGame.hands[participant.id].map((number) => ({ participant, number })))
      .sort((left, right) => left.number - right.number);
    for (const { participant, number } of plays) {
      assert.equal(playMindCard(mindGame, participants, participant.id, number).missedNumber, null);
    }
    assert.equal(mindGame.status, "active");
    assert.equal(mindGame.round, round + 1);
    assert.ok(participants.every((participant) => mindGame.hands[participant.id].length === round + 1));
  }
  assert.equal(dealtNumbers.size, 36);
  assert.equal(mindGame.usedNumbers.length, 60);
});

test("an out-of-order play costs one shared life and the game ends when lives run out", () => {
  const participants = [
    { id: "one", name: "One" },
    { id: "two", name: "Two" },
  ];
  const mindGame = createMindGame();
  mindGame.lives = 1;
  startMindRound(mindGame, participants);
  const firstRoundCards = participants.flatMap((participant) => mindGame.hands[participant.id].map((number) => ({ participant, number })))
    .sort((left, right) => left.number - right.number);
  for (const card of firstRoundCards) playMindCard(mindGame, participants, card.participant.id, card.number);
  const allCards = participants.flatMap((participant) => mindGame.hands[participant.id].map((number) => ({ participant, number })));
  const lowest = allCards.reduce((best, entry) => entry.number < best.number ? entry : best);
  const higher = allCards.find((entry) => entry.number > lowest.number);
  const play = playMindCard(mindGame, participants, higher.participant.id, higher.number);
  assert.equal(play.missedNumber, lowest.number);
  assert.equal(play.nextRound, undefined);
  assert.equal(mindGame.status, "lost");
  assert.equal(mindGame.lives, 0);
  assert.ok(mindGame.plays.some((entry) => entry.kind === "missed" && entry.number === lowest.number));
  assert.equal(canStartMindRound(mindGame, participants.length), false);
  assert.throws(() => playMindCard(mindGame, participants, lowest.participant.id, lowest.number), /not accepting cards/);
  assert.throws(() => startMindRound(mindGame, participants), /game is over/);
});

test("even rounds restore a shared life and every third round restores the shared shuriken", () => {
  const participants = [
    { id: "one", name: "One" },
    { id: "two", name: "Two" },
  ];
  const mindGame = createMindGame();
  mindGame.lives = 2;
  startMindRound(mindGame, participants);
  const clearRound = () => {
    const cards = participants.flatMap((participant) => mindGame.hands[participant.id].map((number) => ({ participant, number })))
      .sort((left, right) => left.number - right.number);
    for (const card of cards) playMindCard(mindGame, participants, card.participant.id, card.number);
  };

  clearRound();
  assert.equal(mindGame.round, 2);
  assert.equal(mindGame.lives, 2);
  clearRound();
  assert.equal(mindGame.round, 3);
  assert.equal(mindGame.lives, 3);

  const shurikenResult = useMindShuriken(mindGame, participants);
  assert.equal(shurikenResult.cards.length, 2);
  assert.equal(mindGame.shurikens, 0);
  assert.ok(participants.every((participant) => mindGame.hands[participant.id].length === 2));
  clearRound();
  assert.equal(mindGame.round, 4);
  assert.equal(mindGame.shurikens, 1);
});
