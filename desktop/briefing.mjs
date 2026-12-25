/**
 * 晨间简报的数据规则。日程判断与列表筛选可直接在测试里运行。联网函数由主进程注入，便于模拟离线和超时。
 */
export const defaultMorning = '08:00'
export const validMorning = (time) =>
  typeof time === 'string' && /^(0[5-9]|1[01]):[0-5]\d$/.test(time)

const pad = (n) => String(n).padStart(2, '0')
export function dayKey(date) {
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
}

// 主动查看与自动投递共用同一个时段。提前看明细仍保留稍后的定时提醒。
export function inMorningWindow(state, date) {
  const time = pad(date.getHours()) + ':' + pad(date.getMinutes())
  return state.morning !== false && time < '12:00' && time >= (state.morningTime ?? defaultMorning)
}

// 提醒按 Mac 本地日历计时。检查是否进入可投递的时间段，允许错过整点的电脑在上午唤醒后补发。
export function morningAction(state, now, blocked = false) {
  const date = new Date(now)
  const day = dayKey(date)
  const available = !state.quiet && state.visible && inMorningWindow(state, date)
  // 主进程补充日历尚未就绪、会前气泡和投屏等临时条件，不能把这些内容塞进任务存档。
  const busy = blocked || state.alerts.length > 0
  if (state.morningUntil || state.morningRemaining) {
    if (!available || state.morningDay !== day) return 'closeMorning'
    if (state.morningUntil && now >= state.morningUntil) return 'closeMorning'
    if (state.morningUntil && busy) return 'pauseMorning'
    if (state.morningRemaining && !busy) return 'resumeMorning'
    return
  }
  if (available && state.morningDay !== day && !busy) return 'showMorning'
}

// 把明天本地零点作为不包含的上界，覆盖今天最后一毫秒。未定时任务也保留，排序时放在有时间的任务后面。
export function todaysTasks(tasks, now) {
  const tomorrow = new Date(now)
  tomorrow.setHours(24, 0, 0, 0)
  return tasks
    .filter((t) => !t.done && (!t.due || t.due < tomorrow.getTime()))
    .sort((a, b) => (a.due || Infinity) - (b.due || Infinity))
}

// 只在指定种类里选最新一期。日期统一为补零的 YYYY-MM-DD，字符串顺序和日历顺序一致。
export function latestReport(mail, kind, today) {
  return mail
    .filter((m) => m.kind === kind && m.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date))[0]
}

// 把 Open-Meteo 的 WMO 天气代码转换成界面用语。气温单位为摄氏度，chance 取当天最高降水概率。
const conditions = {
  0: '晴',
  1: '晴间多云',
  2: '多云',
  3: '阴',
  45: '雾',
  48: '雾凇',
  51: '毛毛雨',
  53: '毛毛雨',
  55: '毛毛雨',
  56: '冻毛雨',
  57: '冻毛雨',
  61: '小雨',
  63: '中雨',
  65: '大雨',
  66: '冻雨',
  67: '冻雨',
  71: '小雪',
  73: '中雪',
  75: '大雪',
  77: '雪粒',
  80: '阵雨',
  81: '阵雨',
  82: '强阵雨',
  85: '阵雪',
  86: '强阵雪',
  95: '雷雨',
  96: '雷雨伴冰雹',
  97: '强雷雨',
  99: '雷雨伴冰雹',
}
// 坐标和显示名称共用这份配置。天气按北京时间判断预报日期，招聘报告的城市由外部投递任务决定。
export const weatherCity = { name: '北京', latitude: 39.9042, longitude: 116.4074 }
const forecastUrl =
  'https://api.open-meteo.com/v1/forecast?' +
  new URLSearchParams({
    latitude: String(weatherCity.latitude),
    longitude: String(weatherCity.longitude),
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'Asia/Shanghai',
    forecast_days: '1',
  })
export const forecastDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })
export function parseWeather(daily, now) {
  const date = daily?.time?.[0]
  const code = daily?.weather_code?.[0]
  const low = daily?.temperature_2m_min?.[0]
  const high = daily?.temperature_2m_max?.[0]
  const chance = daily?.precipitation_probability_max?.[0]
  if (
    date !== forecastDate.format(now) ||
    !Number.isInteger(code) ||
    !conditions[code] ||
    !Number.isFinite(low) ||
    !Number.isFinite(high) ||
    low > high
  )
    throw new Error('预报数据无效')
  return {
    date,
    condition: conditions[code],
    low: Math.round(low),
    high: Math.round(high),
    chance: Number.isFinite(chance) && chance >= 0 && chance <= 100 ? Math.round(chance) : null,
    at: now,
  }
}

// 只请求固定城市的预报。每个主进程复用一份缓存，断网时只允许返回同一预报日的数据并标记 stale。
export function weatherService(request, clock = Date.now) {
  let cached, pending
  async function download() {
    try {
      const response = await request(forecastUrl, {
        signal: AbortSignal.timeout(8000),
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
      })
      if (!response.ok) throw new Error('预报暂不可用')
      const body = await response.json()
      cached = parseWeather(body.daily, clock())
      return cached
    } catch {
      return cached?.date === forecastDate.format(clock()) ? { ...cached, stale: true } : null
    }
  }
  return () => {
    const now = clock()
    if (cached?.date === forecastDate.format(now) && now - cached.at < 3600000)
      return Promise.resolve(cached)
    // 气泡和简报页可能同时请求天气。共享尚未完成的 Promise，结束后清空，失败也能再次发起。
    pending ??= download().finally(() => {
      pending = undefined
    })
    return pending
  }
}
