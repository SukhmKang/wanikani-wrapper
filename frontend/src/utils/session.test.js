import test from 'node:test'
import assert from 'node:assert/strict'
import { advance, beginRound, learnNext } from './session.js'
import { checkMeaning, checkReading } from './answerCheck.js'

const vocab = { subject_type: 'vocabulary' }
const radical = { subject_type: 'radical' }
const rows = Array.from({ length: 7 }, (_, i) => ({ assignment_id: i + 1 }))

test('mistakes and phases follow the item across requeues', () => {
  let q = beginRound(rows.slice(0, 2), 'reviews')
  q = advance(q, false, vocab)
  assert.equal(q.items[0].assignment_id, 2)
  q = advance(q, true, radical)
  assert.equal(q.items[0].meaning, 1)
  q = advance(q, true, vocab)
  q = advance(q, false, vocab)
  assert.deepEqual(q.items, [{ assignment_id: 1, phase: 'reading', reading: 1, meaning: 1 }])
  assert.equal(advance(q, true, vocab).items.length, 0)
})

test('lessons stay inside their five-item group and require a quiz', () => {
  let q = beginRound(rows, 'lessons')
  for (let i = 0; i < 5; i++) {
    assert.equal(q.learning, i)
    q = learnNext(q)
  }
  assert.equal(q.learning, null)
  q = advance(q, false, radical, () => .999)
  assert.deepEqual(q.items.map(i => i.assignment_id), [2,3,4,5,1,6,7])
  for (let i = 0; i < 5; i++) q = advance(q, true, radical)
  assert.equal(q.batch, 2)
  assert.equal(q.learning, 0)
  assert.equal(q.items[0].assignment_id, 6)
})

test('blacklist has priority, whitelist and synonyms are local, short words are strict', () => {
  const item = {
    meanings: [{ meaning: 'Cat', accepted_answer: true }, { meaning: 'feline', accepted_answer: true }],
    study_material: { meaning_synonyms: ['kitty', 'dog'] },
    auxiliary_meanings: [{ type: 'whitelist', meaning: 'tom' }, { type: 'blacklist', meaning: 'dog' }],
  }
  assert.ok(checkMeaning('dog', item).blacklisted)
  for (const answer of [' TOM ', 'cat', 'Kitty', 'feline', 'felin', 'felinne', 'felone']) {
    assert.ok(checkMeaning(answer, item).correct, answer)
  }
  for (const answer of ['car', 'fin', 'feed', '']) assert.equal(checkMeaning(answer, item).correct, false)
})

test('readings support kana, romaji and warnings without accepting a different reading type', () => {
  const item = { readings: [
    { type: 'onyomi', reading: 'せい', accepted_answer: true },
    { type: 'kunyomi', reading: 'なま', accepted_answer: false },
  ] }
  for (const answer of ['せい', 'セイ', 'sei']) assert.ok(checkReading(answer, item).correct)
  assert.equal(checkReading('nama', item).wrongReadingType, 'kunyomi')
  assert.equal(checkReading('そう', item).correct, false)
})
