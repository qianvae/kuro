// 中文单次任务解析器。依次提取日期、时刻、相对间隔，再校验冲突并还原任务标题。
// 它只给表单提供建议。是否采用建议、何时保存由 main.tsx 的 TaskEditor 决定。
const digits = '零一二三四五六七八九'
// 先替换逐位数字，再处理“十”的省略写法，如“十五”和“二十”。无法识别的组合返回 NaN 供后续校验。
function number(text = '0') {
  const value = text.replace(/[〇零一二两三四五六七八九]/g, (c) =>
    c === '两' ? '2' : c === '〇' ? '0' : String(digits.indexOf(c)),
  )
  if (!value.includes('十')) return Number(value)
  if (!/^\d?十\d?$/.test(value)) return NaN
  const [tens, ones] = value.split('十')
  return Number(tens || 1) * 10 + Number(ones || 0)
}
const num = '[0-9零〇一二两三四五六七八九十]+'
// 三组正则分别回答“哪天”“几点”“多久之后”。用命名捕获组保留语义，后续代码可以按 weekday、hour 等字段读取。
const datePattern = new RegExp(
  `(?:(?<year>\\d{4})年)?(?<month>${num})月(?<day>${num})[日号]|` +
    String.raw`(?<![\d/-])(?:(?<isoYear>\d{4})[-/])?(?<isoMonth>\d{1,2})[-/](?<isoDay>\d{1,2})(?![\d/-])|` +
    `(?<week>下下|下|本|这)?(?:个)?(?:周|星期|礼拜)(?<weekday>[一二三四五六日天1-7])|` +
    `(?<inDays>${num})天(?:以|之)?后|` +
    '(?<relative>大后天|后天|今天|明天|今日|明日|今早|今晚|明早|明晚)',
  'g',
)
// 时段单独出现时使用默认小时。有明确数字时，再根据“下午”等词把它换算成 24 小时制。
const hours = {
  凌晨: 1,
  清晨: 7,
  早上: 8,
  早晨: 8,
  上午: 9,
  中午: 12,
  下午: 15,
  傍晚: 18,
  晚上: 20,
  夜里: 22,
}
const period = `(?<period>${Object.keys(hours).join('|')})`
const clockPattern = new RegExp(
  `(?:${period}\\s*)?(?<![.\\d])(?<hour>${num})\\s*(?:[:：]\\s*(?<colon>\\d{1,2})(?!\\d)|` +
    `[点时](?!间|候|子|心|儿)(?:钟|整|半|一刻|三刻|(?<minute>${num})分?)?)|(?<part>${Object.keys(hours).join('|')})`,
  'g',
)
const delayPattern = new RegExp(
  `(?<prefix>再过|过)?\\s*(?<![.\\d])(?:` +
    `(?<hours>${num}(?:\\.\\d+)?)\\s*个?(?<half>半)?小时(?:半|\\s*(?<extra>${num})\\s*分钟?)?|` +
    `(?<short>半个?小时|一刻钟)|(?<amount>${num})\\s*(?<unit>分钟?|秒钟?))\\s*(?<after>以后|之后|后)?`,
  'g',
)

function cleanup(text) {
  return text
    .trim()
    .replace(/^[，,。:：\s]+|[，,。:：\s]+$/g, '')
    .replace(
      /^(?:(?:麻烦|请)?\s*(?:帮我|给我)?\s*(?:提醒我(?:一下)?|提醒一下我|提醒|记得|记一下|记下|添加(?:一个)?任务)[，,：:\s]*)+/,
      '',
    )
    .replace(/[，,\s]*提醒我$/, '')
    .trim()
}

// 匹配位置以原字符串为准。从右向左移除，较早的下标就不会因为后文已被删除而变化。
function remove(text, matches) {
  let result = text
  for (const m of [...matches].sort((a, b) => b.index - a.index)) {
    const left = result.slice(0, m.index).replace(/(?:请)?(?:帮我)?(?<!现)在\s*$|[，,\s]+$/, '')
    const right = result.slice(m.index + m[0].length).replace(/^[，,\s]+/, '')
    result = left && right ? left + ' ' + right : left + right
  }
  return cleanup(result)
}

function delayMs(m) {
  const { hours: h, half, extra, short, amount, unit } = m.groups
  if (h)
    return (number(h) * 60 + number(extra) + (half || m[0].includes('小时半') ? 30 : 0)) * 60000
  if (short) return (short === '一刻钟' ? 15 : 30) * 60000
  return number(amount) * (unit.startsWith('秒') ? 1000 : 60000)
}

// 只修改作为候选值传入的 date，保留 today 用于比较。按日历加天数，跨月时由 Date 处理进位。
function calendar(date, groups, today) {
  if (groups.relative) {
    const offset =
      groups.relative === '大后天'
        ? 3
        : groups.relative === '后天'
          ? 2
          : groups.relative.startsWith('明')
            ? 1
            : 0
    date.setDate(today.getDate() + offset)
  } else if (groups.inDays) {
    date.setDate(today.getDate() + number(groups.inDays))
  } else if (groups.weekday) {
    const weekday = '日天'.includes(groups.weekday) ? 7 : number(groups.weekday)
    // getDay 把周日记作 0，这里统一成周一到周日的 1～7。裸写“周五”取下一次，写“本周五”则固定本周。
    let delta = weekday - (today.getDay() || 7)
    if (groups.week === '下') delta += 7
    else if (groups.week === '下下') delta += 14
    else if (!groups.week && (delta < 0 || (delta === 0 && date <= today))) delta += 7
    date.setDate(today.getDate() + delta)
  } else {
    const year = groups.year || groups.isoYear
    const month = number(groups.month || groups.isoMonth) - 1
    const day = number(groups.day || groups.isoDay)
    date.setFullYear(year ? Number(year) : today.getFullYear(), month, day)
    if (!year && date < today && (month !== today.getMonth() || day !== today.getDate()))
      date.setFullYear(today.getFullYear() + 1, month, day)
    // Date 会自动把 2 月 30 日滚到 3 月。回读月、日才能发现用户输入了不存在的日期。
    if (date.getMonth() !== month || date.getDate() !== day) return false
  }
  return Number.isFinite(date.getTime()) && date.getFullYear() <= 9999
}

