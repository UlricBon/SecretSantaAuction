const test = require("node:test");
const assert = require("node:assert/strict");

const {
  advanceNightStep,
  createWerewolfGame,
  resolveDayVote,
  setRoleCount,
  snapshotWerewolf,
  startWerewolf,
  submitDayVote,
  submitNightAction,
} = require("./werewolf");

function participants(count = 3) {
  return Array.from({ length: count }, (_, index) => ({ id: `p${index + 1}`, name: `Player ${index + 1}` }));
}

function assignRoles(game, people, roles, status = "day") {
  game.status = status;
  game.playerRoles = Object.fromEntries(people.map((person, index) => [person.id, roles[index]]));
  game.originalRoles = { ...game.playerRoles };
  game.playerNames = Object.fromEntries(people.map((person) => [person.id, person.name]));
  game.aliveIds = people.map((person) => person.id);
  game.night = 1;
  game.votes = {};
}

test("role setup requires exactly one card per player and three center cards", () => {
  const game = createWerewolfGame();
  const people = participants();
  assert.equal(game.centerCardCount, 3);
  assert.equal(setRoleCount(game, people.length, "werewolf", 1).selectedCards, 1);
  assert.throws(() => startWerewolf(game, people), /Select exactly 6 role cards/);
  assert.throws(() => setRoleCount(game, people.length, "village", 6), /more role cards/);
  setRoleCount(game, people.length, "village", 5);
  startWerewolf(game, people);
  assert.equal(Object.keys(game.playerRoles).length, 3);
  assert.equal(game.centerCards.length, 3);
});

test("participants see only their own role and private night step", () => {
  const game = createWerewolfGame();
  const people = participants();
  game.roleCounts = { ...game.roleCounts, werewolf: 1, seer: 1, village: 4 };
  startWerewolf(game, people);
  assignRoles(game, people, ["seer", "werewolf", "village"], "night");
  game.nightStepIndex = 2;
  const privateView = snapshotWerewolf(game, people, { participantId: people[0].id });
  const adminView = snapshotWerewolf(game, people, { isAdmin: true });
  assert.ok(privateView.you.roleName);
  assert.equal(privateView.roleAssignments, undefined);
  assert.equal(privateView.centerCards, undefined);
  assert.equal(privateView.step.actorIds, undefined);
  assert.equal(adminView.roleAssignments.length, 3);
  assert.equal(adminView.centerCards, null);
});

test("Knight protection prevents the Werewolf's night kill", () => {
  const people = participants();
  const game = createWerewolfGame();
  assignRoles(game, people, ["knight", "werewolf", "village"], "night");
  game.nightStepIndex = 1; // Knight wakes after the Doppelganger step.
  game.protectedIds = [];
  game.pendingVampireActions = [];

  submitNightAction(game, people, "p1", { targetId: "p3" });
  advanceNightStep(game, people);
  assert.equal(game.nightStepIndex, 2);
  submitNightAction(game, people, "p2", { targetId: "p3" });
  advanceNightStep(game, people);

  assert.equal(game.status, "day");
  assert.deepEqual(game.aliveIds, ["p1", "p2", "p3"]);
  assert.match(game.publicLog.at(-1), /no one died/);
});

test("Tanner wins when voted out", () => {
  const people = participants();
  const game = createWerewolfGame();
  assignRoles(game, people, ["village", "werewolf", "tanner"]);
  submitDayVote(game, "p1", "p3");
  submitDayVote(game, "p2", "p3");
  submitDayVote(game, "p3", "p1");
  const result = resolveDayVote(game, people);
  assert.equal(result.winner, "Tanner");
  assert.equal(game.status, "finished");
  assert.equal(game.aliveIds.includes("p3"), false);
});

test("Mayor's vote counts twice and can create a tie", () => {
  const people = participants();
  const game = createWerewolfGame();
  assignRoles(game, people, ["mayor", "village", "werewolf"]);
  submitDayVote(game, "p1", "p3");
  submitDayVote(game, "p2", "p1");
  submitDayVote(game, "p3", "p1");
  resolveDayVote(game, people);
  assert.ok(game.publicLog.some((entry) => /tied/.test(entry)));
  assert.deepEqual(game.aliveIds, ["p1", "p2", "p3"]);
});

test("a bitten player is privately told and can disclose the bite", () => {
  const people = participants();
  const game = createWerewolfGame();
  assignRoles(game, people, ["vampire", "village", "village"], "night");
  game.nightStepIndex = 4;
  game.pendingBites = [];
  game.pendingVampireActions = [];
  game.protectedIds = [];
  game.bittenIds = [];
  game.privateInfo = Object.fromEntries(people.map((person) => [person.id, []]));

  submitNightAction(game, people, "p1", { targetId: "p2", mode: "bite" });
  advanceNightStep(game, people);
  const bittenPlayer = snapshotWerewolf(game, people, { participantId: "p2" }).you;
  assert.equal(bittenPlayer.wasBitten, true);
  assert.ok(bittenPlayer.privateInfo.some((entry) => /You were bitten/.test(entry.message)));
});

test("only the initially dealt Vampire is named as the Vampire winner", () => {
  const people = participants(4);
  const game = createWerewolfGame();
  assignRoles(game, people, ["vampire", "vampire", "village", "village"]);
  game.originalVampireIds = ["p1"];
  game.bittenIds = ["p2"];
  submitDayVote(game, "p1", "p3");
  submitDayVote(game, "p2", "p3");
  submitDayVote(game, "p3", "p4");
  submitDayVote(game, "p4", "p3");
  resolveDayVote(game, people);
  const view = snapshotWerewolf(game, people, { isAdmin: true });
  assert.equal(view.winner, "Vampires");
  assert.deepEqual(view.winnerPlayers.map((player) => player.id), ["p1"]);
});
