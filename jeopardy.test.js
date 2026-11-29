const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { randomBytes, randomUUID, scryptSync } = require("node:crypto");
const test = require("node:test");
const { addParticipant, createGame, updateParticipantProfile } = require("./game");
const { createJeopardyState } = require("./jeopardy");

const projectDirectory = __dirname;
const adminCode = "JEOPARDY-TEST-CODE";
let serverProcess;
let testDirectory;
let baseUrl;
let adminToken;
let playerTokens;
let participantIds;

async function availablePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function api(route, { token, method = "GET", body } = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, payload: await response.json() };
}

async function post(route, token, body = {}) {
  const response = await api(route, { token, method: "POST", body });
  assert.ok(response.status >= 200 && response.status < 300, response.payload.error);
  return response.payload;
}

test("Jeopardy bonus flow, judging, answer privacy, buzz lock, and reset work end to end", async (t) => {
  testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "secret-santa-jeopardy-"));
  const salt = randomBytes(16);
  const game = createGame({
    salt: salt.toString("hex"),
    hash: scryptSync(adminCode, salt, 32).toString("hex"),
  });
  const participants = ["Player One", "Player Two", "Player Three"].map((name) =>
    addParticipant(game, { name }));
  participantIds = participants.map((participant) => participant.id);
  participants.forEach((participant, index) => {
    const drawnParticipant = participants[(index + 1) % participants.length];
    updateParticipantProfile(game, participant.id, {
      giftHint: `${participant.name}'s gift`,
      drawnParticipantId: drawnParticipant.id,
    });
    participant.wonGiftId = participants[(index + 1) % participants.length].id;
  });
  participants[2].isJeopardyHost = true;
  participants[1].balance = 50;
  game.auctions.push({ phase: 1, kind: "single", status: "closed", giftIds: [], bids: [], results: [], penalties: [] });
  game.jeopardyIntermission = true;
  game.jeopardy = createJeopardyState(participantIds, participants[2].id);
  fs.writeFileSync(path.join(testDirectory, "game.json"), JSON.stringify(game));
  fs.writeFileSync(path.join(testDirectory, "admin-code.txt"), `${adminCode}\n`);

  const port = await availablePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverProcess = spawn(process.execPath, [path.join(projectDirectory, "server.js")], {
    cwd: projectDirectory,
    env: { ...process.env, PORT: String(port), DATA_DIR: testDirectory },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let startupOutput = "";
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Test server did not start. ${startupOutput}`)), 8000);
    serverProcess.stdout.on("data", (chunk) => {
      startupOutput += chunk.toString();
      if (startupOutput.includes(`running on http://localhost:${port}`)) {
        clearTimeout(timeout);
        resolve();
      }
    });
    serverProcess.stderr.on("data", (chunk) => { startupOutput += chunk.toString(); });
    serverProcess.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    serverProcess.once("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`Test server exited with code ${code}. ${startupOutput}`));
    });
  });
  t.after(async () => {
    if (serverProcess && !serverProcess.killed) {
      serverProcess.kill();
      await new Promise((resolve) => serverProcess.once("exit", resolve));
    }
    if (testDirectory && path.dirname(testDirectory) === os.tmpdir() && path.basename(testDirectory).startsWith("secret-santa-jeopardy-")) {
      fs.rmSync(testDirectory, { recursive: true, force: true });
    }
  });

  const adminLogin = await post("/api/login/admin", null, { code: adminCode });
  adminToken = adminLogin.token;
  playerTokens = await Promise.all(participants.map(async (participant) =>
    (await post("/api/login/participant", null, { name: participant.name })).token));

  const adminState = () => api("/api/admin/state", { token: adminToken });
  const playerState = (index) => api("/api/player/state", { token: playerTokens[index] });
  const select = (questionId) => post("/api/admin/jeopardy/select", adminToken, { questionId });
  const revealBonus = () => post("/api/admin/jeopardy/bonus", adminToken);
  const buzz = (index) => api("/api/player/jeopardy/buzz", { token: playerTokens[index], method: "POST", body: {} });
  const judge = (correct) => post("/api/admin/jeopardy/judge", adminToken, { correct });

  // The Mind shares played cards, but keeps each participant's current hand private.
  await post("/api/admin/minigames/mind/start-round", adminToken);
  let mindAdminState = (await adminState()).payload.mindGame;
  assert.equal(mindAdminState.round, 1);
  assert.equal(mindAdminState.status, "active");
  assert.equal(mindAdminState.hand, null);
  const firstRoundHands = await Promise.all(participants.map(async (_, index) =>
    (await playerState(index)).payload.mindGame.hand));
  assert.ok(firstRoundHands.every((hand) => hand.length === 1));
  const firstRoundCards = firstRoundHands.flat();
  assert.equal(new Set(firstRoundCards).size, firstRoundCards.length);
  const firstRoundPlays = firstRoundHands.flatMap((hand, index) => hand.map((number) => ({ number, index })))
    .sort((left, right) => left.number - right.number);
  for (const card of firstRoundPlays) {
    await post("/api/player/minigames/mind/play", playerTokens[card.index], { number: card.number });
  }
  mindAdminState = (await adminState()).payload.mindGame;
  assert.equal(mindAdminState.status, "active");
  assert.equal(mindAdminState.round, 2);
  assert.deepEqual(mindAdminState.playedCards.map((play) => play.number), [...firstRoundCards].sort((a, b) => a - b));

  const secondRoundHands = await Promise.all(participants.map(async (_, index) =>
    (await playerState(index)).payload.mindGame.hand));
  assert.ok(secondRoundHands.every((hand) => hand.length === 2));
  assert.equal(new Set([...firstRoundCards, ...secondRoundHands.flat()]).size, firstRoundCards.length + secondRoundHands.flat().length);
  const secondRoundCards = secondRoundHands.flatMap((hand, index) => hand.map((number) => ({ number, index })));
  const lowestWaitingCard = secondRoundCards.reduce((lowest, card) => card.number < lowest.number ? card : lowest);
  const outOfOrderCard = secondRoundCards.find((card) => card.number > lowestWaitingCard.number);
  await post("/api/player/minigames/mind/play", playerTokens[outOfOrderCard.index], { number: outOfOrderCard.number });
  assert.equal((await adminState()).payload.mindGame.status, "active");
  assert.equal((await adminState()).payload.mindGame.lives, 2);
  assert.equal((await playerState(lowestWaitingCard.index)).payload.mindGame.status, "active");
  assert.equal((await api("/api/player/minigames/mind/play", {
    token: playerTokens[lowestWaitingCard.index],
    method: "POST",
    body: { number: lowestWaitingCard.number },
  })).status, 400);
  await post("/api/player/minigames/mind/shuriken", playerTokens[0]);
  mindAdminState = (await adminState()).payload.mindGame;
  assert.equal(mindAdminState.shurikens, 0);
  assert.ok(mindAdminState.playedCards.some((play) => play.kind === "shuriken"));
  await post("/api/admin/minigames/mind/reset", adminToken);
  assert.equal((await adminState()).payload.mindGame.status, "waiting");

  // Werewolf setup uses player-count plus three center cards and keeps dealt roles private.
  const configureWerewolfRole = (roleId, count) => post("/api/admin/minigames/werewolf/role-count", adminToken, { roleId, count });
  await configureWerewolfRole("village", 3);
  await configureWerewolfRole("werewolf", 1);
  await configureWerewolfRole("seer", 1);
  await configureWerewolfRole("knight", 1);
  let werewolfState = (await adminState()).payload.werewolf;
  assert.equal(werewolfState.selectedRoleCount, 6);
  assert.equal(werewolfState.requiredRoleCount, 6);
  assert.equal(werewolfState.centerCardCount, 3);
  assert.equal(werewolfState.roleList.length, 15);
  await post("/api/admin/minigames/werewolf/start", adminToken);
  werewolfState = (await adminState()).payload.werewolf;
  assert.equal(werewolfState.roleAssignments.length, 3);
  assert.equal(werewolfState.centerCards, null);
  const privateWerewolfState = (await playerState(0)).payload.werewolf;
  assert.ok(privateWerewolfState.you.roleName);
  assert.equal(privateWerewolfState.roleAssignments, undefined);
  assert.equal(privateWerewolfState.centerCards, undefined);
  await post("/api/admin/minigames/werewolf/reset", adminToken);
  assert.equal((await adminState()).payload.werewolf.status, "setup");

  // Main wrong answer: deduct points, keep the answer hidden, and allow another player to buzz.
  await select("songs-40");
  await buzz(0);
  assert.equal((await adminState()).payload.jeopardy.buzzedParticipantName, "Player One");
  assert.equal((await playerState(1)).payload.jeopardy.canBuzz, false);
  assert.equal((await playerState(2)).payload.jeopardy.isHost, true);
  assert.equal((await playerState(2)).payload.jeopardy.canBuzz, false);
  await judge(false);
  let state = (await playerState(0)).payload;
  assert.equal(state.participant.balance, 960);
  assert.equal(state.jeopardy.answerReveal, null);
  assert.equal(state.jeopardy.activeQuestion.answer, undefined);
  assert.equal((await adminState()).payload.jeopardy.activeQuestion.answer, undefined);
  assert.equal((await playerState(1)).payload.jeopardy.canBuzz, true);
  assert.equal((await buzz(0)).status, 403);
  await buzz(1);
  await judge(true);
  state = (await playerState(0)).payload;
  assert.equal(state.jeopardy.activeQuestion, null);
  assert.equal(state.jeopardy.answerReveal.answer, "7 Years");
  assert.equal((await playerState(1)).payload.participant.balance, 90);

  // First buzz locks the clue; a correct main answer immediately opens a no-buzzer bonus.
  await select("songs-20");
  await buzz(0);
  assert.equal((await buzz(1)).status, 409);
  await judge(true);
  let bonusState = (await adminState()).payload.jeopardy;
  assert.equal(bonusState.status, "bonus_ready");
  assert.equal(bonusState.bonusAnswerOpen, false);
  await revealBonus();
  bonusState = (await adminState()).payload.jeopardy;
  assert.equal(bonusState.status, "bonus_clue");
  assert.equal(bonusState.bonusAnswerOpen, true);
  assert.equal(bonusState.activeQuestion.clue, "Who is the singer of ‘Someone You Loved’?");
  assert.equal((await playerState(0)).payload.jeopardy.canBuzz, false);
  assert.equal((await buzz(1)).status, 403);
  assert.equal((await playerState(0)).payload.participant.balance, 960);
  const correctBonusResult = await judge(true);
  assert.equal(correctBonusResult.result.points, 40);
  state = (await playerState(0)).payload;
  assert.equal(state.participant.balance, 1000);
  assert.equal(state.jeopardy.answerReveal.answer, "Lewis Capaldi");
  assert.equal(state.jeopardy.answerReveal.points, 40);

  // Bonus wrong answer is judged directly, penalized, and revealed after judgment.
  await select("movies-60");
  await buzz(1);
  await judge(true);
  assert.equal((await adminState()).payload.jeopardy.status, "bonus_ready");
  await revealBonus();
  assert.equal((await adminState()).payload.jeopardy.status, "bonus_clue");
  await judge(false);
  state = (await playerState(1)).payload;
  assert.equal(state.participant.balance, -30);
  assert.equal(state.jeopardy.answerReveal.answer, "Hawkeye");
  assert.equal(state.jeopardy.answerReveal.correct, false);
  assert.equal(state.jeopardy.answerReveal.penaltyPoints, 120);
  assert.equal((await playerState(2)).payload.jeopardy.scores.find((entry) => entry.id === participantIds[2]).score, 120);

  // If all contestants miss, the host gets the unanswered clue value.
  await select("songs-60");
  await buzz(0);
  await judge(false);
  await buzz(1);
  await judge(false);
  state = (await playerState(2)).payload;
  assert.equal(state.participant.balance, 1180);
  assert.equal(state.jeopardy.answerReveal.hostAwarded, true);
  assert.equal(state.jeopardy.answerReveal.participantName, "Player Three");

  // Reset clears Jeopardy and auction progress while retaining participants.
  const reset = await post("/api/admin/game/reset", adminToken);
  assert.equal(reset.reset.discardedAuctions, 1);
  const afterReset = (await adminState()).payload;
  assert.equal(afterReset.jeopardyIntermission, false);
  assert.equal(afterReset.gamePhase, 1);
  assert.equal(afterReset.mindGame.round, 0);
  assert.equal(afterReset.mindGame.usedNumberCount, 0);
  assert.equal(afterReset.participants.length, 3);
  assert.equal(afterReset.participants.find((participant) => participant.id === participantIds[2]).isJeopardyHost, true);
  const resetPlayerStates = await Promise.all(participants.map((_, index) => playerState(index)));
  assert.ok(resetPlayerStates.every((response) => response.payload.participant.balance === 1000));
});

