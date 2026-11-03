const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const {
  randomBytes,
  scryptSync,
  timingSafeEqual,
} = require("node:crypto");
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
  startAuction,
  startRoundTwo,
  updateParticipantProfile,
} = require("./game");

const PORT = Number.parseInt(process.env.PORT || "3000", 10);
const DATA_DIRECTORY = process.env.DATA_DIR || path.join(__dirname, "data");
const GAME_FILE = path.join(DATA_DIRECTORY, "game.json");
const ADMIN_CODE_FILE = path.join(DATA_DIRECTORY, "admin-code.txt");
const PUBLIC_DIRECTORY = path.join(__dirname, "public");
const sessions = new Map();
let game;
let auctioneerAutoAwardTimer = null;

function makeCredential(code) {
  const salt = randomBytes(16);
  return {
    salt: salt.toString("hex"),
    hash: scryptSync(normalizeAccessCode(code), salt, 32).toString("hex"),
  };
}

function normalizeAccessCode(code) {
  return typeof code === "string" ? code.trim().toUpperCase() : "";
}

function matchesCredential(code, credential) {
  const normalizedCode = normalizeAccessCode(code);
  if (!normalizedCode || !credential) return false;
  const salt = Buffer.from(credential.salt, "hex");
  const expected = Buffer.from(credential.hash, "hex");
  if (salt.length !== 16 || expected.length !== 32) return false;
  const actual = scryptSync(normalizedCode, salt, 32);
  return timingSafeEqual(actual, expected);
}

function newAccessCode() {
  return randomBytes(5).toString("hex").toUpperCase();
}

function saveGame(candidate) {
  fs.mkdirSync(DATA_DIRECTORY, { recursive: true });
  const temporaryFile = `${GAME_FILE}.tmp`;
  fs.writeFileSync(temporaryFile, JSON.stringify(candidate, null, 2), {
    mode: 0o600,
  });
  fs.renameSync(temporaryFile, GAME_FILE);
}

function saveAdminCode(code) {
  fs.mkdirSync(DATA_DIRECTORY, { recursive: true });
  const temporaryFile = `${ADMIN_CODE_FILE}.tmp`;
  fs.writeFileSync(temporaryFile, `${code}\n`, { mode: 0o600 });
  fs.renameSync(temporaryFile, ADMIN_CODE_FILE);
}

function loadGame() {
  if (fs.existsSync(GAME_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(GAME_FILE, "utf8"));
    if (
      parsed.version !== 1 ||
      !parsed.adminCredential ||
      !Array.isArray(parsed.participants) ||
      !Array.isArray(parsed.auctions)
    ) {
      throw new Error(`Game data in ${GAME_FILE} has an unsupported format.`);
    }

    if (parsed.phase !== undefined && parsed.phase !== 1 && parsed.phase !== 2) {
      throw new Error(`Game data in ${GAME_FILE} has an unsupported phase.`);
    }

    let adminCode;
    if (fs.existsSync(ADMIN_CODE_FILE)) {
      adminCode = fs.readFileSync(ADMIN_CODE_FILE, "utf8").trim();
      if (!adminCode || !matchesCredential(adminCode, parsed.adminCredential)) {
        throw new Error(
          `The admin code in ${ADMIN_CODE_FILE} does not match the saved game. Restore the matching code file or remove it to generate a replacement on startup.`,
        );
      }
    } else {
      adminCode = normalizeAccessCode(process.env.ADMIN_CODE) || newAccessCode();
      parsed.adminCredential = makeCredential(adminCode);
      saveGame(parsed);
      saveAdminCode(adminCode);
      console.log("The saved game had no recoverable admin code; a replacement was generated.");
    }

    if (parsed.phase === undefined) {
      parsed.phase = 1;
      if (
        parsed.auctions.length > 0 &&
        parsed.auctions.every((auction) => auction.status === "closed") &&
        parsed.participants.length > 1 &&
        parsed.participants.every((participant) => participant.wonGiftId !== null)
      ) {
        startRoundTwo(parsed);
      }
      saveGame(parsed);
    }

    console.log(`Admin access code: ${adminCode}`);
    console.log(`The code is also saved locally in ${ADMIN_CODE_FILE}.`);
    return parsed;
  }

  const adminCode = normalizeAccessCode(process.env.ADMIN_CODE) || newAccessCode();
  const initialGame = createGame(makeCredential(adminCode));
  saveGame(initialGame);
  saveAdminCode(adminCode);
  console.log(`Admin access code: ${adminCode}`);
  console.log(`The code is also saved locally in ${ADMIN_CODE_FILE}.`);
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

function getSession(request, requiredRole) {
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
  }));
  const incompleteProfileCount = game.participants.filter(
    (participant) => !isProfileComplete(game, participant),
  ).length;
  return {
    participants,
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
        .filter((entry) => entry.id !== participant.id)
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

function createSession(role, participantId = null) {
  const token = randomBytes(32).toString("hex");
  sessions.set(token, { role, participantId });
  return token;
}

async function handleApi(request, response, url) {
  const { pathname } = url;
  if (request.method === "POST" && pathname === "/api/login/admin") {
    const body = await readJson(request);
    if (!matchesCredential(body.code, game.adminCredential)) {
      throw new GameError("The admin access code is not correct.", 401);
    }
    jsonResponse(response, 200, {
      token: createSession("admin"),
      role: "admin",
    });
    return;
  }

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
  if (pathname === "/api/admin/game/reset" && request.method === "POST") {
    getSession(request, "admin");
    const result = updateGame(resetGame);
    jsonResponse(response, 200, { reset: result });
    return;
  }
  if (pathname === "/api/player/state" && request.method === "GET") {
    const session = getSession(request, "participant");
    jsonResponse(response, 200, playerState(session));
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

game = loadGame();
scheduleAuctioneerAutoAward();
const server = http.createServer(handleRequest);
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Secret Santa Auction is running on http://localhost:${PORT}`);
  console.log("Friends on the same Wi-Fi can use this computer's local network address.");
});
