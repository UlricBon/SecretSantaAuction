const JEOPARDY_CATEGORIES = [
  {
    id: "songs",
    name: "Songs",
    questions: [
      { id: "songs-20", value: 20, clue: "Complete the lyric: ‘Now the day bleeds into nightfall, and you’re not here to get me through it all.’ What is the title of this song?", answer: "Someone You Loved", bonusClue: "Who is the singer of ‘Someone You Loved’?", bonusAnswer: "Lewis Capaldi" },
      { id: "songs-40", value: 40, clue: "This song tells the story of a person’s life through different ages, reflecting on childhood, family, relationships, and growing older. What is its title?", answer: "7 Years" },
      { id: "songs-60", value: 60, clue: "This song by A Rocket to the Moon expresses the hope of finding someone special, even when that person hasn’t entered your life yet. What is its title?", answer: "Somebody Out There" },
      { id: "songs-80", value: 80, clue: "This song uses the idea of seeing someone with a renewed perspective, describing the feeling of noticing their beauty as if for the first time. What is its title?", answer: "Fresh Eyes", bonusClue: "Who is the singer of ‘Fresh Eyes’?", bonusAnswer: "Andy Grammer" },
      { id: "songs-100", value: 100, clue: "This song by a Filipino alternative rock band uses poetic storytelling to explore themes of change, longing, and personal transformation. What is the title of this song?", answer: "Paruparo" },
    ],
  },
  {
    id: "bands",
    name: "Bands / Singers",
    questions: [
      { id: "bands-20", value: 20, clue: "This English rock band was formed in Liverpool in 1960 and became one of the most influential musical acts in history.", answer: "The Beatles" },
      { id: "bands-40", value: 40, clue: "This Canadian band released its debut studio album in 2002 and became particularly popular during the pop-punk boom of the early 2000s.", answer: "Simple Plan" },
      { id: "bands-60", value: 60, clue: "This American singer-songwriter won the 2010 Grammy Award for Best Male Pop Vocal Performance for a song featuring a ukulele.", answer: "Jason Mraz" },
      { id: "bands-80", value: 80, clue: "This heavy metal band became the first metal group to have an album inducted into the National Recording Registry. Its third studio album is widely regarded as one of the most influential metal albums ever recorded.", answer: "Metallica", bonusClue: "What is the full name of Metallica’s drummer?", bonusAnswer: "Lars Ulrich" },
      { id: "bands-100", value: 100, clue: "This British singer-songwriter was born in Brighton, England, began his career performing on the streets and in train stations, and is a close friend of Ed Sheeran. What is his stage name?", answer: "Passenger" },
    ],
  },
  {
    id: "games",
    name: "Games",
    questions: [
      { id: "games-20", value: 20, clue: "This multiplayer game divides players into two teams of five, with the ultimate objective of destroying the enemy’s central structure.", answer: "League of Legends" },
      { id: "games-40", value: 40, clue: "This gaming genre places the player directly in the character’s perspective, making the weapon and environment appear as though seen through the character’s own eyes.", answer: "First-person shooter (FPS)" },
      { id: "games-60", value: 60, clue: "In this sandbox game, players can encounter a rare structure called an Ancient City, found deep underground in the Deep Dark biome.", answer: "Minecraft" },
      { id: "games-80", value: 80, clue: "In this real-time strategy game, one faction relies on biological evolution and mutation, another on advanced robotic and psionic technology, and a third on versatile human military forces. What is the game?", answer: "StarCraft II", bonusClue: "Which character is known as ‘The Queen of Blades’?", bonusAnswer: "Sarah Kerrigan (Kerrigan)" },
      { id: "games-100", value: 100, clue: "This puzzle has special parity cases, such as OLL Parity and PLL Parity, which require additional algorithms. What puzzle is being described?", answer: "Any even-layered Rubik’s Cube larger than 2×2 (for example, a 4×4)" },
    ],
  },
  {
    id: "movies",
    name: "Movies",
    questions: [
      { id: "movies-20", value: 20, clue: "This science-fiction franchise features an ancient order of warriors who use energy swords and follow a mystical power known as the Force.", answer: "Star Wars" },
      { id: "movies-40", value: 40, clue: "In this fantasy film trilogy, a fellowship of nine companions is formed to transport a powerful artifact to the only place where it can be destroyed.", answer: "The Lord of the Rings" },
      { id: "movies-60", value: 60, clue: "This 2012 superhero film brought together six heroes to fight an alien invasion of New York City, marking a major crossover in a cinematic universe.", answer: "The Avengers", bonusClue: "Legolas?", bonusAnswer: "Hawkeye" },
      { id: "movies-80", value: 80, clue: "In this film trilogy, a teenager accidentally travels back to 1955 and interferes with the events that led to his parents falling in love.", answer: "Back to the Future" },
      { id: "movies-100", value: 100, clue: "In this murder mystery film, a wealthy crime novelist is found dead shortly after his 85th birthday, leading a detective to investigate his dysfunctional family.", answer: "Knives Out" },
    ],
  },
  {
    id: "ulric",
    name: "Ulric",
    questions: [
      { id: "ulric-20", value: 20, clue: "Where did I go to elementary school?", answer: "UMS or Liceo" },
      { id: "ulric-40", value: 40, clue: "What is my favorite color?", answer: "Orange" },
      { id: "ulric-60", value: 60, clue: "How tall am I?", answer: "172 cm / 5′7″" },
      { id: "ulric-80", value: 80, clue: "What are my three hobbies?", answer: "Gaming, cooking, and writing" },
      { id: "ulric-100", value: 100, clue: "What cuisine do I like cooking the most?", answer: "Italian", bonusClue: "What Italian food do I like making the most?", bonusAnswer: "Focaccia" },
    ],
  },
];

