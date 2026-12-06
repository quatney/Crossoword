(() => {
  const DIFFICULTIES = new Set(['Easy', 'Medium', 'Hard']);
  const CATEGORIES = new Set([
    'General Knowledge', 'Technology', 'Computing', 'Science', 'Mathematics',
    'Geography', 'History', 'Literature', 'Nature', 'Animals', 'Food', 'Sports',
    'Music', 'Arts', 'Business', 'Space', 'Medicine', 'Culture', 'Language',
    'Everyday Life',
  ]);
  const EXCLUDED_ANSWERS = new Set(['ASS', 'DICK', 'FUCK', 'INCEST', 'PORNO', 'PUSSY', 'RAPE', 'SEX', 'SHIT', 'ZOOPHILIA']);

  function validateVocabulary(entries) {
    const errors = [], words = new Set();
    if (!Array.isArray(entries)) return { valid: false, count: 0, errors: ['Vocabulary is not an array.'] };
    entries.forEach((entry, index) => {
      const label = `Entry ${index + 1}`;
      if (!entry || typeof entry !== 'object') { errors.push(`${label} is not an object.`); return; }
      const word = entry.word;
      if (typeof word !== 'string' || !/^[A-Z]{3,15}$/.test(word)) errors.push(`${label} has an invalid answer.`);
      else if (words.has(word)) errors.push(`Duplicate answer: ${word}.`);
      else words.add(word);
      if (typeof entry.clue !== 'string' || !entry.clue.trim()) errors.push(`${label} is missing a clue.`);
      if (!CATEGORIES.has(entry.category)) errors.push(`${label} has an invalid category.`);
      if (!DIFFICULTIES.has(entry.difficulty)) errors.push(`${label} has an invalid difficulty.`);
      if (EXCLUDED_ANSWERS.has(entry.word)) errors.push(`${label} contains excluded vocabulary.`);
    });
    return { valid: errors.length === 0, count: words.size, errors };
  }

  function validatePuzzle(puzzle) {
    const errors = [];
    if (!puzzle || !Number.isInteger(puzzle.size) || !Array.isArray(puzzle.grid) || puzzle.grid.length !== puzzle.size || puzzle.grid.some(row => !Array.isArray(row) || row.length !== puzzle.size)) {
      return { valid: false, errors: ['Grid dimensions are inconsistent.'] };
    }
    if (!Array.isArray(puzzle.placements) || puzzle.placements.length < 2) return { valid: false, errors: ['Puzzle has too few entries.'] };
    const seen = new Set();
    for (const word of puzzle.placements) {
      if (!/^[A-Z]{3,15}$/.test(word.word) || !['across', 'down'].includes(word.direction) || word.cells?.length !== word.word.length) {
        errors.push('An entry has invalid answer or placement data.'); continue;
      }
      const identity = `${word.direction}:${word.row}:${word.col}`;
      if (seen.has(identity)) errors.push('Two entries share the same starting direction.');
      seen.add(identity);
      word.cells.forEach((part, index) => {
        const cell = puzzle.grid[part.row]?.[part.col];
        if (!cell || cell.letter !== word.word[index]) errors.push(`Entry ${word.word} does not match its grid cells.`);
      });
    }
    // Every entry must belong to one crossing network; isolated words are rejected.
    const connected = new Set([0]);
    let changed = true;
    while (changed) {
      changed = false;
      puzzle.placements.forEach((word, index) => {
        if (connected.has(index)) return;
        const coordinates = new Set(word.cells.map(cell => `${cell.row},${cell.col}`));
        if (puzzle.placements.some((other, otherIndex) => connected.has(otherIndex) && other.cells.some(cell => coordinates.has(`${cell.row},${cell.col}`)))) {
          connected.add(index); changed = true;
        }
      });
    }
    if (connected.size !== puzzle.placements.length) errors.push('Puzzle entries are disconnected.');
    if (!puzzle.placements.some(word => word.direction === 'across') || !puzzle.placements.some(word => word.direction === 'down')) errors.push('Puzzle needs Across and Down entries.');
    for (const direction of ['across', 'down']) {
      const clueWords = puzzle.clues?.[direction] || [];
      if (clueWords.length !== puzzle.placements.filter(word => word.direction === direction).length) errors.push(`${direction} clues do not match the entries.`);
    }
    return { valid: errors.length === 0, errors };
  }

  window.CrosswordValidator = { validateVocabulary, validatePuzzle, categories: CATEGORIES };
})();
