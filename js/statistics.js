(() => {
  const dateKey = (date = new Date()) => {
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  };
  function recordCompletion(game) {
    const state = window.CrosswordStorage.get();
    if (state.completions.some((item) => item.id === game.id)) return false;
    const stats = state.statistics,
      count = stats.completed + 1;
    stats.averageSeconds = Math.round(
      (stats.averageSeconds * stats.completed + game.elapsedSeconds) / count,
    );
    stats.completed = count;
    stats.correctWords += game.placements.length;
    stats.attempts += game.attempts || 0;
    stats.mistakes += game.mistakes || 0;
    const today = dateKey();
    const prior = new Date(`${today}T12:00:00`);
    prior.setDate(prior.getDate() - 1);
    const yesterday = dateKey(prior);
    stats.streak =
      state.lastCompletedDate === yesterday
        ? stats.streak + 1
        : state.lastCompletedDate === today
          ? stats.streak
          : 1;
    stats.longestStreak = Math.max(stats.longestStreak, stats.streak);
    state.lastCompletedDate = today;
    state.completions.push({
      id: game.id,
      date: today,
      seconds: game.elapsedSeconds,
      hints: game.hintsUsed || 0,
    });
    stats.hintsUsed += game.hintsUsed || 0;
    if (game.daily) {
      state.daily[today] = { completed: true, seconds: game.elapsedSeconds };
      const previousDaily = state.lastDailyCompletedDate;
      stats.dailyStreak = previousDaily === yesterday ? stats.dailyStreak + 1 : previousDaily === today ? stats.dailyStreak : 1;
      stats.longestDailyStreak = Math.max(stats.longestDailyStreak, stats.dailyStreak);
      state.lastDailyCompletedDate = today;
    }
    window.CrosswordStorage.save();
    return true;
  }
  window.CrosswordStatistics = { dateKey, recordCompletion };
})();
