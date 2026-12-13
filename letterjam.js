const { randomInt, randomUUID } = require("node:crypto");

const BUILT_IN_WORDS = new Set(`
am an as at be by do go he hi if in is it me my no of oh on or ox so to up us we
ace act add age ago air all and ant any arc are arm art ask ate bad bag ban bar bat bay bed bee beg bet big bin bit bog box boy bun bus but buy can cap car cat cow cry cup cut day den did die dig dog dot dry due ear eat egg ego end era eve eye fan far fat few fig fin fit fix fly fog for fox fun gap gas gem get god got gum gun guy gym had ham has hat hay hen her him hip his hit hog hop hot how ice icy ill ink inn ion jam jar jet job joy key kid kit lab lad lag lap law lay led leg let lid lie lip log lot low mad man map mat may men met mix mob mom mop mud mug nap net new nod nor not now nut oak odd off oil old one opt ore our out owe owl own pad pal pan par pat pay pea pen pet pie pig pin pit pod pot pro pub pup put rag ram ran rap rat raw ray red rid rig rim rip rob rod rot row rub rug run sad sat saw say sea see set sew she shy sip sir sit six ski sky sly sob son sow spa spy sum sun tab tag tan tap tar tea ten the tie tin tip toe ton too top tow toy try tub tug two use van vat vet vex via vie vow war was wax way web wed wee wet who why win wit woe won wow yak yam yap yen yes yet you zip zoo
able acid acre aged also area arms army aunt away baby back ball band bank bare bark barn base bath bead beam bear beat been beer bell belt bend best bike bill bind bird bite blew blue boat body bold bolt bond bone book boom born both bowl bulk burn busy cafe cage cake calm came camp card care case cash cast cave cell cent chat chef chew chip city clan clap clay clean club clue coal coat code cold come cook cool cope copy cost crab crew crop crow cube cute daily dairy dance dated dawn deal dear debt deck deep deer desk dial dice diet dirt dish disk does doll done door dose down draw drew drop drum duck dull dust duty each earn ease east easy echo edge else even ever exam exit face fact fade fair fall fame farm fast fate fear feed feel feet fell felt file fill film find fine fire firm fish five flag flat flew flip flow foam fold folk food foot form fort four free frog from fuel full fund gain game gang gate gaze gear gene gift girl give glad glow goal gold golf gone good gram gray grew grid grin grip grow gulf hair half hall hand hang harm hard hare hash haste hate have head heal heap hear heart heat heel held help herb hero hide high hill hint hire hold hole holy home honey hope horn host hour huge human humor hunt hurt idea idle inch index inner input intro issue item ivory jack jade jail jam jazz join joke jolly judge juice jump just keen keep kept kick kind king kiss kite knee knew knife knock know label labor lack lady lake lamp land lane large later laugh layer lead leaf learn least leave left legal lemon level light limit linen line lion list live load loan lock lodge logo lone long look loop lord lose loss lost loud love luck lucky lunar lunch magic major maker male many march mark marry match math maybe mayor mean meat medal media meet menu merry metal meter might mild mile milk mind miner minor mint miss mist model money month mood moon moral motor mount mouse mouth movie much music must name navy near neck need neon nerve never news next nice nine noble noise north nose note novel nurse obey ocean occur offer often open opera orbit order other outer owner pages paint pair pale palm paper party paste patch path peace peach pearl penny phase phone photo piano piece pilot pink pipe pitch plain plane plant plate play plead point poker polar pound power press price pride prime print prior prize proof proud prove pulse queen query quest quick quiet quite radar radio raise range rapid ratio reach react ready realm rebel refer relax rely renew repay reply reset retro rhyme rider right rigid ring rise risk river road roast robot rock role roll roof room root rope rose rough round route royal rule ruler rural safe sail salad sales salt same sand save scale scare scene scent scope score scout scrap screen screw seal search season seat second secret seed seek seem seize sense serve seven shade shadow shake shall shame shape share shark sharp shave shelf shell shift shine shirt shock shoot shore short shout shown shy sick side sight sign signal silk silly silver simple since singer single sister size skate skill skin sleep slice slide slight slow small smart smile smoke snack snake snow soap soccer solar solid solve sorry sort sound soup south space spare spark speak speed spell spend spice spike spin spine split spoil spoke sport spray square staff stage stair stake stand star stare start state stay steam steel steep steer step stick stiff still sting stock stone stood store storm story stove straight strange stream street string strip strong study stuff style sugar suite sunny super sure sweet swift swing table tackle taken tale talent talk tall tape task taste teach team tear teeth tell tends tense terms test text thank their theme there these thick thing think third those three throw thumb tiger tight tile till time title toast today token told tone tongue tool tooth topic total touch tough tower town trace track trade trail train trash treat trend trial tribe trick trust truth tube tune turn twice twist type under union unit unity until upper upset urban usage user usual using value video view visit vital vivid voice waist walk wall want warm wash waste watch water wave ways weak wealth wear weather week weight well west wheel where while white whole wide wife wild win wind wine wing wise wish woman women wonder wood word work world worry worse worst worth would write wrong year yellow young youth zebra zero zoo
`.trim().split(/\s+/));

