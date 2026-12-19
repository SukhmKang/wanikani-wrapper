import test from 'node:test'
import assert from 'node:assert/strict'
import { checkMeaning, checkReading, normalizeReading } from './answerCheck.js'

const firstStage = {
  characters: '第一段',
  readings: [{ reading: 'だいいちだん', accepted_answer: true }],
}

test('第一段 tolerates separators in kana, pasted romaji and transcribed readings', () => {
  for (const input of ['だいいちだ ん', ' だいいちだ　ん ', 'ダイイチ　ダン', 'だい\tいち\nだん',
    'dai ichi dan', 'だいいちだn', 'だいいちだ n', 'だいいちだ　Ｎ', 'DAIICHIDAN', 'daiichidann']) {
    const submitted = normalizeReading(input)
    assert.equal(submitted, 'だいいちだん', input)
    assert.deepEqual(checkReading(input, firstStage), { correct: true }, input)
    assert.deepEqual(checkReading(submitted, firstStage), { correct: true }, input)
  }
})

test('whitespace does not relax the required kana or merge a syllabic n with the next word', () => {
  assert.equal(normalizeReading('shin you'), 'しんよう')
  assert.equal(normalizeReading('shinyou'), 'しにょう')
  for (const input of ['だいいちだ', 'だいいち たん', 'だいいちだんん', 'だいちだん', 'だいいちだん。', '　 ']) {
    assert.deepEqual(checkReading(input, firstStage), { correct: false }, input)
  }
})

test('non-accepted readings still prompt for the correct type and meanings keep their spaces', () => {
  const item = {
    readings: [
      { type: 'kunyomi', reading: 'もと', accepted_answer: true },
      { type: 'onyomi', reading: 'ほん', accepted_answer: false },
    ],
    meanings: [{ meaning: 'book', accepted_answer: true }],
  }
  assert.deepEqual(checkReading('ホ　n', item), {
    correct: false, wrongReadingType: 'onyomi', expectedTypes: ['kunyomi'],
  })
  assert.equal(checkMeaning('b o o k', item).correct, false)
})
