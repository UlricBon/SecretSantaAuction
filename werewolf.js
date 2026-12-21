const { randomInt, randomUUID } = require("node:crypto");

const WEREWOLF_ROLES = [
  { id: "werewolf", name: "Werewolf", description: "Wakes at night and chooses a player to kill. A lone werewolf may privately inspect all three center cards." },
  { id: "seer", name: "Seer", description: "Looks at one player's card or one face-down center card each night." },
  { id: "village", name: "Village", description: "Has no night action." },
  { id: "mason", name: "Mason", description: "Wakes with the other Masons and learns who they are." },
  { id: "mayor", name: "Mayor", description: "Casts two votes during the daytime vote." },
  { id: "tanner", name: "Tanner", description: "Wins immediately if voted out." },
  { id: "henchman", name: "Henchman", description: "Helps the Werewolves and learns who they are. If no player is dealt a Werewolf, becomes one." },
  { id: "hunter", name: "Hunter", description: "If voted out, chooses one player to take down too." },
  { id: "troublemaker", name: "Troublemaker", description: "Swaps the roles of two other players at night." },
  { id: "red_robin_hood", name: "Red Robin Hood", description: "The first time this player receives a vote, they turn into a Werewolf instead of being voted out." },
  { id: "doppelganger", name: "Doppelganger", description: "On the first night, chooses a player and copies their role. The copied role can act later that same night." },
  { id: "knight", name: "Knight", description: "Protects one player from night kills each night." },
  { id: "couple", name: "Couple", description: "Two Couple cards link their players; if either dies, both die. A lone Couple card becomes Village." },
  { id: "vampire", name: "Vampire", description: "Chooses a player to kill or bite. A bite turns them into a Vampire after two nights; Werewolves die instead." },
  { id: "robber", name: "Robber", description: "Swaps roles with one other player and learns their new role. A newly changed Werewolf learns their teammates." },
];

const NIGHT_ORDER = [
  "doppelganger",
  "knight",
  "werewolf",
  "henchman",
  "vampire",
  "seer",
  "mason",
  "couple",
  "troublemaker",
  "robber",
];
const ACTION_ROLES = new Set(["doppelganger", "knight", "werewolf", "vampire", "seer", "troublemaker", "robber"]);
const DISCUSSION_DURATION_MS = 120_000;
const NIGHT_NARRATION = {
  werewolfKill: [
    "The night was silent, but not everyone made it until sunrise. One villager was found lifeless this morning.",
    "A terrifying howl echoed through the village last night. By morning, one of your own was gone.",
    "The villagers wake to a horrifying discovery. Blood stains the ground, and one bed remains empty.",
    "Under the cover of darkness, something prowled through the village. Unfortunately, someone didn't survive the night.",
    "The sun rises, revealing the aftermath of a brutal attack. One villager has fallen victim to the darkness.",
  ],
  protected: [
    "A creature crept into someone's home last night, but its attack was stopped before it could strike.",
    "The werewolves found their target, but an unexpected guardian stood in their way. Everyone survived the night.",
    "A struggle was heard in the darkness. By morning, the attacker had vanished, leaving no casualties behind.",
    "The night brought danger to one villager, but someone watched over them. The village wakes without a loss.",
    "Sharp claws nearly claimed a life last night. Fortunately, a brave protector intervened just in time.",
  ],
  noDeath: [
    "The village awakens peacefully. For reasons unknown, no one was harmed last night.",
    "An unusually quiet night passes. Not a single soul is missing this morning.",
    "The darkness has passed, yet everyone remains alive. Was it luck, or something more?",
    "The villagers gather at sunrise, relieved to discover that no blood was shed.",
    "Despite the dangers lurking in the shadows, the village makes it through another night unharmed.",
  ],
  vampireBite: [
    "Something lurked in the darkness last night. One villager was bitten, and an unfamiliar mark now rests upon their skin.",
    "A shadow slipped through the village, leaving behind a single victim. The bite has been made, but its consequences are yet to come.",
    "The night was not without incident. Someone has been marked by the vampires, though they remain alive... for now.",
    "A pair of glowing eyes vanished into the darkness. One villager wakes with two fresh puncture marks.",
    "The villagers discover a strange wound on one of their own. The transformation has begun, but its completion will take time.",
  ],
  vampireKill: [
    "A cold presence swept through the village last night. One villager was found drained of life.",
    "The vampires have claimed another victim. The village awakens to a chilling discovery.",
    "The moonlight reveals a lifeless body. Something far more sinister than a wolf has been hunting tonight.",
    "A scream broke the silence, but help arrived too late. One villager has fallen to the vampires.",
    "The village has suffered another loss. Two small puncture wounds tell the story of what happened.",
  ],
  doppelganger: [
    "An unfamiliar presence watched the villagers throughout the night, silently taking on another's identity.",
    "Someone has become someone else. But the village has yet to discover who.",
    "In the shadows, a mysterious transformation took place. One villager now carries another's destiny.",
    "The night has brought imitation and deception. A familiar face may hide an unfamiliar role.",
    "One villager has secretly assumed another's identity. The consequences of this transformation are yet to unfold.",
  ],
  couple: [
    "One heart has stopped beating, and another soon follows. Their bond was stronger than life itself.",
    "The village witnesses a tragic ending. Two souls, bound together, have fallen as one.",
    "A devastating loss strikes the village. One death has brought another with it.",
    "Love has proven to be both a blessing and a curse. Two villagers are now gone.",
    "The bond has been broken, and neither could survive without the other. Two lives end tonight.",
  ],
  tanner: [
    "The villagers have made their decision. But as the accused takes their final breath, a smile slowly appears. The Tanner has finally gotten what they wanted.",
    "The village celebrates its judgment, unaware that the accused has already won. The Tanner's wish has been fulfilled.",
    "A strange laughter echoes through the village. The Tanner has been eliminated, but somehow, they seem victorious.",
    "The villagers cast their final votes. The Tanner falls, and with them, the village's hopes of a normal victory.",
    "What seemed like a successful execution turns into an unexpected victory. The Tanner has won!",
  ],
};
const WIN_NARRATION = {
  Village: [
    "The darkness has finally lifted. The werewolves have been exposed, and the village is safe once more. The villagers have won!",
    "After nights of fear and days of suspicion, the village has finally found its peace. The innocent have prevailed!",
    "The final threat has been eliminated. The village can finally rest, knowing that the monsters among them are no more.",
    "Truth has triumphed over deception. The villagers stood together and uncovered every hidden enemy. Victory belongs to the village!",
    "The last howl has faded into silence. The village survives, and the werewolves have fallen. The villagers claim victory!",
  ],
  Werewolves: [
    "The village has fallen into darkness. No one remains to stop the creatures lurking among them. The werewolves have won!",
    "One by one, the villagers disappeared. The wolves now rule the village, and no one is left to challenge them.",
    "The final cries fade into the night. The werewolves have successfully taken control of the village!",
    "The villagers trusted the wrong people, and now it is too late. The werewolves emerge victorious!",
    "The moon rises over an abandoned village. The hunt is over, and the predators have claimed their victory.",
  ],
  Vampires: [
    "The village has succumbed to the darkness. The vampires have spread their curse, and their reign begins!",
    "The final transformation is complete. The village is no longer what it once was. The vampires have won!",
    "The blood moon rises, marking the end of the village's resistance. The vampires claim victory!",
    "The villagers fought against the night, but the darkness was already within their ranks. The vampires have prevailed!",
    "The last remaining resistance has fallen. The village belongs to the vampires now!",
  ],
  hunter: [
    "Even in defeat, the hunter found a way to turn the tables. Their final shot changed everything!",
    "The hunter's last move has determined the fate of the village. One final act, one unexpected victor!",
    "The hunter may have fallen, but their legacy lives on. Their final target has sealed the outcome!",
    "A final shot echoes across the village. The hunter's revenge has changed the course of the game!",
    "Death was not the end of the hunter's story. Their final decision has brought the game to its conclusion!",
  ],
  noTeam: ["The final night has ended. No team remains to claim the village.", "The village falls silent. No side can claim victory.", "The last lights fade, and the game ends without a surviving team."],
};
const randomNarration = (lines) => lines[randomInt(lines.length)];
const roleIds = new Set(WEREWOLF_ROLES.map((role) => role.id));
const roleName = (id) => WEREWOLF_ROLES.find((role) => role.id === id)?.name || "Village";

