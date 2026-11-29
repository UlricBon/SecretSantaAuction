const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const {
  GameError,
  ROUND_TWO_NO_BID_TIMEOUT_MS,
  addParticipant,
  autoAwardRoundTwoAuction,
  cancelAuction,
  canWinGift,
  closeAuction,
  createGame,
  getBidBonus,
  getDrawnParticipantId,
  getGamePhase,
  getNextAuctionKind,
  getNextGiftCandidates,
  getRemainingGiftIds,
  getUnassignedParticipants,
  isProfileComplete,
  isGameComplete,
  placeBid,
  removeParticipant,
  resetGame,
  setJeopardyHost,
  startAuction,
  startRoundTwo,
  updateParticipantProfile,
} = require("./game");
const { JEOPARDY_CATEGORIES, JEOPARDY_QUESTIONS, createJeopardyState } = require("./jeopardy");
const { canStartMindRound, createMindGame, playMindCard, startMindRound, useMindShuriken } = require("./mind");
const {
  DISCUSSION_DURATION_MS,
  advanceNightStep,
  createWerewolfGame,
  resolveDayVote,
  setRoleCount,
  snapshotWerewolf,
  startWerewolf,
  submitDayVote,
  submitNightAction,
  hunterShoot,
} = require("./werewolf");

const PORT = Number.parseInt(process.env.PORT || "3000", 10);
const APP_DIRECTORY = process.pkg ? path.dirname(process.execPath) : __dirname;
const DATA_DIRECTORY = process.env.DATA_DIR || path.join(APP_DIRECTORY, "data");
const GAME_FILE = path.join(DATA_DIRECTORY, "game.json");
const STARTUP_LOG = path.join(APP_DIRECTORY, "startup.log");
const PUBLIC_DIRECTORY = path.join(__dirname, "public");
const sessions = new Map();
let game;
let auctioneerAutoAwardTimer = null;
let werewolfDiscussionTimer = null;

function writeStartupLog(message) {
  try {
    fs.appendFileSync(STARTUP_LOG, `${new Date().toISOString()} ${message}\n`, "utf8");
  } catch {
    // Startup diagnostics must not prevent the server from starting.
  }
}

process.on("uncaughtException", (error) => {
  writeStartupLog(`Uncaught exception: ${error?.stack || error}`);
  process.exit(1);
});
process.on("unhandledRejection", (reason) => {
  writeStartupLog(`Unhandled rejection: ${reason?.stack || reason}`);
});

function saveGame(candidate) {
  fs.mkdirSync(DATA_DIRECTORY, { recursive: true });
  const temporaryFile = `${GAME_FILE}.tmp`;
  fs.writeFileSync(temporaryFile, JSON.stringify(candidate, null, 2), {
    mode: 0o600,
  });
  fs.renameSync(temporaryFile, GAME_FILE);
}

function loadGame() {
  if (fs.existsSync(GAME_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(GAME_FILE, "utf8"));
    if (
      parsed.version !== 1 ||
      !Array.isArray(parsed.participants) ||
      !Array.isArray(parsed.auctions)
    ) {
      throw new Error(`Game data in ${GAME_FILE} has an unsupported format.`);
    }

    if (parsed.phase !== undefined && parsed.phase !== 1 && parsed.phase !== 2) {
      throw new Error(`Game data in ${GAME_FILE} has an unsupported phase.`);
    }

    // Older saved games contain an admin credential. It is no longer used.
    if (Object.hasOwn(parsed, "adminCredential")) {
      delete parsed.adminCredential;
      saveGame(parsed);
    }

    if (parsed.phase === undefined) {
      parsed.phase = 1;
      parsed.jeopardyIntermission = false;
      if (
        parsed.auctions.length > 0 &&
        parsed.auctions.every((auction) => auction.status === "closed") &&
        parsed.participants.length > 1 &&
        parsed.participants.every((participant) => participant.wonGiftId !== null)
      ) {
        parsed.jeopardyIntermission = true;
        startRoundTwo(parsed);
      }
      saveGame(parsed);
    }
    if (parsed.jeopardyIntermission === undefined) {
      parsed.jeopardyIntermission = parsed.phase === 1 &&
        parsed.participants.length > 1 &&
        parsed.participants.every((participant) => participant.wonGiftId !== null);
      if (parsed.jeopardyIntermission) saveGame(parsed);
    }
    if (!parsed.jeopardy) {
      parsed.jeopardy = createJeopardyState(
        parsed.participants.map((participant) => participant.id),
        parsed.participants.find((participant) => participant.isJeopardyHost)?.id || null,
      );
      saveGame(parsed);
    }
    if (!parsed.mindGame || !Array.isArray(parsed.mindGame.usedNumbers) ||
      !parsed.mindGame.hands || !Array.isArray(parsed.mindGame.plays)) {
      parsed.mindGame = createMindGame();
      saveGame(parsed);
    } else if (parsed.mindGame.lives === undefined || parsed.mindGame.shurikens === undefined) {
      parsed.mindGame.lives = parsed.mindGame.status === "lost" ? 0 : 3;
      parsed.mindGame.maxLives = 3;
      parsed.mindGame.shurikens = 1;
      parsed.mindGame.maxShurikens = 1;
      parsed.mindGame.roundNotice = "";
      saveGame(parsed);
    }
    if (!parsed.werewolf) {
      parsed.werewolf = createWerewolfGame();
      saveGame(parsed);
    } else {
      let werewolfMigrated = false;
      if (!Array.isArray(parsed.werewolf.bittenIds)) {
        parsed.werewolf.bittenIds = (parsed.werewolf.pendingBites || []).map((bite) => bite.targetId);
        werewolfMigrated = true;
      }
      if (!Array.isArray(parsed.werewolf.originalVampireIds)) {
        parsed.werewolf.originalVampireIds = Object.entries(parsed.werewolf.originalRoles || {})
          .filter(([, role]) => role === "vampire")
          .map(([participantId]) => participantId);
        werewolfMigrated = true;
      }
      if (!Array.isArray(parsed.werewolf.winnerIds)) {
        parsed.werewolf.winnerIds = parsed.werewolf.winner === "Vampires"
          ? [...parsed.werewolf.originalVampireIds]
          : parsed.werewolf.winner === "Tanner" ? (parsed.werewolf.deaths || []).filter((death) => death.role === "tanner").map((death) => death.participantId) : [];
        werewolfMigrated = true;
      }
      if (werewolfMigrated) saveGame(parsed);
    }
    let hostFlagMigrated = false;
    for (const participant of parsed.participants) {
      if (participant.isJeopardyHost === undefined) {
        participant.isJeopardyHost = false;
        hostFlagMigrated = true;
      }
    }
    if (hostFlagMigrated) saveGame(parsed);
    if (parsed.jeopardy.hostParticipantId === undefined) {
      parsed.jeopardy.hostParticipantId = parsed.participants.find((participant) => participant.isJeopardyHost)?.id || null;
      saveGame(parsed);
    }

    return parsed;
  }

  const initialGame = createGame();
  saveGame(initialGame);
  return initialGame;
}

