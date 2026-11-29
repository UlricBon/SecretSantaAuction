const { randomInt, randomUUID } = require("node:crypto");

function createMindGame() {
  return {
    round: 0,
    status: "waiting",
    maxNumber: 100,
    lives: 3,
    maxLives: 3,
    shurikens: 1,
    maxShurikens: 1,
    usedNumbers: [],
    hands: {},
    plays: [],
    roundNotice: "",
  };
}

function numberLimitForParticipants(participantCount) {
  return 100 + Math.max(0, participantCount - 4) * 20;
}

function canStartMindRound(mindGame, participantCount) {
  if (participantCount < 2 || mindGame.status !== "waiting") return false;
  const maxNumber = Math.max(mindGame.maxNumber || 100, numberLimitForParticipants(participantCount));
  return maxNumber - (mindGame.usedNumbers || []).length >= participantCount;
}

function dealMindRound(mindGame, participants) {
  const nextRound = (mindGame.round || 0) + 1;
  const maxNumber = Math.max(mindGame.maxNumber || 100, numberLimitForParticipants(participants.length));
  const usedNumbers = new Set(mindGame.usedNumbers || []);
  const available = [];
  for (let number = 1; number <= maxNumber; number += 1) {
    if (!usedNumbers.has(number)) available.push(number);
  }
  const needed = participants.length * nextRound;
  if (available.length < needed) throw new Error("There are not enough unused numbers left to deal another round.");

  const hands = {};
  for (const participant of participants) {
    const hand = [];
    for (let index = 0; index < nextRound; index += 1) {
      const [number] = available.splice(randomInt(available.length), 1);
      hand.push(number);
      usedNumbers.add(number);
    }
    hands[participant.id] = hand.sort((left, right) => left - right);
  }

  mindGame.round = nextRound;
  mindGame.status = "active";
  mindGame.maxNumber = maxNumber;
  mindGame.usedNumbers = [...usedNumbers].sort((left, right) => left - right);
  mindGame.hands = hands;
  return { round: nextRound, cardsPerParticipant: nextRound };
}

function startMindRound(mindGame, participants) {
  if (mindGame.status !== "waiting") {
    throw new Error(mindGame.status === "lost" || mindGame.status === "won"
      ? "The Mind game is over. Start a new game to play again."
      : "The Mind game has already started.");
  }
  if (participants.length < 2) throw new Error("At least two participants are needed to play The Mind.");
  mindGame.roundNotice = "";
  return dealMindRound(mindGame, participants);
}

function finishMindRound(mindGame, participants, result) {
  const completedRound = mindGame.round;
  result.completedRound = completedRound;
  const rewards = [];
  if (completedRound % 2 === 0 && mindGame.lives < mindGame.maxLives) {
    mindGame.lives += 1;
    rewards.push("1 shared life restored");
  }
  if (completedRound % 3 === 0 && mindGame.shurikens < mindGame.maxShurikens) {
    mindGame.shurikens += 1;
    rewards.push("1 shared shuriken restored");
  }

  const nextRound = completedRound + 1;
  const maxNumber = Math.max(mindGame.maxNumber || 100, numberLimitForParticipants(participants.length));
  const remainingNumbers = maxNumber - mindGame.usedNumbers.length;
  if (remainingNumbers >= participants.length * nextRound) {
    const next = dealMindRound(mindGame, participants);
    result.nextRound = next.round;
    mindGame.roundNotice = `Round ${completedRound} cleared.${rewards.length ? ` ${rewards.join(" and ")}.` : ""} Round ${next.round} starts now.`;
  } else {
    mindGame.status = "won";
    mindGame.roundNotice = `Round ${completedRound} cleared.${rewards.length ? ` ${rewards.join(" and ")}.` : ""} The group cleared every available round!`;
  }
}

function finishRoundIfAllCardsPlayed(mindGame, participants, result) {
  if (Object.values(mindGame.hands).every((cards) => cards.length === 0)) {
    finishMindRound(mindGame, participants, result);
  }
}

