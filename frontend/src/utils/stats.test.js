import assert from 'node:assert/strict'
import test from 'node:test'
import { buildStats, indexKanji, measure, nextGoal, percent, projection } from './stats.js'

const kanji = ['山', '川', '人', '日', '叱'].map((character, i) =>
  ({ character, id: i + 1, stage: [9, 5, 1, null, 0][i], level: i + 1 }))
const index = indexKanji(kanji)
const counts = { 山: 70, 川: 10, 人: 6, 日: 12, 千: 2 }

test('reading coverage weights repeats, includes non-WK and keeps locked items distinct', () => {
  const group = measure(counts, index, 5)
  assert.equal(group.ratio, .8)
  assert.equal(group.known, 2)
  assert.equal(group.outside, 2)
  assert.equal(measure(counts, index, 1).hits, 86)
  assert.equal(measure(counts, index, 9).hits, 70)
  assert.equal(percent(.99999), '>99.9%')
  assert.equal(percent(1), '100%')
  assert.equal(measure({ 𠮟: 1 }, index, 1).rows[0].id, 5)
})
test('goals prioritize the largest possible gains and exclude unattainable targets', () => {
  const { target, missing, remaining } = nextGoal(measure(counts, index, 5), 5)
  assert.deepEqual(missing.map(i => i.character), ['日', '人'])
  assert.equal(target, 85)
  assert.equal(remaining, 1)
  assert.equal(nextGoal(measure({ 山: 93, 千: 7 }, index, 1), 1).target, undefined)
})
test('level projections accumulate all subjects independent of SRS, excluding outside kanji', () => {
  const levels = projection(measure(counts, index, 9))
  assert.deepEqual(levels.slice(0, 5), [0, .7, .8, .86, .98])
  assert.equal(levels[60], .98)
})
test('novels are combined by occurrences, with no games, and reference sets are distinct', () => {
  const stats = buildStats({ kanji, sources: {
    library: [{ kind: 'book', counts: { 山: 30 } }, { kind: 'book', counts: { 日: 10 } },
      { kind: 'game', counts: { 日: 90 } }],
    jlpt: { N5: '川', N4: '山', N3: '千', N2: '日', N1: '人' },
    joyo: { 1: '山', secondary: '𠮟' }, frequency: '人日千',
  } }, 5)
  assert.equal(stats.novels.ratio, .75)
  assert.equal(stats.jlpt[1].total, 1)
  assert.equal(stats.joyo[1].rows.length, 1)
  assert.equal(stats.frequency[0].total, 3)
})