function createWerewolfGame() {
  return {
    status: "setup",
    roleCounts: Object.fromEntries(WEREWOLF_ROLES.map((role) => [role.id, 0])),
    playerRoles: {},
    originalRoles: {},
    centerCards: [],
    centerCardCount: 3,
    aliveIds: [],
    couplePairs: [],
    pendingBites: [],
    bittenIds: [],
    originalVampireIds: [],
    winnerIds: [],
    night: 0,
    discussionEndsAt: null,
    nightEvents: [],
    nightNarration: "",
    nightSoundKeys: [],
    nightFinishedGame: false,
    winNarration: "",
    winSoundKey: "",
    hunterNarration: "",
    hunterSoundKey: "",
    voteSoundKey: "",
    nightStepIndex: -1,
    actions: {},
    pendingWolfTarget: null,
    pendingVampireActions: [],
    protectedIds: [],
    votes: {},
    privateInfo: {},
    publicLog: [],
    deaths: [],
    winner: null,
    outcome: "",
    hunterId: null,
    robinConvertedIds: [],
  };
}

function getRoleSlots(participantCount) {
  return participantCount + 3;
}

function getRoleTotal(roleCounts) {
  return Object.values(roleCounts || {}).reduce((total, count) => total + (Number(count) || 0), 0);
}

function setRoleCount(werewolf, participantCount, roleId, count) {
  if (werewolf.status !== "setup") throw new Error("Role counts can only be changed before the game starts.");
  if (!roleIds.has(roleId)) throw new Error("Choose a role from the list.");
  if (!Number.isSafeInteger(count) || count < 0) throw new Error("Role counts must be zero or a positive whole number.");
  const otherRoles = getRoleTotal(werewolf.roleCounts) - (werewolf.roleCounts[roleId] || 0);
  if (otherRoles + count > getRoleSlots(participantCount)) throw new Error("There are more role cards than players plus the three center cards.");
  werewolf.roleCounts[roleId] = count;
  return { selectedCards: getRoleTotal(werewolf.roleCounts), requiredCards: getRoleSlots(participantCount) };
}

function shuffled(items) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = randomInt(index + 1);
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function addPrivateInfo(werewolf, participantId, message) {
  if (!werewolf.privateInfo[participantId]) werewolf.privateInfo[participantId] = [];
  werewolf.privateInfo[participantId].push({ id: randomUUID(), night: werewolf.night, message });
}

