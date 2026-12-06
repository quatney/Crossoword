(() => {
  const KEY = "crossword-studio-state-v1";

  const freshPlayerModel = () => ({
    skillScore: 35,
    recommendedDifficulty: "Easy",
    categoryStats: {},
    recentWords: [],
    recentCategories: [],
    recentSeeds: [],
    wordStruggleHistory: {},
    clueSolveTimes: [],
  });

  const fresh = () => ({
    version: 1,
    preferences: { theme: "light", difficulty: "Auto", category: "", sound: true, music: true },
    current: null,
    statistics: {
      completed: 0,
      streak: 0,
      longestStreak: 0,
      averageSeconds: 0,
      correctWords: 0,
      hintsUsed: 0,
      attempts: 0,
      mistakes: 0,
      dailyStreak: 0,
      longestDailyStreak: 0,
    },
    playerModel: freshPlayerModel(),
    bookmarked: null,
    completions: [],
    daily: {},
  });

  function sanitizePlayerModel(raw) {
    const base = freshPlayerModel();
    if (!raw || typeof raw !== "object") return base;

    const skillScore = Number.isFinite(raw.skillScore)
      ? Math.max(0, Math.min(100, Math.round(raw.skillScore)))
      : base.skillScore;
    const recommendedDifficulty = ["Easy", "Medium", "Hard"].includes(raw.recommendedDifficulty)
      ? raw.recommendedDifficulty
      : base.recommendedDifficulty;

    const categoryStats = {};
    if (raw.categoryStats && typeof raw.categoryStats === "object") {
      for (const [cat, entry] of Object.entries(raw.categoryStats)) {
        if (!entry || typeof entry !== "object") continue;
        categoryStats[cat] = {
          solved: Math.max(0, Number(entry.solved) || 0),
          mistakes: Math.max(0, Number(entry.mistakes) || 0),
          hints: Math.max(0, Number(entry.hints) || 0),
          totalSeconds: Math.max(0, Number(entry.totalSeconds) || 0),
        };
      }
    }

    const recentWords = Array.isArray(raw.recentWords)
      ? raw.recentWords.filter(w => typeof w === "string" && /^[A-Z]{3,15}$/.test(w)).slice(-90)
      : [];
    const recentCategories = Array.isArray(raw.recentCategories)
      ? raw.recentCategories.filter(c => c === null || typeof c === "string").slice(-6)
      : [];
    const recentSeeds = Array.isArray(raw.recentSeeds)
      ? raw.recentSeeds.filter(s => typeof s === "string").slice(-10)
      : [];

    const wordStruggleHistory = {};
    if (raw.wordStruggleHistory && typeof raw.wordStruggleHistory === "object") {
      const entries = Object.entries(raw.wordStruggleHistory).slice(-120);
      for (const [word, entry] of entries) {
        if (!/^[A-Z]{3,15}$/.test(word) || !entry || typeof entry !== "object") continue;
        wordStruggleHistory[word] = {
          mistakes: Math.max(0, Number(entry.mistakes) || 0),
          hints: Math.max(0, Number(entry.hints) || 0),
        };
      }
    }

    const clueSolveTimes = Array.isArray(raw.clueSolveTimes)
      ? raw.clueSolveTimes.filter(n => Number.isFinite(n) && n > 0).slice(-40)
      : [];

    return {
      skillScore,
      recommendedDifficulty,
      categoryStats,
      recentWords,
      recentCategories,
      recentSeeds,
      wordStruggleHistory,
      clueSolveTimes,
    };
  }

  function read() {
    try {
      const parsed = JSON.parse(localStorage.getItem(KEY));
      if (!parsed || parsed.version !== 1 || typeof parsed !== "object")
        return fresh();
      const base = fresh();
      const preferences = { ...base.preferences, ...(parsed.preferences || {}) };
      if (!["light", "dark"].includes(preferences.theme)) preferences.theme = base.preferences.theme;
      if (!["Auto", "Easy", "Medium", "Hard"].includes(preferences.difficulty)) preferences.difficulty = base.preferences.difficulty;
      if (typeof preferences.category !== "string") preferences.category = "";
      preferences.sound = preferences.sound !== false;
      preferences.music = preferences.music !== false;
      const statistics = { ...base.statistics, ...(parsed.statistics || {}) };
      for (const key of Object.keys(base.statistics)) {
        if (!Number.isFinite(statistics[key]) || statistics[key] < 0) statistics[key] = base.statistics[key];
      }
      const current = parsed.current && typeof parsed.current.seed === "string" && ["Easy", "Medium", "Hard"].includes(parsed.current.difficulty)
        ? parsed.current
        : null;
      const rawBm = parsed.bookmarked;
      const bookmarked = rawBm && typeof rawBm === "object" && typeof rawBm.seed === "string" && ["Easy", "Medium", "Hard"].includes(rawBm.difficulty) && Array.isArray(rawBm.answers) && !rawBm.completed
        ? rawBm
        : null;
      return {
        ...base,
        ...parsed,
        preferences,
        statistics,
        playerModel: sanitizePlayerModel(parsed.playerModel),
        current,
        bookmarked,
        completions: Array.isArray(parsed.completions) ? parsed.completions : [],
        daily: parsed.daily && typeof parsed.daily === "object" ? parsed.daily : {},
      };
    } catch (error) {
      console.warn("Saved puzzle data was unavailable; starting fresh.", error);
      return fresh();
    }
  }

  let state = read();
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      return true;
    } catch (error) {
      console.warn("Could not save puzzle progress.", error);
      return false;
    }
  }
  function get() {
    return state;
  }
  function update(mutator) {
    mutator(state);
    save();
  }
  function reset() {
    state = fresh();
    save();
  }
  window.CrosswordStorage = { get, update, save, reset, fresh, sanitizePlayerModel };
})();
