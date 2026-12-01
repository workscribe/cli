import { todayDate, parseDate } from '../utils/format'
import { fail } from './fail'

/** The date asked for with `--date`, or today; says why and stops when it can't be read. */
export function dateOf(option: string | undefined): string {
  if (!option) return todayDate()
  try {
    return parseDate(option)
  } catch (error) {
    return fail((error as Error).message)
  }
}