function startWerewolf(werewolf, participants) {
  if (werewolf.status !== "setup") throw new Error("Werewolf has already started. Reset it to deal new roles.");
  if (participants.length < 3) throw new Error("Werewolf needs at least three participants.");
  const requiredCards = getRoleSlots(participants.length);
  if (getRoleTotal(werewolf.roleCounts) !== requiredCards) {
    throw new Error(`Select exactly ${requiredCards} role cards: one per participant plus three center cards.`);
  }

  const deck = shuffled(WEREWOLF_ROLES.flatMap((role) => Array.from({ length: werewolf.roleCounts[role.id] || 0 }, () => role.id)));
  const playerRoles = {};
  participants.forEach((participant, index) => { playerRoles[participant.id] = deck[index]; });
  const centerCards = deck.slice(participants.length);
  const coupleIds = participants.filter((participant) => playerRoles[participant.id] === "couple").map((participant) => participant.id);
  const couplePairs = [];
  if (coupleIds.length === 1 || coupleIds.length % 2 === 1) {
    const singleId = coupleIds.pop();
    playerRoles[singleId] = "village";
  }
  for (let index = 0; index < coupleIds.length; index += 2) couplePairs.push([coupleIds[index], coupleIds[index + 1]]);
  if (!participants.some((participant) => playerRoles[participant.id] === "werewolf")) {
    for (const participant of participants) {
      if (playerRoles[participant.id] === "henchman") playerRoles[participant.id] = "werewolf";
    }
  }

  werewolf.playerRoles = playerRoles;
  werewolf.playerNames = Object.fromEntries(participants.map((participant) => [participant.id, participant.name]));
  werewolf.originalRoles = Object.fromEntries(participants.map((participant) => [participant.id, playerRoles[participant.id]]));
  werewolf.originalVampireIds = participants.filter((participant) => playerRoles[participant.id] === "vampire").map((participant) => participant.id);
  werewolf.centerCards = centerCards;
  werewolf.aliveIds = participants.map((participant) => participant.id);
  werewolf.couplePairs = couplePairs;
  werewolf.status = "night";
  werewolf.night = 1;
  werewolf.nightStepIndex = -1;
  werewolf.actions = {};
  werewolf.privateInfo = Object.fromEntries(participants.map((participant) => [participant.id, []]));
  werewolf.pendingBites = [];
  werewolf.bittenIds = [];
  werewolf.pendingWolfTarget = null;
  werewolf.pendingVampireActions = [];
  werewolf.protectedIds = [];
  werewolf.votes = {};
  werewolf.deaths = [];
  werewolf.winner = null;
  werewolf.winnerIds = [];
  werewolf.outcome = "";
  werewolf.nightEvents = [];
  werewolf.nightNarration = "";
  werewolf.nightFinishedGame = false;
  werewolf.winNarration = "";
  werewolf.hunterNarration = "";
  werewolf.hunterId = null;
  werewolf.robinConvertedIds = [];
  werewolf.publicLog = ["Night 1 begins. Everyone close your eyes; follow the moderator's prompts."];
  advanceToNextNightStep(werewolf, participants, -1);
  return { status: werewolf.status, night: werewolf.night };
}

function currentStepRole(werewolf) {
  return NIGHT_ORDER[werewolf.nightStepIndex] || null;
}

function aliveWithRole(werewolf, role) {
  return werewolf.aliveIds.filter((participantId) => werewolf.playerRoles[participantId] === role);
}

function currentActors(werewolf) {
  const role = currentStepRole(werewolf);
  return role ? aliveWithRole(werewolf, role) : [];
}

function actionKey(werewolf, role, participantId) {
  return `${werewolf.night}:${role}:${participantId}`;
}

function wolvesKnownTo(werewolf, participantId) {
  return aliveWithRole(werewolf, "werewolf").filter((id) => id !== participantId);
}

function getPrivateStepMessage(werewolf, participants, participantId) {
  const role = currentStepRole(werewolf);
  if (role === "mason") {
    const known = aliveWithRole(werewolf, "mason").filter((id) => id !== participantId);
    return known.length ? `You recognize the other Mason${known.length === 1 ? "" : "s"}: ${known.map((id) => participants.find((entry) => entry.id === id)?.name || "Player").join(", ")}.` : "You are the only Mason in play.";
  }
  if (role === "couple") {
    const pair = werewolf.couplePairs.find((ids) => ids.includes(participantId));
    const partnerId = pair?.find((id) => id !== participantId);
    return partnerId ? `You are coupled with ${participants.find((entry) => entry.id === partnerId)?.name || "another player"}. If either of you dies, both die.` : "You have no Couple partner.";
  }
  if (role === "henchman") {
    const wolves = aliveWithRole(werewolf, "werewolf");
    return wolves.length ? `You help the Werewolves. The Werewolf${wolves.length === 1 ? "" : "s"} are: ${wolves.map((id) => participants.find((entry) => entry.id === id)?.name || "Player").join(", ")}.` : "There are no Werewolves among the players; your Henchman card became a Werewolf.";
  }
  if (role === "werewolf") {
    const wolves = wolvesKnownTo(werewolf, participantId);
    const team = wolves.length ? `Your other Werewolf${wolves.length === 1 ? "" : "s"} are ${wolves.map((id) => participants.find((entry) => entry.id === id)?.name || "Player").join(", ")}.` : "You are the lone Werewolf.";
    return wolves.length ? team : `${team} The three center cards are: ${werewolf.centerCards.map(roleName).join(", ")}. You may use them as your alibi.`;
  }
  return "";
}

function validTargets(werewolf, actorId, includeSelf = false) {
  return werewolf.aliveIds.filter((id) => includeSelf || id !== actorId);
}

function actionPrompt(werewolf, participants, participantId) {
  const role = currentStepRole(werewolf);
  const playerName = (id) => participants.find((entry) => entry.id === id)?.name || "Player";
  const targets = validTargets(werewolf, participantId, role === "knight").map((id) => ({ id, name: playerName(id) }));
  const choices = {
    doppelganger: { type: "copy", message: "Choose a player whose role you will copy.", targets },
    knight: { type: "protect", message: "Choose one player to protect tonight.", targets },
    werewolf: { type: "kill", message: "Choose a player for the Werewolves to kill.", targets: targets.filter((entry) => !["werewolf", "henchman"].includes(werewolf.playerRoles[entry.id])) },
    vampire: { type: "vampire", message: "Choose a player and decide whether to bite or kill them.", targets, modes: ["bite", "kill"] },
    seer: { type: "seer", message: "Look at one player's card or one of the three center cards.", targets, centerCards: [0, 1, 2] },
    troublemaker: { type: "swap-two", message: "Choose two other players to swap roles.", targets },
    robber: { type: "rob", message: "Choose one other player to swap roles with.", targets },
  };
  return choices[role] || null;
}

