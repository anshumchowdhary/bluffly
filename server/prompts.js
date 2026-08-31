// Random prompts given to the Subject each round. Kept server-side only —
// there's nothing secret about them, they're just easier to manage here.

const PROMPTS = [
  'Tell us 2 truths and 1 lie about your childhood.',
  'Tell us 2 truths and 1 lie about the strangest thing in your fridge right now.',
  'Tell us 2 truths and 1 lie about a job you once had.',
  'Tell us 2 truths and 1 lie about your worst travel experience.',
  'Tell us 2 truths and 1 lie about a weird talent you have.',
  'Tell us 2 truths and 1 lie about something embarrassing that happened at school.',
  'Tell us 2 truths and 1 lie about your first pet.',
  'Tell us 2 truths and 1 lie about a scar or injury you have.',
  'Tell us 2 truths and 1 lie about the last dream you remember.',
  'Tell us 2 truths and 1 lie about something you believed as a kid.',
  'Tell us 2 truths and 1 lie about a celebrity you have met or almost met.',
  'Tell us 2 truths and 1 lie about your worst haircut ever.',
  'Tell us 2 truths and 1 lie about a food you refuse to eat.',
  'Tell us 2 truths and 1 lie about something that happened on a first date.',
  'Tell us 2 truths and 1 lie about a rule you broke recently.',
  'Tell us 2 truths and 1 lie about your most-used app on your phone.',
  'Tell us 2 truths and 1 lie about a time you got lost.',
  'Tell us 2 truths and 1 lie about something you\'re surprisingly good at.',
  'Tell us 2 truths and 1 lie about a gift you regifted.',
  'Tell us 2 truths and 1 lie about your dream vacation.',
  'Tell us 2 truths and 1 lie about a time you cried at a movie.',
  'Tell us 2 truths and 1 lie about your most irrational fear.',
  'Tell us 2 truths and 1 lie about something you did to win a bet.',
  'Tell us 2 truths and 1 lie about a family tradition.',
  'Tell us 2 truths and 1 lie about the worst advice you ever followed.',
  'Tell us 2 truths and 1 lie about a time you got in trouble at work.',
  'Tell us 2 truths and 1 lie about your most-used emoji.',
  'Tell us 2 truths and 1 lie about a sport or hobby you quit.',
  'Tell us 2 truths and 1 lie about a text you sent to the wrong person.',
  'Tell us 2 truths and 1 lie about the last thing you Googled.',
  'Tell us 2 truths and 1 lie about a time you were starstruck.',
  'Tell us 2 truths and 1 lie about a nickname you\'ve had.',
  'Tell us 2 truths and 1 lie about your relationship with your neighbors.',
  'Tell us 2 truths and 1 lie about something you\'ve won.',
  'Tell us 2 truths and 1 lie about the most useless thing you own.',
  'Tell us 2 truths and 1 lie about a superstition you follow.',
  'Tell us 2 truths and 1 lie about a time you pulled an all-nighter.',
  'Tell us 2 truths and 1 lie about something you learned the hard way.',
  'Tell us 2 truths and 1 lie about a concert or show you went to.',
  'Tell us 2 truths and 1 lie about your browser history right now.',
  'Tell us 2 truths and 1 lie about a lie you told your parents.',
  'Tell us 2 truths and 1 lie about your ideal Sunday.',
  'Tell us 2 truths and 1 lie about the last argument you had.',
  'Tell us 2 truths and 1 lie about a skill you learned online.',
  'Tell us 2 truths and 1 lie about your worst roommate story.',
];

// Fallback statements used if a Subject runs out of time and never submits
// anything. Keeps the round moving instead of stalling the whole room.
const FALLBACK_STATEMENTS = [
  'I once won a small prize in a raffle.',
  'I have never left my home country.',
  'I can name every planet in the solar system in order.',
];
const FALLBACK_LIE_INDEX = 1;

function getRandomPrompt(usedSet) {
  const available = PROMPTS.filter((p) => !usedSet.has(p));
  const pool = available.length > 0 ? available : PROMPTS;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  usedSet.add(pick);
  return pick;
}

module.exports = { PROMPTS, getRandomPrompt, FALLBACK_STATEMENTS, FALLBACK_LIE_INDEX };
