(() => {
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const state = window.CrosswordStorage.get();
  let puzzle = null, answers = [], selectedCell = null, direction = 'across', seconds = 0, running = true, hintsThisPuzzle = 0, mistakes = 0, checkAttempts = 0, completionRecorded = false, completionSummary = '';
  const board = $('#crossword-grid');
  let audioContext = null;
  const today = () => window.CrosswordStatistics.dateKey();
  const formatTime = value => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
  function playTone(kind = 'letter') {
    if (!state.preferences.sound) return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    audioContext ||= new AudioContextClass();
    if (audioContext.state === 'suspended') audioContext.resume();
    const oscillator = audioContext.createOscillator(), gain = audioContext.createGain();
    const frequency = { letter: 520, correct: 660, incorrect: 210, complete: 784 }[kind] || 520;
    oscillator.type = 'sine'; oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, audioContext.currentTime);
    gain.gain.exponentialRampToValueAtTime(kind === 'letter' ? 0.025 : 0.045, audioContext.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + (kind === 'letter' ? 0.07 : 0.16));
    oscillator.connect(gain); gain.connect(audioContext.destination);
    oscillator.start(); oscillator.stop(audioContext.currentTime + 0.17);
  }

  function saveGame() {
    if (!puzzle) return;
    window.CrosswordStorage.update(data => { data.current = { id: puzzle.id, seed: puzzle.seed, difficulty: puzzle.difficulty, category: puzzle.category, answers, selectedCell, direction, seconds, running, hintsThisPuzzle, mistakes, checkAttempts, completed: completionRecorded, daily: puzzle.daily || false, updatedAt: Date.now() }; });
  }
  function placementAt(cell, dir = direction) { return puzzle.placements.find(item => item.direction === dir && item.cells.some(part => part.row === cell.row && part.col === cell.col)); }
  function activePlacement() { return selectedCell ? placementAt(selectedCell) || placementAt(selectedCell, direction === 'across' ? 'down' : 'across') : null; }
  function renderClues() {
    for (const dir of ['across', 'down']) {
      const list = $(`#${dir}-clues`); list.replaceChildren();
      for (const clue of puzzle.clues[dir]) {
        const button = document.createElement('button'); button.className = 'clue-item'; button.type = 'button'; button.dataset.word = clue.word; button.dataset.direction = dir;
        const number = document.createElement('span'); number.className = 'clue-number'; number.textContent = clue.number;
        const text = document.createElement('span'); text.textContent = clue.clue;
        button.setAttribute('aria-label', `${dir} ${clue.number}, ${clue.clue}, ${clue.word.length} letters`);
        button.append(number, text);
        button.addEventListener('click', () => { direction = dir; selectedCell = { row: clue.row, col: clue.col }; renderBoard(); focusSelected(); });
        list.append(button);
      }
    }
  }
  function renderBoard() {
    board.style.setProperty('--grid-size', puzzle.size); board.replaceChildren();
    const current = activePlacement();
    for (let row = 0; row < puzzle.size; row++) for (let col = 0; col < puzzle.size; col++) {
      const data = puzzle.grid[row][col], cell = document.createElement('button');
      cell.type = 'button'; cell.className = `grid-cell${data ? ' playable' : ' blocked'}`; cell.dataset.row = row; cell.dataset.col = col;
      if (data) {
        cell.setAttribute('aria-label', `${data.number ? `Number ${data.number}, ` : ''}row ${row + 1}, column ${col + 1}${answers[row][col] ? `, ${answers[row][col]}` : ''}`);
        if (data.number) cell.innerHTML = `<span class="cell-number">${data.number}</span>`;
        const letter = document.createElement('span'); letter.className = 'cell-letter'; letter.textContent = answers[row][col] || ''; cell.append(letter);
        if (current?.cells.some(item => item.row === row && item.col === col)) cell.classList.add('in-word');
        if (selectedCell?.row === row && selectedCell?.col === col) cell.classList.add('selected');
        const checkedWords = puzzle.placements.filter(word => word.checked && word.cells.some(part => part.row === row && part.col === col));
        if (checkedWords.length) cell.classList.add('checked');
        if (checkedWords.some(word => { const index = word.cells.findIndex(part => part.row === row && part.col === col); return answers[row][col] && answers[row][col] !== word.word[index]; })) cell.classList.add('incorrect');
        cell.addEventListener('click', () => selectCell(row, col));
      } else { cell.disabled = true; cell.setAttribute('aria-hidden', 'true'); }
      board.append(cell);
    }
    $$('.clue-item').forEach(button => button.classList.toggle('active', current && button.dataset.word === current.word && button.dataset.direction === current.direction));
    updateProgress(); updateSelectedClue();
  }
  function updateSelectedClue() {
    const item = activePlacement();
    $('#active-clue-direction').textContent = item ? item.direction : 'Across';
    $('#active-clue-number').textContent = item ? item.number : '—';
    $('#active-clue-text').textContent = item ? item.clue : 'Choose a square to begin.';
  }
  function updateProgress() {
    let filled = 0;
    for (const word of puzzle.placements) if (word.cells.every(cell => answers[cell.row][cell.col])) filled++;
    const percentage = Math.round(filled / puzzle.placements.length * 100);
    $('#progress-count').textContent = `${filled} / ${puzzle.placements.length} words`;
    $('#progress-percent').textContent = `${percentage}%`;
    $('#progress-fill').style.width = `${percentage}%`;
    $('.progress-track').setAttribute('aria-valuenow', percentage);
    $('#mistake-count').textContent = mistakes ? `${mistakes} ${mistakes === 1 ? 'mistake' : 'mistakes'}` : 'No mistakes';
  }
  function selectCell(row, col) {
    if (selectedCell?.row === row && selectedCell?.col === col) {
      const other = direction === 'across' ? 'down' : 'across';
      if (placementAt(selectedCell, other)) direction = other;
    } else {
      selectedCell = { row, col };
      if (!placementAt(selectedCell)) direction = direction === 'across' ? 'down' : 'across';
    }
    renderBoard(); focusSelected(); saveGame();
  }
  function focusSelected() { if (selectedCell) board.querySelector(`[data-row="${selectedCell.row}"][data-col="${selectedCell.col}"]`)?.focus({ preventScroll: true }); }
  function moveCursor(step, reverse = false) {
    const word = activePlacement(); if (!word || !selectedCell) return;
    const index = word.cells.findIndex(cell => cell.row === selectedCell.row && cell.col === selectedCell.col);
    const next = word.cells[index + (reverse ? -step : step)]; if (next) { selectedCell = next; renderBoard(); focusSelected(); }
  }
  function enterLetter(letter) {
    if (!selectedCell || !puzzle.grid[selectedCell.row][selectedCell.col]) return;
    answers[selectedCell.row][selectedCell.col] = letter.toUpperCase(); playTone(); renderBoard(); moveCursor(1); saveGame(); checkCompletion();
  }
  function checkCompletion() {
    const done = puzzle.placements.every(word => word.cells.every(cell => answers[cell.row][cell.col] === word.word[word.cells.findIndex(part => part.row === cell.row && part.col === cell.col)]));
    if (!done || completionRecorded) return;
    completionRecorded = true; running = false;
    playTone('complete');
    const recorded = window.CrosswordStatistics.recordCompletion({ id: puzzle.id, elapsedSeconds: seconds, placements: puzzle.placements, hintsUsed: hintsThisPuzzle, attempts: checkAttempts, mistakes, daily: puzzle.daily });
    saveGame(); $('#completion-dialog').showModal(); $('#completion-time').textContent = formatTime(seconds);
    $('#completion-message').textContent = recorded ? 'A lovely solve. Your progress has been added to your statistics.' : 'Puzzle complete. Your earlier result is safely recorded.';
    $('#completion-score').textContent = Math.max(0, 1000 - Math.floor(seconds / 60) * 10 - mistakes * 50 - hintsThisPuzzle * 100);
    $('#completion-mistakes').textContent = mistakes; $('#completion-hints').textContent = hintsThisPuzzle;
    completionSummary = `I completed a ${puzzle.daily ? 'daily' : puzzle.difficulty.toLowerCase()} crossword in ${formatTime(seconds)}.`;
  }
  function checkWord() {
    const word = activePlacement(); if (!word) return;
    checkAttempts++; word.checked = true;
    const matches = word.cells.every((cell, index) => answers[cell.row][cell.col] === word.word[index]);
    if (!matches) mistakes++;
    playTone(matches ? 'correct' : 'incorrect');
    $('#status-message').textContent = matches ? 'That word is correct.' : 'Not quite — check the highlighted letters.';
    word.cells.forEach(cell => { const element = board.querySelector(`[data-row="${cell.row}"][data-col="${cell.col}"]`); element?.classList.toggle('incorrect', !matches && answers[cell.row][cell.col] && answers[cell.row][cell.col] !== word.word[word.cells.findIndex(part => part.row === cell.row && part.col === cell.col)]); });
    renderBoard(); saveGame(); checkCompletion();
  }
  function revealLetter() {
    if (!selectedCell) return;
    const word = activePlacement(), index = word?.cells.findIndex(cell => cell.row === selectedCell.row && cell.col === selectedCell.col); if (!word || index < 0) return;
    answers[selectedCell.row][selectedCell.col] = word.word[index]; hintsThisPuzzle++; renderBoard(); moveCursor(1); saveGame(); checkCompletion(); $('#status-message').textContent = 'A letter has been revealed.';
  }
  function revealWord() { const word = activePlacement(); if (!word) return; word.cells.forEach((cell, index) => answers[cell.row][cell.col] = word.word[index]); hintsThisPuzzle++; renderBoard(); saveGame(); checkCompletion(); $('#status-message').textContent = 'The word has been revealed.'; }
  function clearWord() { const word = activePlacement(); if (!word) return; word.cells.forEach(cell => answers[cell.row][cell.col] = ''); renderBoard(); saveGame(); }
  function navigateClue(delta) {
    const list = puzzle.clues[direction], current = activePlacement(), index = list.findIndex(item => item.word === current?.word);
    const next = list[(index + delta + list.length) % list.length]; if (next) { selectedCell = { row: next.row, col: next.col }; renderBoard(); focusSelected(); saveGame(); }
  }
  function startPuzzle({ seed, difficulty, category, daily = false, restore = null } = {}) {
    try { puzzle = window.CrosswordGenerator.build(seed || `${Date.now()}-${Math.random()}`, { difficulty: difficulty || state.preferences.difficulty, category: category === undefined ? state.preferences.category : category }); }
    catch (error) { $('#status-message').textContent = error.message; return; }
    puzzle.daily = daily;
    answers = Array.from({ length: puzzle.size }, (_, row) => Array.from({ length: puzzle.size }, (_, col) => puzzle.grid[row][col] && restore?.answers?.[row]?.[col] || ''));
    selectedCell = restore?.selectedCell || puzzle.placements[0] && { row: puzzle.placements[0].row, col: puzzle.placements[0].col };
    direction = restore?.direction || 'across'; seconds = restore?.seconds || 0; running = restore?.running !== false; hintsThisPuzzle = restore?.hintsThisPuzzle || 0; mistakes = restore?.mistakes || 0; checkAttempts = restore?.checkAttempts || 0; completionRecorded = restore?.completed === true;
    $('#puzzle-title').textContent = daily ? 'Daily puzzle' : `${puzzle.difficulty} crossword`;
    $('#puzzle-date').textContent = daily ? new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }) : 'A fresh puzzle, made for you';
    $('#timer').textContent = formatTime(seconds); $('#pause-button').textContent = running ? 'Pause' : 'Resume';
    renderClues(); renderBoard(); saveGame(); $('#status-message').textContent = `${puzzle.placements.length} words connected across and down.`;
  }
  function newDaily() {
    const currentDay = today(), existing = window.CrosswordStorage.get().current;
    const completed = window.CrosswordStorage.get().daily[currentDay]?.completed;
    if (existing?.daily && existing.id === `daily-${currentDay}` && !completed) { startPuzzle({ seed: existing.seed, difficulty: 'Medium', daily: true, restore: existing }); return; }
    if (completed) { $('#status-message').textContent = 'Today’s puzzle is already complete. Your result is saved in Statistics.'; showStats(); return; }
    startPuzzle({ seed: `daily-${currentDay}`, difficulty: 'Medium', daily: true });
  }
  function showStats() {
    const stats = window.CrosswordStorage.get().statistics;
    $('#stats-completed').textContent = stats.completed; $('#stats-streak').textContent = stats.streak; $('#stats-longest').textContent = stats.longestStreak;
    $('#stats-average').textContent = stats.completed ? formatTime(stats.averageSeconds) : '—'; $('#stats-words').textContent = stats.correctWords; $('#stats-hints').textContent = stats.hintsUsed;
    $('#stats-accuracy').textContent = stats.attempts ? `${Math.max(0, Math.round((1 - stats.mistakes / stats.attempts) * 100))}%` : '—';
    $('#stats-daily').textContent = Object.values(window.CrosswordStorage.get().daily).filter(item => item.completed).length;
    $('#stats-daily-streak').textContent = stats.dailyStreak;
    $('#statistics-dialog').showModal();
  }
  function setTheme(theme) { document.documentElement.dataset.theme = theme; $('#theme-toggle').textContent = theme === 'dark' ? 'Use light theme' : 'Use dark theme'; window.CrosswordStorage.update(data => data.preferences.theme = theme); }
  function setSound(enabled) {
    state.preferences.sound = enabled;
    $('#sound-toggle').textContent = enabled ? 'Sound on' : 'Sound off';
    $('#sound-toggle').setAttribute('aria-pressed', String(enabled));
    window.CrosswordStorage.save();
  }

  board.addEventListener('keydown', event => {
    if (/^[a-z]$/i.test(event.key) && event.key.length === 1) { event.preventDefault(); enterLetter(event.key); return; }
    if (event.key === 'Backspace' || event.key === 'Delete') { event.preventDefault(); if (!selectedCell) return; if (answers[selectedCell.row][selectedCell.col]) answers[selectedCell.row][selectedCell.col] = ''; else moveCursor(1, true); renderBoard(); focusSelected(); saveGame(); return; }
    const arrow = { ArrowLeft: 'across', ArrowRight: 'across', ArrowUp: 'down', ArrowDown: 'down' }[event.key];
    if (arrow) { event.preventDefault(); if (!selectedCell) return; const dr = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0, dc = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0; let row = selectedCell.row + dr, col = selectedCell.col + dc; while (puzzle.grid[row]?.[col] === null) { row += dr; col += dc; } if (puzzle.grid[row]?.[col]) { selectedCell = { row, col }; direction = arrow; renderBoard(); focusSelected(); saveGame(); } }
    if (event.key === 'Tab') { event.preventDefault(); navigateClue(event.shiftKey ? -1 : 1); }
  });
  $('#check-word').addEventListener('click', checkWord); $('#reveal-letter').addEventListener('click', revealLetter); $('#reveal-word').addEventListener('click', revealWord); $('#clear-word').addEventListener('click', clearWord);
  $('#prev-clue').addEventListener('click', () => navigateClue(-1)); $('#next-clue').addEventListener('click', () => navigateClue(1));
  $('#pause-button').addEventListener('click', () => { running = !running; $('#pause-button').textContent = running ? 'Pause' : 'Resume'; saveGame(); $('#status-message').textContent = running ? 'Timer resumed.' : 'Timer paused.'; });
  $('#new-puzzle').addEventListener('click', () => startPuzzle({ difficulty: state.preferences.difficulty, category: state.preferences.category }));
  $('#daily-link').addEventListener('click', event => { event.preventDefault(); newDaily(); }); $('#home-link').addEventListener('click', event => { event.preventDefault(); $('#status-message').textContent = 'Welcome back to your puzzle.'; });
  $('#statistics-link').addEventListener('click', event => { event.preventDefault(); showStats(); });
  $('#settings-link').addEventListener('click', event => { event.preventDefault(); $('#settings-dialog').showModal(); });
  $('#theme-toggle').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
  $('#sound-toggle').addEventListener('click', () => setSound(!state.preferences.sound));
  $('#share-completion').addEventListener('click', async () => {
    if (!completionSummary) return;
    try {
      if (navigator.share) await navigator.share({ text: completionSummary });
      else { await navigator.clipboard.writeText(completionSummary); $('#status-message').textContent = 'Completion summary copied.'; }
    } catch (error) {
      if (error.name !== 'AbortError') $('#status-message').textContent = 'The completion summary could not be shared here.';
    }
  });
  $('#difficulty-select').addEventListener('change', event => { state.preferences.difficulty = event.target.value; window.CrosswordStorage.save(); });
  $('#category-select').addEventListener('change', event => { state.preferences.category = event.target.value; window.CrosswordStorage.save(); });
  $('#restart-puzzle').addEventListener('click', () => { if (confirm('Clear your letters and restart this puzzle?')) startPuzzle({ seed: puzzle.seed, difficulty: puzzle.difficulty, category: puzzle.category, daily: puzzle.daily }); });
  $('#reset-data').addEventListener('click', () => { if (confirm('Reset all puzzles, preferences, and statistics on this device?')) { window.CrosswordStorage.reset(); location.reload(); } });
  $('#close-stats').addEventListener('click', () => $('#statistics-dialog').close()); $('#close-settings').addEventListener('click', () => $('#settings-dialog').close()); $('#close-completion').addEventListener('click', () => $('#completion-dialog').close());
  document.addEventListener('keydown', event => { if (event.key === 'Escape') return; if (event.target.matches('input, select, textarea, dialog button')) return; if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown') { if (!board.contains(document.activeElement)) board.focus(); } });
  setInterval(() => { if (puzzle && running && !completionRecorded) { seconds++; $('#timer').textContent = formatTime(seconds); if (seconds % 5 === 0) saveGame(); } }, 1000);
  const categories = [...new Set(window.CROSSWORD_VOCABULARY.map(item => item.category))].sort();
  for (const category of categories) { const option = document.createElement('option'); option.value = category; option.textContent = category; $('#category-select').append(option); }
  $('#difficulty-select').value = state.preferences.difficulty; $('#category-select').value = state.preferences.category;
  setTheme(state.preferences.theme);
  setSound(state.preferences.sound);
  const saved = state.current;
  if (saved && saved.updatedAt && Date.now() - saved.updatedAt < 30 * 86400000 && !(saved.daily && state.daily[today()]?.completed)) startPuzzle({ seed: saved.seed, difficulty: saved.difficulty, category: saved.category, daily: saved.daily, restore: saved });
  else startPuzzle({ difficulty: state.preferences.difficulty, category: state.preferences.category });
})();
