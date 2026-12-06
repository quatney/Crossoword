# Crossword

A responsive, offline friendly crossword game built with HTML, CSS, and vanilla JavaScript. It has no build step, backend, framework, or runtime data fetch. Open `index.html` in a modern browser or serve this directory with a static HTTP server.

## Project files

- `index.html` — semantic page structure and dialogs.
- `css/styles.css`, `css/grid.css`, `css/responsive.css` — design tokens, application layout, crossword cells, and responsive behavior.
- `js/vocabulary.js` — self contained vocabulary data (3,777 unique entries after explicit-content filtering).
- `js/validator.js` — vocabulary and generated-puzzle integrity checks.
- `js/generator.js` — seeded, intersection-first crossword generator.
- `js/app.js` — rendering, keyboard and pointer input, controls, daily puzzle, timer, and gameplay.
- `js/storage.js` — guarded LocalStorage read/write and defaults.
- `js/statistics.js` — completion records and streak/stat calculations.

## Puzzle generation

The generator hashes a seed into a repeatable pseudo-random stream, starts with a vocabulary entry, then considers only placements that cross an existing word. Each proposal must match shared letters, fit within the board, and avoid side-by-side word collisions. It scores candidate boards and keeps the strongest connected result. Attempts are bounded; a failed build throws an error instead of returning a partial puzzle. Clue numbers are assigned in row-major order at actual Across and Down starts. Daily seeds use the browser's local calendar date, so the puzzle stays consistent for that date on that device.

`validator.js` checks vocabulary uniqueness, answer characters and length, clues, categories, and difficulty labels. It also checks generated grid dimensions, entry letters, connectivity, directions, and clue counts before a board can be returned.

## Vocabulary

The vocabulary is normalized from WordNet 3.1 noun synsets and ranked with a common-English frequency list. It includes concise dictionary glosses and category and difficulty labels. Some dictionary glosses may be less natural than editorial crossword clues; additions should be reviewed for spelling, tone, and clue quality before inclusion.

Add entries to `window.CROSSWORD_VOCABULARY` in `js/vocabulary.js` with this shape:

```js
{ word: "PLANET", clue: "A celestial body orbiting a star.", category: "Space", difficulty: "Easy" }
```

Answers must be alphabetic and 3–15 letters. Use one of the 20 categories and `Easy`, `Medium`, or `Hard`. Data is licensed under WordNet's permissive license; the ranking list comes from the first20hours/google-10000-english project.

## Controls and saved data

Select squares with a pointer; click a selected crossing again to switch direction. Type letters to advance, use arrows to navigate, Backspace/Delete to erase, and Tab to move between clues. Check, reveal, and clear actions apply to the active word. Difficulty and category affect subsequent puzzles. Progress and preferences save in LocalStorage. Settings includes theme selection and a full local-data reset.

## Verification

The vocabulary validator reports 3,777 unique entries with no structural validation errors. Deterministic Easy, Medium, and Hard builds were generated for three seeds apiece; all nine passed the puzzle validator. Browser interaction and responsive layout should still be reviewed in a browser on desktop and mobile before release.
