"use client";

import { useState } from "react";
import "bootstrap-icons/font/bootstrap-icons.css";
import IconButton from "@/app/components/iconButton";

type MultiDatePickerProps = {
  /** ISO dates, e.g. "2026-12-02". */
  selected: string[];
  onChange: (dates: string[]) => void;
  /** The school's date; the calendar opens on its month and marks it. */
  today: string;
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (year: number, month: number, day: number) => `${year}-${pad(month + 1)}-${pad(day)}`;

// A month calendar where each day toggles on click, for creating one event on many dates.
export default function MultiDatePicker({ selected, onChange, today }: MultiDatePickerProps) {
  const [view, setView] = useState(() => ({
    year: Number(today.slice(0, 4)),
    month: Number(today.slice(5, 7)) - 1,
  }));

  const first = new Date(Date.UTC(view.year, view.month, 1));
  const daysInMonth = new Date(Date.UTC(view.year, view.month + 1, 0)).getUTCDate();
  const leadingBlanks = first.getUTCDay();
  const monthLabel = first.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

  const shiftMonth = (by: number) =>
    setView(({ year, month }) => {
      const next = new Date(Date.UTC(year, month + by, 1));
      return { year: next.getUTCFullYear(), month: next.getUTCMonth() };
    });

  const chosen = new Set(selected);
  const toggle = (iso: string) =>
    onChange(chosen.has(iso) ? selected.filter((d) => d !== iso) : [...selected, iso].sort());

  const days = Array.from({ length: daysInMonth }, (_, i) => isoOf(view.year, view.month, i + 1));

  return (
    <div className="date-picker">
      <div className="date-picker-header">
        <IconButton icon="chevron-left" label="Previous month" size={20} onClick={() => shiftMonth(-1)} />
        <span className="date-picker-month" aria-live="polite">
          {monthLabel}
        </span>
        <IconButton icon="chevron-right" label="Next month" size={20} onClick={() => shiftMonth(1)} />
      </div>

      <div className="date-picker-grid" role="group" aria-label={`Dates in ${monthLabel}`}>
        {WEEKDAYS.map((d) => (
          <span key={d} className="date-picker-weekday" aria-hidden="true">
            {d}
          </span>
        ))}
        {Array.from({ length: leadingBlanks }, (_, i) => (
          <span key={`blank-${i}`} />
        ))}
        {days.map((iso, i) => {
          const on = chosen.has(iso);
          const isPast = iso < today;
          const fullLabel = new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
            weekday: "long",
            month: "long",
            day: "numeric",
            timeZone: "UTC",
          });
          return (
            <button
              key={iso}
              type="button"
              aria-pressed={on}
              aria-label={fullLabel}
              className={[
                "date-picker-day",
                on && "date-picker-day-on",
                iso === today && "date-picker-day-today",
                isPast && "date-picker-day-past",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => toggle(iso)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}
