/* An intelligent, quality-scored crossword generator.
   Words are placed when every shared square agrees, no unintended parallel word forms,
   intersections and spatial balance are maximized, and repetitive vocabulary is avoided. */
(() => {
  const DIRECTIONS = { across: { dr: 0, dc: 1 }, down: { dr: 1, dc: 0 } };
  const COMMON_LETTERS = new Set(["E", "A", "R", "T", "S", "L", "N", "O", "I", "D"]);

  const hashSeed = value => {
    let hash = 2166136261;
    for (const char of String(value)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    return hash >>> 0;
  };

  const randomFor = seed => {
    let state = hashSeed(seed) || 1;
    return () => {
      state += 0x6D2B79F5;
      let n = state;
      n = Math.imul(n ^ (n >>> 15), n | 1);
      n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
      return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
    };
  };

  const shuffled = (items, random) => {
    const result = items.slice();
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  };

  const createGrid = size => Array.from({ length: size }, () => Array(size).fill(null));

  function cellAt(grid, row, col) {
    return row >= 0 && col >= 0 && row < grid.length && col < grid.length ? grid[row][col] : null;
  }

  function letterConnectivityScore(word) {
    let score = 0;
    const seen = new Set();
    for (const ch of word) {
      if (COMMON_LETTERS.has(ch)) score += seen.has(ch) ? 0.35 : 0.85;
      seen.add(ch);
    }
    return score;
  }

  function localNeighborhoodDensity(grid, row, col, direction, length) {
    const { dr, dc } = DIRECTIONS[direction];
    const size = grid.length;
    const rMin = Math.max(0, Math.min(row, row + dr * (length - 1)) - 1);
    const rMax = Math.min(size - 1, Math.max(row, row + dr * (length - 1)) + 1);
    const cMin = Math.max(0, Math.min(col, col + dc * (length - 1)) - 1);
    const cMax = Math.min(size - 1, Math.max(col, col + dc * (length - 1)) + 1);
    let filled = 0;
    let total = 0;
    for (let r = rMin; r <= rMax; r++) {
      for (let c = cMin; c <= cMax; c++) {
        total++;
        if (grid[r][c]) filled++;
      }
    }
    return total ? filled / total : 0;
  }

  function canPlace(grid, entry, row, col, direction) {
    const { dr, dc } = DIRECTIONS[direction];
    const size = grid.length;
    const length = entry.word.length;
    const before = cellAt(grid, row - dr, col - dc);
    const after = cellAt(grid, row + dr * length, col + dc * length);
    if (
      before ||
      after ||
      row < 0 ||
      col < 0 ||
      row + dr * (length - 1) < 0 ||
      col + dc * (length - 1) < 0 ||
      row + dr * (length - 1) >= size ||
      col + dc * (length - 1) >= size
    ) {
      return null;
    }

    let intersections = 0;
    for (let i = 0; i < length; i++) {
      const r = row + dr * i;
      const c = col + dc * i;
      const current = grid[r][c];
      const letter = entry.word[i];
      if (current && current.letter !== letter) return null;
      if (current) {
        if (!current.directions.some(item => item !== direction)) return null;
        intersections++;
      } else {
        const sideCells = direction === "across" ? [[r - 1, c], [r + 1, c]] : [[r, c - 1], [r, c + 1]];
        if (sideCells.some(([sr, sc]) => cellAt(grid, sr, sc))) return null;
      }
    }
    return { intersections };
  }

  function commitWord(grid, entry, row, col, direction, number) {
    const { dr, dc } = DIRECTIONS[direction];
    const cells = [];
    for (let i = 0; i < entry.word.length; i++) {
      const r = row + dr * i;
      const c = col + dc * i;
      if (!grid[r][c]) grid[r][c] = { letter: entry.word[i], directions: [], across: null, down: null };
      const cell = grid[r][c];
      cell.directions.push(direction);
      cell[direction] = number;
      cells.push({ row: r, col: c });
    }
    return { ...entry, direction, number, row, col, cells };
  }

  function lengthBucket(len) {
    if (len <= 4) return "short";
    if (len <= 7) return "medium";
    return "long";
  }

  function evaluatePuzzleQuality(grid, placements, options = {}) {
    const size = grid.length;
    const totalWords = placements.length;
    if (!totalWords) return { score: 0, sharedCells: 0, avgIntersections: 0, quadrantBalance: 0, lengthSpread: 0, freshRatio: 0, difficultyMatchRatio: 0 };

    const avoidSet = options.avoidWords instanceof Set
      ? options.avoidWords
      : new Set(Array.isArray(options.avoidWords) ? options.avoidWords : []);
    const targetDifficulty = options.difficulty || "Medium";
    const targetWords = options.targetWords || totalWords;

    let sharedCells = 0;
    const quadrants = [0, 0, 0, 0];
    const mid = size / 2;

    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const cell = grid[r][c];
        if (!cell) continue;
        if (cell.directions.length >= 2) sharedCells++;
        const qIndex = (r < mid ? 0 : 2) + (c < mid ? 0 : 1);
        quadrants[qIndex]++;
      }
    }

    const avgIntersections = (sharedCells * 2) / totalWords;
    const maxQ = Math.max(...quadrants, 1);
    const minQ = Math.min(...quadrants);
    const quadrantBalance = minQ / maxQ;

    const across = placements.filter(p => p.direction === "across").length;
    const down = totalWords - across;
    const directionBalance = Math.max(across, down) ? Math.min(across, down) / Math.max(across, down) : 0;

    const buckets = { short: 0, medium: 0, long: 0 };
    let freshCount = 0;
    let diffMatchCount = 0;
    const categoryCounts = new Map();

    for (const p of placements) {
      buckets[lengthBucket(p.word.length)]++;
      if (!avoidSet.has(p.word)) freshCount++;
      if (p.difficulty === targetDifficulty) diffMatchCount++;
      if (p.category) categoryCounts.set(p.category, (categoryCounts.get(p.category) || 0) + 1);
    }

    const shortRatio = buckets.short / totalWords;
    const mediumRatio = buckets.medium / totalWords;
    const longRatio = buckets.long / totalWords;
    // Reward presence of all length buckets without over-relying on 3-letter filler
    const bucketPresence = (buckets.short > 0 ? 1 : 0) + (buckets.medium > 0 ? 1 : 0) + (buckets.long > 0 ? 1 : 0);
    const fillerPenalty = shortRatio > 0.65 ? (shortRatio - 0.65) * 30 : 0;
    const lengthSpread = Math.max(0, bucketPresence * 6 + mediumRatio * 8 + longRatio * 6 - fillerPenalty);

    const freshRatio = freshCount / totalWords;
    const difficultyMatchRatio = diffMatchCount / totalWords;
    const categoryVariety = options.category ? 1 : Math.min(1, categoryCounts.size / Math.min(6, totalWords));
    const completionRatio = Math.min(1, totalWords / Math.max(1, targetWords));

    const score =
      completionRatio * 28 +
      avgIntersections * 14 +
      quadrantBalance * 16 +
      directionBalance * 12 +
      lengthSpread +
      freshRatio * 14 +
      difficultyMatchRatio * 10 +
      categoryVariety * 6;

    return {
      score: Math.round(score * 100) / 100,
      sharedCells,
      avgIntersections: Math.round(avgIntersections * 100) / 100,
      quadrantBalance: Math.round(quadrantBalance * 100) / 100,
      directionBalance: Math.round(directionBalance * 100) / 100,
      lengthSpread: Math.round(lengthSpread * 100) / 100,
      freshRatio: Math.round(freshRatio * 100) / 100,
      difficultyMatchRatio: Math.round(difficultyMatchRatio * 100) / 100,
    };
  }

  function build(seed, options = {}) {
    const vocabulary = window.CROSSWORD_VOCABULARY || [];
    const vocabularyCheck = window.CrosswordValidator.validateVocabulary(vocabulary);
    if (!vocabularyCheck.valid || vocabularyCheck.count < 1000) {
      throw new Error("The vocabulary data did not pass validation. Please refresh the page.");
    }

    const difficulty = ["Easy", "Medium", "Hard"].includes(options.difficulty) ? options.difficulty : "Easy";
    const size = difficulty === "Easy" ? 11 : difficulty === "Medium" ? 13 : 15;
    const targetWords = difficulty === "Easy" ? 11 : difficulty === "Medium" ? 15 : 19;
    const random = randomFor(seed);

    const avoidSet = new Set(Array.isArray(options.avoidWords) ? options.avoidWords : []);
    const weakSet = new Set(Array.isArray(options.weakCategories) ? options.weakCategories : []);

    const matchesCategory = item => !options.category || item.category === options.category;
    const matchesDifficulty = item => {
      if (difficulty === "Easy") return item.difficulty === "Easy" || item.difficulty === "Medium";
      if (difficulty === "Medium") return item.difficulty === "Medium" || item.difficulty === "Easy" || item.difficulty === "Hard";
      return item.difficulty === "Hard" || item.difficulty === "Medium";
    };

    let pool = vocabulary.filter(item =>
      item.word.length >= 3 &&
      item.word.length <= size &&
      matchesCategory(item) &&
      matchesDifficulty(item)
    );
    if (pool.length < 18) {
      pool = vocabulary.filter(item => item.word.length >= 3 && item.word.length <= size && matchesCategory(item));
    }
    if (pool.length < 2) {
      throw new Error("There are not enough words to build this puzzle. Try a different category.");
    }

    // Separate fresh words from recently played words to avoid repetition
    const freshPool = pool.filter(item => !avoidSet.has(item.word));
    const repeatPool = pool.filter(item => avoidSet.has(item.word));

    // Order candidates so matching-difficulty & fresh words are explored first while keeping deterministic randomness
    const prioritize = list => {
      const exactDiff = shuffled(list.filter(item => item.difficulty === difficulty), random);
      const otherDiff = shuffled(list.filter(item => item.difficulty !== difficulty), random);
      return [...exactDiff, ...otherDiff];
    };

    const orderedCandidates = freshPool.length >= targetWords * 2
      ? [...prioritize(freshPool).slice(0, 140), ...prioritize(repeatPool).slice(0, 30)]
      : [...prioritize(freshPool), ...prioritize(repeatPool)];

    const starterPool = orderedCandidates.filter(item =>
      item.word.length >= Math.min(5, size - 2) && item.word.length <= Math.min(9, size - 2)
    );
    const starts = (starterPool.length ? starterPool : orderedCandidates).slice(0, 24);

    let best = null;
    let validFullCandidates = 0;

    for (const starter of starts) {
      const grid = createGrid(size);
      const placements = [];
      const used = new Set();
      const usedCategories = new Map();

      const startRow = Math.floor(size / 2);
      const startCol = Math.floor((size - starter.word.length) / 2);
      placements.push(commitWord(grid, starter, startRow, startCol, "across", 1));
      used.add(starter.word);
      if (starter.category) usedCategories.set(starter.category, 1);

      const candidates = orderedCandidates.filter(item => item.word !== starter.word);
      let rounds = 0;

      while (placements.length < targetWords && rounds++ < targetWords * 3) {
        let choice = null;
        const bucketCounts = { short: 0, medium: 0, long: 0 };
        for (const p of placements) bucketCounts[lengthBucket(p.word.length)]++;

        // Index occupied grid squares by letter and available orthogonal direction once per round.
        const anchorsByLetter = new Map();
        for (let r = 0; r < size; r++) {
          for (let c = 0; c < size; c++) {
            const existing = grid[r][c];
            if (!existing) continue;
            const list = anchorsByLetter.get(existing.letter) || [];
            list.push({ r, c, directions: existing.directions });
            anchorsByLetter.set(existing.letter, list);
          }
        }

        for (const entry of candidates) {
          if (used.has(entry.word)) continue;

          const entryBucket = lengthBucket(entry.word.length);
          const needMoreOfBucket =
            (entryBucket === "medium" && bucketCounts.medium < Math.ceil(targetWords * 0.45)) ||
            (entryBucket === "long" && difficulty !== "Easy" && bucketCounts.long < Math.ceil(targetWords * 0.2));
          const tooManyShort = entryBucket === "short" && bucketCounts.short >= Math.ceil(targetWords * 0.45);

          const freshBonus = avoidSet.has(entry.word) ? -14 : 5;
          const diffBonus = entry.difficulty === difficulty ? 4 : 0;
          const catCount = entry.category ? (usedCategories.get(entry.category) || 0) : 0;
          const varietyBonus = options.category ? 0 : (catCount === 0 ? 3 : -catCount * 1.2);
          const practiceBonus = !options.category && entry.category && weakSet.has(entry.category) ? 2 : 0;
          const lengthBalanceBonus = needMoreOfBucket ? 3.5 : (tooManyShort ? -3.5 : 0);
          const connectivity = letterConnectivityScore(entry.word);

          for (let i = 0; i < entry.word.length; i++) {
            const anchors = anchorsByLetter.get(entry.word[i]);
            if (!anchors) continue;

            for (const anchor of anchors) {
              for (const direction of ["down", "across"]) {
                if (!anchor.directions.some(item => item !== direction)) continue;
                const { dr, dc } = DIRECTIONS[direction];
                const row = anchor.r - dr * i;
                const col = anchor.c - dc * i;
                const fit = canPlace(grid, entry, row, col, direction);
                if (!fit || fit.intersections < 1) continue;

                const density = localNeighborhoodDensity(grid, row, col, direction, entry.word.length);
                const overcrowdingPenalty = density > 0.58 ? (density - 0.58) * 18 : 0;

                const score =
                  fit.intersections * 14 +
                  freshBonus +
                  diffBonus +
                  varietyBonus +
                  practiceBonus +
                  lengthBalanceBonus +
                  connectivity -
                  overcrowdingPenalty +
                  random() * 1.5;

                if (!choice || score > choice.score) {
                  choice = { entry, row, col, direction, score };
                }
              }
            }
          }
        }

        if (!choice) break;
        const number = placements.length + 1;
        placements.push(commitWord(grid, choice.entry, choice.row, choice.col, choice.direction, number));
        used.add(choice.entry.word);
        if (choice.entry.category) {
          usedCategories.set(choice.entry.category, (usedCategories.get(choice.entry.category) || 0) + 1);
        }
      }

      const across = placements.filter(item => item.direction === "across").length;
      const down = placements.length - across;
      if (placements.length < 6 || across < 2 || down < 2) continue;

      const quality = evaluatePuzzleQuality(grid, placements, {
        difficulty,
        category: options.category || null,
        avoidWords: avoidSet,
        targetWords,
      });

      if (!best || quality.score > best.quality.score) {
        best = { grid, placements, quality };
      }

      if (placements.length >= targetWords && across >= 3 && down >= 3) {
        validFullCandidates++;
        if (validFullCandidates >= 6) break;
      }
    }

    if (!best || best.placements.length < 6 || !best.placements.some(item => item.direction === "down")) {
      throw new Error("A connected crossword could not be built. Please try another puzzle.");
    }

    // Derive standard clue numbers from top-left starts, independent of placement order.
    const startsByCell = new Map();
    for (const placement of best.placements) {
      const coordinate = `${placement.row},${placement.col}`;
      if (!startsByCell.has(coordinate)) startsByCell.set(coordinate, []);
      startsByCell.get(coordinate).push(placement);
    }
    let nextNumber = 0;
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const startsAtCell = startsByCell.get(`${row},${col}`);
        if (!startsAtCell) continue;
        nextNumber++;
        for (const placement of startsAtCell) placement.number = nextNumber;
        best.grid[row][col].number = nextNumber;
      }
    }

    const clues = { across: [], down: [] };
    for (const placement of best.placements) clues[placement.direction].push(placement);
    for (const list of Object.values(clues)) list.sort((a, b) => a.number - b.number);

    const result = {
      id: String(seed),
      seed: String(seed),
      size,
      difficulty,
      grid: best.grid,
      placements: best.placements,
      clues,
      totalCells: best.grid.flat().filter(Boolean).length,
      category: options.category || null,
      quality: best.quality,
    };

    const validation = window.CrosswordValidator.validatePuzzle(result);
    if (!validation.valid) {
      throw new Error(`The generated puzzle did not pass validation: ${validation.errors[0]}`);
    }
    return result;
  }

  window.CrosswordGenerator = { build, hashSeed, evaluatePuzzleQuality };
})();
