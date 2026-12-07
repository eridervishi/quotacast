const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

const pad = (n: number) => String(n).padStart(2, '0')
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2d 7h", "8h 58m", "12m" */
export function span(t: number, now: number) {
  const ms = Math.max(0, t - now)
  if (ms >= DAY) return `${Math.floor(ms / DAY)}d ${Math.floor((ms % DAY) / HOUR)}h`
  if (ms >= HOUR) return `${Math.floor(ms / HOUR)}h ${Math.floor((ms % HOUR) / MIN)}m`
  return `${Math.max(1, Math.floor(ms / MIN))}m`
}

/** "usable in 8h 58m", for an account that hit a limit */
export const usableIn = (t: number, now: number) => `usable in ${span(t, now)}`

export function clock(t: number) {
  const d = new Date(t)
  const h = d.getHours() % 12 || 12
  return `${h}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}

/** "Tue 10:00 PM" */
export function dayClock(t: number) {
  return `${DAYS[new Date(t).getDay()]} ${clock(t)}`
}

/** "Oct 11, 2:53 PM" */
export function lastSeen(t: number) {
  const d = new Date(t)
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${clock(t)}`
}

export function monthDay(t: number) {
  const d = new Date(t)
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`
}

export function weekdayDate(t: number) {
  const d = new Date(t)
  return `${DAYS[d.getDay()]} ${d.getDate()}`
}

export function startOfDay(t: number) {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export const fmtPct = (v: number) => `${Math.round(v)}%`
export { HOUR, DAY }