function activeStepSummary(werewolf, participants) {
  const role = currentStepRole(werewolf);
  if (!role) return null;
  const actors = currentActors(werewolf);
  const submittedIds = actors.filter((id) => werewolf.actions[actionKey(werewolf, role, id)]);
  return {
    role,
    name: roleName(role),
    night: werewolf.night,
    actorIds: actors,
    actors: actors.map((id) => participants.find((entry) => entry.id === id)?.name || "Player"),
    submittedIds,
    submittedCount: submittedIds.length,
    requiredCount: ACTION_ROLES.has(role) ? actors.length : 0,
    canAdvance: !ACTION_ROLES.has(role) || submittedIds.length === actors.length,
  };
}

function validateNightAction(werewolf, participants, participantId, body) {
  const role = currentStepRole(werewolf);
  const targetIds = validTargets(werewolf, participantId, role === "knight");
  if (role === "doppelganger" || role === "knight" || role === "robber") {
    if (!targetIds.includes(body.targetId) || (role !== "knight" && body.targetId === participantId)) throw new Error("Choose a valid player.");
  } else if (role === "werewolf" || role === "vampire") {
    if (!targetIds.includes(body.targetId) || body.targetId === participantId) throw new Error("Choose another living player.");
    if (role === "werewolf" && ["werewolf", "henchman"].includes(werewolf.playerRoles[body.targetId])) throw new Error("Werewolves cannot target one of their own team.");
    if (role === "vampire" && !["bite", "kill"].includes(body.mode)) throw new Error("Choose bite or kill.");
  } else if (role === "seer") {
    if (body.targetType === "player") {
      if (!targetIds.includes(body.targetId) || body.targetId === participantId) throw new Error("Choose another living player's card.");
    } else if (body.targetType === "center") {
      if (![0, 1, 2].includes(body.centerIndex)) throw new Error("Choose one of the three center cards.");
    } else throw new Error("Choose a player card or center card.");
  } else if (role === "troublemaker") {
    if (!Array.isArray(body.targetIds) || body.targetIds.length !== 2 || body.targetIds[0] === body.targetIds[1] ||
      body.targetIds.includes(participantId) || !body.targetIds.every((id) => targetIds.includes(id))) {
      throw new Error("Choose two different players other than yourself.");
    }
  } else {
    throw new Error("This night role has no action to submit.");
  }
}

function submitNightAction(werewolf, participants, participantId, body) {
  if (werewolf.status !== "night") throw new Error("It is not nighttime.");
  const role = currentStepRole(werewolf);
  if (!role || !currentActors(werewolf).includes(participantId) || !ACTION_ROLES.has(role)) throw new Error("It is not your turn to act.");
  const key = actionKey(werewolf, role, participantId);
  if (werewolf.actions[key]) throw new Error("You have already submitted your action for this night.");
  validateNightAction(werewolf, participants, participantId, body);
  werewolf.actions[key] = { ...body };
  return { submitted: true, role };
}

