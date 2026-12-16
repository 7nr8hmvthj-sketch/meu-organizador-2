import Papa from "papaparse";
import { csvEventKey } from "@shared/csvEventKey";
import { isShiftEvent } from "./eventUtils";

export type CsvEvent = {
  date: string;
  type: string;
  startTime?: string;
  endTime?: string;
  description?: string;
  workplaceId?: number;
  isShift: boolean;
  isPassed: boolean;
  isCancelled: boolean;
};
type ExistingEvent = { date: string; type: string; startTime?: string | null };
export type CsvWorkplace = { id: number; name: string };
export type CsvPreview = { total: number; events: CsvEvent[]; duplicates: number; invalid: { row: number; reason: string }[] };

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/[\s_-]+/g, "");

function parseDate(value: string): string | undefined {
  const date = value.trim().split("T")[0];
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(date);
  if (!iso && !br) return;
  const year = iso ? Number(iso[1]) : Number(br![3].length === 2 ? `20${br![3]}` : br![3]);
  const month = Number(iso ? iso[2] : br![2]);
  const day = Number(iso ? iso[3] : br![1]);
  const check = new Date(0);
  check.setUTCFullYear(year, month - 1, day);
  if (year < 1 || check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseTime(value: string): string | undefined {
  if (!value) return "";
  const part = value.includes("T") ? value.split("T")[1] : value;
  const match = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/.exec(part.trim());
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return;
  return `${match[1].padStart(2, "0")}:${match[2]}`;
}

export function parseCsvEvents(csv: string, existing: ExistingEvent[], workplaces: CsvWorkplace[], isAdmin: boolean): CsvPreview {
  const result = Papa.parse<Record<string, string>>(csv.replace(/^\uFEFF/, ""), {
    header: true, skipEmptyLines: "greedy", delimitersToGuess: [";", ","],
    transformHeader: normalize,
  });
  const errors = new Map<number, string>();
  for (const error of result.errors) {
    if (error.row !== undefined) errors.set(error.row, `CSV inválido: ${error.message}`);
    else throw new Error(`CSV inválido: ${error.message}`);
  }
  const keys = new Set(existing.map(csvEventKey));
  const preview: CsvPreview = { total: result.data.length, events: [], duplicates: 0, invalid: [] };
  result.data.forEach((row, index) => {
    const field = (...names: string[]) => names.map(name => row[normalize(name)]?.trim()).find(Boolean) || "";
    const rawDate = field("Data", "start_date");
    const date = parseDate(rawDate);
    const type = field("Tipo", "title", "Plantão");
    const start = parseTime(field("Horario Inicio", "startTime") || (rawDate.includes("T") ? rawDate : ""));
    const end = parseTime(field("Horario Fim", "endTime", "end_date"));
    const status = normalize(field("Status") || "Ativo");
    const location = field("Local");
    const matches = location ? workplaces.filter(w => normalize(w.name) === normalize(location)) : [];
    let reason = errors.get(index);
    if (!reason && !date) reason = "Data ausente ou inválida.";
    if (!reason && (!type || type.length > 100)) reason = "Tipo ausente ou com mais de 100 caracteres.";
    if (!reason && (start === undefined || end === undefined)) reason = "Horário inválido; use HH:mm.";
    if (!reason && !["ativo", "confirmado", "repassado", "passei", "cancelado"].includes(status)) reason = "Status inválido.";
    if (!reason && !isAdmin && ["repassado", "passei", "cancelado"].includes(status)) reason = "Somente administradores podem importar eventos repassados ou cancelados.";
    if (!reason && location && matches.length !== 1) reason = "Local não encontrado ou ambíguo na agenda.";
    if (reason || !date) {
      preview.invalid.push({ row: index + 2, reason: reason || "Data inválida." });
      return;
    }
    const event: CsvEvent = {
      date, type, startTime: start || undefined, endTime: end || undefined,
      description: field("Descricao", "notes") || undefined,
      workplaceId: matches[0]?.id,
      isShift: isShiftEvent(type, matches[0]?.id),
      isPassed: ["repassado", "passei"].includes(status),
      isCancelled: status === "cancelado",
    };
    const key = csvEventKey(event);
    if (keys.has(key)) preview.duplicates++;
    else { keys.add(key); preview.events.push(event); }
  });
  return preview;
}

export function exportCsvEvents(events: Array<ExistingEvent & {
  endTime?: string | null; description?: string | null; workplaceId?: number | null;
  isPassed?: boolean | null; isCancelled?: boolean | null;
}>, workplaces: CsvWorkplace[]): string {
  const fields = ["Data", "Tipo", "Horario Inicio", "Horario Fim", "Descricao", "Local", "Status"];
  const data = events.map(e => [
    e.date.slice(0, 10), e.type, e.startTime || "", e.endTime || "", e.description || "",
    workplaces.find(w => w.id === e.workplaceId)?.name || "",
    e.isCancelled ? "Cancelado" : e.isPassed ? "Repassado" : "Ativo",
  ]);
  return "\uFEFF" + Papa.unparse({ fields, data }, { delimiter: ";" });
}
