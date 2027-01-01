// Sedi — the glossary. Only ideas you can actually practise in Sedi, each with where it lives and how to do it.
// One source for both places you can ask: Atom ("what is time blocking?") and Help (Navoro's walkthroughs).
// The Navoro pack is generated from this list by scripts/build-glossary.mjs, so the two never drift apart.

export const GLOSSARY = [
  {
    id: 'time-blocking', term: 'Time blocking', also: ['time block', 'time-block', 'timeblocking', 'block my time', 'block time'],
    what: 'Giving each piece of work its own slot on the clock, so your day is a set of blocks instead of a loose list.',
    why: 'A task with a time is far more likely to happen than one that’s just on a list.',
    steps: [
      ['Choose Timely', 'Choose Timely in the tool buttons (right edge, or the bottom bar on phones).', 'timely'],
      ['Click Daily', 'Click Daily.', 'daily'],
      ['Add a block', 'Click Add something right now on the now-line, or hover an empty half hour and click the “Add at…” pill.', 'add-something-right-now'],
      ['Name it and size it', 'Type what the block is for. Drag its bottom edge to set how long it runs.', null],
    ],
  },
  {
    id: 'daily-plan', term: 'Daily plan', also: ['plan my day', 'plan the day', 'plan today', 'daily planning'],
    what: 'A short list of what you’ll do today, made before the day gets busy, then given times.',
    why: 'Deciding once in the morning saves deciding again every hour.',
    steps: [
      ['Choose Timely', 'Choose Timely in the tool buttons (right edge, or the bottom bar on phones).', 'timely'],
      ['Click Daily', 'Click Daily.', 'daily'],
      ['Add to today’s plan', 'Type into Add to today’s plan and press Enter. Three to five things is plenty.', 'add-to-today-s-plan'],
      ['Give it a time', 'Click Schedule it today on an item, or drag it onto a time on the day.', 'schedule-it-today'],
    ],
  },
  {
    id: 'priorities', term: 'Priorities', also: ['prioritize', 'prioritise', 'prioritizing', 'prioritising', 'what matters most', 'triage'],
    what: 'The few things that matter most right now. Choosing them first makes everything else easier to place.',
    why: 'When everything looks equal, the urgent beats the important. Marking a few keeps them in front of you.',
    steps: [
      ['Choose Boardly', 'Choose Boardly in the tool buttons (right edge, or the bottom bar on phones).', 'boardly'],
      ['Open Quick view', 'Click Quick view, next to the categories.', 'quick-view'],
      ['Star what matters', 'Tap the star on the one to three cards that matter most. They move to Priorities.', null],
      ['Clear what’s stuck', 'Under Needs a look, finish, move or delete anything that’s just a title or hasn’t changed in two weeks.', null],
    ],
  },
  {
    id: 'brain-dump', term: 'Brain dump', also: ['braindump', 'unload', 'empty my head', 'clear my head', 'get it all out'],
    what: 'Getting everything on your mind out of your head and written down, before you sort any of it.',
    why: 'Your head is for having ideas, not holding them. Once it’s all out, it’s easier to see what matters.',
    steps: [
      ['Open Atom', 'Click Atom (⌘K to type).', 'atom-k-to-type'],
      ['Click Unload', 'Click Unload.', 'unload'],
      ['Talk it out', 'Say everything on your mind. Pause between thoughts; Atom writes each one down while you keep going.', null],
      ['Keep what matters', 'Click Add on the cards you want, then click Done.', 'done'],
    ],
  },
  {
    id: 'weekly-review', term: 'Weekly review', also: ['week review', 'review my week', 'plan my week', 'weekly planning', 'weekly plan'],
    what: 'A short, regular look back at the week and ahead at the next, so nothing slips through.',
    why: 'Fifteen minutes once a week keeps your lists honest and your week realistic.',
    steps: [
      ['Choose Timely', 'Choose Timely in the tool buttons (right edge, or the bottom bar on phones).', 'timely'],
      ['Click Weekly', 'Click Weekly. Look over what happened and what’s still open.', 'weekly'],
      ['Write the week’s plan', 'Type into This week’s plan and press Enter for each thing you want to get to.', 'this-week-s-plan'],
      ['Place it on days', 'Drag plan items onto days to give them a home.', null],
    ],
  },
  {
    id: 'smart-goal', term: 'SMART goal', also: ['smart goals', 'smart'],
    what: 'A goal that’s Specific, Measurable, Achievable, Relevant and Time-bound, so you’ll know when you’ve reached it.',
    why: '“Get fit” is a wish. “Run 5K without stopping by June” is a goal you can plan for.',
    steps: [
      ['Choose Boardly', 'Choose Boardly in the tool buttons (right edge, or the bottom bar on phones).', 'boardly'],
      ['Open a goal', 'Click the ⋯ Details button on a goal.', null],
      ['Shape it with SMART', 'Click Shape it with SMART and fill in each line.', 'smart-goal'],
      ['Save it', 'Click Save goal.', 'save-goal'],
    ],
  },
  {
    id: 'habit', term: 'Habit', also: ['habits', 'routine', 'routines', 'build a habit', 'daily habit'],
    what: 'Something you do on a steady rhythm until it no longer takes willpower.',
    why: 'A habit with a set time and a visible tick is easier to keep than one you have to remember.',
    steps: [
      ['Choose Timely', 'Choose Timely in the tool buttons (right edge, or the bottom bar on phones).', 'timely'],
      ['Click Daily', 'Click Daily.', 'daily'],
      ['Add a routine', 'Click Routine. Fill in What, choose how it Repeats and an optional Time, then click Add.', 'routine'],
      ['Tick it off', 'Each day, click Done for this day on the routine.', 'done-for-this-day'],
    ],
  },
  {
    id: 'focus-time', term: 'Focus time', also: ['focus', 'deep work', 'single tasking', 'single-tasking', 'focus mode', 'concentrate'],
    what: 'A stretch of time protected for one thing, with everything else out of sight.',
    why: 'Switching between tasks costs more than it feels like. One thing at a time gets more done.',
    steps: [
      ['Choose Timely', 'Choose Timely in the tool buttons (right edge, or the bottom bar on phones).', 'timely'],
      ['Turn on Focus', 'Click Focus (or press F). Everything that can wait fades.', 'focus'],
      ['Keep what you need', 'Hover a faded item and click Keep to leave it in view.', null],
      ['Turn it off', 'Click Focus again, or Show everything, when you’re done.', 'focus'],
    ],
  },
];

const norm = s => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const names = g => [g.term, ...g.also].map(norm);

/** The glossary entry a question is about, or null. Only questions that ask what something is, or how to do it. */
export function glossaryFor(q) {
  const t = norm(q);
  if (!/^(what s|what is|whats|what are|whats a|define|explain|tell me about|teach me|how do i|how can i|how to|help me|show me|what does|meaning of)\b/.test(t)
    && !/\b(mean|means|work|works)$/.test(t)) return null;
  let best = null;
  for (const g of GLOSSARY) for (const n of names(g)) {
    if (new RegExp(`\\b${n}\\b`).test(t) && (!best || n.length > best.n.length)) best = { g, n };
  }
  return best?.g || null;
}

/** The question that starts this entry's walkthrough in Help. */
export const walkthroughQ = g => `Try ${g.term.toLowerCase().replace('smart', 'SMART')} in Sedi`;