function playMindCard(mindGame, participants, participantId, number) {
  if (mindGame.status !== "active") throw new Error("The Mind is not accepting cards right now.");
  const hand = mindGame.hands[participantId];
  if (!Array.isArray(hand) || !hand.includes(number)) throw new Error("That number is not in your hand.");

  const waitingNumbers = Object.values(mindGame.hands).flat();
  const lowestWaitingNumber = waitingNumbers.length ? Math.min(...waitingNumbers) : number;
  const missedNumber = number > lowestWaitingNumber ? lowestWaitingNumber : null;
  mindGame.roundNotice = "";
  mindGame.hands[participantId] = hand.filter((card) => card !== number);
  const participant = participants.find((entry) => entry.id === participantId);
  const play = {
    id: randomUUID(),
    round: mindGame.round,
    number,
    participantId,
    participantName: participant?.name || "Participant",
    kind: "play",
    missedNumber,
    playedAt: new Date().toISOString(),
  };
  mindGame.plays.push(play);
  if (missedNumber) {
    mindGame.lives = Math.max(0, mindGame.lives - 1);
    play.lifeLost = 1;
    let discardedCount = 0;
    for (const [ownerId, cards] of Object.entries(mindGame.hands)) {
      const owner = participants.find((entry) => entry.id === ownerId);
      const discarded = cards.filter((card) => card < number);
      mindGame.hands[ownerId] = cards.filter((card) => card >= number);
      for (const discardedNumber of discarded) {
        discardedCount += 1;
        mindGame.plays.push({
          id: randomUUID(),
          round: mindGame.round,
          number: discardedNumber,
          participantId: ownerId,
          participantName: owner?.name || "Participant",
          kind: "missed",
          causedBy: number,
          playedAt: new Date().toISOString(),
        });
      }
    }
    play.discardedCount = discardedCount;
    play.livesRemaining = mindGame.lives;
    if (mindGame.lives === 0) {
      mindGame.status = "lost";
      mindGame.roundNotice = `The group lost a life when ${play.participantName} played ${number} while ${missedNumber} was waiting. No shared lives remain. The game is over.`;
    } else {
      mindGame.roundNotice = `The group lost 1 life when ${play.participantName} played ${number} while ${missedNumber} was waiting. ${discardedCount} skipped lower card${discardedCount === 1 ? " was" : "s were"} discarded; ${mindGame.lives} shared life${mindGame.lives === 1 ? "" : "s"} remain.`;
      finishRoundIfAllCardsPlayed(mindGame, participants, play);
    }
  } else {
    finishRoundIfAllCardsPlayed(mindGame, participants, play);
  }
  return play;
}

function useMindShuriken(mindGame, participants) {
  if (mindGame.status !== "active") throw new Error("The Mind is not accepting a shuriken right now.");
  if (mindGame.shurikens < 1) throw new Error("The group has no shuriken left.");
  mindGame.roundNotice = "";
  mindGame.shurikens -= 1;

  const droppedCards = [];
  for (const participant of participants) {
    const hand = mindGame.hands[participant.id] || [];
    if (!hand.length) continue;
    droppedCards.push({ participant, number: hand[0] });
    mindGame.hands[participant.id] = hand.slice(1);
  }
  droppedCards.sort((left, right) => left.number - right.number);
  for (const { participant, number } of droppedCards) {
    mindGame.plays.push({
      id: randomUUID(),
      round: mindGame.round,
      number,
      participantId: participant.id,
      participantName: participant.name,
      kind: "shuriken",
      playedAt: new Date().toISOString(),
    });
  }

  const result = { kind: "shuriken", cards: droppedCards.map(({ participant, number }) => ({ participantName: participant.name, number })) };
  mindGame.roundNotice = `The group used a shuriken. ${droppedCards.length} lowest card${droppedCards.length === 1 ? " was" : "s were"} discarded.`;
  finishRoundIfAllCardsPlayed(mindGame, participants, result);
  return result;
}

module.exports = {
  canStartMindRound,
  createMindGame,
  numberLimitForParticipants,
  playMindCard,
  startMindRound,
  useMindShuriken,
};
