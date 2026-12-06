(() => {
  const KEY = "crossword-studio-state-v1";
  const fresh = () => ({
    version: 1,
    preferences: { theme: "light", difficulty: "Easy", category: "", sound: false },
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
    completions: [],
    daily: {},
  });
  function read() {
    try {
      const parsed = JSON.parse(localStorage.getItem(KEY));
      if (!parsed || parsed.version !== 1 || typeof parsed !== "object")
        return fresh();
      const base = fresh();
      const preferences = { ...base.preferences, ...(parsed.preferences || {}) };
      if (!['light', 'dark'].includes(preferences.theme)) preferences.theme = base.preferences.theme;
      if (!['Easy', 'Medium', 'Hard'].includes(preferences.difficulty)) preferences.difficulty = base.preferences.difficulty;
      if (typeof preferences.category !== 'string') preferences.category = '';
      preferences.sound = preferences.sound === true;
      const statistics = { ...base.statistics, ...(parsed.statistics || {}) };
      for (const key of Object.keys(base.statistics)) {
        if (!Number.isFinite(statistics[key]) || statistics[key] < 0) statistics[key] = base.statistics[key];
      }
      const current = parsed.current && typeof parsed.current.seed === 'string' && ['Easy', 'Medium', 'Hard'].includes(parsed.current.difficulty)
        ? parsed.current
        : null;
      return {
        ...base,
        ...parsed,
        preferences,
        statistics,
        current,
        completions: Array.isArray(parsed.completions)
          ? parsed.completions
          : [],
        daily:
          parsed.daily && typeof parsed.daily === "object" ? parsed.daily : {},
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
  window.CrosswordStorage = { get, update, save, reset, fresh };
})();