function resolvePlurality(actions) {
  const counts = new Map();
  for (const action of actions) {
    if (!action) continue;
    const key = action.mode ? `${action.targetId}:${action.mode}` : action.targetId;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const max = Math.max(0, ...counts.values());
  const winners = [...counts.entries()].filter(([, count]) => count === max);
  if (max === 0 || winners.length !== 1) return null;
  return winners[0][0];
}

function swapRoleCards(werewolf, firstId, secondId) {
  [werewolf.playerRoles[firstId], werewolf.playerRoles[secondId]] = [werewolf.playerRoles[secondId], werewolf.playerRoles[firstId]];
  werewolf.couplePairs = werewolf.couplePairs.map((pair) => pair.map((id) =>
    id === firstId ? secondId : id === secondId ? firstId : id,
  ));
}

function resolveNightStep(werewolf, participants) {
  const role = currentStepRole(werewolf);
  const actors = currentActors(werewolf);
  const actions = actors.map((id) => werewolf.actions[actionKey(werewolf, role, id)]);
  if (role === "doppelganger") {
    for (let index = 0; index < actors.length; index += 1) {
      const actorId = actors[index];
      const targetId = actions[index]?.targetId;
      if (!targetId) continue;
      const copied = werewolf.playerRoles[targetId];
      werewolf.playerRoles[actorId] = copied;
      werewolf.nightEvents ||= [];
      werewolf.nightEvents.push("doppelganger");
      addPrivateInfo(werewolf, actorId, `You copied ${participants.find((entry) => entry.id === targetId)?.name || "a player"}. You are now ${roleName(copied)}.`);
    }
  } else if (role === "knight") {
    werewolf.protectedIds = [...new Set([...werewolf.protectedIds, ...actions.map((action) => action.targetId)])];
  } else if (role === "werewolf") {
    werewolf.pendingWolfTarget = resolvePlurality(actions);
  } else if (role === "henchman") {
    for (const actorId of actors) addPrivateInfo(werewolf, actorId, getPrivateStepMessage(werewolf, participants, actorId));
  } else if (role === "vampire") {
    const winningAction = resolvePlurality(actions);
    if (winningAction) {
      const [targetId, mode] = winningAction.split(":");
      werewolf.pendingVampireActions.push({ targetId, mode });
    }
  } else if (role === "seer") {
    for (let index = 0; index < actors.length; index += 1) {
      const actorId = actors[index];
      const action = actions[index];
      if (!action) continue;
      const seenRole = action.targetType === "center" ? werewolf.centerCards[action.centerIndex] : werewolf.playerRoles[action.targetId];
      const seenName = action.targetType === "center" ? `center card ${action.centerIndex + 1}` : `${participants.find((entry) => entry.id === action.targetId)?.name || "player"}'s card`;
      addPrivateInfo(werewolf, actorId, `You looked at ${seenName}: ${roleName(seenRole)}.`);
    }
  } else if (role === "mason" || role === "couple") {
    for (const actorId of actors) addPrivateInfo(werewolf, actorId, getPrivateStepMessage(werewolf, participants, actorId));
  } else if (role === "troublemaker") {
    for (let index = 0; index < actors.length; index += 1) {
      const [firstId, secondId] = actions[index]?.targetIds || [];
      if (!firstId || !secondId) continue;
      swapRoleCards(werewolf, firstId, secondId);
    }
  } else if (role === "robber") {
    for (let index = 0; index < actors.length; index += 1) {
      const actorId = actors[index];
      const targetId = actions[index]?.targetId;
      if (!targetId) continue;
      swapRoleCards(werewolf, actorId, targetId);
      const newRole = werewolf.playerRoles[actorId];
      const wolfNames = newRole === "werewolf" ? wolvesKnownTo(werewolf, actorId).map((id) => participants.find((entry) => entry.id === id)?.name || "Player") : [];
      addPrivateInfo(werewolf, actorId, `You robbed ${participants.find((entry) => entry.id === targetId)?.name || "a player"} and are now ${roleName(newRole)}.${wolfNames.length ? ` The other Werewolves are ${wolfNames.join(", ")}.` : ""}`);
      if (newRole === "werewolf") {
        for (const wolfId of wolvesKnownTo(werewolf, actorId)) addPrivateInfo(werewolf, wolfId, `${participants.find((entry) => entry.id === actorId)?.name || "A player"} became a Werewolf.`);
      }
    }
  }
}

function livingWolves(werewolf) {
  return werewolf.aliveIds.filter((id) => werewolf.playerRoles[id] === "werewolf" || werewolf.playerRoles[id] === "henchman");
}

function checkWinner(werewolf) {
  const alive = werewolf.aliveIds;
  if (!alive.length) {
    werewolf.status = "finished";
    werewolf.winner = "No team";
    werewolf.outcome = "No players remain.";
    werewolf.winnerIds = [];
    werewolf.winNarration = randomNarration(WIN_NARRATION.noTeam);
    werewolf.winSoundKey = "No team";
    return;
  }
  const actualWolves = alive.filter((id) => werewolf.playerRoles[id] === "werewolf").length;
  const wolves = livingWolves(werewolf).length;
  const vampires = alive.filter((id) => werewolf.playerRoles[id] === "vampire").length;
  if (actualWolves === 0 && vampires === 0) {
    werewolf.status = "finished";
    werewolf.winner = "Village";
    werewolf.outcome = "All Werewolves are gone. The Village wins.";
    werewolf.winnerIds = [];
    werewolf.winNarration = randomNarration(WIN_NARRATION.Village);
    werewolf.winSoundKey = "Village Won";
  } else if (wolves > 0 && wolves >= alive.length - wolves) {
    werewolf.status = "finished";
    werewolf.winner = "Werewolves";
    werewolf.outcome = "The Werewolves equal or outnumber the other living players.";
    werewolf.winnerIds = [];
    werewolf.winNarration = randomNarration(WIN_NARRATION.Werewolves);
    werewolf.winSoundKey = "Werewolf Won";
  } else if (vampires > 0 && vampires >= alive.length - vampires) {
    werewolf.status = "finished";
    werewolf.winner = "Vampires";
    werewolf.outcome = "The Vampires equal or outnumber the other living players.";
    // Bitten players join the Vampire team but only the original Vampire earns the win.
    werewolf.winnerIds = [...werewolf.originalVampireIds];
    werewolf.winNarration = randomNarration(WIN_NARRATION.Vampires);
    werewolf.winSoundKey = "Vampire Won";
  }
}

function killPlayers(werewolf, targetIds, cause) {
  const primary = new Set(targetIds.filter((id) => werewolf.aliveIds.includes(id)));
  const killed = new Set(primary);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [firstId, secondId] of werewolf.couplePairs) {
      if ((killed.has(firstId) || killed.has(secondId)) && !killed.has(firstId)) { killed.add(firstId); changed = true; }
      if ((killed.has(firstId) || killed.has(secondId)) && !killed.has(secondId)) { killed.add(secondId); changed = true; }
    }
  }
  const names = [];
  for (const participantId of killed) {
    werewolf.aliveIds = werewolf.aliveIds.filter((id) => id !== participantId);
    const participantName = werewolf.playerNames[participantId] || "Player";
    const role = werewolf.playerRoles[participantId];
    werewolf.deaths.push({ participantId, participantName, role, cause, night: werewolf.night });
    names.push(`${participantName} (${roleName(role)})`);
  }
  return { killedIds: [...killed], primaryIds: [...primary], coupledIds: [...killed].filter((id) => !primary.has(id)), names };
}

