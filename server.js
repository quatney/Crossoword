const express = require('express');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

function createPuzzleEngine() {
  const sandbox = { console };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const relativePath of ['js/vocabulary.js', 'js/validator.js', 'js/generator.js']) {
    const fullPath = path.join(__dirname, relativePath);
    const code = fs.readFileSync(fullPath, 'utf8');
    vm.runInContext(code, sandbox, { filename: relativePath });
  }

  return {
    generator: sandbox.CrosswordGenerator,
    validator: sandbox.CrosswordValidator,
  };
}

const engine = createPuzzleEngine();
const dailyPuzzleCache = new Map();
const DAILY_EPOCH_MS = Date.UTC(2026, 0, 1);

function getUtcDateKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function getDailyPuzzleNumber(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const utcMs = Date.UTC(year, month - 1, day);
  return Math.max(1, Math.floor((utcMs - DAILY_EPOCH_MS) / 86400000) + 1);
}

function getOrCreateDailyPuzzle(dateKey = getUtcDateKey()) {
  if (dailyPuzzleCache.has(dateKey)) {
    return dailyPuzzleCache.get(dateKey);
  }

  const baseSeed = `daily-${dateKey}`;
  let built = null;
  let lastError = null;

  for (let attempt = 0; attempt < 5; attempt++) {
    const attemptSeed = attempt === 0 ? baseSeed : `${baseSeed}-v${attempt + 1}`;
    try {
      built = engine.generator.build(attemptSeed, { difficulty: 'Medium' });
      break;
    } catch (error) {
      lastError = error;
    }
  }

  if (!built) {
    throw lastError || new Error('Could not build the daily puzzle.');
  }

  const normalizedPuzzle = JSON.parse(JSON.stringify(built));
  normalizedPuzzle.id = baseSeed;
  normalizedPuzzle.seed = normalizedPuzzle.seed || baseSeed;

  const validation = engine.validator.validatePuzzle(normalizedPuzzle);
  if (!validation.valid) {
    throw new Error(`Daily puzzle validation failed: ${validation.errors[0]}`);
  }

  const payload = {
    date: dateKey,
    puzzleNumber: getDailyPuzzleNumber(dateKey),
    puzzle: normalizedPuzzle,
  };

  if (dailyPuzzleCache.size >= 14) {
    const oldestKey = dailyPuzzleCache.keys().next().value;
    dailyPuzzleCache.delete(oldestKey);
  }
  dailyPuzzleCache.set(dateKey, payload);
  return payload;
}

app.get('/api/daily', (req, res) => {
  try {
    const dateKey = getUtcDateKey();
    const daily = getOrCreateDailyPuzzle(dateKey);
    res.set('Cache-Control', 'no-store');
    res.json(daily);
  } catch (error) {
    console.error('Failed to serve daily puzzle:', error);
    res.status(500).json({ error: 'Unable to prepare today’s daily puzzle.' });
  }
});

app.use(express.static(__dirname));

app.use((req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Crossword server listening on http://${HOST}:${PORT}`);
});