function jsonResponse(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(payload));
}

function audioResponse(response, audio) {
  response.writeHead(200, {
    "Content-Type": "audio/wav",
    "Content-Length": audio.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(audio);
}

function pcmWaveFile(chunks) {
  const pcm = Buffer.concat(chunks);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24_000, 24);
  header.writeUInt32LE(48_000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function generateWerewolfNarration(text, style) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GameError("Gemini narration needs GEMINI_API_KEY set on the host computer.", 503);
  }
  const delivery = style === "dramatic"
    ? "Read this Werewolf game narration in a deep, gravelly voice with cinematic suspense, deliberate pacing, and dramatic emphasis. Pause before reveals. Stay clear and never shout."
    : style === "mixed"
      ? "Read the night outcome first in a deep, gravelly voice with cinematic suspense and a brief pause before revealing names. When you reach the morning discussion instructions, shift to a calm, clear, steady delivery. Do not shout."
      : "Read this Werewolf role prompt in a deep, gravelly voice with a calm, warm, composed, steady pace. Clearly announce each instruction without sounding urgent.";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${delivery}\n\nRead exactly this text and do not add details or change names:\n${text}` }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: "Algenib" } },
          },
        },
      }),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error?.message || `Gemini TTS returned HTTP ${response.status}.`);
    }
    const audioData = payload.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData?.data;
    if (!audioData) {
      const reason = payload.candidates?.[0]?.finishReason;
      throw new Error(reason ? `Gemini TTS returned no audio (${reason}).` : "Gemini TTS returned no audio.");
    }
    return pcmWaveFile([Buffer.from(audioData, "base64")]);
  } finally {
    clearTimeout(timeout);
  }
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
      if (Buffer.byteLength(body, "utf8") > 16_384) {
        reject(new GameError("Request body is too large.", 413));
        request.destroy();
      }
    });
    request.on("end", () => {
      if (!body) {
        resolve({});
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        reject(new GameError("Request body must be valid JSON."));
        return;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        reject(new GameError("Request body must be a JSON object."));
        return;
      }
      resolve(parsed);
    });
    request.on("error", reject);
  });
}

function updateGame(operation) {
  const candidate = structuredClone(game);
  const result = operation(candidate);
  saveGame(candidate);
  game = candidate;
  scheduleAuctioneerAutoAward();
  scheduleWerewolfDiscussionTimer();
  return result;
}

function scheduleAuctioneerAutoAward() {
  if (auctioneerAutoAwardTimer) {
    clearTimeout(auctioneerAutoAwardTimer);
    auctioneerAutoAwardTimer = null;
  }
  const auction = game?.auctions.find((entry) => entry.status === "open");
  if (
    !auction ||
    (auction.phase ?? 1) !== 2 ||
    auction.kind !== "single" ||
    auction.bids.length > 0
  ) {
    return;
  }

  const openedAt = Date.parse(auction.openedAt);
  if (!Number.isFinite(openedAt)) {
    console.error(`Cannot schedule no-bid award for auction ${auction.id}: invalid openedAt.`);
    return;
  }
  const delay = Math.max(
    0,
    openedAt + ROUND_TWO_NO_BID_TIMEOUT_MS - Date.now(),
  );
  auctioneerAutoAwardTimer = setTimeout(() => {
    auctioneerAutoAwardTimer = null;
    const activeAuction = game.auctions.find(
      (entry) => entry.status === "open",
    );
    if (
      !activeAuction ||
      activeAuction.id !== auction.id ||
      activeAuction.bids.length > 0
    ) {
      return;
    }
    try {
      updateGame((candidate) =>
        autoAwardRoundTwoAuction(candidate, auction.id),
      );
    } catch (error) {
      console.error(`Could not automatically award auction ${auction.id}.`, error);
    }
  }, delay);
}

function scheduleWerewolfDiscussionTimer() {
  if (werewolfDiscussionTimer) {
    clearTimeout(werewolfDiscussionTimer);
    werewolfDiscussionTimer = null;
  }
  const werewolf = game?.werewolf;
  if (werewolf?.status !== "day" || !werewolf.discussionEndsAt) return;
  const endsAt = Date.parse(werewolf.discussionEndsAt);
  if (!Number.isFinite(endsAt)) {
    console.error("Cannot schedule Werewolf discussion end: invalid deadline.");
    return;
  }
  const expectedDeadline = werewolf.discussionEndsAt;
  const delay = Math.max(0, endsAt - Date.now() + 100);
  werewolfDiscussionTimer = setTimeout(() => {
    werewolfDiscussionTimer = null;
    if (game?.werewolf?.status !== "day" || game.werewolf.discussionEndsAt !== expectedDeadline) return;
    try {
      updateGame((candidate) => resolveDayVote(candidate.werewolf, candidate.participants));
    } catch (error) {
      console.error("Could not resolve the Werewolf discussion automatically.", error);
    }
  }, delay);
}

function getSession(request, requiredRole) {
  if (requiredRole === "admin") {
    const remoteAddress = request.socket.remoteAddress || "";
    const isLocalRequest = remoteAddress === "::1" || remoteAddress === "127.0.0.1" || remoteAddress.startsWith("::ffff:127.");
    if (!isLocalRequest) {
      throw new GameError("Host controls are only available on the computer running the app.", 403);
    }
    return { role: "admin" };
  }
  const authorization = request.headers.authorization || "";
  const token = authorization.startsWith("Bearer ")
    ? authorization.slice(7)
    : "";
  const session = sessions.get(token);
  if (!session || (requiredRole && session.role !== requiredRole)) {
    throw new GameError("Please sign in again.", 401);
  }
  return session;
}

function participantSummary(participant) {
  return {
    id: participant.id,
    name: participant.name,
    balance: participant.balance,
    wonGiftId: participant.wonGiftId,
    consecutiveNoBidRounds: participant.consecutiveNoBidRounds,
    nextPenalty: participant.nextPenalty,
    isJeopardyHost: participant.isJeopardyHost === true,
  };
}

function playerParticipantSummary(participant) {
  const drawnParticipantId = getDrawnParticipantId(game, participant);
  const drawnParticipant = game.participants.find(
    (entry) => entry.id === drawnParticipantId,
  );
  return {
    ...participantSummary(participant),
    giftHint: participant.giftHint,
    drawnParticipantId: drawnParticipant?.id || "",
    drawnName: drawnParticipant?.name || "",
    profileComplete: isProfileComplete(game, participant),
    roundOneGiftId: participant.roundOneGiftId || null,
    roundOneGiftName: participant.roundOneGiftId
      ? game.participants.find(
        (entry) => entry.id === participant.roundOneGiftId,
      )?.name || ""
      : "",
  };
}

function giftSummary(giftId, includeOwnerName = true) {
  const owner = game.participants.find((participant) => participant.id === giftId);
  const gift = {
    id: giftId,
    hint: owner.giftHint,
  };
  if (includeOwnerName) gift.ownerName = owner.name;
  return gift;
}

function jeopardySnapshot(forAdmin, participantId = null) {
  const state = game.jeopardy || createJeopardyState(game.participants.map((participant) => participant.id));
  const activeQuestion = JEOPARDY_QUESTIONS.find((question) => question.id === state.activeQuestionId) || null;
  const participantName = (id) => game.participants.find((participant) => participant.id === id)?.name || "Participant";
  const canBuzz = Boolean(
    activeQuestion && !state.buzzedParticipantId &&
    state.status === "clue" && participantId !== state.hostParticipantId &&
    !state.triedParticipantIds.includes(participantId),
  );
  return {
    categories: JEOPARDY_CATEGORIES.map((category) => ({
      id: category.id,
      name: category.name,
      questions: category.questions.map(({ id, value }) => ({
        id,
        value,
        used: state.usedQuestionIds.includes(id),
        active: state.activeQuestionId === id,
      })),
    })),
    scores: game.participants
      .map((participant) => ({ id: participant.id, name: participant.name, score: state.scores[participant.id] || 0 }))
      .sort((left, right) => right.score - left.score || left.name.localeCompare(right.name)),
    status: state.status,
    bonusAnswerOpen: state.status === "bonus_clue" && Boolean(state.responderId),
    hostParticipantId: state.hostParticipantId,
    hostName: state.hostParticipantId ? participantName(state.hostParticipantId) : null,
    isHost: participantId !== null && participantId === state.hostParticipantId,
    activeQuestion: activeQuestion ? {
      id: activeQuestion.id,
      categoryName: JEOPARDY_CATEGORIES.find((category) => category.id === activeQuestion.categoryId)?.name || "Category",
      value: activeQuestion.value,
      clue: state.status === "bonus_clue" || state.status === "bonus_done" ? activeQuestion.bonusClue || activeQuestion.clue : activeQuestion.clue,
      answer: forAdmin && state.lastResult?.questionId === activeQuestion.id &&
        state.lastResult.correct &&
        state.lastResult.phase === (state.status === "bonus_clue" ? "bonus" : "clue")
        ? state.lastResult.answer
        : undefined,
      hasBonus: Boolean(activeQuestion.bonusClue),
    } : null,
    buzzedParticipantName: state.buzzedParticipantId ? participantName(state.buzzedParticipantId) : null,
    responderName: state.responderId ? participantName(state.responderId) : null,
    answerReveal: state.lastResult &&
      (!activeQuestion || forAdmin && (state.lastResult.correct || state.lastResult.phase === "bonus")) ? {
      answer: state.lastResult.answer,
      participantName: participantName(state.lastResult.participantId),
      correct: state.lastResult.correct,
      points: state.lastResult.points,
      questionValue: state.lastResult.questionValue,
      hostAwarded: state.lastResult.hostAwarded === true,
      penaltyParticipantNames: (state.lastResult.penaltyParticipantIds || [])
        .map((id) => participantName(id)),
      penaltyPoints: state.lastResult.penaltyPoints || 0,
    } : null,
    canBuzz,
    triedParticipantIds: state.triedParticipantIds,
    remainingQuestionCount: JEOPARDY_QUESTIONS.length - state.usedQuestionIds.length,
  };
}

function getActiveJeopardyQuestion(candidate) {
  return JEOPARDY_QUESTIONS.find((question) => question.id === candidate.jeopardy?.activeQuestionId) || null;
}

function finishJeopardyQuestion(state, questionId, outcome) {
  if (!state.usedQuestionIds.includes(questionId)) state.usedQuestionIds.push(questionId);
  state.activeQuestionId = null;
  state.status = "board";
  state.buzzedParticipantId = null;
  state.triedParticipantIds = [];
  state.responderId = null;
  state.lastOutcome = outcome;
}

function awardJeopardyHost(candidate, question, phase, penaltyParticipantIds = [], penaltyPoints = question.value, awardedPoints = question.value) {
  const state = candidate.jeopardy;
  const host = candidate.participants.find((participant) => participant.id === state.hostParticipantId);
  if (!host) return false;
  host.balance += awardedPoints;
  state.scores[host.id] = (state.scores[host.id] || 0) + awardedPoints;
  state.lastResult = {
    questionId: question.id,
    phase,
    answer: phase === "bonus" ? question.bonusAnswer : question.answer,
    participantId: host.id,
    correct: false,
    hostAwarded: true,
    points: awardedPoints,
    questionValue: question.value,
    penaltyParticipantIds,
    penaltyPoints: penaltyParticipantIds.length ? penaltyPoints : 0,
  };
  return true;
}

function publicAuction(
  auction,
  includeBidderNames,
  includeOwnerNames = true,
  currentParticipantId = null,
) {
  if (!auction) return null;
  const auctioneer = game.participants.find(
    (participant) => participant.id === auction.auctioneerId,
  );
  const bonusParticipant = game.participants.find(
    (participant) => participant.id === auction.bonusParticipantId,
  );
  const highBids = auction.giftIds.map((giftId) => {
    const bids = auction.bids
      .filter((bid) => bid.giftId === giftId)
      .sort((left, right) => right.amount - left.amount);
    const highest = bids[0];
    const bidder = highest
      ? game.participants.find((participant) => participant.id === highest.participantId)
      : null;
    const giftOwner = game.participants.find(
      (participant) => participant.id === giftId,
    );
    const drawnParticipantId = giftOwner
      ? getDrawnParticipantId(game, giftOwner)
      : null;
    const bonusParticipant = includeBidderNames &&
      (auction.phase ?? 1) === 1 &&
      drawnParticipantId &&
      getUnassignedParticipants(game).some(
        (participant) => participant.id === drawnParticipantId,
      )
      ? game.participants.find(
        (participant) => participant.id === drawnParticipantId,
      )
      : null;
    return {
      giftId,
      amount: highest ? highest.amount : 0,
      bidderName: includeBidderNames && bidder ? bidder.name : null,
      isCurrentBidder:
        Boolean(currentParticipantId && highest?.participantId === currentParticipantId),
      minimumNextBid: highest ? highest.amount + 1 : 50,
      ...(includeBidderNames
        ? {
          bonusParticipantName: bonusParticipant?.name || null,
          bonusAmount: bonusParticipant
            ? getBidBonus(game, auction, bonusParticipant.id, giftId)
            : 0,
        }
        : {}),
    };
  });
  return {
    id: auction.id,
    phase: auction.phase ?? 1,
    kind: auction.kind,
    status: auction.status,
    auctioneerId: auction.auctioneerId,
    gifts: auction.giftIds.map((giftId) =>
      giftSummary(giftId, includeOwnerNames || (auction.phase ?? 1) === 2),
    ),
    highBids,
    auctioneerName: auctioneer?.name || null,
    ...(includeBidderNames
      ? {
        bonusParticipantName: bonusParticipant?.name || null,
        bonusAmount: auction.bonusAmount || 0,
      }
      : {}),
    openedAt: auction.openedAt,
    autoAwardAt:
      (auction.phase ?? 1) === 2 &&
      auction.kind === "single" &&
      auction.bids.length === 0
        ? new Date(
          Date.parse(auction.openedAt) + ROUND_TWO_NO_BID_TIMEOUT_MS,
        ).toISOString()
        : null,
  };
}

function closedAuctionSummary(auction) {
  return {
    kind: auction.kind,
    phase: auction.phase ?? 1,
    results: auction.results.map((result) => ({
      participantName:
        game.participants.find(
          (participant) => participant.id === result.participantId,
        )?.name || "Participant",
      gift: giftSummary(result.giftId),
      amount: result.amount,
      winningBid: result.winningBid ?? result.amount,
      bonusUsed: result.bonusUsed ?? 0,
    })),
    penalties: auction.penalties.map((penalty) => ({
      participantName:
        game.participants.find(
          (participant) => participant.id === penalty.participantId,
        )?.name || "Participant",
      amount: penalty.amount,
    })),
  };
}

function adminState() {
  const activeAuction = game.auctions.find((auction) => auction.status === "open");
  const participants = game.participants.map((participant) => ({
    id: participant.id,
    name: participant.name,
    giftHint: participant.giftHint,
    drawnName:
      game.participants.find(
        (entry) => entry.id === getDrawnParticipantId(game, participant),
      )?.name || "",
    drawnParticipantId: getDrawnParticipantId(game, participant) || "",
    ready: isProfileComplete(game, participant),
    isJeopardyHost: participant.isJeopardyHost === true,
  }));
  const incompleteProfileCount = game.participants.filter(
    (participant) => !isProfileComplete(game, participant),
  ).length;
  return {
    participants,
    aiVoiceConfigured: Boolean(process.env.GEMINI_API_KEY),
    joinAddresses: getJoinAddresses(),
    wheelCandidates: getNextGiftCandidates(game).map((giftId) => {
      const owner = game.participants.find(
        (participant) => participant.id === giftId,
      );
      const auctioneer = getGamePhase(game) === 2
        ? game.participants.find(
          (participant) => participant.roundOneGiftId === giftId,
        )
        : owner;
      return {
        id: giftId,
        name: auctioneer?.name || owner.name,
      };
    }),
    gamePhase: getGamePhase(game),
    jeopardyIntermission: Boolean(game.jeopardyIntermission),
    jeopardy: game.jeopardyIntermission ? jeopardySnapshot(true) : null,
    mindGame: mindGameSnapshot(),
    werewolf: snapshotWerewolf(game.werewolf, game.participants, { isAdmin: true }),
    gameComplete: isGameComplete(game),
    nextAuctionKind: getNextAuctionKind(game),
    gameStarted: game.auctions.length > 0,
    incompleteProfileCount,
    canStartAuction:
      !isGameComplete(game) &&
      game.participants.length >= 2 &&
      (getGamePhase(game) === 2 || incompleteProfileCount === 0),
    round: game.round,
    phaseAuctionNumber:
      game.auctions.filter(
        (auction) =>
          (auction.phase ?? 1) === getGamePhase(game) &&
          auction.status === "closed",
      ).length + 1,
    activeAuction: publicAuction(activeAuction, true),
    remainingGiftIds: getRemainingGiftIds(game),
    unassignedCount: getUnassignedParticipants(game).length,
    canAddParticipants: game.auctions.length === 0,
    recentAuctions: game.auctions
      .filter((auction) => auction.status === "closed")
      .slice(-10)
      .reverse()
      .map((auction) => ({
        round: game.auctions.indexOf(auction) + 1,
        kind: auction.kind,
        results: auction.results.map((result) => {
          const winner = game.participants.find(
            (participant) => participant.id === result.participantId,
          );
          return {
            winnerName: winner.name,
            gift: giftSummary(result.giftId),
            amount: result.amount,
            winningBid: result.winningBid ?? result.amount,
            bonusUsed: result.bonusUsed ?? 0,
          };
        }),
        penalties: auction.penalties.map((penalty) => ({
          participantName:
            game.participants.find(
              (participant) => participant.id === penalty.participantId,
            )?.name || "Participant",
          amount: penalty.amount,
        })),
      })),
  };
}

function getJoinAddresses() {
  const urls = [];
  for (const [interfaceName, addresses] of Object.entries(os.networkInterfaces())) {
    if (/virtual|vmware|virtualbox|wsl|hyper-v|docker|loopback/i.test(interfaceName)) continue;
    for (const address of addresses || []) {
      if (address.family !== "IPv4" || address.internal) continue;
      const octets = address.address.split(".").map(Number);
      const isPrivate = octets[0] === 10 ||
        (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
        (octets[0] === 192 && octets[1] === 168);
      if (isPrivate) urls.push(`http://${address.address}:${PORT}`);
    }
  }
  return [...new Set(urls)];
}