function resolveNight(werewolf, participants) {
  const targetIds = [];
  const wolfTarget = werewolf.pendingWolfTarget;
  const vampireKillTargets = [];
  const vampireBiteTargets = [];
  let wasProtected = false;
  if (werewolf.pendingWolfTarget) targetIds.push(werewolf.pendingWolfTarget);
  for (const action of werewolf.pendingVampireActions) {
    if (!werewolf.aliveIds.includes(action.targetId)) continue;
    if (werewolf.protectedIds.includes(action.targetId)) {
      wasProtected = true;
      continue;
    }
    if (werewolf.playerRoles[action.targetId] === "werewolf") {
      targetIds.push(action.targetId);
      vampireKillTargets.push(action.targetId);
      continue;
    }
    if (action.mode === "kill") {
      targetIds.push(action.targetId);
      vampireKillTargets.push(action.targetId);
    }
    else if (!werewolf.pendingBites.some((bite) => bite.targetId === action.targetId)) {
      werewolf.pendingBites.push({ targetId: action.targetId, transformAtNight: werewolf.night + 2 });
      if (!werewolf.bittenIds.includes(action.targetId)) werewolf.bittenIds.push(action.targetId);
      vampireBiteTargets.push(action.targetId);
      addPrivateInfo(werewolf, action.targetId, "You were bitten by a Vampire. You can tell the other players. If you survive two nights, you will become a Vampire, but only the original Vampire wins for the Vampire team.");
    }
  }
  const unprotectedKills = targetIds.filter((id) => !werewolf.protectedIds.includes(id));
  const deaths = killPlayers(werewolf, unprotectedKills, "night");
  const hasWerewolfKill = Boolean(wolfTarget && deaths.primaryIds.includes(wolfTarget));
  const hasVampireKill = vampireKillTargets.some((id) => deaths.primaryIds.includes(id));
  wasProtected ||= targetIds.some((id) => werewolf.protectedIds.includes(id));
  const narration = [];
  const soundKeys = [];
  if (hasVampireKill) { narration.push(randomNarration(NIGHT_NARRATION.vampireKill)); soundKeys.push("Vampire Kill"); }
  else if (hasWerewolfKill) { narration.push(randomNarration(NIGHT_NARRATION.werewolfKill)); soundKeys.push("Werewolf Kill"); }
  else if (!deaths.primaryIds.length && wasProtected) { narration.push(randomNarration(NIGHT_NARRATION.protected)); soundKeys.push("Knight Defend"); }
  else if (!deaths.primaryIds.length && !vampireBiteTargets.length) { narration.push(randomNarration(NIGHT_NARRATION.noDeath)); soundKeys.push("No Kill"); }
  const primaryNames = deaths.primaryIds.map((id) => werewolf.playerNames[id] || "A villager");
  const coupledNames = deaths.coupledIds.map((id) => werewolf.playerNames[id] || "A villager");
  if (primaryNames.length) narration.push(`The victim${primaryNames.length > 1 ? "s were" : " was"} ${primaryNames.join(" and ")}.`);
  if (coupledNames.length) {
    narration.push(randomNarration(NIGHT_NARRATION.couple));
    soundKeys.push("Couple's Death");
    narration.push(`Their partner${coupledNames.length > 1 ? "s were" : " was"} ${coupledNames.join(" and ")}.`);
  }
  if (vampireBiteTargets.length) {
    narration.push(randomNarration(NIGHT_NARRATION.vampireBite));
    soundKeys.push("Vampire Bite");
    narration.push(`The bitten villager${vampireBiteTargets.length > 1 ? "s are" : " is"} ${vampireBiteTargets.map((id) => werewolf.playerNames[id] || "a villager").join(" and ")}.`);
  }
  if (werewolf.nightEvents?.includes("doppelganger")) {
    narration.push(randomNarration(NIGHT_NARRATION.doppelganger));
    soundKeys.push("Doppleganger");
  }
  werewolf.nightNarration = narration.join(" ");
  werewolf.nightSoundKeys = soundKeys;
  werewolf.voteSoundKey = "";
  werewolf.publicLog.push(deaths.names.length ? `Night ${werewolf.night}: ${deaths.names.join(", ")} died.` : `Night ${werewolf.night}: no one died.`);
  werewolf.actions = {};
  werewolf.pendingWolfTarget = null;
  werewolf.pendingVampireActions = [];
  werewolf.protectedIds = [];
  checkWinner(werewolf);
  werewolf.nightFinishedGame = werewolf.status === "finished";
  if (werewolf.status !== "finished") {
    werewolf.status = "day";
    werewolf.discussionEndsAt = null;
  }
  werewolf.nightEvents = [];
}

function advanceToNextNightStep(werewolf, participants, startIndex) {
  for (let index = startIndex + 1; index < NIGHT_ORDER.length; index += 1) {
    const role = NIGHT_ORDER[index];
    if (role === "doppelganger" && werewolf.night !== 1) continue;
    const hasPlayer = aliveWithRole(werewolf, role).length > 0;
    const isInCenter = werewolf.centerCards.includes(role);
    if (!hasPlayer && !isInCenter) continue;
    werewolf.nightStepIndex = index;
    return;
  }
  werewolf.nightStepIndex = NIGHT_ORDER.length;
  resolveNight(werewolf, participants);
}

function advanceNightStep(werewolf, participants, { allowIncomplete = false } = {}) {
  if (werewolf.status !== "night") throw new Error("Night is not active.");
  const role = currentStepRole(werewolf);
  if (!role) throw new Error("There is no active night role.");
  const step = activeStepSummary(werewolf, participants);
  if (!allowIncomplete && !step.canAdvance) throw new Error("Wait for every active player to submit their night action.");
  resolveNightStep(werewolf, participants);
  advanceToNextNightStep(werewolf, participants, werewolf.nightStepIndex);
  return { status: werewolf.status, currentStep: currentStepRole(werewolf) };
}

function voteForPlayer(werewolf, participantId, targetId) {
  if (werewolf.status !== "day") throw new Error("Voting is not open.");
  if (!werewolf.aliveIds.includes(participantId)) throw new Error("You are not alive to vote.");
  if (targetId !== "__none__" && (!werewolf.aliveIds.includes(targetId) || participantId === targetId)) throw new Error("Choose another living player or vote for no one.");
  werewolf.votes[participantId] = targetId;
  return { voted: true };
}