test("admin Jeopardy renderer includes bonus judgment controls when the bonus is open", () => {
  const source = fs.readFileSync(path.join(projectDirectory, "public", "app.js"), "utf8");
  const start = source.indexOf("function renderJeopardyIntermission(");
  const end = source.indexOf("function wireJeopardyAdminActions(", start);
  assert.ok(start >= 0 && end > start);
  const render = new Function("escapeHtml", `${source.slice(start, end)}; return renderJeopardyIntermission;`)(
    (value) => String(value ?? "").replace(/[&<>\"']/g, ""),
  );
  const html = render(true, {
    categories: [],
    scores: [],
    status: "bonus_clue",
    bonusAnswerOpen: true,
    responderName: "Player One",
    activeQuestion: { id: "songs-20", categoryName: "Songs", value: 20, clue: "Singer?", hasBonus: true },
    remainingQuestionCount: 25,
    triedParticipantIds: [],
    canBuzz: false,
  });
  assert.match(html, /id="jeopardy-bonus-correct"/);
  assert.match(html, /id="jeopardy-bonus-incorrect"/);
  assert.doesNotMatch(html, /BUZZ IN/);
  assert.doesNotMatch(html, /Skip this clue/);

  const readyHtml = render(true, {
    categories: [],
    scores: [],
    status: "bonus_ready",
    bonusAnswerOpen: false,
    responderName: "Player One",
    activeQuestion: { id: "songs-20", categoryName: "Songs", value: 20, clue: "Original clue", hasBonus: true },
    remainingQuestionCount: 25,
    triedParticipantIds: [],
    canBuzz: false,
  });
  assert.match(readyHtml, /id="jeopardy-reveal-bonus"/);
  assert.doesNotMatch(readyHtml, /id="jeopardy-bonus-correct"/);
  assert.doesNotMatch(readyHtml, /Skip this clue/);
});
