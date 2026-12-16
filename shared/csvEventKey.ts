export function csvEventKey(event: { date: string; type: string; startTime?: string | null }): string {
  const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLowerCase();
  const time = (event.startTime || "").trim().replace(/^(\d):/, "0$1").slice(0, 5);
  return JSON.stringify([event.date.slice(0, 10), time, normalize(event.type)]);
}
