/**
 * @file CoreUtilsLib/src/utils/DateUtils.js
 * @description Extracted DateUtils utility module.
 */

// date-fns removed - using native implementations

// Pre-compiled format token regexes — hoisted to avoid repeated allocation in formatDate.
// Order matters: longer tokens (YYYY, SSS) must be listed before shorter overlapping ones (YY).
const _FORMAT_REGEXES = Object.fromEntries(
  ['YYYY', 'yyyy', 'YY', 'yy', 'MM', 'DD', 'dd', 'HH', 'mm', 'ss', 'SSS'].map((t) => [
    t,
    new RegExp(t, 'g')
  ])
);

const _parseGoogleSheetsDate = (serialNumber: number) =>
  new Date(new Date(1899, 11, 30).getTime() + serialNumber * 24 * 60 * 60 * 1000);

/** Italian day-first date: GG/MM/AA (20AA) or GG/MM/AAAA. */
const _DMY = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/;

/**
 * Universal date parser shared by CoreUtilsLib consumers.
 * Day-first strings (GG/MM/AA, GG/MM/AAAA) parse as UTC midnight.
 * @param {Date|string|number|null|undefined} input Multi-format date input.
 * @returns {Date|null} Parsed Date object or null for invalid inputs.
 */
export function parseDate(input: unknown) {
  if (!input && input !== 0) {
    return null;
  }
  if (input instanceof Date) {
    const copy = new Date(input.getTime());
    return isNaN(copy.getTime()) ? null : copy;
  }
  if (typeof input === 'string') {
    const it = _DMY.exec(input.trim());
    if (it !== null) {
      const [d, m] = [+it[1], +it[2]];
      const y = it[3].length === 2 ? 2000 + +it[3] : +it[3];
      const date = new Date(Date.UTC(y, m - 1, d));
      // Reject rollover (e.g. 31/02): UTC midnight, same as ISO date-only strings.
      return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date : null;
    }
    const date = new Date(input);
    return isNaN(date.getTime()) ? null : date;
  }
  if (typeof input === 'number') {
    if (input > 0 && input < 100000) {
      return _parseGoogleSheetsDate(input);
    }
    const date = new Date(input);
    return isNaN(date.getTime()) ? null : date;
  }
  return null;
}

export class DateUtils {
  /**
   * Milliseconds in one day (86,400,000).
   * @returns {number} 86400000
   * @example
   * const daysInMs = DateUtils.MILLIS_PER_DAY * 7; // 1 week in milliseconds
   */
  static get MILLIS_PER_DAY() {
    return 24 * 60 * 60 * 1000;
  }

  /**
   * Milliseconds in one hour (3,600,000).
   * @returns {number} 3600000
   * @example
   * const timeout = DateUtils.MILLIS_PER_HOUR * 2; // 2 hours
   */
  static get MILLIS_PER_HOUR() {
    return 60 * 60 * 1000;
  }

  /**
   * Milliseconds in one minute (60,000).
   * @returns {number} 60000
   * @example
   * const delay = DateUtils.MILLIS_PER_MINUTE * 5; // 5 minutes
   */
  static get MILLIS_PER_MINUTE() {
    return 60 * 1000;
  }

  /**
   * Milliseconds in one second (1,000).
   * @returns {number} 1000
   * @example
   * const timeout = DateUtils.MILLIS_PER_SECOND * 30; // 30 seconds
   */
  static get MILLIS_PER_SECOND() {
    return 1000;
  }

  /**
   * Universal date parser for Date objects, ISO strings, Unix timestamps (>=100k), and Sheets serials (<100k).
   * @param {Date|string|number|null|undefined} input Multi-format date input.
   * @returns {Date|null} Parsed Date object or null for invalid inputs.
   */
  parseDate(input: unknown) {
    return parseDate(input);
  }

  /**
   * Converts a Google Sheets serial number (days since Dec 30, 1899) to a Date object.
   * @param {number} serialNumber Sheets date serial number.
   * @returns {Date} Parsed Date object.
   */
  parseGoogleSheetsDate(serialNumber: number) {
    return _parseGoogleSheetsDate(serialNumber);
  }

  /**
   * Strictly parses an ISO 8601 formatted date string.
   * @param {string} isoString ISO 8601 date string.
   * @returns {Date|null} Parsed Date object or null if invalid.
   */
  parseISODate(isoString: unknown) {
    if (typeof isoString !== 'string') {
      return null;
    }
    const date = new Date(isoString);
    return isNaN(date.getTime()) ? null : date;
  }