function playerState(session) {
  const participant = game.participants.find(
    (entry) => entry.id === session.participantId,
  );
  if (!participant) throw new GameError("Participant not found.", 404);
  const auction = game.auctions.find((entry) => entry.status === "open");
  const canBid = Boolean(
    auction &&
      participant.wonGiftId === null &&
      auction.giftIds.some((giftId) =>
        canWinGift(game, auction, participant.id, giftId),
      ),
  );
  return {
    participant: playerParticipantSummary(participant),
    round: game.round,
    gamePhase: getGamePhase(game),
    jeopardyIntermission: Boolean(game.jeopardyIntermission),
    jeopardy: game.jeopardyIntermission ? jeopardySnapshot(false, participant.id) : null,
    mindGame: mindGameSnapshot(participant.id),
    werewolf: snapshotWerewolf(game.werewolf, game.participants, { participantId: participant.id }),
    receivedGift: getGamePhase(game) === 2 && participant.wonGiftId
      ? giftSummary(participant.wonGiftId)
      : null,
    phaseAuctionNumber:
      game.auctions.filter(
        (entry) =>
          (entry.phase ?? 1) === getGamePhase(game) &&
          entry.status === "closed",
      ).length + 1,
    gameComplete: isGameComplete(game),
    activeAuction: publicAuction(
      auction,
      false,
      getGamePhase(game) === 2,
      participant.id,
    ),
    canBid,
    bidEligibleGiftIds: auction && participant.wonGiftId === null
      ? auction.giftIds.filter((giftId) =>
        canWinGift(game, auction, participant.id, giftId),
      )
      : [],
    canCloseAuction: Boolean(
      auction &&
        auction.kind === "single" &&
        (auction.phase ?? 1) === 1 &&
        auction.auctioneerId === participant.id,
    ),
    bidBonusByGiftId: auction && participant.wonGiftId === null
      ? Object.fromEntries(auction.giftIds.map((giftId) => [
        giftId,
        getBidBonus(game, auction, participant.id, giftId),
      ]))
      : {},
    availableParticipants: game.auctions.length === 0
      ? game.participants
        .filter((entry) => entry.id !== participant.id && (
          entry.id === participant.drawnParticipantId ||
          !game.participants.some((other) => other.id !== participant.id && other.drawnParticipantId === entry.id)
        ))
        .map((entry) => ({ id: entry.id, name: entry.name }))
      : [],
    canEditProfile: game.auctions.length === 0,
    recentResult: game.auctions
      .filter((entry) => entry.status === "closed")
      .slice(-1)
      .map((entry) => ({
        round: game.round,
        results: entry.results.map((result) => ({
          wonByMe: result.participantId === participant.id,
          giftHint: giftSummary(result.giftId).hint,
          amount: result.amount,
        })),
      }))[0] || null,
  };
}

