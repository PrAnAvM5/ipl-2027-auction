const day = (d: Date, timeZone?: string) => d.toLocaleDateString("en-CA", { timeZone });

/** "8:42 PM" today, "24 Dec, 8:42 PM" on other days. In the phone's own time zone. */
export function shortTime(iso: string, now = new Date(), timeZone?: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
  return day(d, timeZone) === day(now, timeZone) ? time : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone })}, ${time}`;
}

/** "Wed 7 Apr 2027, 8:42 PM" */
export function fullTime(iso: string, timeZone?: string): string {
  const d = new Date(iso);
  const date = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone }).replace(",", "");
  return `${date}, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone })}`;
}