  /**
   * Parses a date string using a specific pattern (DD/MM/YYYY, MM/DD/YYYY, DD-MM-YYYY, YYYY-MM-DD),
   * optionally followed by a time token (`<date pattern> HH:mm` or `HH:mm:ss`, e.g. 'DD-MM-YYYY HH:mm:ss').
   * @param {string} dateString Formatted date string.
   * @param {string} format Expected format pattern.
   * @returns {Date|null} Parsed Date object or null if unparseable.
   */
  parseDateWithFormat(dateString: string, format: string): Date | null {
    if (!dateString || !format) {
      return null;
    }

    const dateTime = /^(\S+)\s+HH:mm(:ss)?$/i.exec(format.trim());
    if (dateTime) {
      return this._parseWithTime(dateString, dateTime[1]!, dateTime[2] !== undefined);
    }

    const formatUpper = format.toUpperCase();
    let day, month, year;

    if (formatUpper === 'DD/MM/YYYY') {
      const parts = dateString.split('/');
      if (parts.length !== 3) {
        return null;
      }
      [day, month, year] = parts;
    } else if (formatUpper === 'MM/DD/YYYY') {
      const parts = dateString.split('/');
      if (parts.length !== 3) {
        return null;
      }
      [month, day, year] = parts;
    } else if (formatUpper === 'DD-MM-YYYY') {
      const parts = dateString.split('-');
      if (parts.length !== 3) {
        return null;
      }
      [day, month, year] = parts;
    } else if (formatUpper === 'YYYY-MM-DD') {
      const parts = dateString.split('-');
      if (parts.length !== 3) {
        return null;
      }
      [year, month, day] = parts;
    } else {
      // Fallback to standard parsing
      return this.parseDate(dateString);
    }

    const date = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
    return isNaN(date.getTime()) ? null : date;
  }

  /**
   * Parses "<date> HH:mm[:ss]" with the date part in any pattern parseDateWithFormat supports.
   * Local time, strict on shape.
   */
  private _parseWithTime(
    dateString: string,
    datePattern: string,
    withSeconds: boolean
  ): Date | null {
    const m = /^(\S+)\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(dateString.trim());
    if (!m || (m[4] !== undefined) !== withSeconds) {
      return null;
    }
    const date = this.parseDateWithFormat(m[1]!, datePattern);
    if (!date) {
      return null;
    }
    date.setHours(parseInt(m[2]!), parseInt(m[3]!), m[4] === undefined ? 0 : parseInt(m[4]));
    return date;
  }

  /**
   * Formats a Date object as a standard ISO 8601 string.
   * @param {Date} date Date to format.
   * @returns {string|null} ISO 8601 string or null if date is invalid.
   */
  formatISODate(date: unknown) {
    if (!(date instanceof Date) || isNaN(date.getTime())) {
      return null;
    }
    return date.toISOString();
  }

  /**
   * Formats a Date object using custom tokens (YYYY, MM, DD, HH, mm, ss, SSS).
   * @param {Date} date Date to format.
   * @param {string} [format='YYYY-MM-DD'] Token-based format pattern.
   * @param {Object} [options={}] Formatting options.
   * @param {boolean} [options.utc=false] If true, tokens are derived from the UTC
   *   components of the date (deterministic, host-timezone independent) instead
   *   of the local ones.
   * @returns {string|null} Formatted string or null if date is invalid.
   */
  formatDate(date: unknown, format = 'YYYY-MM-DD', options: { utc?: boolean } | null = {}) {
    if (!(date instanceof Date) || isNaN(date.getTime())) {
      return null;
    }

    const utc = options !== null && typeof options === 'object' && options.utc === true;
    const pad = (num: number) => String(num).padStart(2, '0');

    const year = utc ? date.getUTCFullYear() : date.getFullYear();
    const replacements = {
      YYYY: year,
      yyyy: year, // Support lowercase (GAS compatibility)
      YY: String(year).slice(-2),
      yy: String(year).slice(-2), // Support lowercase
      MM: pad((utc ? date.getUTCMonth() : date.getMonth()) + 1),
      DD: pad(utc ? date.getUTCDate() : date.getDate()),
      dd: pad(utc ? date.getUTCDate() : date.getDate()), // Support lowercase (GAS compatibility)
      HH: pad(utc ? date.getUTCHours() : date.getHours()),
      mm: pad(utc ? date.getUTCMinutes() : date.getMinutes()),
      ss: pad(utc ? date.getUTCSeconds() : date.getSeconds()),
      SSS: String(utc ? date.getUTCMilliseconds() : date.getMilliseconds()).padStart(3, '0')
    };

    let result = format;
    for (const [token, value] of Object.entries(replacements)) {
      result = result.replace(_FORMAT_REGEXES[token], value as string);
    }

    return result;
  }

