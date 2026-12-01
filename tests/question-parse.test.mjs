import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchQuestion} from '../public/shared/question-parse.js';
import {PREDICATES} from '../public/shared/roster.js';

const id = (text, isLegal) => {
  const r = matchQuestion(text, isLegal);
  return r.status === 'ok' ? r.predicate.id : r.status;
};

test('typed phrasings resolve to the predicate they describe', () => {
  const ordinary = matchQuestion('does your character wear glasses?');
  assert.equal(ordinary.status, 'ok');
  assert.equal(ordinary.predicate.id, 'glasses');
  assert.equal(ordinary.warning, undefined);
  assert.equal(id('Glasses'), 'glasses');
  assert.equal(id('is he wearing specs'), 'glasses');
  assert.equal(id('do they have a beard'), 'beard');
  assert.equal(id('moustache?'), 'moustache');
  assert.equal(id('mustache'), 'moustache');            // the other spelling
  assert.equal(id('are they wearing a hat'), 'hat');
  assert.equal(id('does she wear earrings'), 'earrings');
  assert.equal(id('scarf'), 'scarf');
});

test('the qualifier decides between the hair questions, not the word "hair"', () => {
  assert.equal(id('does your character have long hair'), 'long_hair');
  assert.equal(id('curly hair?'), 'curly_hair');
  assert.equal(id('is their hair black'), 'hair_black');
  assert.equal(id('brown hair'), 'hair_brown');
  assert.equal(id('are they blonde'), 'hair_blond');
  assert.equal(id('ginger?'), 'hair_red');
  assert.equal(id('red hair'), 'hair_red');
});

test('blank, unknown and spent questions offer only legal choices', () => {
  const isLegal = candidate => candidate === 'hat';
  const cases = [
    ['', 'empty'],
    ['   ', 'empty'],
    ['does your character have hair', 'unknown'],
    ['is your character happy?', 'unknown'],
    ['early riser?', 'unknown'],
    ['is he earnest', 'unknown'],
    ['earlings', 'unknown'],
    ['glasses', 'spent'],
  ];
  for (const [text, status] of cases) {
    const question = matchQuestion(text, isLegal);
    assert.equal(question.status, status, JSON.stringify(text));
    assert.deepEqual(question.options.map(p => p.id), ['hat'], JSON.stringify(text));
  }
  assert.deepEqual(matchQuestion('is your character happy?').options, PREDICATES);
});

test('every predicate is reachable by typing its own label', () => {
  for (const p of PREDICATES) assert.equal(id(p.label), p.id, `unreachable: ${p.label}`);
});

test('two questions joined into one are refused, not half-answered', () => {
  // Reported: "Does the character have glasses, and have earrings?" silently
  // resolved to earrings alone and spent the turn on it.
  for (const q of ['Does the character have glasses, and have earrings?',
                   'glasses and earrings',
                   'does your character wear glasses or a hat',
                   'a hat, plus a scarf']) {
    const r = matchQuestion(q);
    assert.equal(r.status, 'compound', q);
    assert.ok(r.options.length >= 2, q);
  }
});

test('a joined question with only one half recognised warns instead of going quiet', () => {
  // The other half was a typo ("earlings"), so only glasses resolves. It may be
  // asked, but the player has to be told the rest is being dropped.
  const r = matchQuestion('Does the character have glasses, and have earlings?');
  assert.equal(r.status, 'ok');
  assert.equal(r.predicate.id, 'glasses');
  assert.equal(r.warning, 'one_per_turn');
});
