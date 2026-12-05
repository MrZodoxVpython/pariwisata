import { query } from './db.js';

const BOOKED_STATUSES = ['pending', 'confirmed', 'completed'];

/**
 * Returns capacity and usage for one tour on one date.
 * A tour_availability row overrides the tour's daily_capacity.
 *
 * When `lock` is true (inside a booking transaction) the tour row is locked
 * with SELECT ... FOR UPDATE. Two concurrent bookings for the same tour then
 * serialize on the lock instead of both reading the same "booked" count and
 * overbooking the date.
 */
export async function getAvailability(tourId, date, executor = query, { lock = false } = {}) {
  const tourResult = await executor(
    `select id, daily_capacity from public.tours where id = $1${lock ? ' for update' : ''}`,
    [tourId]
  );
  const tour = tourResult.rows[0];
  if (!tour) return null;

  const overrideResult = await executor(
    'select capacity, is_closed from public.tour_availability where tour_id = $1 and date = $2',
    [tourId, date]
  );
  const override = overrideResult.rows[0];

  const bookedResult = await executor(
    `select coalesce(sum(people), 0)::int as booked
     from public.booking_requests
     where tour_id = $1 and date = $2 and status = any($3::text[])`,
    [tourId, date, BOOKED_STATUSES]
  );

  const capacity = override ? Number(override.capacity) : Number(tour.daily_capacity ?? 8);
  const booked = Number(bookedResult.rows[0]?.booked || 0);
  const isClosed = Boolean(override?.is_closed);

  return {
    tourId: tour.id,
    date,
    capacity,
    booked,
    remaining: isClosed ? 0 : Math.max(0, capacity - booked),
    isClosed,
    available: !isClosed && booked < capacity,
  };
}

/**
 * Availability for many dates of one tour in one query.
 * Returns a Map keyed by "YYYY-MM-DD" with the same shape as getAvailability.
 * Dates without any data still get an entry (from the tour default capacity).
 */
export async function getAvailabilityRange(tourId, from, to, executor = query) {
  const tourResult = await executor(
    'select id, daily_capacity from public.tours where id = $1',
    [tourId]
  );
  const tour = tourResult.rows[0];
  if (!tour) return null;

  const [overrides, bookings] = await Promise.all([
    executor(
      `select date::text as date, capacity, is_closed
       from public.tour_availability
       where tour_id = $1 and date between $2 and $3`,
      [tourId, from, to]
    ),
    executor(
      `select date::text as date, coalesce(sum(people), 0)::int as booked
       from public.booking_requests
       where tour_id = $1 and date between $2 and $3 and status = any($4::text[])
       group by date`,
      [tourId, from, to, BOOKED_STATUSES]
    ),
  ]);

  const defaults = Number(tour.daily_capacity ?? 8);
  const map = new Map();

  let cursor = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cursor <= end) {
    const date = cursor.toISOString().slice(0, 10);
    const override = overrides.rows.find((row) => row.date === date);
    const booked = bookings.rows.find((row) => row.date === date)?.booked || 0;
    const capacity = override ? Number(override.capacity) : defaults;
    const isClosed = Boolean(override?.is_closed);
    map.set(date, {
      tourId: tour.id,
      date,
      capacity,
      booked,
      remaining: isClosed ? 0 : Math.max(0, capacity - booked),
      isClosed,
      available: !isClosed && booked < capacity,
    });
    cursor = new Date(cursor.getTime() + 86400000);
  }

  return map;
}