function resolveDayVote(werewolf, participants) {
  if (werewolf.status !== "day") throw new Error("Voting is not open.");
  const missingVotes = werewolf.aliveIds.some((id) => !werewolf.votes[id]);
  const discussionDeadline = Date.parse(werewolf.discussionEndsAt || "");
  if (missingVotes && (!Number.isFinite(discussionDeadline) || Date.now() < discussionDeadline)) {
    throw new Error("Wait for every living player to vote or for the discussion timer to end.");
  }
  if (missingVotes) {
    werewolf.publicLog.push("The two minute discussion ended before everyone voted. The vote was skipped; nobody was eliminated.");
    werewolf.votes = {};
    werewolf.voteSoundKey = "No Votes";
    werewolf.discussionEndsAt = null;
    beginNextNight(werewolf, participants);
    return { eliminatedIds: [], skipped: true };
  }
  werewolf.discussionEndsAt = null;
  const counts = new Map();
  for (const [voterId, targetId] of Object.entries(werewolf.votes)) {
    if (targetId === "__none__") continue;
    const weight = werewolf.playerRoles[voterId] === "mayor" ? 2 : 1;
    counts.set(targetId, (counts.get(targetId) || 0) + weight);
  }
  for (const [participantId, count] of counts) {
    if (count > 0 && werewolf.playerRoles[participantId] === "red_robin_hood" && !werewolf.robinConvertedIds.includes(participantId)) {
      werewolf.playerRoles[participantId] = "werewolf";
      werewolf.robinConvertedIds.push(participantId);
      counts.delete(participantId);
      werewolf.publicLog.push(`${werewolf.playerNames[participantId]} received a vote and became a Werewolf.`);
    }
  }
  const maxVotes = Math.max(0, ...counts.values());
  const topTargets = [...counts.entries()].filter(([, count]) => count === maxVotes).map(([id]) => id);
  if (!maxVotes || topTargets.length !== 1) {
    werewolf.publicLog.push(maxVotes ? "Day vote tied. Nobody was voted out." : "The players voted for no one. Nobody was voted out.");
    werewolf.votes = {};
    werewolf.voteSoundKey = maxVotes ? "No Vote" : "No Votes";
    checkWinner(werewolf);
    if (werewolf.status !== "finished") beginNextNight(werewolf, participants);
    return { eliminatedIds: [], winner: werewolf.winner };
  }
  const votedOutId = topTargets[0];
  const votedRole = werewolf.playerRoles[votedOutId];
  if (votedRole === "tanner") {
    werewolf.status = "finished";
    werewolf.winner = "Tanner";
    werewolf.winnerIds = [votedOutId];
    werewolf.outcome = `${werewolf.playerNames[votedOutId]} was voted out. The Tanner wins!`;
    werewolf.nightNarration = randomNarration(NIGHT_NARRATION.tanner);
    werewolf.winNarration = werewolf.nightNarration;
    werewolf.winSoundKey = "Tanner";
    werewolf.deaths.push({ participantId: votedOutId, participantName: werewolf.playerNames[votedOutId], role: votedRole, cause: "vote", night: werewolf.night });
    werewolf.aliveIds = werewolf.aliveIds.filter((id) => id !== votedOutId);
    return { eliminatedIds: [votedOutId], winner: werewolf.winner };
  }
  const deaths = killPlayers(werewolf, [votedOutId], "vote");
  werewolf.publicLog.push(`${deaths.names.join(", ")} were voted out.`);
  werewolf.votes = {};
  if (votedRole === "hunter") {
    if (werewolf.aliveIds.length === 0) {
      werewolf.status = "finished";
      werewolf.winner = "Village";
      werewolf.outcome = "The Hunter was voted out and no living player remains to target.";
      werewolf.winNarration = randomNarration(WIN_NARRATION.Village);
      werewolf.winSoundKey = "Village Won";
      return { eliminatedIds: deaths.killedIds, winner: werewolf.winner };
    }
    werewolf.status = "hunter";
    werewolf.hunterId = votedOutId;
    return { eliminatedIds: deaths.killedIds, hunterWaiting: true };
  }
  checkWinner(werewolf);
  if (werewolf.status !== "finished") beginNextNight(werewolf, participants);
  return { eliminatedIds: deaths.killedIds, winner: werewolf.winner };
}

function hunterShoot(werewolf, participants, targetId) {
  if (werewolf.status !== "hunter" || !werewolf.hunterId) throw new Error("The Hunter is not waiting to choose a target.");
  if (!werewolf.aliveIds.includes(targetId) || targetId === werewolf.hunterId) throw new Error("Choose another living player.");
  const deaths = killPlayers(werewolf, [targetId], "hunter");
  werewolf.publicLog.push(`The Hunter took down ${deaths.names.join(", ")}.`);
  werewolf.hunterId = null;
  checkWinner(werewolf);
  if (werewolf.status === "finished") {
    werewolf.hunterNarration = randomNarration(WIN_NARRATION.hunter);
    werewolf.hunterSoundKey = "Hunter";
  }
  if (werewolf.status !== "finished") beginNextNight(werewolf, participants);
  return { eliminatedIds: deaths.killedIds, winner: werewolf.winner };
}

function beginNextNight(werewolf, participants) {
  werewolf.night += 1;
  werewolf.status = "night";
  werewolf.discussionEndsAt = null;
  werewolf.nightEvents = [];
  werewolf.nightFinishedGame = false;
  werewolf.winNarration = "";
  werewolf.winSoundKey = "";
  werewolf.hunterNarration = "";
  werewolf.hunterSoundKey = "";
  werewolf.nightStepIndex = -1;
  werewolf.actions = {};
  for (const bite of werewolf.pendingBites.filter((entry) => entry.transformAtNight <= werewolf.night)) {
    if (werewolf.aliveIds.includes(bite.targetId) && werewolf.playerRoles[bite.targetId] !== "werewolf") {
      werewolf.playerRoles[bite.targetId] = "vampire";
      addPrivateInfo(werewolf, bite.targetId, "The bite took hold. You are now a Vampire.");
    }
  }
  werewolf.pendingBites = werewolf.pendingBites.filter((entry) => entry.transformAtNight > werewolf.night);
  werewolf.publicLog.push(`Night ${werewolf.night} begins.`);
  advanceToNextNightStep(werewolf, participants, -1);
}

