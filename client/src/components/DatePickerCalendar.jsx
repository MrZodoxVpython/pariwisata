import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../lib/api';
import { addDays, localISO } from '../lib/format';

const MAX_AHEAD_DAYS = 180;
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function startOfMonth(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function addMonths(date, count) {
  return new Date(date.getFullYear(), date.getMonth() + count, 1);
}

function monthLabel(date) {
  return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(date);
}

export default function DatePickerCalendar({ tourId, value, onChange, months = 2 }) {
  const today = useMemo(() => localISO(), []);
  const maxDate = useMemo(() => addDays(today, MAX_AHEAD_DAYS), [today]);
  const [cursor, setCursor] = useState(() => startOfMonth(value ? parseISO(value) : new Date()));
  const [info, setInfo] = useState({});
  const [status, setStatus] = useState('idle');
  const fetched = useRef(new Set());

  const visible = useMemo(
    () => Array.from({ length: months }, (_, index) => addMonths(cursor, index)),
    [cursor, months]
  );

  const load = useCallback(async () => {
    if (!tourId) return;
    const first = visible[0];
    const last = visible[visible.length - 1];
    const from = localISO(first) < today ? today : localISO(first);
    const to = localISO(addDays(last, 31)) > maxDate ? maxDate : localISO(addDays(last, 31));
    if (to < from) return;
    const key = `${from}:${to}`;
    if (fetched.current.has(key)) return;
    fetched.current.add(key);

    setStatus('loading');
    try {
      const payload = await api.getAvailabilityRange(tourId, from, to);
      setInfo((prev) => {
        const next = { ...prev };
        (payload.availability || []).forEach((day) => {
          next[day.date] = day;
        });
        return next;
      });
      setStatus('idle');
    } catch (error) {
      fetched.current.delete(key);
      setStatus('error');
    }
  }, [tourId, visible, today, maxDate]);

  useEffect(() => {
    load();
  }, [load]);

  const canGoPrev = cursor > startOfMonth(new Date());
  const canGoNext = addMonths(cursor, months) <= parseISO(maxDate);

  return (
    <div className="dp">
      <div className="dp-nav">
        <button
          type="button"
          onClick={() => setCursor(addMonths(cursor, -1))}
          disabled={!canGoPrev}
          aria-label="Previous month"
        >
          ‹
        </button>
        <span className="dp-title">{visible.map(monthLabel).join(' – ')}</span>
        <button
          type="button"
          onClick={() => setCursor(addMonths(cursor, 1))}
          disabled={!canGoNext}
          aria-label="Next month"
        >
          ›
        </button>
      </div>

      {status === 'error' ? (
        <p className="dp-note dp-note--error">
          Could not load availability.{' '}
          <button type="button" onClick={load}>Try again</button>
        </p>
      ) : null}

      <div className="dp-grids">
        {visible.map((month) => {
          const first = startOfMonth(month);
          const total = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
          const offset = (first.getDay() + 6) % 7;
          return (
            <div key={localISO(first)} className="dp-month">
              <div className="dp-weekdays">
                {WEEKDAYS.map((day) => <span key={day}>{day}</span>)}
              </div>
              <div className="dp-days">
                {Array.from({ length: offset }, (_, index) => <span key={`pad-${index}`} />)}
                {Array.from({ length: total }, (_, index) => {
                  const iso = localISO(new Date(month.getFullYear(), month.getMonth(), index + 1));
                  const day = info[iso];
                  const isPast = iso < today;
                  const isFar = iso > maxDate;
                  const isFull = Boolean(day && day.remaining === 0);
                  const isClosed = Boolean(day && day.isClosed);
                  const disabled = isPast || isFar || !day || isFull || isClosed;
                  const selected = iso === value;

                  const classes = ['dp-day'];
                  if (selected) classes.push('is-selected');
                  if (disabled) classes.push('is-disabled');
                  if (isFull || isClosed) classes.push('is-blocked');

                  const label = isClosed
                    ? 'Closed'
                    : isFull
                      ? 'Fully booked'
                      : day
                        ? `${day.remaining} spot(s) left`
                        : 'Loading';

                  return (
                    <button
                      key={iso}
                      type="button"
                      className={classes.join(' ')}
                      disabled={disabled}
                      aria-pressed={selected}
                      aria-label={`${index + 1} ${monthLabel(month)} — ${label}`}
                      title={label}
                      onClick={() => onChange(iso, day.remaining)}
                    >
                      {index + 1}
                      {day && !isClosed ? <small>{day.remaining}</small> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="dp-legend">
        <span><i className="dp-dot dp-dot--free" /> Available</span>
        <span><i className="dp-dot dp-dot--blocked" /> Full / closed</span>
        <span><i className="dp-dot dp-dot--selected" /> Selected</span>
      </div>
    </div>
  );
}