BUILT_IN_WORDS.add("night");

function getRandomLetterJamWord(length) {
  const candidates = [...BUILT_IN_WORDS].filter((word) => word.length === length);
  return candidates.length ? candidates[randomInt(candidates.length)] : null;
}

function isBuiltInLetterJamWord(word) {
  return BUILT_IN_WORDS.has(String(word).toLowerCase());
}

function createLetterJamGame() {
  return {
    round: 0,
    status: "waiting",
    requiredLength: 0,
    sourceWord: "",
    hands: {},
    hints: {},
    board: [],
    plays: [],
    revision: 0,
    resultWord: "",
    resultIsWord: null,
  };
}

function requiredLetterJamLength(round, participantCount) {
  return participantCount + Math.max(0, round - 1);
}

function normalizeLetterJamWord(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function validateLetterJamSourceWord(value, round, participantCount) {
  const word = normalizeLetterJamWord(value);
  const expectedLength = requiredLetterJamLength(round, participantCount);
  if (!/^[a-z]+$/.test(word)) throw new Error("Enter one English word using letters A to Z only.");
  if (word.length !== expectedLength) {
    throw new Error(`Round ${round} needs a ${expectedLength}-letter word for ${participantCount} participants.`);
  }
  return word;
}

function shuffle(values) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = randomInt(index + 1);
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function insertLetterAtPosition(board, entry, position, requiredLength) {
  const nextBoard = board.map((card) => ({ ...card }));
  if (nextBoard.length === 0) {
    nextBoard.push({ ...entry, slotIndex: position });
    return { board: nextBoard, insertedSlotIndex: position };
  }

  const desiredSlot = position === 0
    ? nextBoard[0].slotIndex - 1
    : position === nextBoard.length
      ? nextBoard.at(-1).slotIndex + 1
      : nextBoard[position].slotIndex;
  nextBoard.splice(position, 0, { ...entry });
  const maxStart = requiredLength - nextBoard.length;
  const start = Math.max(0, Math.min(maxStart, desiredSlot - position));
  return {
    board: nextBoard.map((card, index) => ({ ...card, slotIndex: start + index })),
    insertedSlotIndex: start + position,
  };
}

function startLetterJamRound(game, participants, sourceWord) {
  if (["active", "hinting"].includes(game.status)) throw new Error("The current Letter Jam round is still in progress.");
  if (participants.length < 2) throw new Error("At least two participants are needed to play Letter Jam.");
  const nextRound = game.round + 1;
  const word = validateLetterJamSourceWord(sourceWord, nextRound, participants.length);
  const letters = shuffle([...word]);
  const hands = Object.fromEntries(participants.map((participant) => [participant.id, []]));
  participants.forEach((participant) => {
    hands[participant.id].push({ id: randomUUID(), letter: letters.pop() });
  });
  while (letters.length) {
    const participant = participants[randomInt(participants.length)];
    hands[participant.id].push({ id: randomUUID(), letter: letters.pop() });
  }
  for (const hand of Object.values(hands)) hand.sort((left, right) => left.letter.localeCompare(right.letter));

  game.round = nextRound;
  game.status = "hinting";
  game.requiredLength = word.length;
  game.sourceWord = word;
  game.hands = hands;
  game.hints = {};
  game.board = [];
  game.plays = [];
  game.revision += 1;
  game.resultWord = "";
  game.resultIsWord = null;
  return { round: nextRound, requiredLength: word.length, awaitingHints: true };
}

function submitLetterJamHint(game, participantId, hint) {
  if (game.status !== "hinting") throw new Error("Letter Jam is not collecting hints right now.");
  if (!game.hands[participantId]) throw new Error("You are not part of this Letter Jam round.");
  if (game.hints?.[participantId]) throw new Error("You have already submitted your hint for this round.");
  const text = typeof hint === "string" ? hint.trim() : "";
  if (!text || text.length > 160) throw new Error("Enter a hint between 1 and 160 characters.");
  game.hints[participantId] = text;
  game.revision += 1;
  return { submitted: true };
}

function beginLetterJamRound(game) {
  if (game.status !== "hinting") throw new Error("Letter Jam is not waiting to start.");
  const missing = Object.keys(game.hands).filter((participantId) => !game.hints[participantId]);
  if (missing.length) throw new Error("Wait for every participant to submit a letter hint.");
  game.status = "active";
  game.revision += 1;
  return { round: game.round };
}

function previewLetterJamPlay(game, participantId, cardId, position) {
  if (game.status !== "active") throw new Error("Letter Jam is not accepting letters right now.");
  const hand = game.hands[participantId] || [];
  const card = hand.find((entry) => entry.id === cardId);
  if (!card) throw new Error("That letter is not in your hand.");
  const maxPosition = game.board.length === 0 ? game.requiredLength - 1 : game.board.length;
  if (!Number.isInteger(position) || position < 0 || position > maxPosition) {
    throw new Error("Choose a valid position beside the letters already played.");
  }
  const { board, insertedSlotIndex: slotIndex } = insertLetterAtPosition(game.board, { letter: card.letter }, position, game.requiredLength);
  const completesWord = board.length === game.requiredLength;
  return {
    revision: game.revision,
    slotIndex,
    word: board.map((entry) => entry.letter).join(""),
    completesWord,
  };
}

function playLetterJamCard(game, participants, participantId, cardId, position, resultIsWord = null) {
  const preview = previewLetterJamPlay(game, participantId, cardId, position);
  if (preview.revision !== game.revision) throw new Error("The board changed while you were playing. Try again.");
  const hand = game.hands[participantId];
  const [card] = hand.splice(hand.findIndex((entry) => entry.id === cardId), 1);
  const participant = participants.find((entry) => entry.id === participantId);
  game.board = insertLetterAtPosition(game.board, {
    letter: card.letter,
    participantId,
    participantName: participant?.name || "Participant",
    cardId,
  }, position, game.requiredLength).board;
  game.plays.push({
    id: randomUUID(),
    letter: card.letter,
    participantId,
    participantName: participant?.name || "Participant",
    position,
    slotIndex: preview.slotIndex,
    playedAt: new Date().toISOString(),
  });
  game.revision += 1;
  if (game.board.length === game.requiredLength) {
    if (typeof resultIsWord !== "boolean") throw new Error("The final word has not been checked yet.");
    game.status = "complete";
    game.resultWord = preview.word;
    game.resultIsWord = resultIsWord;
  }
  return {
    letter: card.letter,
    participantName: participant?.name || "Participant",
    completed: game.status === "complete",
    word: game.status === "complete" ? game.resultWord : null,
    isWord: game.status === "complete" ? game.resultIsWord : null,
  };
}

function letterJamSnapshot(game, participants, participantId = null, isAdmin = false) {
  return {
    round: game.round,
    status: game.status,
    hintCount: Object.keys(game.hints || {}).length,
    hintTarget: Object.keys(game.hands || {}).length,
    hints: participants.map((participant) => ({
      participantId: participant.id,
      participantName: participant.name,
      hint: game.hints?.[participant.id] || "",
    })).filter((entry) => entry.hint),
    ownHint: participantId ? game.hints?.[participantId] || "" : undefined,
    requiredLength: game.requiredLength,
    placedCount: game.board.length,
    board: game.board.map((entry) => ({ ...entry })),
    sourceWord: isAdmin ? game.sourceWord : undefined,
    resultWord: game.status === "complete" ? game.resultWord : "",
    resultIsWord: game.status === "complete" ? game.resultIsWord : null,
    plays: game.plays.map((play) => ({ ...play })),
    participants: participants.map((participant) => ({
      id: participant.id,
      name: participant.name,
      cardsRemaining: (game.hands[participant.id] || []).length,
    })),
    hand: participantId ? (game.hands[participantId] || []).map((card) => ({ ...card })) : undefined,
  };
}

module.exports = {
  createLetterJamGame,
  beginLetterJamRound,
  getRandomLetterJamWord,
  isBuiltInLetterJamWord,
  letterJamSnapshot,
  normalizeLetterJamWord,
  playLetterJamCard,
  previewLetterJamPlay,
  requiredLetterJamLength,
  startLetterJamRound,
  submitLetterJamHint,
  validateLetterJamSourceWord,
};
