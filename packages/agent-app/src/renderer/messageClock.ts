/** The clock the chat transcript prints beside each message (MessageMeta): local time, 24-hour, hours and minutes.
 *  Shared so every message list (the project Discussion too, #1265) reads the same. */
export const messageClock = new Intl.DateTimeFormat(undefined, {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
/** The full local date and time in the clock's tooltip. */
export const messageFullDate = new Intl.DateTimeFormat(undefined, {dateStyle: 'full', timeStyle: 'long'});
