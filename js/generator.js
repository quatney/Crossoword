/* A compact, intersection-first crossword builder. Words are only accepted when every
   shared square agrees and no parallel word is accidentally formed. */
(() => {
  const DIRECTIONS = { across: { dr: 0, dc: 1 }, down: { dr: 1, dc: 0 } };
  const hashSeed = value => {
    let hash = 2166136261;
    for (const char of String(value)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    return hash >>> 0;
  };
  const randomFor = seed => {
    let state = hashSeed(seed) || 1;
    return () => { state += 0x6D2B79F5; let n = state; n = Math.imul(n ^ n >>> 15, n | 1); n ^= n + Math.imul(n ^ n >>> 7, n | 61); return ((n ^ n >>> 14) >>> 0) / 4294967296; };
  };
  const shuffled = (items, random) => {
    const result = items.slice();
    for (let i = result.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [result[i], result[j]] = [result[j], result[i]]; }
    return result;
  };
  const createGrid = size => Array.from({ length: size }, () => Array(size).fill(null));

  function cellAt(grid, row, col) { return row >= 0 && col >= 0 && row < grid.length && col < grid.length ? grid[row][col] : null; }

  function canPlace(grid, entry, row, col, direction) {
    const { dr, dc } = DIRECTIONS[direction], size = grid.length, length = entry.word.length;
    const before = cellAt(grid, row - dr, col - dc);
    const after = cellAt(grid, row + dr * length, col + dc * length);
    if (before || after || row + dr * (length - 1) < 0 || col + dc * (length - 1) < 0 || row + dr * (length - 1) >= size || col + dc * (length - 1) >= size) return null;
    let intersections = 0;
    for (let i = 0; i < length; i++) {
      const r = row + dr * i, c = col + dc * i, current = grid[r][c], letter = entry.word[i];
      if (current && current.letter !== letter) return null;
      if (current) {
        if (!current.directions.some(item => item !== direction)) return null;
        intersections++;
      } else {
        const sideCells = direction === 'across' ? [[r - 1, c], [r + 1, c]] : [[r, c - 1], [r, c + 1]];
        if (sideCells.some(([sr, sc]) => cellAt(grid, sr, sc))) return null;
      }
    }
    return { intersections };
  }

  function commitWord(grid, entry, row, col, direction, number) {
    const { dr, dc } = DIRECTIONS[direction];
    const cells = [];
    for (let i = 0; i < entry.word.length; i++) {
      const r = row + dr * i, c = col + dc * i;
      if (!grid[r][c]) grid[r][c] = { letter: entry.word[i], directions: [], across: null, down: null };
      const cell = grid[r][c];
      cell.directions.push(direction); cell[direction] = number;
      cells.push({ row: r, col: c });
    }
    return { ...entry, direction, number, row, col, cells };
  }

  function build(seed, options = {}) {
    const vocabularyCheck = window.CrosswordValidator.validateVocabulary(window.CROSSWORD_VOCABULARY || []);
    if (!vocabularyCheck.valid || vocabularyCheck.count < 1000) throw new Error('The vocabulary data did not pass validation. Please refresh the page.');
    const difficulty = options.difficulty || 'Easy';
    const size = difficulty === 'Easy' ? 11 : difficulty === 'Medium' ? 13 : 15;
    const targetWords = difficulty === 'Easy' ? 11 : difficulty === 'Medium' ? 15 : 19;
    const random = randomFor(seed);
    let pool = (window.CROSSWORD_VOCABULARY || []).filter(item => item.word.length >= 3 && item.word.length <= size && (!options.category || item.category === options.category) && (item.difficulty === difficulty || (difficulty === 'Easy' && item.difficulty === 'Medium')));
    if (pool.length < 8) pool = (window.CROSSWORD_VOCABULARY || []).filter(item => item.word.length >= 3 && item.word.length <= size && (!options.category || item.category === options.category));
    if (pool.length < 2) throw new Error('There are not enough words to build this puzzle. Try a different category.');

    // Prefer familiar, suitably long seed words so the initial crossing network has room to grow.
    const starterPool = shuffled(pool.filter(item => item.word.length >= Math.min(5, size - 2)), random);
    const starts = starterPool.length ? starterPool : shuffled(pool, random);
    let best = null;
    for (const starter of starts.slice(0, 40)) {
      const grid = createGrid(size), placements = [], used = new Set();
      const startRow = Math.floor(size / 2), startCol = Math.floor((size - starter.word.length) / 2);
      placements.push(commitWord(grid, starter, startRow, startCol, 'across', 1)); used.add(starter.word);
      const candidates = shuffled(pool.filter(item => item.word !== starter.word), random);
      let rounds = 0;
      while (placements.length < targetWords && rounds++ < targetWords * 3) {
        let choice = null;
        const available = candidates.filter(item => !used.has(item.word));
        for (const entry of available) {
          for (const direction of ['down', 'across']) {
            const { dr, dc } = DIRECTIONS[direction];
            const intersections = [];
            for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
              const existing = grid[r][c];
              if (!existing || !existing.directions.some(item => item !== direction)) continue;
              for (let i = 0; i < entry.word.length; i++) if (entry.word[i] === existing.letter) intersections.push([r - dr * i, c - dc * i]);
            }
            for (const [row, col] of intersections) {
              if (row < 0 || col < 0 || row + dr * (entry.word.length - 1) >= size || col + dc * (entry.word.length - 1) >= size) continue;
              const fit = canPlace(grid, entry, row, col, direction);
              if (!fit || fit.intersections < 1) continue;
              const score = fit.intersections * 10 + entry.word.length * 0.15 + random() * 2;
              if (!choice || score > choice.score) choice = { entry, row, col, direction, score };
            }
          }
        }
        if (!choice) break;
        const number = placements.length + 1;
        placements.push(commitWord(grid, choice.entry, choice.row, choice.col, choice.direction, number));
        used.add(choice.entry.word);
      }
      const across = placements.filter(item => item.direction === 'across').length;
      const down = placements.length - across;
      const score = placements.length + Math.min(across, down) * 0.4;
      if (!best || score > best.score) best = { grid, placements, score };
      if (placements.length >= targetWords && across >= 3 && down >= 3) break;
    }
    if (!best || best.placements.length < 6 || !best.placements.some(item => item.direction === 'down')) throw new Error('A connected crossword could not be built. Please try another puzzle.');

    // Derive standard clue numbers from top-left starts, independent of placement order.
    const startsByCell = new Map();
    for (const placement of best.placements) {
      const coordinate = `${placement.row},${placement.col}`;
      if (!startsByCell.has(coordinate)) startsByCell.set(coordinate, []);
      startsByCell.get(coordinate).push(placement);
    }
    let nextNumber = 0;
    for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
      const starts = startsByCell.get(`${row},${col}`);
      if (!starts) continue;
      nextNumber++;
      for (const placement of starts) placement.number = nextNumber;
      best.grid[row][col].number = nextNumber;
    }
    const clues = { across: [], down: [] };
    for (const placement of best.placements) clues[placement.direction].push(placement);
    for (const list of Object.values(clues)) list.sort((a, b) => a.number - b.number);
    const result = { id: String(seed), seed: String(seed), size, difficulty, grid: best.grid, placements: best.placements, clues, totalCells: best.grid.flat().filter(Boolean).length, category: options.category || null };
    const validation = window.CrosswordValidator.validatePuzzle(result);
    if (!validation.valid) throw new Error(`The generated puzzle did not pass validation: ${validation.errors[0]}`);
    return result;
  }

  window.CrosswordGenerator = { build, hashSeed };
})();