  /**
   * Converts a Date object to a Google Sheets serial number (decimal days since epoch).
   * @param {Date} date Date to convert.
   * @returns {number|null} Sheets serial number or null if invalid.
   */
  toGoogleSheetsDate(date: unknown) {
    if (!(date instanceof Date) || isNaN(date.getTime())) {
      return null;
    }
    const epoch = new Date(1899, 11, 30);
    const millisPerDay = DateUtils.MILLIS_PER_DAY;
    return (date.getTime() - epoch.getTime()) / millisPerDay;
  }

  /**
   * Returns a new Date with specified days added (or subtracted if negative).
   * @param {Date} date Reference date.
   * @param {number} days Days to add.
   * @returns {Date|null} Resulting date or null if invalid.
   */
  /** @private Clones a Date instance. @param {Date} date Valid date object. @returns {Date} New instance. */
  _cloneDate(date: Date) {
    return new Date(date.getTime());
  }

  /**
   * @private Calculates millisecond difference (d2 - d1). @param {Date} date1 Start date. @param {Date} date2 End date. @returns {number|null} Diff or null if invalid.
   */
  _diffMs(date1: unknown, date2: unknown) {
    if (!(date1 instanceof Date) || !(date2 instanceof Date)) {
      return null;
    }
    if (isNaN(date1.getTime()) || isNaN(date2.getTime())) {
      return null;
    }
    return date2.getTime() - date1.getTime();
  }

  addDays(date: unknown, days: number) {
    if (!(date instanceof Date) || isNaN(date.getTime())) {
      return null;
    }
    const result = this._cloneDate(date);
    result.setDate(result.getDate() + days);
    return result;
  }

  /**
   * Returns a new Date with specified hours added.
   * @param {Date} date Reference date.
   * @param {number} hours Hours to add.
   * @returns {Date|null} Resulting date or null if invalid.
   */
  addHours(date: unknown, hours: number) {
    if (!(date instanceof Date) || isNaN(date.getTime())) {
      return null;
    }
    return new Date(date.getTime() + hours * DateUtils.MILLIS_PER_HOUR);
  }

  /**
   * Returns a new Date with specified minutes added.
   * @param {Date} date Reference date.
   * @param {number} minutes Minutes to add.
   * @returns {Date|null} Resulting date or null if invalid.
   */
  addMinutes(date: unknown, minutes: number) {
    if (!(date instanceof Date) || isNaN(date.getTime())) {
      return null;
    }
    return new Date(date.getTime() + minutes * DateUtils.MILLIS_PER_MINUTE);
  }

  /**
   * Returns a new Date with specified months added.
   * @param {Date} date Reference date.
   * @param {number} months Months to add.
   * @returns {Date|null} Resulting date or null if invalid.
   */
  addMonths(date: unknown, months: number) {
    if (!(date instanceof Date) || isNaN(date.getTime())) {
      return null;
    }
    const result = this._cloneDate(date);
    result.setMonth(result.getMonth() + months);
    return result;
  }

  /**
   * Returns a new Date with specified years added.
   * @param {Date} date Reference date.
   * @param {number} years Years to add.
   * @returns {Date|null} Resulting date or null if invalid.
   */
  addYears(date: unknown, years: number) {
    if (!(date instanceof Date) || isNaN(date.getTime())) {
      return null;
    }
    const result = this._cloneDate(date);
    result.setFullYear(result.getFullYear() + years);
    return result;
  }

  /**
   * Calculates truncated day difference between two dates (date2 - date1).
   * @param {Date} date1 Start date.
   * @param {Date} date2 End date.
   * @returns {number|null} Day count or null if invalid.
   */
  daysBetween(date1: unknown, date2: unknown) {
    const diff = this._diffMs(date1, date2);
    return diff === null ? null : Math.trunc(diff / DateUtils.MILLIS_PER_DAY);
  }

  /**
   * Calculates truncated hour difference between two dates.
   * @param {Date} date1 Start date.
   * @param {Date} date2 End date.
   * @returns {number|null} Hour count or null if invalid.
   */
  hoursBetween(date1: unknown, date2: unknown) {
    const diff = this._diffMs(date1, date2);
    return diff === null ? null : Math.trunc(diff / DateUtils.MILLIS_PER_HOUR);
  }

  /**
   * Calculates truncated minute difference between two dates.
   * @param {Date} date1 Start date.
   * @param {Date} date2 End date.
   * @returns {number|null} Minute count or null if invalid.
   */
  minutesBetween(date1: unknown, date2: unknown) {
    const diff = this._diffMs(date1, date2);
    return diff === null ? null : Math.trunc(diff / DateUtils.MILLIS_PER_MINUTE);
  }