function mindGameSnapshot(participantId = null) {
  const state = game.mindGame || createMindGame();
  const participantCount = game.participants.length;
  return {
    round: state.round,
    status: state.status,
    maxNumber: state.maxNumber,
    lives: state.lives,
    maxLives: state.maxLives,
    shurikens: state.shurikens,
    maxShurikens: state.maxShurikens,
    roundNotice: state.roundNotice,
    usedNumberCount: state.usedNumbers.length,
    deckRemaining: Math.max(0, state.maxNumber - state.usedNumbers.length),
    cardsPerParticipant: state.status === "active" ? state.round : state.round + 1,
    canStartRound: canStartMindRound(state, participantCount),
    cardsRemainingByParticipant: game.participants.map((participant) => ({
      id: participant.id,
      name: participant.name,
      count: (state.hands[participant.id] || []).length,
    })),
    hand: participantId ? [...(state.hands[participantId] || [])] : null,
    playedCards: state.plays.map((play) => ({ ...play })),
    isActive: state.status === "active",
  };
}

function createSession(role, participantId = null) {
  const token = randomBytes(32).toString("hex");
  sessions.set(token, { role, participantId });
  return token;
}

async function handleApi(request, response, url) {
  const { pathname } = url;
  if (request.method === "POST" && pathname === "/api/login/participant") {
    const body = await readJson(request);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const participant = game.participants.find(
      (entry) => entry.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
    if (!participant) throw new GameError("That participant name was not found.", 401);
    jsonResponse(response, 200, {
      token: createSession("participant", participant.id),
      role: "participant",
    });
    return;
  }

  if (request.method === "POST" && pathname === "/api/logout") {
    const authorization = request.headers.authorization || "";
    const token = authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";
    sessions.delete(token);
    jsonResponse(response, 200, { ok: true });
    return;
  }

  if (pathname === "/api/admin/state" && request.method === "GET") {
    getSession(request, "admin");
    jsonResponse(response, 200, adminState());
    return;
  }
  if (pathname === "/api/admin/minigames/mind/start-round" && request.method === "POST") {
    getSession(request, "admin");
    const result = updateGame((candidate) => {
      try {
        return startMindRound(candidate.mindGame, candidate.participants);
      } catch (error) {
        throw new GameError(error.message);
      }
    });
    jsonResponse(response, 200, { result, mindGame: mindGameSnapshot() });
    return;
  }
  if (pathname === "/api/admin/minigames/mind/reset" && request.method === "POST") {
    getSession(request, "admin");
    updateGame((candidate) => {
      candidate.mindGame = createMindGame();
    });
    jsonResponse(response, 200, { mindGame: mindGameSnapshot() });
    return;
  }
  if (pathname === "/api/admin/minigames/werewolf/discussion/start" && request.method === "POST") {
    getSession(request, "admin");
    const result = updateGame((candidate) => {
      if (candidate.werewolf.status !== "day") throw new GameError("The discussion is not ready to start.");
      if (!candidate.werewolf.discussionEndsAt) {
        candidate.werewolf.discussionEndsAt = new Date(Date.now() + DISCUSSION_DURATION_MS).toISOString();
      }
      return { discussionEndsAt: candidate.werewolf.discussionEndsAt };
    });
    jsonResponse(response, 200, result);
    return;
  }
  if (pathname === "/api/admin/minigames/werewolf/narrate" && request.method === "POST") {
    getSession(request, "admin");
    const body = await readJson(request);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text || text.length > 2_000) throw new GameError("Narration text must be between 1 and 2,000 characters.");
    if (!["calm", "dramatic", "mixed"].includes(body.style)) throw new GameError("Choose a supported narration style.");
    try {
      audioResponse(response, await generateWerewolfNarration(text, body.style));
    } catch (error) {
      if (error instanceof GameError) throw error;
      throw new GameError(`Gemini Algenib narration failed: ${error.message}`, 502);
    }
    return;
  }
  if (pathname === "/api/admin/minigames/werewolf/role-count" && request.method === "POST") {
    getSession(request, "admin");
    const body = await readJson(request);
    updateGame((candidate) => {
      try {
        setRoleCount(candidate.werewolf, candidate.participants.length, body.roleId, body.count);
      } catch (error) {
        throw new GameError(error.message);
      }
    });
    jsonResponse(response, 200, { werewolf: snapshotWerewolf(game.werewolf, game.participants, { isAdmin: true }) });
    return;
  }
  if (pathname === "/api/admin/minigames/werewolf/start" && request.method === "POST") {
    getSession(request, "admin");
    const result = updateGame((candidate) => {
      try {
        return startWerewolf(candidate.werewolf, candidate.participants);
      } catch (error) {
        throw new GameError(error.message);
      }
    });
    jsonResponse(response, 200, { result, werewolf: snapshotWerewolf(game.werewolf, game.participants, { isAdmin: true }) });
    return;
  }
  if (pathname === "/api/admin/minigames/werewolf/advance-night" && request.method === "POST") {
    getSession(request, "admin");
    const body = await readJson(request);
    const result = updateGame((candidate) => {
      try {
        return advanceNightStep(candidate.werewolf, candidate.participants, {
          allowIncomplete: body.automatic === true,
        });
      } catch (error) {
        throw new GameError(error.message);
      }
    });
    jsonResponse(response, 200, { result, werewolf: snapshotWerewolf(game.werewolf, game.participants, { isAdmin: true }) });
    return;
  }
  if (pathname === "/api/admin/minigames/werewolf/close-vote" && request.method === "POST") {
    getSession(request, "admin");
    const result = updateGame((candidate) => {
      try {
        return resolveDayVote(candidate.werewolf, candidate.participants);
      } catch (error) {
        throw new GameError(error.message);
      }
    });
    jsonResponse(response, 200, { result, werewolf: snapshotWerewolf(game.werewolf, game.participants, { isAdmin: true }) });
    return;
  }
  if (pathname === "/api/admin/minigames/werewolf/reset" && request.method === "POST") {
    getSession(request, "admin");
    updateGame((candidate) => {
      const roleCounts = candidate.werewolf.roleCounts;
      candidate.werewolf = createWerewolfGame();
      candidate.werewolf.roleCounts = roleCounts;
    });
    jsonResponse(response, 200, { werewolf: snapshotWerewolf(game.werewolf, game.participants, { isAdmin: true }) });
    return;
  }
  if (pathname === "/api/admin/game/reset" && request.method === "POST") {
    getSession(request, "admin");
    const result = updateGame(resetGame);
    jsonResponse(response, 200, { reset: result });
    return;
  }
  if (pathname === "/api/admin/game/jeopardy/continue" && request.method === "POST") {
    getSession(request, "admin");
    if (game.jeopardy?.activeQuestionId) {
      throw new GameError("Finish the active Jeopardy question before starting Round 2.");
    }
    updateGame(startRoundTwo);
    jsonResponse(response, 200, { ok: true });
    return;
  }
  if (pathname.startsWith("/api/admin/jeopardy/") && request.method === "POST") {
    getSession(request, "admin");
    if (!game.jeopardyIntermission) throw new GameError("Jeopardy is not active.");
    const body = await readJson(request);
    const action = pathname.slice("/api/admin/jeopardy/".length);
    const result = updateGame((candidate) => {
      const state = candidate.jeopardy;
      if (action === "select") {
        const question = JEOPARDY_QUESTIONS.find((entry) => entry.id === body.questionId);
        if (!question) throw new GameError("Choose a question from the board.");
        if (state.status !== "board" || state.activeQuestionId) throw new GameError("Finish the current question first.");
        if (state.usedQuestionIds.includes(question.id)) throw new GameError("That question has already been played.");
        state.activeQuestionId = question.id;
        state.status = "clue";
        state.buzzedParticipantId = null;
        state.triedParticipantIds = [];
        state.responderId = null;
        state.lastResult = null;
        return question;
      }
      if (action === "judge") {
        const question = getActiveJeopardyQuestion(candidate);
        if (!question || !["clue", "bonus_clue"].includes(state.status) ||
          (state.status === "clue" && !state.buzzedParticipantId) ||
          (state.status === "bonus_clue" && !state.responderId)) {
          throw new GameError("No participant is waiting for an answer.");
        }
        const isBonusQuestion = state.status === "bonus_clue";
        const answererId = isBonusQuestion ? state.responderId : state.buzzedParticipantId;
        const answer = isBonusQuestion ? question.bonusAnswer : question.answer;
        if (body.correct === true) {
          const points = isBonusQuestion ? question.value * 2 : question.value;
          state.scores[answererId] = (state.scores[answererId] || 0) + points;
          candidate.participants.find((participant) => participant.id === answererId).balance += points;
          state.lastResult = { questionId: question.id, phase: isBonusQuestion ? "bonus" : "clue", answer, participantId: answererId, correct: true, points, questionValue: question.value };
          if (state.status === "clue" && question.bonusClue) {
            state.responderId = answererId;
            state.status = "bonus_ready";
            state.buzzedParticipantId = null;
            return { correct: true, bonusAvailable: true, points: question.value };
          }
          finishJeopardyQuestion(state, question.id, state.status === "bonus_clue" ? "bonus_complete" : "complete");
          return { correct: true, bonusAvailable: false, points };
        }
        const points = isBonusQuestion ? question.value * 2 : question.value;
        state.scores[answererId] = (state.scores[answererId] || 0) - points;
        candidate.participants.find((participant) => participant.id === answererId).balance -= points;
        state.lastResult = { questionId: question.id, phase: isBonusQuestion ? "bonus" : "clue", answer, participantId: answererId, correct: false, points: -points, questionValue: question.value };
        if (state.status === "bonus_clue") {
          awardJeopardyHost(candidate, question, "bonus", [answererId], points, points);
          finishJeopardyQuestion(state, question.id, "bonus_missed");
          return { correct: false, bonusAvailable: false, points: 0 };
        }
        state.triedParticipantIds.push(answererId);
        state.buzzedParticipantId = null;
        if (!candidate.participants.some((participant) =>
          participant.id !== state.hostParticipantId &&
          !state.triedParticipantIds.includes(participant.id))) {
          awardJeopardyHost(candidate, question, "clue", state.triedParticipantIds);
          finishJeopardyQuestion(state, question.id, "no_more_buzzers");
        }
        return { correct: false, bonusAvailable: false, points: 0 };
      }
      if (action === "bonus") {
        const question = getActiveJeopardyQuestion(candidate);
        if (!question?.bonusClue || state.status !== "bonus_ready" || !state.responderId) {
          throw new GameError("No bonus question is ready.");
        }
        state.scores[state.responderId] = (state.scores[state.responderId] || 0) - question.value;
        const responder = candidate.participants.find((participant) => participant.id === state.responderId);
        if (responder) responder.balance -= question.value;
        state.status = "bonus_clue";
        return { ok: true, rolledBackPoints: question.value };
      }
      if (action === "skip-bonus") {
        const question = getActiveJeopardyQuestion(candidate);
        if (!question?.bonusClue || state.status !== "bonus_ready") {
          throw new GameError("There is no bonus question to skip.");
        }
        awardJeopardyHost(candidate, question, "bonus");
        finishJeopardyQuestion(state, question.id, "bonus_skipped");
        return { ok: true };
      }
      if (action === "skip") {
        const question = getActiveJeopardyQuestion(candidate);
        if (!question || state.buzzedParticipantId) throw new GameError("Clear the current answer before skipping this clue.");
        if (state.status === "bonus_clue") throw new GameError("The revealed bonus question must be judged, not skipped.");
        awardJeopardyHost(candidate, question, "clue");
        finishJeopardyQuestion(state, question.id, "skipped");
        return { ok: true };
      }
      throw new GameError("Unknown Jeopardy action.", 404);
    });
    jsonResponse(response, 200, { result, jeopardy: jeopardySnapshot(true) });
    return;
  }
  if (pathname === "/api/player/jeopardy/buzz" && request.method === "POST") {
    const session = getSession(request, "participant");
    if (!game.jeopardyIntermission) throw new GameError("Jeopardy is not active.");
    updateGame((candidate) => {
      const state = candidate.jeopardy;
      if (!["clue", "bonus_clue"].includes(state.status) || !getActiveJeopardyQuestion(candidate)) {
        throw new GameError("There is no open Jeopardy clue to buzz in on.");
      }
      if (state.status === "bonus_clue") {
        throw new GameError("The bonus question is answered directly by the original contestant, without buzzing.", 403);
      }
      if (state.buzzedParticipantId) throw new GameError("Someone already buzzed in.", 409);
      if (session.participantId === state.hostParticipantId) {
        throw new GameError("The Jeopardy host does not buzz in.", 403);
      }
      if (state.status === "clue" && state.triedParticipantIds.includes(session.participantId)) {
        throw new GameError("You already tried this clue.", 403);
      }
      state.buzzedParticipantId = session.participantId;
    });
    jsonResponse(response, 200, { ok: true });
    return;
  }
  if (pathname === "/api/player/state" && request.method === "GET") {
    const session = getSession(request, "participant");
    jsonResponse(response, 200, playerState(session));
    return;
  }
  if (pathname === "/api/player/minigames/mind/play" && request.method === "POST") {
    const session = getSession(request, "participant");
    const body = await readJson(request);
    const result = updateGame((candidate) => {
      if (!Number.isSafeInteger(body.number)) throw new GameError("Choose one of your number cards.");
      try {
        return playMindCard(candidate.mindGame, candidate.participants, session.participantId, body.number);
      } catch (error) {
        throw new GameError(error.message);
      }
    });
    jsonResponse(response, 200, { result, mindGame: mindGameSnapshot(session.participantId) });
    return;
  }
  if (pathname === "/api/player/minigames/mind/shuriken" && request.method === "POST") {
    const session = getSession(request, "participant");
    const result = updateGame((candidate) => {
      try {
        return useMindShuriken(candidate.mindGame, candidate.participants);
      } catch (error) {
        throw new GameError(error.message);
      }
    });
    jsonResponse(response, 200, { result, mindGame: mindGameSnapshot(session.participantId) });
    return;
  }
  if (pathname === "/api/player/minigames/werewolf/action" && request.method === "POST") {
    const session = getSession(request, "participant");
    const body = await readJson(request);
    const result = updateGame((candidate) => {
      try {
        return submitNightAction(candidate.werewolf, candidate.participants, session.participantId, body);
      } catch (error) {
        throw new GameError(error.message);
      }
    });
    jsonResponse(response, 200, { result, werewolf: snapshotWerewolf(game.werewolf, game.participants, { participantId: session.participantId }) });
    return;
  }
  if (pathname === "/api/player/minigames/werewolf/vote" && request.method === "POST") {
    const session = getSession(request, "participant");
    const body = await readJson(request);
    const result = updateGame((candidate) => {
      try {
        return submitDayVote(candidate.werewolf, candidate.participants, session.participantId, body.targetId);
      } catch (error) {
        throw new GameError(error.message);
      }
    });
    jsonResponse(response, 200, { result, werewolf: snapshotWerewolf(game.werewolf, game.participants, { participantId: session.participantId }) });
    return;
  }
  if (pathname === "/api/player/minigames/werewolf/hunter" && request.method === "POST") {
    const session = getSession(request, "participant");
    const body = await readJson(request);
    const result = updateGame((candidate) => {
      if (candidate.werewolf.hunterId !== session.participantId) throw new GameError("You are not the Hunter choosing a target.");
      try {
        return hunterShoot(candidate.werewolf, candidate.participants, body.targetId);
      } catch (error) {
        throw new GameError(error.message);
      }
    });
    jsonResponse(response, 200, { result, werewolf: snapshotWerewolf(game.werewolf, game.participants, { participantId: session.participantId }) });
    return;
  }

  if (request.method === "POST" && pathname === "/api/admin/participants") {
    getSession(request, "admin");
    const body = await readJson(request);
    const participant = updateGame((candidate) =>
      addParticipant(candidate, {
        name: body.name,
      }),
    );
    jsonResponse(response, 201, {
      participant: participantSummary(participant),
    });
    return;
  }

  const participantMatch = pathname.match(
    /^\/api\/admin\/participants\/([0-9a-f-]+)$/,
  );
  const hostMatch = pathname.match(
    /^\/api\/admin\/participants\/([0-9a-f-]+)\/jeopardy-host$/,
  );
  if (request.method === "POST" && hostMatch) {
    getSession(request, "admin");
    const body = await readJson(request);
    const participant = updateGame((candidate) =>
      setJeopardyHost(candidate, hostMatch[1], body.isHost),
    );
    jsonResponse(response, 200, {
      participant: {
        id: participant.id,
        name: participant.name,
        isJeopardyHost: participant.isJeopardyHost,
      },
    });
    return;
  }
  if (request.method === "DELETE" && participantMatch) {
    getSession(request, "admin");
    const removedParticipant = updateGame((candidate) =>
      removeParticipant(candidate, participantMatch[1]),
    );
    for (const [token, session] of sessions) {
      if (session.role === "participant" && session.participantId === removedParticipant.id) {
        sessions.delete(token);
      }
    }
    jsonResponse(response, 200, {
      participant: { id: removedParticipant.id, name: removedParticipant.name },
    });
    return;
  }

  if (request.method === "POST" && pathname === "/api/player/profile") {
    const session = getSession(request, "participant");
    const body = await readJson(request);
    const participant = updateGame((candidate) =>
      updateParticipantProfile(candidate, session.participantId, body),
    );
    jsonResponse(response, 200, {
      participant: playerParticipantSummary(participant),
    });
    return;
  }

  if (request.method === "POST" && pathname === "/api/admin/auction/start") {
    getSession(request, "admin");
    const auction = updateGame(startAuction);
    jsonResponse(response, 201, {
      auction: publicAuction(auction, true),
    });
    return;
  }

  if (request.method === "POST" && pathname === "/api/admin/auction/close") {
    getSession(request, "admin");
    const auction = updateGame(closeAuction);
    jsonResponse(response, 200, { auction: closedAuctionSummary(auction) });
    return;
  }

  if (request.method === "POST" && pathname === "/api/player/auction/close") {
    const session = getSession(request, "participant");
    const auction = updateGame((candidate) =>
      closeAuction(candidate, session.participantId),
    );
    jsonResponse(response, 200, { auction: closedAuctionSummary(auction) });
    return;
  }

  if (request.method === "POST" && pathname === "/api/admin/auction/cancel") {
    getSession(request, "admin");
    const auction = updateGame(cancelAuction);
    jsonResponse(response, 200, {
      auction: {
        kind: auction.kind,
        discardedBids: auction.bids.length,
      },
    });
    return;
  }

  if (request.method === "POST" && pathname === "/api/player/bid") {
    const session = getSession(request, "participant");
    const body = await readJson(request);
    const bid = updateGame((candidate) =>
      placeBid(candidate, session.participantId, body.giftId, body.amount),
    );
    jsonResponse(response, 201, { bid });
    return;
  }

  throw new GameError("API route not found.", 404);
}