function submitDayVote(werewolf, participants, participantId, targetId) {
  const result = voteForPlayer(werewolf, participantId, targetId);
  const everyoneVoted = werewolf.aliveIds.every((id) => werewolf.votes[id]);
  const discussionDeadline = Date.parse(werewolf.discussionEndsAt || "");
  const deadlinePassed = Number.isFinite(discussionDeadline) && Date.now() >= discussionDeadline;
  if (everyoneVoted || deadlinePassed) {
    result.resolution = resolveDayVote(werewolf, participants);
  }
  return result;
}

function snapshotWerewolf(werewolf, participants, { isAdmin = false, participantId = null } = {}) {
  const totalCards = getRoleSlots(participants.length);
  const view = {
    status: werewolf.status,
    night: werewolf.night,
    discussionEndsAt: werewolf.status === "day" ? werewolf.discussionEndsAt : null,
    step: activeStepSummary(werewolf, participants),
    publicLog: [...werewolf.publicLog],
    alivePlayers: werewolf.aliveIds.map((id) => ({ id, name: werewolf.playerNames[id] || "Player" })),
    votesSubmitted: Object.keys(werewolf.votes).length,
    votesRequired: werewolf.aliveIds.length,
    roleCounts: isAdmin ? { ...werewolf.roleCounts } : undefined,
    selectedRoleCount: getRoleTotal(werewolf.roleCounts),
    requiredRoleCount: totalCards,
    roleList: WEREWOLF_ROLES,
    centerCardCount: 3,
    rolesRemainingToSelect: Math.max(0, totalCards - getRoleTotal(werewolf.roleCounts)),
    winner: werewolf.winner,
    winnerPlayers: werewolf.winnerIds.map((id) => ({ id, name: werewolf.playerNames[id] || "Player" })),
    outcome: werewolf.outcome,
    nightNarration: werewolf.nightNarration || "",
    nightSoundKeys: werewolf.nightSoundKeys || [],
    nightFinishedGame: Boolean(werewolf.nightFinishedGame),
    winNarration: werewolf.winNarration || "",
    winSoundKey: werewolf.winSoundKey || "",
    hunterNarration: werewolf.hunterNarration || "",
    hunterSoundKey: werewolf.hunterSoundKey || "",
    voteSoundKey: werewolf.voteSoundKey || "",
    deaths: werewolf.deaths.map((death) => ({ ...death })),
    targetOptions: werewolf.aliveIds.map((id) => ({ id, name: werewolf.playerNames[id] || "Player" })),
  };
  if (isAdmin) {
    view.roleAssignments = werewolf.status === "setup" ? [] : participants.map((participant) => ({
      id: participant.id,
      name: participant.name,
      role: werewolf.playerRoles[participant.id],
      roleName: roleName(werewolf.playerRoles[participant.id]),
      alive: werewolf.aliveIds.includes(participant.id),
    }));
    view.centerCards = werewolf.status === "finished" ? werewolf.centerCards.map((role) => ({ role, roleName: roleName(role) })) : null;
    view.currentActionsSubmitted = view.step?.submittedCount || 0;
    view.canAdvance = view.step?.canAdvance || false;
    view.voteNames = Object.fromEntries(Object.entries(werewolf.votes).map(([voterId, targetId]) => [
      voterId,
      targetId === "__none__" ? "No one" : werewolf.playerNames[targetId],
    ]));
  }
  if (participantId) {
    const activeRole = werewolf.playerRoles[participantId];
    const role = werewolf.playerRoles[participantId];
    const isActor = werewolf.status === "night" && currentActors(werewolf).includes(participantId) && ACTION_ROLES.has(currentStepRole(werewolf));
    view.you = {
      id: participantId,
      alive: werewolf.aliveIds.includes(participantId),
      role: werewolf.status === "setup" ? null : role,
      roleName: werewolf.status === "setup" ? null : roleName(role),
      aliveRoleName: werewolf.status === "finished" ? roleName(activeRole) : null,
      wasBitten: werewolf.bittenIds.includes(participantId),
      wasTurnedByBite: werewolf.bittenIds.includes(participantId) && activeRole === "vampire" && !werewolf.originalVampireIds.includes(participantId),
      privateInfo: (werewolf.privateInfo[participantId] || []).map((entry) => ({ ...entry })),
      prompt: isActor ? actionPrompt(werewolf, participants, participantId) : null,
      actionSubmitted: isActor && Boolean(werewolf.actions[actionKey(werewolf, currentStepRole(werewolf), participantId)]),
      canVote: werewolf.status === "day" && werewolf.aliveIds.includes(participantId),
      hasVoted: Boolean(werewolf.votes[participantId]),
      canHunterShoot: werewolf.status === "hunter" && werewolf.hunterId === participantId,
      voteOptions: werewolf.aliveIds.filter((id) => id !== participantId).map((id) => ({ id, name: werewolf.playerNames[id] || "Player" })),
    };
    if (view.step) {
      view.step = {
        name: view.step.name,
        night: view.step.night,
      };
    }
    if (werewolf.status === "finished") {
      view.roleAssignments = participants.map((participant) => ({
        id: participant.id,
        name: participant.name,
        role: werewolf.playerRoles[participant.id],
        roleName: roleName(werewolf.playerRoles[participant.id]),
        alive: werewolf.aliveIds.includes(participant.id),
      }));
      view.centerCards = werewolf.centerCards.map((role) => ({ role, roleName: roleName(role) }));
    }
    const stepRole = currentStepRole(werewolf);
    if (werewolf.status === "night" && currentActors(werewolf).includes(participantId)) {
      view.you.stepRole = stepRole;
      view.you.stepMessage = getPrivateStepMessage(werewolf, participants, participantId);
    }
  }
  return view;
}

module.exports = {
  DISCUSSION_DURATION_MS,
  NIGHT_ORDER,
  WEREWOLF_ROLES,
  advanceNightStep,
  createWerewolfGame,
  getRoleSlots,
  getRoleTotal,
  resolveDayVote,
  setRoleCount,
  snapshotWerewolf,
  startWerewolf,
  submitDayVote,
  submitNightAction,
  hunterShoot,
};
