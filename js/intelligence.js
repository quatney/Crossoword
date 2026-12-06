(() => {
  const DIFFICULTY_LEVELS = ["Easy", "Medium", "Hard"];
  const EXPECTED_SECONDS_PER_WORD = { Easy: 26, Medium: 36, Hard: 48 };
  const DIFFICULTY_ANCHOR = { Easy: 34, Medium: 58, Hard: 82 };
  const STOPWORDS = new Set([
    "a", "an", "the", "of", "in", "on", "at", "to", "for", "with", "by", "from",
    "or", "and", "that", "which", "who", "whom", "is", "are", "was", "were",
    "be", "been", "being", "as", "into", "one", "something", "someone", "person",
    "object", "thing", "act", "state", "quality", "having", "made", "used",
  ]);

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  function ensurePlayerModel(model) {
    const sanitized = window.CrosswordStorage?.sanitizePlayerModel
      ? window.CrosswordStorage.sanitizePlayerModel(model)
      : {
          skillScore: 35,
          recommendedDifficulty: "Easy",
          categoryStats: {},
          recentWords: [],
          recentCategories: [],
          recentSeeds: [],
          wordStruggleHistory: {},
          clueSolveTimes: [],
          ...(model || {}),
        };
    if (model && typeof model === "object") {
      Object.assign(model, sanitized);
      return model;
    }
    return sanitized;
  }

  function recordPuzzlePerformance(rawModel, summary = {}) {
    const model = ensurePlayerModel(rawModel);
    const difficulty = DIFFICULTY_LEVELS.includes(summary.difficulty) ? summary.difficulty : "Easy";
    const placements = Array.isArray(summary.placements) ? summary.placements : [];
    const totalWords = Math.max(1, placements.length);
    const wordObs = Array.isArray(summary.wordObservations) && summary.wordObservations.length
      ? summary.wordObservations
      : placements.map(item => ({
          word: item.word,
          category: item.category || "General Knowledge",
          solveSeconds: Math.max(4, Math.round((summary.elapsedSeconds || totalWords * 25) / totalWords)),
          mistakes: 0,
          hints: 0,
          unassisted: (summary.mistakes || 0) === 0 && (summary.hintsUsed || 0) === 0,
        }));

    const unassistedCount = wordObs.filter(w => w.unassisted).length;
    const unassistedRatio = clamp(unassistedCount / Math.max(1, wordObs.length), 0, 1);

    const totalObsSeconds = wordObs.reduce((acc, w) => acc + Math.max(1, Number(w.solveSeconds) || 0), 0);
    const avgWordSeconds = summary.elapsedSeconds > 0
      ? summary.elapsedSeconds / totalWords
      : totalObsSeconds / Math.max(1, wordObs.length);

    const expectedSec = EXPECTED_SECONDS_PER_WORD[difficulty] || 32;
    const speedFactor = clamp((expectedSec / Math.max(5, avgWordSeconds)) - 1, -0.5, 0.5);

    const mistakes = Math.max(0, Number(summary.mistakes) || 0);
    const hintsUsed = Math.max(0, Number(summary.hintsUsed) || 0);
    const mistakeRate = mistakes / totalWords;
    const hintRate = hintsUsed / totalWords;
    const penalty = Math.min(24, mistakeRate * 6 + hintRate * 8);

    const anchor = DIFFICULTY_ANCHOR[difficulty] || 34;
    const puzzleRating = clamp(
      Math.round(anchor + (unassistedRatio - 0.6) * 30 + speedFactor * 18 - penalty),
      5,
      98
    );

    // Gradual exponential moving average prevents sudden difficulty spikes.
    model.skillScore = clamp(Math.round(model.skillScore * 0.65 + puzzleRating * 0.35), 0, 100);

    const prevDifficulty = model.recommendedDifficulty;
    let nextDifficulty = prevDifficulty;
    if (prevDifficulty === "Easy" && model.skillScore >= 46) {
      nextDifficulty = "Medium";
    } else if (prevDifficulty === "Medium") {
      if (model.skillScore <= 36) nextDifficulty = "Easy";
      else if (model.skillScore >= 70) nextDifficulty = "Hard";
    } else if (prevDifficulty === "Hard" && model.skillScore <= 60) {
      nextDifficulty = "Medium";
    }
    model.recommendedDifficulty = nextDifficulty;

    // Update category performance statistics and word struggle history
    for (const obs of wordObs) {
      const cat = obs.category || "General Knowledge";
      if (!model.categoryStats[cat]) {
        model.categoryStats[cat] = { solved: 0, mistakes: 0, hints: 0, totalSeconds: 0 };
      }
      const stat = model.categoryStats[cat];
      stat.solved += 1;
      stat.mistakes += Math.max(0, Number(obs.mistakes) || 0);
      stat.hints += Math.max(0, Number(obs.hints) || 0);
      stat.totalSeconds += Math.max(1, Number(obs.solveSeconds) || 10);

      if (obs.solveSeconds > 0) {
        model.clueSolveTimes.push(Math.round(obs.solveSeconds));
      }

      if (obs.word && (obs.mistakes > 0 || obs.hints > 0)) {
        const prev = model.wordStruggleHistory[obs.word] || { mistakes: 0, hints: 0 };
        model.wordStruggleHistory[obs.word] = {
          mistakes: prev.mistakes + (obs.mistakes || 0),
          hints: prev.hints + (obs.hints || 0),
        };
      }
    }

    // Track recent words & categories to avoid repetition
    const wordSet = new Set(model.recentWords);
    for (const p of placements) {
      if (p?.word && !wordSet.has(p.word)) {
        model.recentWords.push(p.word);
        wordSet.add(p.word);
      } else if (p?.word) {
        // Move to most recent
        model.recentWords = model.recentWords.filter(w => w !== p.word);
        model.recentWords.push(p.word);
      }
    }
    model.recentWords = model.recentWords.slice(-90);
    model.clueSolveTimes = model.clueSolveTimes.slice(-40);

    if (summary.category !== undefined) {
      model.recentCategories = [...model.recentCategories, summary.category || null].slice(-6);
    }
    if (summary.seed) {
      model.recentSeeds = [...model.recentSeeds, String(summary.seed)].slice(-10);
    }

    // Prune wordStruggleHistory to 120 most recent keys
    const struggleKeys = Object.keys(model.wordStruggleHistory);
    if (struggleKeys.length > 120) {
      for (const oldKey of struggleKeys.slice(0, struggleKeys.length - 120)) {
        delete model.wordStruggleHistory[oldKey];
      }
    }

    return {
      model,
      skillScore: model.skillScore,
      previousDifficulty: prevDifficulty,
      recommendedDifficulty: nextDifficulty,
      puzzleRating,
      unassistedRatio,
      avgWordSeconds: Math.round(avgWordSeconds * 10) / 10,
    };
  }

  function analyzePlayerProfile(rawModel, statistics = {}) {
    const model = ensurePlayerModel(rawModel);
    const categoryEntries = Object.entries(model.categoryStats || {}).map(([category, data]) => {
      const solved = Math.max(1, data.solved || 0);
      const burden = ((data.mistakes || 0) + (data.hints || 0) * 1.25) / solved;
      const avgSec = (data.totalSeconds || 0) / solved;
      return { category, solved: data.solved || 0, burden, avgSec };
    });

    const qualified = categoryEntries.filter(entry => entry.solved >= 2);
    const strongCategories = qualified
      .filter(entry => entry.burden <= 0.45)
      .sort((a, b) => a.burden - b.burden || a.avgSec - b.avgSec)
      .map(entry => entry.category);

    const weakCategories = qualified
      .filter(entry => entry.burden >= 0.75)
      .sort((a, b) => b.burden - a.burden || b.avgSec - a.avgSec)
      .map(entry => entry.category);

    const times = model.clueSolveTimes || [];
    const averageClueSeconds = times.length
      ? Math.round((times.reduce((a, b) => a + b, 0) / times.length) * 10) / 10
      : null;

    const totalWords = Math.max(1, Number(statistics?.correctWords) || 0);
    const totalHints = Math.max(0, Number(statistics?.hintsUsed) || 0);
    const hintRatio = statistics?.completed ? totalHints / totalWords : 0;
    const hintDependence = hintRatio >= 0.3 ? "High" : hintRatio >= 0.12 ? "Moderate" : "Low";

    return {
      skillScore: model.skillScore,
      recommendedDifficulty: model.recommendedDifficulty,
      strongCategories,
      weakCategories,
      averageClueSeconds,
      hintDependence,
      recentWordsCount: model.recentWords.length,
    };
  }

  function planNextPuzzle(rawModel, preferences = {}, availableCategories = [], recentCategoryOverride = null) {
    const model = ensurePlayerModel(rawModel);
    const profile = analyzePlayerProfile(model);
    const preferredDiff = preferences.difficulty || "Auto";
    const difficulty = preferredDiff === "Auto"
      ? model.recommendedDifficulty
      : (DIFFICULTY_LEVELS.includes(preferredDiff) ? preferredDiff : model.recommendedDifficulty);

    let category = preferences.category || "";
    let selectionReason = "Custom category";

    if (!category) {
      const recentCats = recentCategoryOverride || model.recentCategories || [];
      const lastCat = recentCats[recentCats.length - 1];
      const prevCat = recentCats[recentCats.length - 2];

      // Build candidate pool: mixed (empty string) plus available categories
      const candidates = ["", ...availableCategories];
      const scored = candidates.map(cat => {
        let weight = cat === "" ? 1.6 : 1.0;
        if (cat === lastCat) weight -= 1.8;
        else if (cat === prevCat) weight -= 0.8;

        const stat = cat ? model.categoryStats[cat] : null;
        if (!stat && cat) {
          // Encourage exploring unseen categories
          weight += 0.65;
        } else if (cat && profile.weakCategories.includes(cat)) {
          // Gentle targeted practice without spamming
          weight += 0.5;
        } else if (cat && profile.strongCategories.includes(cat)) {
          weight += 0.25;
        }
        return { cat, weight };
      });

      scored.sort((a, b) => b.weight - a.weight);
      const nonRepeating = scored.filter(item => item.cat !== lastCat);
      const poolToRotate = nonRepeating.length ? nonRepeating : scored;
      // Deterministic yet varied rotation among top candidates based on play count & recent seeds
      const topSlice = poolToRotate.slice(0, Math.min(4, poolToRotate.length));
      const index = (model.recentSeeds.length + model.recentWords.length) % topSlice.length;
      category = topSlice[index].cat;

      if (!category) selectionReason = "Balanced mixed topics";
      else if (profile.weakCategories.includes(category)) selectionReason = `Practice focus: ${category}`;
      else if (!model.categoryStats[category]) selectionReason = `Fresh topic: ${category}`;
      else selectionReason = `Topic variety: ${category}`;
    }

    const recentSeedSet = new Set(model.recentSeeds || []);
    let seed = `${difficulty.toLowerCase()}-${category || "mixed"}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let guard = 0;
    while (recentSeedSet.has(seed) && guard++ < 5) {
      seed = `${seed}-${guard}`;
    }

    return {
      seed,
      difficulty,
      isAdaptiveDifficulty: preferredDiff === "Auto",
      category,
      avoidWords: model.recentWords.slice(),
      weakCategories: profile.weakCategories,
      strongCategories: profile.strongCategories,
      selectionReason,
    };
  }

  function findCrossingPlacements(puzzle, word) {
    if (!puzzle?.placements || !word) return [];
    const coordSet = new Set(word.cells.map(c => `${c.row},${c.col}`));
    return puzzle.placements.filter(other =>
      other !== word &&
      other.direction !== word.direction &&
      other.cells.some(c => coordSet.has(`${c.row},${c.col}`))
    );
  }

  function analyzeWordEntry(puzzle, word, answers, wordState = {}) {
    if (!puzzle || !word || !Array.isArray(answers)) {
      return { status: "empty", shouldCountMistake: false, hasConflicts: false, mismatches: [], message: "Select a clue first." };
    }

    const mismatches = [];
    let filledCount = 0;

    word.cells.forEach((cell, index) => {
      const entered = (answers[cell.row]?.[cell.col] || "").toUpperCase();
      if (entered) {
        filledCount++;
        if (entered !== word.word[index]) {
          mismatches.push({
            index,
            position: index + 1,
            row: cell.row,
            col: cell.col,
            entered,
            expected: word.word[index],
          });
        }
      }
    });

    if (filledCount === 0) {
      return {
        status: "empty",
        shouldCountMistake: false,
        hasConflicts: false,
        mismatches: [],
        conflicts: [],
        message: "Enter at least one letter to check this word.",
      };
    }

    if (mismatches.length === 0 && filledCount === word.word.length) {
      return {
        status: "correct",
        shouldCountMistake: false,
        hasConflicts: false,
        mismatches: [],
        conflicts: [],
        message: "That word is correct.",
      };
    }

    const crossings = findCrossingPlacements(puzzle, word);

    if (mismatches.length === 0) {
      const remaining = word.word.length - filledCount;
      const helpfulCross = crossings.find(other =>
        other.cells.some(c => !(answers[c.row]?.[c.col])) === false
      );
      const hintTip = helpfulCross
        ? ` (${helpfulCross.number} ${helpfulCross.direction} is complete and confirms its crossing.)`
        : "";
      return {
        status: "partial_correct",
        shouldCountMistake: false,
        hasConflicts: false,
        mismatches: [],
        conflicts: [],
        message: `So far so good — ${remaining} ${remaining === 1 ? "letter" : "letters"} left.${hintTip}`,
      };
    }

    // Detect conflicts with intersecting words
    const conflicts = [];
    for (const m of mismatches) {
      const cross = crossings.find(other =>
        other.cells.some(c => c.row === m.row && c.col === m.col)
      );
      if (!cross) continue;
      const crossFilled = cross.cells.filter(c => Boolean(answers[c.row]?.[c.col])).length;
      const crossIndex = cross.cells.findIndex(c => c.row === m.row && c.col === m.col);
      const breaksCross = crossIndex >= 0 && m.entered !== cross.word[crossIndex];
      if (breaksCross && crossFilled >= 2) {
        conflicts.push({
          position: m.position,
          entered: m.entered,
          crossingLabel: `${cross.number} ${cross.direction === "across" ? "Across" : "Down"}`,
          crossingFilled: crossFilled,
        });
      }
    }

    // Detect transposed/nearby letters (right letter, wrong slot)
    const nearbyMatches = mismatches.filter(m => {
      const left = m.index > 0 && word.word[m.index - 1] === m.entered;
      const right = m.index < word.word.length - 1 && word.word[m.index + 1] === m.entered;
      return left || right;
    });

    const priorMistakes = Number(wordState.mistakeChecks || 0);
    const repeatedStruggle = priorMistakes >= 1;

    let message = "";
    let detail = "";

    if (conflicts.length > 0) {
      const first = conflicts[0];
      message = `${mismatches.length} ${mismatches.length === 1 ? "letter conflicts" : "letters conflict"} with ${first.crossingLabel}.`;
      detail = `Letter ${first.position} ("${first.entered}") clashes with the crossing entry at ${first.crossingLabel}.`;
    } else if (nearbyMatches.length > 0) {
      message = `${mismatches.length} ${mismatches.length === 1 ? "letter doesn’t" : "letters don’t"} fit yet — check letter order.`;
      detail = `Letter ${nearbyMatches[0].position} ("${nearbyMatches[0].entered}") belongs nearby in the word, not in slot ${nearbyMatches[0].position}.`;
    } else {
      message = `${mismatches.length} ${mismatches.length === 1 ? "letter doesn’t" : "letters don’t"} fit this clue yet.`;
      detail = `Position${mismatches.length > 1 ? "s" : ""} ${mismatches.map(m => m.position).join(", ")} ${mismatches.length > 1 ? "need" : "needs"} another look.`;
    }

    if (repeatedStruggle) {
      const crossLabels = crossings.slice(0, 2).map(c => `${c.number} ${c.direction}`).join(" or ");
      detail += crossLabels
        ? ` You’ve checked this word a few times — try crossing clues (${crossLabels}) or use Hint.`
        : " You’ve checked this word a few times — try Hint for a fresh angle.";
    }

    return {
      status: "incorrect",
      shouldCountMistake: true,
      hasConflicts: conflicts.length > 0,
      repeatedStruggle,
      mismatches,
      conflicts,
      nearbyMatches,
      message,
      detail,
    };
  }

  function extractClueKeywords(clue) {
    return String(clue || "")
      .toLowerCase()
      .replace(/[^a-z\s]/g, " ")
      .split(/\s+/)
      .filter(w => w.length >= 3 && !STOPWORDS.has(w))
      .slice(0, 4);
  }

  function describeWordStructure(word, clue) {
    const cues = [];
    const lowerClue = String(clue || "").toLowerCase();
    if (word.endsWith("TION") || word.endsWith("SION")) cues.push("an abstract process or state (-TION/-SION ending)");
    else if (word.endsWith("OLOGY")) cues.push("a field of study (-OLOGY ending)");
    else if (word.endsWith("MENT")) cues.push("a noun formed from an action (-MENT ending)");
    else if (word.endsWith("NESS")) cues.push("a state or quality (-NESS ending)");
    else if (word.endsWith("ABLE") || word.endsWith("IBLE")) cues.push("a capability or adjective");
    else if (word.endsWith("ING")) cues.push("an ongoing action or gerund");
    else if (word.endsWith("ER") || word.endsWith("OR")) cues.push("a person, role, or device that performs an action");
    else if (word.endsWith("S") && !word.endsWith("SS") && !word.endsWith("US") && (lowerClue.includes("plural") || /\b(two|many|multiple|items|things|people|animals)\b/.test(lowerClue))) {
      cues.push("a plural form");
    }

    for (let i = 0; i < word.length - 1; i++) {
      if (word[i] === word[i + 1]) {
        cues.push(`contains a double letter pair`);
        break;
      }
    }
    return cues;
  }

  function buildMaskedSkeleton(word, pattern, revealFraction = 0.5) {
    const chars = word.split("");
    const shown = new Set();
    for (let i = 0; i < chars.length; i++) {
      if (pattern[i] === chars[i]) shown.add(i);
    }
    const maxAllowedVisible = chars.length <= 3 ? 2 : Math.max(2, chars.length - 2);
    const targetVisible = Math.min(maxAllowedVisible, Math.max(2, Math.ceil(chars.length * revealFraction)));
    const priorityOrder = [0, chars.length - 1];
    for (let i = 1; i < chars.length - 1; i++) {
      if ("AEIOU".includes(chars[i])) priorityOrder.push(i);
    }
    for (let i = 1; i < chars.length - 1; i++) {
      if (!priorityOrder.includes(i)) priorityOrder.push(i);
    }
    for (const idx of priorityOrder) {
      if (shown.size >= targetVisible) break;
      shown.add(idx);
    }
    return chars.map((ch, idx) => (shown.has(idx) ? ch : "_")).join(" ");
  }

  function generateRuleBasedHint(puzzle, item, answers, options = {}) {
    if (!item || !item.word) {
      return { tier: 1, label: "Hint 1/3", text: "Select a clue square first to get a tailored hint." };
    }

    const tier = [1, 2, 3].includes(Number(options.tier)) ? Number(options.tier) : 1;
    const word = item.word;
    const length = word.length;
    const difficulty = options.difficulty || puzzle?.difficulty || "Medium";
    const previousMistakes = Math.max(0, Number(options.previousMistakes) || 0);
    const pattern = item.cells
      ? item.cells.map(c => (answers?.[c.row]?.[c.col] || "_").toUpperCase()).join("")
      : "_".repeat(length);

    const analysis = answers ? analyzeWordEntry(puzzle, item, answers, { mistakeChecks: previousMistakes }) : {
      status: "empty",
      mismatches: [],
      conflicts: [],
    };
    const mismatches = analysis.mismatches || [];
    const crossings = findCrossingPlacements(puzzle, item);
    const vowelCount = word.split("").filter(ch => "AEIOU".includes(ch)).length;
    const structureCues = describeWordStructure(word, item.clue);
    const keywords = extractClueKeywords(item.clue);

    if (tier === 1) {
      const parts = [];
      if (mismatches.length > 0) {
        parts.push(`Heads up: ${mismatches.length} entered ${mismatches.length === 1 ? "letter" : "letters"} (pos ${mismatches.map(m => m.position).join(", ")}) doesn’t fit yet.`);
      } else if (previousMistakes > 0) {
        parts.push("Stepping back for a fresh angle:");
      }

      const domain = item.category && item.category !== "General Knowledge"
        ? `Think within ${item.category}.`
        : "Look at the core definition in the clue.";
      parts.push(domain);

      const vowelNote = `${length} letters with ${vowelCount} ${vowelCount === 1 ? "vowel" : "vowels"}`;
      if (structureCues.length > 0) {
        parts.push(`It’s ${vowelNote} and ${structureCues[0]}.`);
      } else if (keywords.length > 0) {
        parts.push(`It’s ${vowelNote} tied closely to "${keywords.slice(0, 2).join(" ")}".`);
      } else {
        parts.push(`It’s ${vowelNote}.`);
      }

      return { tier: 1, label: "Hint 1/3", text: parts.join(" ") };
    }

    if (tier === 2) {
      const parts = [];
      if (mismatches.length > 0) {
        if (analysis.conflicts?.length) {
          parts.push(`Slot ${analysis.conflicts[0].position} clashes with ${analysis.conflicts[0].crossingLabel}.`);
        } else {
          parts.push(`Recheck slot${mismatches.length > 1 ? "s" : ""} ${mismatches.map(m => m.position).join(", ")} first.`);
        }
      }

      const blankIndices = [];
      for (let i = 0; i < length; i++) {
        if (pattern[i] !== word[i]) blankIndices.push(i);
      }

      if (difficulty === "Hard") {
        // Hard mode keeps exact letters scarcer: give C/V rhythm + crossing guidance
        const cvPattern = word.split("").map(ch => ("AEIOU".includes(ch) ? "V" : "C")).join("-");
        parts.push(`Vowel-consonant pattern: ${cvPattern}.`);
        if (structureCues[0]) parts.push(`Structure: ${structureCues[0]}.`);
      } else if (blankIndices.length > 1) {
        // Reveal 1 strategic anchor letter that isn't already known
        const anchorIdx = blankIndices.includes(0)
          ? 0
          : (blankIndices.find(i => "AEIOU".includes(word[i])) ?? blankIndices[0]);
        const posLabel = anchorIdx === 0 ? "Starts with" : (anchorIdx === length - 1 ? "Ends with" : `Letter ${anchorIdx + 1} is`);
        parts.push(`${posLabel} "${word[anchorIdx]}".`);
        if (structureCues[0]) parts.push(`Expect ${structureCues[0]}.`);
      } else {
        parts.push("You are only one letter away—read the clue alongside its crossing word.");
      }

      if (crossings.length > 0) {
        const unsolvedCross = crossings.find(c => c.cells.some(cell => !(answers?.[cell.row]?.[cell.col])));
        if (unsolvedCross) {
          parts.push(`Solving ${unsolvedCross.number} ${unsolvedCross.direction} will lock in a crossing letter.`);
        }
      }

      return { tier: 2, label: "Hint 2/3", text: parts.join(" ") };
    }

    // Tier 3: Progressive partial skeleton (never reveals 100% of a multi-blank answer)
    const skeleton = buildMaskedSkeleton(word, pattern, difficulty === "Hard" ? 0.45 : 0.55);
    const focus = keywords.length ? ` ("${keywords.slice(0, 3).join(" ")}")` : "";
    const endingNote = structureCues[0] ? ` Note: ${structureCues[0]}.` : "";
    return {
      tier: 3,
      label: "Hint 3/3",
      text: `Pattern guide: ${skeleton}${focus}.${endingNote} Connect the remaining blanks using your crossing letters.`,
    };
  }

  window.CrosswordIntelligence = {
    recordPuzzlePerformance,
    analyzePlayerProfile,
    planNextPuzzle,
    analyzeWordEntry,
    generateRuleBasedHint,
    buildMaskedSkeleton,
  };
})();