const JEOPARDY_QUESTIONS = JEOPARDY_CATEGORIES.flatMap((category) =>
  category.questions.map((question) => ({ ...question, categoryId: category.id })),
);

function createJeopardyState(participantIds, hostParticipantId = null) {
  return {
    scores: Object.fromEntries(participantIds.map((id) => [id, 0])),
    hostParticipantId: participantIds.includes(hostParticipantId) ? hostParticipantId : null,
    usedQuestionIds: [],
    activeQuestionId: null,
    status: "board",
    buzzedParticipantId: null,
    triedParticipantIds: [],
    responderId: null,
  };
}

function cloneJeopardyCategories() {
  return structuredClone(JEOPARDY_CATEGORIES);
}

function createMiniJeopardyGame(participantIds = [], hostParticipantId = null) {
  return {
    ...createJeopardyState(participantIds, hostParticipantId),
    phase: "setup",
    categories: cloneJeopardyCategories(),
    selectedCategoryIds: [],
  };
}

function normalizeJeopardyCategories(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) {
    throw new Error("Add between 1 and 20 Jeopardy categories.");
  }
  const usedIds = new Set();
  return value.map((entry) => {
    const name = typeof entry?.name === "string" ? entry.name.trim().slice(0, 48) : "";
    const id = typeof entry?.id === "string" ? entry.id.trim().toLowerCase() : "";
    if (!name || !/^[a-z0-9-]{1,48}$/.test(id) || usedIds.has(id)) {
      throw new Error("Each category needs a unique short ID and a name.");
    }
    usedIds.add(id);
    if (!Array.isArray(entry.questions)) throw new Error(`${name} needs five questions.`);
    const questions = [20, 40, 60, 80, 100].map((points) => {
      const question = entry.questions.find((item) => Number(item.value) === points);
      if (!question) throw new Error(`${name} needs a $${points} question.`);
      const clue = typeof question.clue === "string" ? question.clue.trim().slice(0, 1200) : "";
      const answer = typeof question.answer === "string" ? question.answer.trim().slice(0, 240) : "";
      if (!clue || !answer) throw new Error(`${name} needs a clue and answer for $${points}.`);
      const bonusClue = typeof question.bonusClue === "string" ? question.bonusClue.trim().slice(0, 600) : "";
      const bonusAnswer = typeof question.bonusAnswer === "string" ? question.bonusAnswer.trim().slice(0, 240) : "";
      if (Boolean(bonusClue) !== Boolean(bonusAnswer)) throw new Error(`${name} $${points}: provide both bonus clue and answer, or leave both blank.`);
      const mediaType = ["image", "video", "audio"].includes(question.media?.type) ? question.media.type : "";
      const mediaUrl = typeof question.media?.url === "string" ? question.media.url.trim().slice(0, 1600) : "";
      let media = null;
      if (mediaType && mediaUrl) {
        let parsedUrl;
        try { parsedUrl = new URL(mediaUrl); } catch { throw new Error(`${name} $${points}: enter a valid media URL.`); }
        if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error("Media URLs must start with http:// or https://.");
        media = { type: mediaType, url: mediaUrl };
      }
      return {
        id: `${id}-${points}`,
        value: points,
        clue,
        answer,
        bonusClue: bonusClue || "",
        bonusAnswer: bonusAnswer || "",
        media,
      };
    });
    return { id, name, questions };
  });
}

module.exports = {
  JEOPARDY_CATEGORIES,
  JEOPARDY_QUESTIONS,
  cloneJeopardyCategories,
  createJeopardyState,
  createMiniJeopardyGame,
  normalizeJeopardyCategories,
};
