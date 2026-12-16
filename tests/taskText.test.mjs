import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTask } from '../src/taskText.mjs'
import { initial, update } from '../desktop/state.mjs'

const now = new Date('2026-12-16T16:10:25').getTime()
function expectTask(input, title, date) {
  const result = parseTask(input, now)
  assert.equal(result.issue, '', input)
  assert.equal(result.title, title, input)
  assert.equal(result.due, new Date(date).getTime(), input)
}
test('从句首、句中、句末提取日历日期和中文时刻', () => {
  expectTask('请帮我在明天下午三点提醒我开会', '开会', '2026-12-17T15:00')
  expectTask('提醒我明早九点半取快递', '取快递', '2026-12-17T09:30')
  expectTask('写周报，明晚八点一刻提醒我', '写周报', '2026-12-17T20:15')
  expectTask('今天晚上８：３０去跑步', '去跑步', '2026-12-16T20:30')
  expectTask('今晚十二点睡觉', '睡觉', '2026-12-17T00:00')
  expectTask('后天中午十二点十五分吃饭', '吃饭', '2026-12-18T12:15')
  expectTask('两天后下午四点复盘', '复盘', '2026-12-18T16:00')
  expectTask('明天带伞', '带伞', '2026-12-17T09:00')
  expectTask('记录 18:00', '记录', '2026-12-16T18:00')
  expectTask('早上8点吃药', '吃药', '2026-12-17T08:00')
})
test('周一为每周起点，区分本周、下周和下一次周几', () => {
  expectTask('周五9点开会', '开会', '2026-12-18T09:00')
  expectTask('周日晚上七点半打球', '打球', '2026-12-20T19:30')
  expectTask('下个星期一九点提醒我开会', '开会', '2026-12-21T09:00')
  expectTask('下周五下午2点面试', '面试', '2026-12-25T14:00')
  expectTask('本周一上午开会', '开会', '2026-12-14T09:00')
  expectTask('周三10:00面试', '面试', '2026-12-23T10:00')
  assert.equal(
    parseTask('下周一交材料', new Date('2026-12-20T11:00').getTime()).due,
    new Date('2026-12-21T09:00').getTime(),
  )
})
test('指定日期校验和跨年', () => {
  expectTask('12月31号 23:50 跨年', '跨年', '2026-12-31T23:50')
  expectTask('1月2日买票', '买票', '2027-01-02T09:00')
  expectTask('2028-02-29 14:00 提交材料', '提交材料', '2028-02-29T14:00')
  expectTask('2027/01/01 下午三点休息', '休息', '2027-01-01T15:00')
  for (const text of [
    '2027年2月29日买票',
    '4月31号发工资',
    '明天25点开会',
    '明天15:63面试',
    '每天上午九点签到',
    '明早9点和下午3点办事',
    '0分钟后提醒我喝水',
  ])
    assert.ok(parseTask(text, now).issue, text)
  assert.equal(parseTask('今天上午九点面试', now).due < now, true)
  assert.equal(parseTask('明天下午三点提醒我', now).title, '')
})
test('相对时间从当前时间计算，并能进入现有的任务提醒队列', () => {
  for (const [input, minutes] of [
    ['半小时后', 30],
    ['再过 20 分钟', 20],
    ['一个半小时后', 90],
    ['两小时十五分钟后', 135],
    ['1.5小时后', 90],
    ['一刻钟后', 15],
    ['30秒后', 0.5],
  ]) {
    const result = parseTask(input + '提醒我喝水', now)
    assert.equal(result.title, '喝水', input)
    assert.equal(result.delay, minutes * 60000, input)
    const state = update(initial(), { type: 'add', id: 'demo', value: result }, now)
    assert.equal(update(state, { type: 'tick' }, now + minutes * 60000 - 1).alerts.length, 0)
    assert.equal(update(state, { type: 'tick' }, now + minutes * 60000).alerts[0].title, '喝水')
  }
})
test('无明确时间的内容不拆分', () => {
  assert.equal(parseTask('帮我添加任务：买牛奶', now).title, '买牛奶')
  for (const title of [
    '做 30 分钟运动',
    '买一点水果',
    '整理三点建议',
    '写3-5页报告',
    '整理今天的笔记',
    '给弟弟买生日礼物',
    'React 19 升级',
  ]) {
    assert.deepEqual(parseTask(title, now), { title, due: 0, delay: 0, issue: '' })
  }
})
