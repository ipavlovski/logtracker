import { useStore } from './store.ts'
import { prefsStore } from './ui.ts'

// Week start and currency (Settings → Region), for every calendar, heatmap and amount in the app.

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export const useWeekStart = () => useStore(prefsStore, (s) => s.weekStart)
export const useCurrency = () => useStore(prefsStore, (s) => s.currency)

/** The seven weekday names in display order, cut to `letters`. */
export const weekdayNames = (weekStart: 0 | 1, letters: number) => Array.from({ length: 7 }, (_, i) => DAYS[(i + weekStart) % 7]!.slice(0, letters))

/** How many days into its week a date is: 0 for the week's first day. */
export const dayOfWeek = (d: Date, weekStart: 0 | 1) => (d.getDay() - weekStart + 7) % 7

/** An amount in cents, in the chosen currency. Components showing amounts call useCurrency() so a change redraws them. */
export const money = (cents: number, currency = prefsStore.get().currency) => (cents / 100).toLocaleString(undefined, { style: 'currency', currency })
