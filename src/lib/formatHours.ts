// Formats an hour count with its unit, dropping trailing zeros and adding
// thousands separators, e.g.:
//   formatHours(3)       -> "3 hrs"
//   formatHours(1)       -> "1 hr"
//   formatHours(2.5)     -> "2.5 hrs"
//   formatHours(1820)    -> "1,820 hrs"
//   formatHours(18, 25)  -> "18 / 25 hrs"
export function formatNumber(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function formatHours(hours: number, goal?: number): string {
  if (goal !== undefined) {
    return `${formatNumber(hours)} / ${formatNumber(goal)} hrs`;
  }

  return `${formatNumber(hours)} ${hours === 1 ? "hr" : "hrs"}`;
}

// Sums of tenth and quarter hours drift in floating point (0.1 + 0.2), so totals keep two places
export const roundHours = (hours: number) => Math.round(hours * 100) / 100;

// Adds up the hours on a list of rows, rounded like roundHours, e.g.:
//   totalHours([{ hours: 0.1 }, { hours: 0.2 }]) -> 0.3
export const totalHours = (rows: { hours: number }[]) => roundHours(rows.reduce((total, r) => total + r.hours, 0));
