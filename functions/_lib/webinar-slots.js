// The options people can vote for, as wall-clock times in Italy. To change the webinar choices,
// edit this list only: the API, the form and the emails all read it.
export const TIMEZONE = 'Europe/Rome';
/** Adherents needed before the availability form opens. */
export const THRESHOLD = 100;

const DATES = ['2027-01-08', '2027-01-09', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15'];
const RANGES = [['17:00', '19:00'], ['19:00', '21:00']];

export const SLOTS = DATES.flatMap((date) =>
  RANGES.map(([start, end]) => ({ id: `${date}-${start.slice(0, 2)}`, date, start, end })),
);

/** "venerdì 8 gennaio 2027, dalle 17:00 alle 19:00" */
export function slotLabel(id) {
  const slot = SLOTS.find((s) => s.id === id);
  if (!slot) return '';
  const day = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${slot.date}T12:00:00Z`));
  return `${day}, dalle ${slot.start} alle ${slot.end}`;
}