function serveStatic(request, response, url) {
  const requestedPath = url.pathname === "/" ? "/index.html" : url.pathname;
  const normalizedPath = path.normalize(requestedPath).replace(/^(\.\.[\\/])+/, "");
  const filePath = path.join(PUBLIC_DIRECTORY, normalizedPath);
  if (!filePath.startsWith(PUBLIC_DIRECTORY + path.sep)) {
    throw new GameError("File not found.", 404);
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new GameError("File not found.", 404);
  }

  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
  };
  response.writeHead(200, {
    "Content-Type": contentTypes[path.extname(filePath)] || "application/octet-stream",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
  });
  fs.createReadStream(filePath).pipe(response);
}

function handleRequest(request, response) {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  Promise.resolve()
    .then(() => {
      if (url.pathname.startsWith("/api/")) {
        return handleApi(request, response, url);
      }
      if (request.method !== "GET") {
        throw new GameError("Method not allowed.", 405);
      }
      serveStatic(request, response, url);
      return undefined;
    })
    .catch((error) => {
    if (response.headersSent) {
      response.destroy(error);
      return;
    }
    if (error instanceof GameError) {
      jsonResponse(response, error.statusCode, { error: error.message });
      return;
    }
    console.error(error);
    jsonResponse(response, 500, { error: "The server could not complete that request." });
  });
}

writeStartupLog(`Starting app (packaged=${Boolean(process.pkg)}, port=${PORT}, data=${DATA_DIRECTORY}).`);
game = loadGame();
scheduleAuctioneerAutoAward();
scheduleWerewolfDiscussionTimer();
const server = http.createServer(handleRequest);
server.on("error", (error) => {
  writeStartupLog(`HTTP server error: ${error?.stack || error}`);
  process.exit(1);
});
server.listen(PORT, "0.0.0.0", () => {
  writeStartupLog(`Listening on port ${PORT}.`);
  console.log(`Secret Santa Auction is running on http://localhost:${PORT}`);
  console.log("Friends on the same Wi-Fi can use this computer's local network address.");
  if (process.pkg && process.platform === "win32") {
    const browser = spawn(
      "rundll32.exe",
      ["url.dll,FileProtocolHandler", `http://localhost:${PORT}`],
      { detached: true, stdio: "ignore", windowsHide: true },
    );
    browser.on("error", (error) => writeStartupLog(`Could not open the browser: ${error.message}`));
    browser.unref();
  }
});
