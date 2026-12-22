// 两个窗口的穿搭规则共用这里。节日遵循 Mac 本地日期，预报则来自固定的北京站点。
import { dayKey } from './briefing.mjs'

const lunar = new Intl.DateTimeFormat('en-u-ca-chinese', { month: 'numeric', day: 'numeric' })
let lastDay, spring
function springFestival(date, day) {
  // 画布每帧检查是否过夜，农历转换只在日期改变时做一次。闰月不会等于正月。
  if (lastDay !== day) {
    const parts = lunar.formatToParts(date)
    spring =
      parts.find((p) => p.type === 'month')?.value === '1' &&
      Number(parts.find((p) => p.type === 'day')?.value) <= 3
    lastDay = day
  }
  return spring
}

// 只存公历月日，不要求提供出生年份。用闰年验证，允许填写 02-29。
export function validBirthday(value) {
  return (
    typeof value === 'string' &&
    (value === '' ||
      (/^\d{2}-\d{2}$/.test(value) &&
        dayKey(new Date('2000-' + value + 'T12:00:00')) === '2000-' + value))
  )
}

export function occasion(date, preferences) {
  if (preferences.dailyOutfit === false) return 'collar'
  if (preferences.festiveOutfit !== false) {
    const day = dayKey(date)
    const md = day.slice(5)
    if (md === preferences.birthday) return 'birthday'
    if (md === '12-24' || md === '12-25') return 'christmas'
    if (springFestival(date, day)) return 'spring'
  }
  const forecast = preferences.outfitForecast
  if (preferences.weatherOutfit !== false && forecast) {
    if (/雨/.test(forecast.condition)) return 'rain'
    if (/雪/.test(forecast.condition) || forecast.high <= 8) return 'cold'
    if (forecast.high >= 32) return 'hot'
  }
  return 'weekday'
}
