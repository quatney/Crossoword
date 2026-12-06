(() => {
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const state = window.CrosswordStorage.get();
  let puzzle = null, answers = [], selectedCell = null, direction = 'across', visibleClueTab = 'across', seconds = 0, running = true, hintsThisPuzzle = 0, mistakes = 0, checkAttempts = 0, completionRecorded = false, completionSummary = '';
  let pendingConfirmAction = null, dailyRequestId = 0, confettiFrame = null, wordToastTimer = null, wordToastHideTimer = null, aiHintsByWord = new Map(), wordMetrics = new Map();
  const board = $('#crossword-grid');
  let audioContext = null, musicBus = null, musicWetSend = null, musicChordTimer = null, musicNoteTimer = null, musicPlaying = false, musicChordIndex = 0, lastMelodyFreq = null;
  const today = () => window.CrosswordStatistics.utcDateKey();
  const formatTime = value => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;

  function formatDailyHeading(dateKey, puzzleNumber) {
    const dateObj = new Date(`${dateKey}T12:00:00Z`);
    const label = dateObj.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
    return puzzleNumber ? `Daily #${puzzleNumber} · ${label}` : label;
  }

  function buildDeterministicDailyFallback(dateKey) {
    const baseSeed = `daily-${dateKey}`;
    for (let attempt = 0; attempt < 5; attempt++) {
      const attemptSeed = attempt === 0 ? baseSeed : `${baseSeed}-v${attempt + 1}`;
      try {
        const built = window.CrosswordGenerator.build(attemptSeed, { difficulty: 'Medium' });
        built.id = baseSeed;
        return built;
      } catch (error) {
        if (attempt === 4) throw error;
      }
    }
  }

  function getAudioContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    audioContext ||= new AudioContextClass();
    if (audioContext.state === 'suspended') audioContext.resume();
    return audioContext;
  }

  function scheduleTone(ctx, { freq, endFreq = freq, type = 'sine', start = 0, duration = 0.08, gain = 0.03, filterFreq = null }) {
    const t0 = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + duration);
    }

    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(gain, t0 + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    if (filterFreq) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(filterFreq, t0);
      osc.connect(filter);
      filter.connect(env);
    } else {
      osc.connect(env);
    }

    env.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.015);
  }

  function playTone(kind = 'letter') {
    if (!state.preferences.sound) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    if (kind === 'letter') {
      const jitter = (Math.random() - 0.5) * 18;
      scheduleTone(ctx, { freq: 600 + jitter, endFreq: 460 + jitter, type: 'triangle', duration: 0.042, gain: 0.024, filterFreq: 1400 });
      return;
    }

    if (kind === 'delete') {
      scheduleTone(ctx, { freq: 320, endFreq: 210, type: 'sine', duration: 0.045, gain: 0.022, filterFreq: 900 });
      return;
    }

    if (kind === 'reveal') {
      scheduleTone(ctx, { freq: 698.46, endFreq: 783.99, type: 'sine', duration: 0.11, gain: 0.024 });
      return;
    }

    if (kind === 'correct') {
      scheduleTone(ctx, { freq: 523.25, type: 'sine', start: 0, duration: 0.14, gain: 0.032 });
      scheduleTone(ctx, { freq: 659.25, type: 'sine', start: 0.065, duration: 0.2, gain: 0.036 });
      return;
    }

    if (kind === 'incorrect') {
      scheduleTone(ctx, { freq: 245, endFreq: 210, type: 'triangle', start: 0, duration: 0.1, gain: 0.032, filterFreq: 680 });
      scheduleTone(ctx, { freq: 196, endFreq: 174, type: 'triangle', start: 0.075, duration: 0.14, gain: 0.03, filterFreq: 560 });
      return;
    }

    if (kind === 'complete') {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, idx) => {
        scheduleTone(ctx, { freq, type: 'sine', start: idx * 0.075, duration: idx === notes.length - 1 ? 0.36 : 0.2, gain: 0.036 });
      });
    }
  }

  const AMBIENT_PROGRESSION = [
    { pad: [174.61, 220.0, 261.63, 329.63], melody: [349.23, 392.0, 440.0, 523.25, 659.25] },
    { pad: [146.83, 220.0, 261.63, 329.63], melody: [293.66, 329.63, 392.0, 440.0, 523.25] },
    { pad: [116.54, 174.61, 220.0, 293.66], melody: [293.66, 349.23, 440.0, 523.25, 587.33] },
    { pad: [130.81, 196.0, 220.0, 293.66], melody: [329.63, 392.0, 440.0, 523.25, 587.33] },
  ];

  function ensureMusicGraph(ctx) {
    if (musicBus) return;
    musicBus = ctx.createGain();
    musicBus.gain.setValueAtTime(0.0001, ctx.currentTime);
    musicBus.connect(ctx.destination);

    if (typeof ctx.createDelay === 'function') {
      const delay = ctx.createDelay(1.0);
      delay.delayTime.setValueAtTime(0.42, ctx.currentTime);
      const feedback = ctx.createGain();
      feedback.gain.setValueAtTime(0.24, ctx.currentTime);
      const damp = ctx.createBiquadFilter();
      damp.type = 'lowpass';
      damp.frequency.setValueAtTime(720, ctx.currentTime);

      musicWetSend = ctx.createGain();
      musicWetSend.gain.setValueAtTime(0.4, ctx.currentTime);
      musicWetSend.connect(delay);
      delay.connect(damp);
      damp.connect(feedback);
      feedback.connect(delay);
      damp.connect(musicBus);
    }
  }

  function scheduleAmbientPad(ctx, chord) {
    if (!musicPlaying || !musicBus) return;
    const t0 = ctx.currentTime;
    const duration = 8.4;
    chord.pad.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      if (osc.detune) osc.detune.setValueAtTime(idx % 2 === 0 ? -4 : 4, t0);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(idx === 0 ? 320 : 440, t0);

      const peak = idx === 0 ? 0.022 : 0.016;
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(peak, t0 + 2.4);
      env.gain.setValueAtTime(peak, t0 + 5.2);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

      osc.connect(filter);
      filter.connect(env);
      env.connect(musicBus);
      if (musicWetSend) env.connect(musicWetSend);

      osc.start(t0);
      osc.stop(t0 + duration + 0.05);
    });
  }

  function scheduleAmbientNote(ctx, chord) {
    if (!musicPlaying || !musicBus || Math.random() > 0.72) return;
    const candidates = chord.melody.filter(freq => freq !== lastMelodyFreq);
    const freq = candidates[Math.floor(Math.random() * candidates.length)] || chord.melody[0];
    lastMelodyFreq = freq;

    const t0 = ctx.currentTime + 0.04;
    const duration = 2.9;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t0);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(840, t0);

    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.024, t0 + 0.09);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(filter);
    filter.connect(env);
    env.connect(musicBus);
    if (musicWetSend) env.connect(musicWetSend);

    osc.start(t0);
    osc.stop(t0 + duration + 0.05);
  }

  function startMusic() {
    if (!state.preferences.music || document.hidden) return;
    const ctx = getAudioContext();
    if (!ctx) return;
    ensureMusicGraph(ctx);

    const now = ctx.currentTime;
    if (typeof musicBus.gain.cancelScheduledValues === 'function') {
      musicBus.gain.cancelScheduledValues(now);
    }
    if (typeof musicBus.gain.setTargetAtTime === 'function') {
      musicBus.gain.setTargetAtTime(0.58, now, 0.55);
    } else {
      musicBus.gain.setValueAtTime(0.58, now);
    }

    if (musicPlaying) return;
    musicPlaying = true;

    const playCurrentChord = () => {
      const chord = AMBIENT_PROGRESSION[musicChordIndex % AMBIENT_PROGRESSION.length];
      scheduleAmbientPad(ctx, chord);
      musicChordIndex = (musicChordIndex + 1) % AMBIENT_PROGRESSION.length;
    };

    playCurrentChord();
    musicChordTimer = setInterval(playCurrentChord, 7200);
    musicNoteTimer = setInterval(() => {
      const activeIdx = (musicChordIndex + AMBIENT_PROGRESSION.length - 1) % AMBIENT_PROGRESSION.length;
      scheduleAmbientNote(ctx, AMBIENT_PROGRESSION[activeIdx]);
    }, 1850);
  }

  function stopMusic(immediate = false) {
    clearInterval(musicChordTimer);
    clearInterval(musicNoteTimer);
    musicChordTimer = null;
    musicNoteTimer = null;
    musicPlaying = false;
    if (musicBus && audioContext) {
      const now = audioContext.currentTime;
      if (typeof musicBus.gain.cancelScheduledValues === 'function') {
        musicBus.gain.cancelScheduledValues(now);
      }
      if (typeof musicBus.gain.setTargetAtTime === 'function') {
        musicBus.gain.setTargetAtTime(0.0001, now, immediate ? 0.04 : 0.22);
      } else {
        musicBus.gain.setValueAtTime(0.0001, now);
      }
    }
  }

  function setActiveNav(id) {
    $$('.nav-link').forEach(link => link.classList.toggle('active', link.id === id));
  }

  function setClueTab(dir) {
    visibleClueTab = dir === 'down' ? 'down' : 'across';
    $('#tab-across').classList.toggle('active', visibleClueTab === 'across');
    $('#tab-across').setAttribute('aria-selected', String(visibleClueTab === 'across'));
    $('#tab-down').classList.toggle('active', visibleClueTab === 'down');
    $('#tab-down').setAttribute('aria-selected', String(visibleClueTab === 'down'));
    $('#across-section').hidden = visibleClueTab !== 'across';
    $('#down-section').hidden = visibleClueTab !== 'down';
  }

  function syncPauseOverlay() {
    const paused = Boolean(puzzle && !running && !completionRecorded);
    $('#pause-overlay').hidden = !paused;
    $('#pause-button').textContent = paused ? 'Resume' : 'Pause';
    if (puzzle) renderAssistForActiveWord();
  }

  function animateGridEntry() {
    board.classList.remove('is-entering');
    void board.offsetWidth;
    board.classList.add('is-entering');
  }

  function hideWordToast(immediate = false) {
    clearTimeout(wordToastTimer);
    clearTimeout(wordToastHideTimer);
    wordToastTimer = null;
    wordToastHideTimer = null;
    const toast = $('#word-toast');
    if (!toast) return;
    toast.classList.remove('is-visible');
    if (immediate) {
      toast.hidden = true;
      return;
    }
    wordToastHideTimer = setTimeout(() => {
      toast.hidden = true;
      wordToastHideTimer = null;
    }, 240);
  }

  function showWordToast(completedWords) {
    if (!completedWords?.length) return;
    const toast = $('#word-toast');
    const titleEl = $('#word-toast-title');
    const detailEl = $('#word-toast-detail');
    if (!toast || !titleEl || !detailEl) return;

    clearTimeout(wordToastTimer);
    clearTimeout(wordToastHideTimer);
    wordToastTimer = null;
    wordToastHideTimer = null;

    if (completedWords.length === 1) {
      const word = completedWords[0];
      const dirLabel = word.direction === 'down' ? 'Down' : 'Across';
      titleEl.textContent = `${word.number} ${dirLabel} solved`;
      detailEl.textContent = word.word;
    } else {
      titleEl.textContent = `${completedWords.length} words solved`;
      detailEl.textContent = completedWords.map(word => word.word).join(' · ');
    }

    toast.hidden = false;
    toast.classList.remove('is-visible');
    void toast.offsetWidth;
    toast.classList.add('is-visible');

    wordToastTimer = setTimeout(() => {
      hideWordToast(false);
    }, 2100);
  }

  function stopConfetti() {
    if (confettiFrame !== null) {
      cancelAnimationFrame(confettiFrame);
      confettiFrame = null;
    }
    const canvas = $('#confetti-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function launchConfetti() {
    stopConfetti();
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = $('#confetti-canvas');
    const dialog = $('#completion-dialog');
    if (!canvas || !dialog) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = dialog.getBoundingClientRect();
    const width = Math.max(320, Math.round(rect.width));
    const height = Math.max(320, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const palette = ['#007AFF', '#34C759', '#FF9F0A', '#FF375F', '#AF52DE', '#5AC8FA'];
    const originX = width * 0.5;
    const originY = 55;
    const particles = Array.from({ length: 68 }, (_, i) => {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.95;
      const speed = 2.6 + Math.random() * 4.8;
      return {
        x: originX + (Math.random() - 0.5) * 26,
        y: originY + (Math.random() - 0.5) * 12,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.6,
        w: 5 + Math.random() * 4.5,
        h: 3 + Math.random() * 3.5,
        color: palette[i % palette.length],
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.22,
        tilt: Math.random() * Math.PI * 2,
        vt: 0.08 + Math.random() * 0.1,
        shape: i % 5 === 0 ? 'circle' : 'rect',
      };
    });

    const startTime = performance.now();
    const duration = 2800;

    function tick(now) {
      const elapsed = now - startTime;
      if (elapsed >= duration || !dialog.open) {
        stopConfetti();
        return;
      }
      ctx.clearRect(0, 0, width, height);
      const fade = elapsed > 1900 ? Math.max(0, 1 - (elapsed - 1900) / 900) : 1;

      for (const p of particles) {
        p.vx *= 0.985;
        p.vy = p.vy * 0.985 + 0.13;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        p.tilt += p.vt;

        if (p.y > height + 20) continue;

        ctx.save();
        ctx.globalAlpha = fade * 0.9;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        if (p.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(0, 0, p.h * 0.55, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const scaleY = Math.max(0.25, Math.abs(Math.cos(p.tilt)));
          ctx.fillRect(-p.w / 2, (-p.h * scaleY) / 2, p.w, p.h * scaleY);
        }
        ctx.restore();
      }
      confettiFrame = requestAnimationFrame(tick);
    }

    confettiFrame = requestAnimationFrame(tick);
  }

  function openConfirm({ title, message, confirmLabel = 'Continue', onConfirm }) {
    $('#confirm-title').textContent = title;
    $('#confirm-message').textContent = message;
    $('#confirm-accept').textContent = confirmLabel;
    pendingConfirmAction = onConfirm;
    $('#confirm-dialog').showModal();
  }

  function saveGame() {
    if (!puzzle) return;
    window.CrosswordStorage.update(data => {
      data.current = {
        id: puzzle.id,
        seed: puzzle.seed,
        difficulty: puzzle.difficulty,
        category: puzzle.category,
        answers,
        selectedCell,
        direction,
        seconds,
        running,
        hintsThisPuzzle,
        mistakes,
        checkAttempts,
        completed: completionRecorded,
        daily: puzzle.daily || false,
        dailyDate: puzzle.dailyDate || null,
        puzzleNumber: puzzle.puzzleNumber || null,
        isAdaptiveDifficulty: puzzle.isAdaptiveDifficulty || false,
        updatedAt: Date.now(),
      };
    });
  }
  function placementAt(cell, dir = direction) { return puzzle.placements.find(item => item.direction === dir && item.cells.some(part => part.row === cell.row && part.col === cell.col)); }
  function activePlacement() { return selectedCell ? placementAt(selectedCell) || placementAt(selectedCell, direction === 'across' ? 'down' : 'across') : null; }
  function selectClue(clue, dir = clue?.direction || direction) {
    if (!clue) return;
    const firstCell = clue.cells?.[0] || { row: clue.row, col: clue.col };
    direction = dir === 'down' ? 'down' : 'across';
    selectedCell = { row: firstCell.row, col: firstCell.col };
    setClueTab(direction);
    renderBoard();
    focusSelected();
    saveGame();
  }
  function renderClues() {
    for (const dir of ['across', 'down']) {
      const list = $(`#${dir}-clues`); list.replaceChildren();
      $(`#${dir}-count`).textContent = puzzle.clues[dir].length;
      for (const clue of puzzle.clues[dir]) {
        const button = document.createElement('button'); button.className = 'clue-item'; button.type = 'button'; button.dataset.word = clue.word; button.dataset.direction = dir; button.dataset.number = String(clue.number);
        const number = document.createElement('span'); number.className = 'clue-number'; number.textContent = clue.number;
        const text = document.createElement('span'); text.textContent = clue.clue;
        button.setAttribute('aria-label', `${dir} ${clue.number}, ${clue.clue}, ${clue.word.length} letters`);
        button.append(number, text);
        button.addEventListener('click', () => selectClue(clue, dir));
        list.append(button);
      }
    }
  }
  function wordKey(item) {
    return item ? `${item.direction}:${item.number}:${item.word}` : '';
  }
  function getWordMetric(item) {
    const key = wordKey(item);
    if (!key) return null;
    if (!wordMetrics.has(key)) {
      wordMetrics.set(key, {
        startSecond: seconds,
        solvedSecond: null,
        mistakes: 0,
        mistakeChecks: 0,
        hints: 0,
        lastAnalysis: null,
      });
    }
    return wordMetrics.get(key);
  }
  function touchWordMetric(item) {
    const metric = getWordMetric(item);
    if (metric && metric.startSecond === null) metric.startSecond = seconds;
    return metric;
  }
  function clearCheckedStateForCell(row, col) {
    if (!puzzle) return;
    for (const word of puzzle.placements) {
      if (word.cells.some(part => part.row === row && part.col === col)) {
        word.checked = false;
        const metric = wordMetrics.get(wordKey(word));
        if (metric) metric.lastAnalysis = null;
        const hint = aiHintsByWord.get(wordKey(word));
        if (hint?.mode === 'mistake') {
          aiHintsByWord.set(wordKey(word), { ...hint, dismissed: true, mode: 'hint' });
        }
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
        const isInWord = Boolean(current?.cells.some(item => item.row === row && item.col === col));
        const isSelected = Boolean(selectedCell?.row === row && selectedCell?.col === col);
        const isCrosshair = Boolean(selectedCell && (selectedCell.row === row || selectedCell.col === col));
        cell.tabIndex = isSelected ? 0 : -1;
        cell.setAttribute('aria-selected', String(isSelected));
        if (isCrosshair) cell.classList.add('crosshair');
        if (isInWord) cell.classList.add('in-word');
        if (isSelected) cell.classList.add('selected');
        const checkedWords = puzzle.placements.filter(word => word.checked && word.cells.some(part => part.row === row && part.col === col));
        if (checkedWords.length && answers[row][col]) cell.classList.add('checked');
        if (checkedWords.some(word => { const index = word.cells.findIndex(part => part.row === row && part.col === col); return answers[row][col] && answers[row][col] !== word.word[index]; })) {
          cell.classList.add('incorrect');
          cell.setAttribute('aria-invalid', 'true');
        }
        cell.addEventListener('click', () => selectCell(row, col));
      } else { cell.disabled = true; cell.setAttribute('aria-hidden', 'true'); }
      board.append(cell);
    }
    $$('.clue-item').forEach(button => {
      const isActive = Boolean(current && button.dataset.word === current.word && button.dataset.direction === current.direction);
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-current', isActive ? 'true' : 'false');
      if (isActive && button.closest('.clue-list-section')?.hidden === false) {
        button.scrollIntoView({ block: 'nearest' });
      }
    });
    updateProgress(); updateSelectedClue();
  }
  function renderAssistForActiveWord() {
    const item = activePlacement();
    const box = $('#ai-hint-box');
    const hintBtn = $('#ai-hint');
    const mistakeBtn = $('#ai-explain-mistake');
    const stepEl = $('#ai-hint-step');
    if (!box || !hintBtn || !mistakeBtn) return;

    if (!item) {
      box.hidden = true;
      box.classList.remove('is-warning');
      hintBtn.disabled = true;
      hintBtn.textContent = 'Hint';
      mistakeBtn.hidden = true;
      if (stepEl) stepEl.textContent = '';
      return;
    }

    const key = wordKey(item);
    const cached = aiHintsByWord.get(key) || { tier: 0, text: '', label: 'Hint 1/3', dismissed: true, mode: 'hint' };
    const metric = wordMetrics.get(key);

    if (cached.tier === 0) {
      hintBtn.textContent = 'Hint';
      hintBtn.disabled = !running;
    } else if (cached.tier === 1) {
      hintBtn.textContent = 'More hint';
      hintBtn.disabled = !running;
    } else if (cached.tier === 2) {
      hintBtn.textContent = 'Final hint';
      hintBtn.disabled = !running;
    } else {
      const showingTier3 = !cached.dismissed && cached.mode === 'hint';
      hintBtn.textContent = showingTier3 ? 'Hint shown' : 'Final hint';
      hintBtn.disabled = !running || showingTier3;
    }

    const hasCheckedMistakes = Boolean(item.checked && metric?.lastAnalysis?.status === 'incorrect');
    mistakeBtn.hidden = !hasCheckedMistakes;
    mistakeBtn.disabled = !running;

    if (stepEl) {
      stepEl.textContent = cached.tier > 0 ? `Hint ${cached.tier}/3` : '';
    }

    if (cached.text && !cached.dismissed) {
      $('#ai-hint-angle').textContent = cached.label || 'Hint';
      $('#ai-hint-body').textContent = cached.text;
      box.classList.toggle('is-warning', cached.mode === 'mistake');
      box.hidden = false;
    } else {
      box.hidden = true;
      box.classList.remove('is-warning');
    }
  }
  function updateSelectedClue() {
    const item = activePlacement();
    if (item) touchWordMetric(item);
    $('#active-clue-direction').textContent = item ? item.direction : 'Across';
    $('#active-clue-number').textContent = item ? item.number : '—';
    const lengthEl = $('#active-clue-length');
    if (lengthEl) lengthEl.textContent = item ? `· ${item.word.length} letters` : '';
    $('#active-clue-text').textContent = item ? item.clue : 'Choose a square to begin.';
    renderAssistForActiveWord();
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
    const current = activePlacement();
    if (current) setClueTab(current.direction);
    renderBoard(); focusSelected(); saveGame();
  }
  function focusSelected() {
    if (!selectedCell) return;
    const cell = board.querySelector(`[data-row="${selectedCell.row}"][data-col="${selectedCell.col}"]`);
    if (!cell) return;
    cell.focus({ preventScroll: true });
    cell.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
  function moveCursor(step, reverse = false) {
    const word = activePlacement(); if (!word || !selectedCell) return;
    const index = word.cells.findIndex(cell => cell.row === selectedCell.row && cell.col === selectedCell.col);
    const next = word.cells[index + (reverse ? -step : step)]; if (next) { selectedCell = next; renderBoard(); focusSelected(); }
  }
  function isWordSolved(word) {
    return word.cells.every((cell, index) => answers[cell.row][cell.col] === word.word[index]);
  }
  function isPuzzleSolved() {
    return puzzle.placements.every(word => isWordSolved(word));
  }
  function enterLetter(letter) {
    if (!running || !selectedCell || !puzzle.grid[selectedCell.row][selectedCell.col]) return;
    const { row, col } = selectedCell;
    const affectedWords = puzzle.placements.filter(word => word.cells.some(part => part.row === row && part.col === col));
    const solvedBefore = new Set(affectedWords.filter(isWordSolved));

    affectedWords.forEach(touchWordMetric);
    answers[row][col] = letter.toUpperCase();
    clearCheckedStateForCell(row, col);

    const newlyCompletedWords = [];
    for (const word of affectedWords) {
      if (!solvedBefore.has(word) && isWordSolved(word)) {
        newlyCompletedWords.push(word);
        const metric = getWordMetric(word);
        if (metric && metric.solvedSecond === null) {
          metric.solvedSecond = seconds;
        }
      }
    }

    const puzzleSolvedNow = !completionRecorded && isPuzzleSolved();
    if (!puzzleSolvedNow) {
      playTone(newlyCompletedWords.length ? 'correct' : 'letter');
      if (newlyCompletedWords.length) showWordToast(newlyCompletedWords);
    }
    renderBoard(); moveCursor(1); saveGame(); checkCompletion();
  }
  function checkCompletion() {
    const done = puzzle.placements.every(word => word.cells.every(cell => answers[cell.row][cell.col] === word.word[word.cells.findIndex(part => part.row === cell.row && part.col === cell.col)]));
    if (!done || completionRecorded) return;
    completionRecorded = true; running = false; hideWordToast(true); syncPauseOverlay();
    playTone('complete');

    const wordObservations = puzzle.placements.map(word => {
      const metric = wordMetrics.get(wordKey(word));
      const solveSec = metric?.solvedSecond != null
        ? Math.max(2, metric.solvedSecond - (metric.startSecond ?? 0))
        : Math.max(4, Math.round(seconds / Math.max(1, puzzle.placements.length)));
      const wMistakes = metric?.mistakes || 0;
      const wHints = metric?.hints || 0;
      return {
        word: word.word,
        category: word.category || puzzle.category || 'General Knowledge',
        solveSeconds: solveSec,
        mistakes: wMistakes,
        hints: wHints,
        unassisted: wMistakes === 0 && wHints === 0,
      };
    });

    const recorded = window.CrosswordStatistics.recordCompletion({
      id: puzzle.id,
      seed: puzzle.seed,
      difficulty: puzzle.difficulty,
      category: puzzle.category,
      elapsedSeconds: seconds,
      placements: puzzle.placements,
      wordObservations,
      hintsUsed: hintsThisPuzzle,
      attempts: checkAttempts,
      mistakes,
      daily: puzzle.daily,
      dailyDate: puzzle.dailyDate,
    });
    if (window.CrosswordStorage.get().bookmarked?.id === puzzle.id) {
      window.CrosswordStorage.update(data => { data.bookmarked = null; });
    }
    syncBookmarkUI();
    saveGame(); $('#completion-dialog').showModal(); $('#completion-time').textContent = formatTime(seconds);
    const nextRec = window.CrosswordStorage.get().playerModel?.recommendedDifficulty;
    $('#completion-message').textContent = recorded
      ? (puzzle.isAdaptiveDifficulty && nextRec
        ? `A lovely solve. Next adaptive challenge: ${nextRec}.`
        : 'A lovely solve. Your progress has been added to your statistics.')
      : 'Puzzle complete. Your earlier result is safely recorded.';
    $('#completion-score').textContent = Math.max(0, 1000 - Math.floor(seconds / 60) * 10 - mistakes * 50 - hintsThisPuzzle * 100);
    $('#completion-mistakes').textContent = mistakes; $('#completion-hints').textContent = hintsThisPuzzle;
    completionSummary = `I completed ${puzzle.daily ? `Daily Crossword #${puzzle.puzzleNumber || ''}`.trim() : `a ${puzzle.difficulty.toLowerCase()} crossword`} in ${formatTime(seconds)}.`;
    launchConfetti();
  }
  function checkWord() {
    if (!running) return;
    const word = activePlacement(); if (!word) return;
    const metric = getWordMetric(word);
    const analysis = window.CrosswordIntelligence.analyzeWordEntry(puzzle, word, answers, metric);

    if (analysis.status === 'empty') {
      $('#status-message').textContent = analysis.message;
      return;
    }

    checkAttempts++;
    word.checked = true;
    metric.lastAnalysis = analysis;

    if (analysis.status === 'correct') {
      if (metric.solvedSecond === null) metric.solvedSecond = seconds;
      playTone('correct');
      const hint = aiHintsByWord.get(wordKey(word));
      if (hint?.mode === 'mistake') aiHintsByWord.delete(wordKey(word));
      $('#status-message').textContent = analysis.message;
      renderBoard(); saveGame(); checkCompletion();
      return;
    }

    if (analysis.status === 'partial_correct') {
      playTone('reveal');
      $('#status-message').textContent = analysis.message;
      renderBoard(); saveGame();
      return;
    }

    mistakes++;
    metric.mistakes++;
    metric.mistakeChecks++;
    playTone('incorrect');
    $('#status-message').textContent = analysis.message;
    renderBoard(); saveGame();
  }
  function revealLetter() {
    if (!running || !selectedCell) return;
    const word = activePlacement(), index = word?.cells.findIndex(cell => cell.row === selectedCell.row && cell.col === selectedCell.col); if (!word || index < 0) return;
    answers[selectedCell.row][selectedCell.col] = word.word[index];
    clearCheckedStateForCell(selectedCell.row, selectedCell.col);
    const metric = getWordMetric(word);
    if (metric) metric.hints++;
    hintsThisPuzzle++;
    if (!isPuzzleSolved()) playTone('reveal');
    renderBoard(); moveCursor(1); saveGame(); checkCompletion(); $('#status-message').textContent = 'A letter has been revealed.';
  }
  function revealWord() {
    if (!running) return;
    const word = activePlacement(); if (!word) return;
    word.cells.forEach((cell, index) => {
      answers[cell.row][cell.col] = word.word[index];
      clearCheckedStateForCell(cell.row, cell.col);
    });
    const metric = getWordMetric(word);
    if (metric) metric.hints += 2;
    hintsThisPuzzle++;
    if (!isPuzzleSolved()) playTone('reveal');
    renderBoard(); saveGame(); checkCompletion(); $('#status-message').textContent = 'The word has been revealed.';
  }
  function clearWord() {
    if (!running) return;
    const word = activePlacement(); if (!word) return;
    word.cells.forEach(cell => {
      answers[cell.row][cell.col] = '';
      clearCheckedStateForCell(cell.row, cell.col);
    });
    renderBoard(); saveGame();
  }
  function navigateClue(delta) {
    const list = puzzle.clues[direction] || [];
    const current = activePlacement();
    const index = list.findIndex(item => item.word === current?.word && item.number === current?.number);
    if (index < 0) {
      const fallback = list[0];
      if (fallback) selectClue(fallback, direction);
      return;
    }
    const rawNext = index + delta;
    if (rawNext >= 0 && rawNext < list.length) {
      selectClue(list[rawNext], direction);
      return;
    }
    const otherDir = direction === 'across' ? 'down' : 'across';
    const otherList = puzzle.clues[otherDir] || [];
    if (otherList.length) {
      const target = delta > 0 ? otherList[0] : otherList[otherList.length - 1];
      selectClue(target, otherDir);
      return;
    }
    const next = list[(rawNext + list.length) % list.length];
    if (next) selectClue(next, direction);
  }
  function startPuzzle({ seed, difficulty, category, daily = false, restore = null, puzzleData = null, dailyDate = null, puzzleNumber = null, avoidWords = [], weakCategories = [], strongCategories = [], isAdaptiveDifficulty = false, selectionReason = '', navId = null } = {}) {
    const resolvedDifficulty = difficulty === 'Auto'
      ? (window.CrosswordStorage.get().playerModel?.recommendedDifficulty || 'Easy')
      : (difficulty || state.preferences.difficulty);
    try {
      if (puzzleData) {
        const cloned = JSON.parse(JSON.stringify(puzzleData));
        cloned.placements?.forEach(item => { delete item.checked; });
        const validation = window.CrosswordValidator.validatePuzzle(cloned);
        if (!validation.valid) throw new Error(`The daily puzzle did not pass validation: ${validation.errors[0]}`);
        puzzle = cloned;
      } else if (daily) {
        puzzle = buildDeterministicDailyFallback(dailyDate || today());
      } else {
        puzzle = window.CrosswordGenerator.build(seed || `${Date.now()}-${Math.random()}`, {
          difficulty: resolvedDifficulty === 'Auto' ? 'Easy' : resolvedDifficulty,
          category: category === undefined ? state.preferences.category : category,
          avoidWords,
          weakCategories,
          strongCategories,
        });
      }
    } catch (error) {
      $('#status-message').textContent = error.message;
      return;
    }
    if (Array.isArray(restore?.checkedWords) && restore.checkedWords.length) {
      const checkedSet = new Set(restore.checkedWords);
      puzzle.placements.forEach(item => {
        if (checkedSet.has(wordKey(item))) item.checked = true;
      });
    }
    puzzle.daily = daily;
    puzzle.dailyDate = daily ? (dailyDate || today()) : null;
    puzzle.puzzleNumber = daily ? (puzzleNumber || null) : null;
    puzzle.isAdaptiveDifficulty = Boolean(isAdaptiveDifficulty || restore?.isAdaptiveDifficulty);
    hideWordToast(true);
    aiHintsByWord = new Map();
    wordMetrics = new Map();
    answers = Array.from({ length: puzzle.size }, (_, row) => Array.from({ length: puzzle.size }, (_, col) => puzzle.grid[row][col] && restore?.answers?.[row]?.[col] || ''));
    selectedCell = restore?.selectedCell || puzzle.placements[0] && { row: puzzle.placements[0].row, col: puzzle.placements[0].col };
    direction = restore?.direction || 'across'; seconds = restore?.seconds || 0; running = restore?.running !== false; hintsThisPuzzle = restore?.hintsThisPuzzle || 0; mistakes = restore?.mistakes || 0; checkAttempts = restore?.checkAttempts || 0; completionRecorded = restore?.completed === true;
    $('#puzzle-title').textContent = daily ? 'Daily puzzle' : `${puzzle.difficulty} crossword`;
    $('#puzzle-date').textContent = daily
      ? formatDailyHeading(puzzle.dailyDate, puzzle.puzzleNumber)
      : (selectionReason || 'A fresh puzzle, made for you');
    $('#difficulty-label').textContent = daily
      ? 'Daily challenge'
      : (puzzle.isAdaptiveDifficulty
        ? `Adaptive · ${puzzle.category || puzzle.difficulty}`
        : (puzzle.category || 'Connected words'));
    $('#timer').textContent = formatTime(seconds);
    setActiveNav(navId || (daily ? 'daily-link' : 'home-nav'));
    setClueTab(activePlacement()?.direction || direction);
    syncPauseOverlay();
    renderClues(); renderBoard(); animateGridEntry(); syncBookmarkUI(); saveGame();
    $('#status-message').textContent = daily
      ? `Today’s shared challenge · ${puzzle.placements.length} words connected across and down.`
      : `${puzzle.placements.length} words connected across and down.`;
  }

  function syncBookmarkUI() {
    const savedBookmark = window.CrosswordStorage.get().bookmarked;
    const bookmarkBtn = $('#bookmark-button');
    const bookmarkLabel = $('#bookmark-label');
    const resumeNav = $('#resume-nav');

    if (bookmarkBtn) {
      const isBookmarked = Boolean(puzzle && savedBookmark && savedBookmark.id === puzzle.id);
      bookmarkBtn.disabled = !puzzle || completionRecorded;
      bookmarkBtn.classList.toggle('is-bookmarked', isBookmarked);
      bookmarkBtn.setAttribute('aria-pressed', String(isBookmarked));
      bookmarkBtn.setAttribute(
        'title',
        completionRecorded
          ? 'Completed puzzles cannot be bookmarked'
          : (isBookmarked ? 'Update saved bookmark with your latest progress' : 'Save this puzzle to resume later')
      );
      if (bookmarkLabel) bookmarkLabel.textContent = isBookmarked ? 'Bookmarked' : 'Bookmark';
    }

    if (resumeNav) {
      const hasBookmark = Boolean(savedBookmark);
      resumeNav.setAttribute('aria-disabled', String(!hasBookmark));
      resumeNav.classList.toggle('has-bookmark', hasBookmark);
      if (hasBookmark) {
        const totalWords = savedBookmark.puzzleData?.placements?.length || 0;
        const filledWords = savedBookmark.puzzleData?.placements
          ? savedBookmark.puzzleData.placements.filter(w => w.cells.every(c => savedBookmark.answers?.[c.row]?.[c.col])).length
          : 0;
        const label = savedBookmark.daily
          ? `Daily #${savedBookmark.puzzleNumber || ''}`.trim()
          : `${savedBookmark.difficulty} crossword`;
        resumeNav.setAttribute('title', totalWords ? `Resume ${label} (${filledWords}/${totalWords} words)` : `Resume ${label}`);
      } else {
        resumeNav.setAttribute('title', 'No bookmarked puzzle yet');
      }
    }
  }

  function bookmarkCurrentPuzzle() {
    if (!puzzle || completionRecorded) {
      $('#status-message').textContent = 'Completed puzzles cannot be bookmarked.';
      return;
    }
    const checkedWords = puzzle.placements.filter(word => word.checked).map(wordKey);
    const puzzleSnapshot = JSON.parse(JSON.stringify({
      id: puzzle.id,
      seed: puzzle.seed,
      size: puzzle.size,
      difficulty: puzzle.difficulty,
      category: puzzle.category,
      grid: puzzle.grid,
      placements: puzzle.placements,
      clues: puzzle.clues,
    }));
    puzzleSnapshot.placements?.forEach(item => { delete item.checked; });

    const filledCount = puzzle.placements.filter(w => w.cells.every(c => answers[c.row]?.[c.col])).length;
    const existing = window.CrosswordStorage.get().bookmarked;
    const isUpdatingSame = Boolean(existing && existing.id === puzzle.id);

    window.CrosswordStorage.update(data => {
      data.bookmarked = {
        id: puzzle.id,
        seed: puzzle.seed,
        difficulty: puzzle.difficulty,
        category: puzzle.category,
        answers: answers.map(row => [...row]),
        selectedCell: selectedCell ? { ...selectedCell } : null,
        direction,
        seconds,
        hintsThisPuzzle,
        mistakes,
        checkAttempts,
        checkedWords,
        daily: Boolean(puzzle.daily),
        dailyDate: puzzle.dailyDate || null,
        puzzleNumber: puzzle.puzzleNumber || null,
        isAdaptiveDifficulty: Boolean(puzzle.isAdaptiveDifficulty),
        selectionReason: $('#puzzle-date')?.textContent || '',
        puzzleData: puzzleSnapshot,
        bookmarkedAt: Date.now(),
      };
    });

    playTone('reveal');
    syncBookmarkUI();
    $('#status-message').textContent = isUpdatingSame
      ? `Bookmark updated (${filledCount}/${puzzle.placements.length} words).`
      : `Puzzle bookmarked (${filledCount}/${puzzle.placements.length} words). Use Resume in the top bar anytime.`;
  }

  function resumeBookmarkedPuzzle() {
    const savedBookmark = window.CrosswordStorage.get().bookmarked;
    if (!savedBookmark) {
      $('#status-message').textContent = 'No bookmarked puzzle saved yet. Click Bookmark to save your progress.';
      return;
    }
    dailyRequestId++;
    startPuzzle({
      seed: savedBookmark.seed,
      difficulty: savedBookmark.difficulty,
      category: savedBookmark.category,
      daily: Boolean(savedBookmark.daily),
      dailyDate: savedBookmark.dailyDate,
      puzzleNumber: savedBookmark.puzzleNumber,
      puzzleData: savedBookmark.puzzleData || null,
      restore: {
        ...savedBookmark,
        running: true,
      },
      isAdaptiveDifficulty: Boolean(savedBookmark.isAdaptiveDifficulty),
      selectionReason: savedBookmark.daily ? '' : (savedBookmark.selectionReason || 'Resumed from bookmark'),
      navId: 'resume-nav',
    });
    focusSelected();
    const filledCount = puzzle.placements.filter(w => w.cells.every(c => answers[c.row]?.[c.col])).length;
    $('#status-message').textContent = `Resumed bookmarked puzzle (${filledCount}/${puzzle.placements.length} words).`;
  }

  function startAdaptivePuzzle() {
    const latest = window.CrosswordStorage.get();
    const availableCategories = [...new Set(window.CROSSWORD_VOCABULARY.map(item => item.category))].sort();
    const plan = window.CrosswordIntelligence.planNextPuzzle(
      latest.playerModel,
      latest.preferences,
      availableCategories
    );
    if (!latest.preferences.category && latest.playerModel) {
      latest.playerModel.recentCategories = [...(latest.playerModel.recentCategories || []), plan.category || null].slice(-6);
      latest.playerModel.recentSeeds = [...(latest.playerModel.recentSeeds || []), plan.seed].slice(-10);
      window.CrosswordStorage.save();
    }
    startPuzzle({
      seed: plan.seed,
      difficulty: plan.difficulty,
      category: plan.category,
      avoidWords: plan.avoidWords,
      weakCategories: plan.weakCategories,
      strongCategories: plan.strongCategories,
      isAdaptiveDifficulty: plan.isAdaptiveDifficulty,
      selectionReason: plan.selectionReason,
    });
  }

  function requestRuleHint() {
    if (!running || !puzzle) return;
    const item = activePlacement();
    if (!item) return;

    const key = wordKey(item);
    const existing = aiHintsByWord.get(key) || { tier: 0, text: '', label: 'Hint 1/3', dismissed: true, mode: 'hint' };
    const metric = getWordMetric(item);

    if (existing.tier >= 3 && existing.text) {
      aiHintsByWord.set(key, { ...existing, dismissed: false, mode: 'hint' });
      renderAssistForActiveWord();
      return;
    }

    const nextTier = Math.min(3, existing.tier + 1);
    const generated = window.CrosswordIntelligence.generateRuleBasedHint(puzzle, item, answers, {
      tier: nextTier,
      previousMistakes: metric?.mistakeChecks || 0,
      difficulty: puzzle.difficulty,
    });

    aiHintsByWord.set(key, {
      tier: nextTier,
      label: generated.label,
      text: generated.text,
      dismissed: false,
      mode: 'hint',
    });

    if (metric) metric.hints++;
    hintsThisPuzzle++;
    playTone('reveal');
    renderAssistForActiveWord();
    saveGame();
    $('#status-message').textContent = `${generated.label} ready for ${item.number} ${item.direction}.`;
  }

  function showMistakeInsight() {
    if (!running || !puzzle) return;
    const item = activePlacement();
    if (!item) return;
    const key = wordKey(item);
    const metric = getWordMetric(item);
    const analysis = window.CrosswordIntelligence.analyzeWordEntry(puzzle, item, answers, metric);
    if (analysis.status !== 'incorrect') {
      $('#status-message').textContent = analysis.message;
      return;
    }
    const existing = aiHintsByWord.get(key) || { tier: 0 };
    aiHintsByWord.set(key, {
      ...existing,
      label: analysis.hasConflicts ? 'Conflict' : 'Mistake note',
      text: analysis.detail || analysis.message,
      dismissed: false,
      mode: 'mistake',
    });
    renderAssistForActiveWord();
    $('#status-message').textContent = analysis.message;
  }

  async function newDaily() {
    const requestId = ++dailyRequestId;
    $('#status-message').textContent = 'Loading today’s daily puzzle…';

    let dailyDate = today();
    let puzzleNumber = null;
    let fetchedPuzzle = null;

    try {
      const response = await fetch('/api/daily', { cache: 'no-store' });
      if (response.ok) {
        const data = await response.json();
        if (data?.date && data?.puzzle) {
          dailyDate = data.date;
          puzzleNumber = data.puzzleNumber || null;
          fetchedPuzzle = data.puzzle;
        }
      }
    } catch (error) {
      console.warn('Could not reach /api/daily; falling back to deterministic UTC daily puzzle.', error);
    }

    if (requestId !== dailyRequestId) return;

    const latestState = window.CrosswordStorage.get();
    const existing = latestState.current;
    const completed = latestState.daily[dailyDate]?.completed;

    if (existing?.daily && existing.id === `daily-${dailyDate}` && !completed) {
      startPuzzle({
        seed: existing.seed,
        difficulty: 'Medium',
        daily: true,
        dailyDate,
        puzzleNumber: puzzleNumber || existing.puzzleNumber,
        puzzleData: fetchedPuzzle,
        restore: existing,
      });
      return;
    }

    if (completed) {
      $('#status-message').textContent = 'Today’s puzzle is already complete. Your result is saved in Statistics.';
      showStats();
      return;
    }

    startPuzzle({
      seed: `daily-${dailyDate}`,
      difficulty: 'Medium',
      daily: true,
      dailyDate,
      puzzleNumber,
      puzzleData: fetchedPuzzle,
    });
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
  function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    $('#theme-toggle').textContent = theme === 'dark' ? 'Use light theme' : 'Use dark theme';
    const metaTheme = $('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#1E1E20' : '#ECEEF2');
    window.CrosswordStorage.update(data => data.preferences.theme = theme);
  }
  function setSound(enabled) {
    state.preferences.sound = enabled;
    $('#sound-toggle').textContent = enabled ? 'Sound on' : 'Sound off';
    $('#sound-toggle').setAttribute('aria-pressed', String(enabled));
    const toolbarBtn = $('#toolbar-sound-toggle');
    if (toolbarBtn) {
      toolbarBtn.setAttribute('aria-pressed', String(enabled));
      toolbarBtn.setAttribute('title', enabled ? 'Sound on (click to mute)' : 'Sound off (click to unmute)');
      toolbarBtn.setAttribute('aria-label', enabled ? 'Mute sound effects' : 'Unmute sound effects');
    }
    window.CrosswordStorage.save();
  }
  function setMusic(enabled, { applyAudio = true } = {}) {
    state.preferences.music = enabled;
    const settingsBtn = $('#music-toggle');
    if (settingsBtn) {
      settingsBtn.textContent = enabled ? 'Music on' : 'Music off';
      settingsBtn.setAttribute('aria-pressed', String(enabled));
    }
    const toolbarBtn = $('#toolbar-music-toggle');
    if (toolbarBtn) {
      toolbarBtn.setAttribute('aria-pressed', String(enabled));
      toolbarBtn.setAttribute('title', enabled ? 'Soothing music on (click to mute)' : 'Soothing music off (click to play)');
      toolbarBtn.setAttribute('aria-label', enabled ? 'Mute soothing music' : 'Play soothing music');
    }
    window.CrosswordStorage.save();
    if (applyAudio) {
      if (enabled) startMusic();
      else stopMusic(false);
    }
  }
  function togglePause() {
    if (!puzzle || completionRecorded) return;
    running = !running;
    if (!running) hideWordToast(true);
    syncPauseOverlay();
    saveGame();
    $('#status-message').textContent = running ? 'Timer resumed.' : 'Timer paused.';
    if (running) focusSelected();
  }

  board.addEventListener('animationend', event => {
    if (event.animationName === 'gridFadeIn') board.classList.remove('is-entering');
  });

  function handleGridKeydown(event) {
    if (!running || !puzzle || completionRecorded) return false;
    if (event.metaKey || event.ctrlKey || event.altKey) return false;
    if (document.querySelector?.('dialog[open]')) return false;

    if (/^[a-z]$/i.test(event.key) && event.key.length === 1) {
      event.preventDefault();
      enterLetter(event.key);
      return true;
    }

    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      if (!selectedCell) return true;
      if (event.shiftKey) {
        clearWord();
        focusSelected();
        return true;
      }
      if (answers[selectedCell.row][selectedCell.col]) {
        answers[selectedCell.row][selectedCell.col] = '';
        clearCheckedStateForCell(selectedCell.row, selectedCell.col);
        playTone('delete');
      } else if (event.key === 'Backspace') {
        moveCursor(1, true);
        if (selectedCell && answers[selectedCell.row][selectedCell.col]) {
          answers[selectedCell.row][selectedCell.col] = '';
          clearCheckedStateForCell(selectedCell.row, selectedCell.col);
          playTone('delete');
        }
      }
      renderBoard();
      focusSelected();
      saveGame();
      return true;
    }

    const arrow = { ArrowLeft: 'across', ArrowRight: 'across', ArrowUp: 'down', ArrowDown: 'down' }[event.key];
    if (arrow) {
      event.preventDefault();
      if (!selectedCell) return true;
      const dr = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
      const dc = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      let row = selectedCell.row + dr;
      let col = selectedCell.col + dc;
      while (puzzle.grid[row]?.[col] === null) {
        row += dr;
        col += dc;
      }
      if (puzzle.grid[row]?.[col]) {
        selectedCell = { row, col };
        direction = placementAt(selectedCell, arrow) ? arrow : (activePlacement()?.direction || arrow);
      } else if (placementAt(selectedCell, arrow)) {
        direction = arrow;
      }
      setClueTab(activePlacement()?.direction || direction);
      renderBoard();
      focusSelected();
      saveGame();
      return true;
    }

    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      navigateClue(event.shiftKey ? -1 : 1);
      return true;
    }

    if (event.key === ' ') {
      event.preventDefault();
      if (!selectedCell) return true;
      const other = direction === 'across' ? 'down' : 'across';
      if (placementAt(selectedCell, other)) {
        direction = other;
        setClueTab(direction);
        renderBoard();
        focusSelected();
        saveGame();
      }
      return true;
    }

    return false;
  }

  board.addEventListener('keydown', handleGridKeydown);
  $('#tab-across').addEventListener('click', () => setClueTab('across'));
  $('#tab-down').addEventListener('click', () => setClueTab('down'));
  $('#ai-hint').addEventListener('click', requestRuleHint);
  $('#ai-explain-mistake').addEventListener('click', showMistakeInsight);
  $('#ai-hint-dismiss').addEventListener('click', () => {
    const item = activePlacement();
    if (item) {
      const existing = aiHintsByWord.get(wordKey(item));
      if (existing) existing.dismissed = true;
    }
    renderAssistForActiveWord();
  });
  $('#check-word').addEventListener('click', checkWord); $('#reveal-letter').addEventListener('click', revealLetter); $('#reveal-word').addEventListener('click', revealWord); $('#clear-word').addEventListener('click', clearWord);
  $('#prev-clue').addEventListener('click', () => navigateClue(-1)); $('#next-clue').addEventListener('click', () => navigateClue(1));
  $('#bookmark-button')?.addEventListener('click', bookmarkCurrentPuzzle);
  $('#pause-button').addEventListener('click', togglePause);
  $('#resume-overlay-button').addEventListener('click', togglePause);
  $('#new-puzzle').addEventListener('click', () => { dailyRequestId++; startAdaptivePuzzle(); });
  $('#daily-link').addEventListener('click', event => { event.preventDefault(); newDaily(); });
  $('#resume-nav')?.addEventListener('click', event => { event.preventDefault(); resumeBookmarkedPuzzle(); });
  $('#home-link').addEventListener('click', event => { event.preventDefault(); setActiveNav(puzzle?.daily ? 'daily-link' : 'home-nav'); focusSelected(); $('#status-message').textContent = 'Welcome back to your puzzle.'; });
  $('#home-nav').addEventListener('click', event => {
    event.preventDefault();
    dailyRequestId++;
    if (puzzle?.daily) startAdaptivePuzzle();
    else { setActiveNav('home-nav'); focusSelected(); }
  });
  $('#category-nav').addEventListener('click', event => {
    event.preventDefault();
    setActiveNav('category-nav');
    $('#category-select').focus();
    $('#status-message').textContent = 'Choose a difficulty and category below, then start a new puzzle.';
  });
  $('#statistics-link').addEventListener('click', event => { event.preventDefault(); showStats(); });
  $('#settings-link').addEventListener('click', event => { event.preventDefault(); $('#settings-dialog').showModal(); });
  $('#theme-toggle').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
  const handleSoundToggle = () => {
    const next = !state.preferences.sound;
    setSound(next);
    if (next) playTone('letter');
  };
  const handleMusicToggle = () => {
    const next = !state.preferences.music;
    setMusic(next);
    $('#status-message').textContent = next ? 'Soothing music on.' : 'Soothing music off.';
  };
  $('#sound-toggle').addEventListener('click', handleSoundToggle);
  $('#toolbar-sound-toggle')?.addEventListener('click', handleSoundToggle);
  $('#music-toggle')?.addEventListener('click', handleMusicToggle);
  $('#toolbar-music-toggle')?.addEventListener('click', handleMusicToggle);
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
  $('#restart-puzzle').addEventListener('click', () => {
    openConfirm({
      title: 'Restart puzzle?',
      message: 'This will clear all letters entered in the current puzzle.',
      confirmLabel: 'Restart',
      onConfirm: () => {
        if (puzzle.daily) {
          startPuzzle({ puzzleData: puzzle, daily: true, dailyDate: puzzle.dailyDate, puzzleNumber: puzzle.puzzleNumber });
        } else {
          startPuzzle({ seed: puzzle.seed, difficulty: puzzle.difficulty, category: puzzle.category, isAdaptiveDifficulty: puzzle.isAdaptiveDifficulty });
        }
      }
    });
  });
  $('#reset-data').addEventListener('click', () => {
    openConfirm({
      title: 'Reset device data?',
      message: 'This removes all saved puzzles, preferences, and statistics on this device.',
      confirmLabel: 'Reset data',
      onConfirm: () => { window.CrosswordStorage.reset(); location.reload(); }
    });
  });
  $('#confirm-cancel').addEventListener('click', () => { pendingConfirmAction = null; $('#confirm-dialog').close(); });
  $('#confirm-accept').addEventListener('click', () => {
    const action = pendingConfirmAction;
    pendingConfirmAction = null;
    $('#confirm-dialog').close();
    if (action) action();
  });
  $('#close-stats').addEventListener('click', () => $('#statistics-dialog').close()); $('#close-settings').addEventListener('click', () => $('#settings-dialog').close()); $('#close-completion').addEventListener('click', () => $('#completion-dialog').close());
  $('#completion-dialog').addEventListener('close', stopConfetti);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' || event.metaKey || event.ctrlKey || event.altKey) return;
    if (board.contains(event.target)) return;
    if (event.target?.matches?.('input, select, textarea, button, a, summary, [role="button"], [role="tab"], dialog, dialog *')) return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Backspace', 'Delete', 'Enter'].includes(event.key) || (/^[a-z]$/i.test(event.key) && event.key.length === 1)) {
      handleGridKeydown(event);
    }
  });
  setInterval(() => { if (puzzle && running && !completionRecorded) { seconds++; $('#timer').textContent = formatTime(seconds); if (seconds % 5 === 0) saveGame(); } }, 1000);
  const categories = [...new Set(window.CROSSWORD_VOCABULARY.map(item => item.category))].sort();
  for (const category of categories) { const option = document.createElement('option'); option.value = category; option.textContent = category; $('#category-select').append(option); }
  $('#difficulty-select').value = state.preferences.difficulty; $('#category-select').value = state.preferences.category;
  setTheme(state.preferences.theme);
  setSound(state.preferences.sound);
  setMusic(state.preferences.music, { applyAudio: false });
  const handleFirstAudioUnlock = event => {
    if (!state.preferences.music || musicPlaying || document.hidden) return;
    if (event.target?.closest?.('#toolbar-music-toggle, #music-toggle')) return;
    startMusic();
  };
  document.addEventListener('pointerdown', handleFirstAudioUnlock, { passive: true });
  document.addEventListener('keydown', handleFirstAudioUnlock, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopMusic(true);
    else if (state.preferences.music && audioContext && audioContext.state === 'running') startMusic();
  });
  const saved = state.current;
  if (saved && saved.updatedAt && Date.now() - saved.updatedAt < 30 * 86400000 && !(saved.daily && state.daily[today()]?.completed)) {
    if (saved.daily) {
      if (saved.id === `daily-${today()}`) newDaily();
      else startAdaptivePuzzle();
    } else {
      startPuzzle({ seed: saved.seed, difficulty: saved.difficulty, category: saved.category, restore: saved, isAdaptiveDifficulty: saved.isAdaptiveDifficulty });
    }
  } else {
    startAdaptivePuzzle();
  }
})();