  /**
   * Checks if date1 is chronologically earlier than date2.
   * @param {Date} date1 Comparison date.
   * @param {Date} date2 Reference date.
   * @returns {boolean|null} Comparison result or null if invalid.
   */
  isBefore(date1: unknown, date2: unknown) {
    if (!(date1 instanceof Date) || !(date2 instanceof Date)) {
      return null;
    }
    if (isNaN(date1.getTime()) || isNaN(date2.getTime())) {
      return null;
    }
    return date1.getTime() < date2.getTime();
  }

  /**
   * Checks if date1 is chronologically later than date2.
   * @param {Date} date1 Comparison date.
   * @param {Date} date2 Reference date.
   * @returns {boolean|null} Comparison result or null if invalid.
   */
  isAfter(date1: unknown, date2: unknown) {
    if (!(date1 instanceof Date) || !(date2 instanceof Date)) {
      return null;
    }
    if (isNaN(date1.getTime()) || isNaN(date2.getTime())) {
      return null;
    }
    return date1.getTime() > date2.getTime();
  }

  /**
   * Checks if two dates fall on the same calendar day (ignores time).
   * @param {Date} date1 First date.
   * @param {Date} date2 Second date.
   * @returns {boolean|null} True if YYYY-MM-DD matches, null if invalid.
   */
  isSameDay(date1: unknown, date2: unknown) {
    if (!(date1 instanceof Date) || !(date2 instanceof Date)) {
      return null;
    }
    if (isNaN(date1.getTime()) || isNaN(date2.getTime())) {
      return null;
    }

    return (
      date1.getFullYear() === date2.getFullYear() &&
      date1.getMonth() === date2.getMonth() &&
      date1.getDate() === date2.getDate()
    );
  }

  /**
   * Returns a new Date set to 00:00:00.000 for the specified day.
   * @param {Date} date Reference date.
   * @returns {Date|null} Midnight Date instance or null if invalid.
   */
  startOfDay(date: unknown) {
    if (!(date instanceof Date) || isNaN(date.getTime())) {
      return null;
    }
    const result = this._cloneDate(date);
    result.setHours(0, 0, 0, 0);
    return result;
  }

  /**
   * Returns a new Date set to 23:59:59.999 for the specified day.
   * @param {Date} date Reference date.
   * @returns {Date|null} End-of-day Date instance or null if invalid.
   */
  endOfDay(date: unknown) {
    if (!(date instanceof Date) || isNaN(date.getTime())) {
      return null;
    }
    const result = this._cloneDate(date);
    result.setHours(23, 59, 59, 999);
    return result;
  }

  /**
   * Validates if a value is a Date object or unparseable date string/number.
   * @param {*} value Input to validate.
   * @returns {boolean} True if parseable as a valid date.
   */
  isValidDate(value: unknown) {
    const date = this.parseDate(value);
    return date !== null;
  }

  /**
   * Formats millisecond duration into a human-readable string (e.g., '1d 2h 5m 30s').
   * @param {number} ms Duration in milliseconds.
   * @param {{short?:boolean, showMs?:boolean}} [options={}] Formatting behavior options.
   * @returns {string} Formatted duration string or '--' for invalid inputs.
   */
  formatDuration(
    ms: number | null | undefined,
    options: { short?: boolean; showMs?: boolean } = {}
  ) {
    if (ms === null || ms === undefined || ms < 0 || typeof ms !== 'number') {
      return '--';
    }

    const { short = false, showMs = false } = options;

    // Handle sub-second durations
    if (ms < 1000) {
      return `${Math.floor(ms)}ms`;
    }

    const seconds = Math.floor((ms / 1000) % 60);
    const minutes = Math.floor((ms / (1000 * 60)) % 60);
    const hours = Math.floor((ms / (1000 * 60 * 60)) % 24);
    const days = Math.floor(ms / (1000 * 60 * 60 * 24));

    const parts = [];

    if (days > 0) {
      parts.push(`${days}d`);
    }
    if (hours > 0 || days > 0) {
      if (hours > 0 || !short) {
        parts.push(`${hours}h`);
      }
    }
    if (minutes > 0 || hours > 0 || days > 0) {
      if (minutes > 0 || !short) {
        parts.push(`${minutes}m`);
      }
    }
    if (seconds > 0 || parts.length === 0) {
      parts.push(`${seconds}s`);
    }

    // Short format: remove trailing zero components
    if (short) {
      while (parts.length > 1 && parts[parts.length - 1].match(/^0[smhd]$/)) {
        parts.pop();
      }
    }

    // Optionally show milliseconds
    if (showMs) {
      const milliseconds = Math.floor(ms % 1000);
      if (milliseconds > 0) {
        parts.push(`${milliseconds}ms`);
      }
    }

    return parts.join(' ');
  }
}
