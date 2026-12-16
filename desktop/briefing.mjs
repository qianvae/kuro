export const defaultMorning = '08:00'
export const validMorning = (time) =>
  typeof time === 'string' && /^(0[5-9]|1[01]):[0-5]\d$/.test(time)

const pad = (n) => String(n).padStart(2, '0')
export function dayKey(date) {
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
}

// Use the Mac's calendar for the daily delivery, including startup and resume.
export function morningAction(state, now) {
  const date = new Date(now)
  const day = dayKey(date)
  const time = pad(date.getHours()) + ':' + pad(date.getMinutes())
  const available =
    state.morning !== false &&
    !state.quiet &&
    state.visible &&
    time < '12:00' &&
    time >= (state.morningTime ?? defaultMorning)
  if (state.morningUntil) {
    if (!available || state.morningDay !== day || now >= state.morningUntil) return 'closeMorning'
    return
  }
  if (available && state.morningDay !== day && !state.alerts.length) return 'showMorning'
}

export function todaysTasks(tasks, now) {
  const tomorrow = new Date(now)
  tomorrow.setHours(24, 0, 0, 0)
  return tasks
    .filter((t) => !t.done && (!t.due || t.due < tomorrow.getTime()))
    .sort((a, b) => (a.due || Infinity) - (b.due || Infinity))
}

export function latestReport(mail, kind, today) {
  return mail
    .filter((m) => m.kind === kind && m.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date))[0]
}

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
const forecastDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })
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

// The URL is constant. No inbox, task, or device location data leaves the app.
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
    pending ??= download().finally(() => {
      pending = undefined
    })
    return pending
  }
}