// 返回值中 due 是建议的绝对时间戳，delay 是相对间隔，单位均为毫秒。issue 非空时保留原文供修改。
// 可显式传入 now，让“明天”“下周”等测试不依赖运行当天。
export function parseTask(input, now = Date.now()) {
  const raw = input.trim()
  const plain = { title: raw, due: 0, delay: 0, issue: '' }
  const warn = (issue) => ({ ...plain, issue })
  const text = raw.replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xff10))
  const delays = [...text.matchAll(delayPattern)].filter((m) => m.groups.prefix || m.groups.after)
  const days = [...text.matchAll(datePattern)].filter((m) => {
    const rest = text.slice(m.index + m[0].length)
    if (m.groups.isoMonth && !m.groups.isoYear && /^[页个件岁次人元折章]/.test(rest)) return false
    return !rest.startsWith('的')
  })
  // 用等长占位符遮住日期。“周五9点”变为“##9点”，避免“五”被当成小时的一部分，同时保留原下标。
  let clockText = text
  for (const m of days) {
    clockText =
      clockText.slice(0, m.index) + '#'.repeat(m[0].length) + clockText.slice(m.index + m[0].length)
  }
  const clocks = [...clockText.matchAll(clockPattern)].filter((m) => {
    if (delays.some((d) => d.index <= m.index && m.index < d.index + d[0].length)) return false
    if (m[0] === '一点' && m.index > 0 && !/(?:提醒我|#|\s)$/.test(clockText.slice(0, m.index)))
      return false
    if (
      /^[一二三四五六七八九十]+点$/.test(m[0]) &&
      /^(建议|意见|要求|总结|原因|问题|注意事项|点)/.test(text.slice(m.index + m[0].length))
    )
      return false
    return true
  })
  // 重复提醒、提前量和多个候选时间都无法无损地表示为一个到期时刻。返回提示，让用户手动消除歧义。
  if (/每(?:天|日|晚|早|周|个?星期|月|隔|个?工作日)|工作日|周一至周五/.test(text))
    return warn('暂不支持重复提醒，请指定一次提醒时间。')
  if (!days.length && !clocks.length && !delays.length) {
    if (/^(?:请|麻烦)?(?:帮我|给我)?(?:提醒我|添加(?:一个)?任务|记一下)/.test(raw))
      return { ...plain, title: cleanup(raw) }
    return plain
  }
  if (/提前.+提醒/.test(text)) return warn('请直接填写希望收到提醒的时间。')
  if (
    days.length > 1 ||
    clocks.length > 1 ||
    delays.length > 1 ||
    (delays.length && (days.length || clocks.length))
  )
    return warn('识别到多个时间，请一次设置一个提醒。')
  if (delays.length) {
    const delay = delayMs(delays[0])
    if (!(delay > 0 && Number.isFinite(new Date(now + delay).getTime())))
      return warn('请检查提醒间隔。')
    return { ...plain, title: remove(raw, delays), due: now + delay, delay }
  }
  const day = days[0]?.groups
  const clock = clocks[0]?.groups
  const part =
    clock?.period ||
    clock?.part ||
    (day?.relative?.endsWith('晚') ? '晚上' : day?.relative?.endsWith('早') ? '早上' : null)
  let hour = clock?.hour ? number(clock.hour) : (hours[part] ?? 9)
  const token = clocks[0]?.[0] || ''
  const minute = token.endsWith('半')
    ? 30
    : token.endsWith('一刻')
      ? 15
      : token.endsWith('三刻')
        ? 45
        : number(clock?.colon || clock?.minute)
  if (!(hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59)) return warn('请检查小时和分钟。')
  // “今晚十二点”落在次日零点，“今天凌晨十二点”落在当天零点。先记下跨日意图，再统一换算小时。
  const midnight = hour === 12 && ['晚上', '夜里'].includes(part)
  if (
    part &&
    hour < 12 &&
    (['下午', '晚上', '傍晚', '夜里'].includes(part) || (part === '中午' && hour < 6))
  )
    hour += 12
  else if (hour === 12 && ['凌晨', '晚上', '夜里'].includes(part)) hour = 0
  const today = new Date(now)
  const date = new Date(now)
  date.setHours(hour, minute, 0, 0)
  if (day) {
    if (!calendar(date, day, today)) return warn('这个日期不存在，请检查月份和日期。')
    if (midnight) date.setDate(date.getDate() + 1)
  } else if (date <= today) date.setDate(today.getDate() + 1)
  if (date.getHours() !== hour || date.getMinutes() !== minute) return warn('请检查提醒时间。')
  return { ...plain, title: remove(raw, [...days, ...clocks]), due: date.getTime() }
}
