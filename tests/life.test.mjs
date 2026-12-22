import test from 'node:test'
import assert from 'node:assert/strict'
import { occasion, validBirthday } from '../desktop/life.mjs'
import { initial, update } from '../desktop/state.mjs'
const date = new Date(2026, 11, 16)
test('北京预报穿搭，温度边界、降水优先和关闭回退', () => {
  const choose = (condition, high, extra = {}) =>
    occasion(date, { outfitForecast: { condition, high }, ...extra })
  assert.equal(choose('小雪', 9), 'cold')
  assert.equal(choose('晴', 8), 'cold')
  assert.equal(choose('阵雨', 34), 'rain')
  assert.equal(choose('晴', 32), 'hot')
  assert.equal(choose('晴', 31), 'weekday')
  assert.equal(choose('大雨', 3, { weatherOutfit: false }), 'weekday')
  assert.equal(occasion(date, {}), 'weekday')
})
test('春节随农历换日，生日优先于节日，关闭每日换装只留项圈', () => {
  const xmas = new Date(2026, 11, 25)
  const birthday = update(initial(), { type: 'birthday', value: '12-25' })
  assert.equal(occasion(xmas, {}), 'christmas')
  assert.equal(occasion(xmas, birthday), 'birthday')
  assert.equal(occasion(xmas, { ...birthday, festiveOutfit: false }), 'weekday')
  assert.equal(occasion(xmas, { ...birthday, dailyOutfit: false }), 'collar')
  for (const d of [17, 18, 19]) assert.equal(occasion(new Date(2026, 1, d), {}), 'spring')
  assert.equal(occasion(new Date(2026, 1, 20), {}), 'weekday')
  assert.equal(validBirthday('02-29'), true)
  for (const value of [null, '13-01', '02-30', '2020-01-01', '1-2'])
    assert.equal(update(birthday, { type: 'birthday', value }), birthday)
})
