/**
 * Motor financeiro puro (sem banco, sem tRPC).
 *
 * Regra oficial de competência: paymentDelayMonths = 0 significa que o
 * pagamento ocorre no MÊS SEGUINTE ao mês trabalhado.
 */

export interface ShiftEvent {
  id?: number;
  date?: string | Date;
  type?: string | null;
  description?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  value?: string | number | null;
  workplaceId?: number | null;
  isCancelled?: boolean | null;
  isPassed?: boolean | null;
}

export interface ShiftResult {
  hours: number;
  value: number;
}

/** Plantão que efetivamente entrou no somatório de um ciclo. */
export interface SummaryShift {
  id: number;
  date: string; // YYYY-MM-DD
  type: string;
  description: string | null;
  startTime: string | null;
  endTime: string | null;
  hours: number;
  value: number;
  /** true quando o valor veio de event.value > 0 (e não de horas x taxa). */
  isFixedValue: boolean;
}

export interface EngineWorkplace {
  id: number;
  name: string;
  hourlyRate: string | number;
  cycleStartDay?: number | null;
  cycleEndDay?: number | null;
  paymentDelayMonths?: number | null;
}

export interface EngineUnlinkedRate {
  id: number;
  name: string;
  type: string;
  hourlyRate: string | number;
}

export interface EngineAdjustment {
  workplaceId: number | null;
  overrideHours?: string | number | null;
  reason?: string | null;
}

export interface WorkplaceSummary {
  id: number;
  workplaceId: number;
  name: string;
  workplaceName: string;
  hourlyRate: number;
  hours: number;
  total: number;
  cycleStart: string;
  cycleEnd: string;
  rawHours: number;
  overrideHours: number | null;
  adjustmentReason: string | null;
  totalHours: number;
  totalValue: number;
  shifts: SummaryShift[];
}

export interface UnlinkedSummary {
  id: number;
  name: string;
  type: string;
  hourlyRate: number;
  hours: number;
  total: number;
  shifts: SummaryShift[];
}

export interface MonthlySummary {
  receivingMonth: number;
  receivingYear: number;
  workedMonth: number;
  workedYear: number;
  workplacesSummary: WorkplaceSummary[];
  unlinkedSummary: UnlinkedSummary[];
  totalRecebimentos: number;
}

/** Atraso máximo de pagamento suportado (meses). */
export const MAX_PAYMENT_DELAY_MONTHS = 12;

/** Quantos meses antes do recebimento a consulta de eventos deve começar. */
export const QUERY_LOOKBACK_MONTHS = MAX_PAYMENT_DELAY_MONTHS + 3;

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

const pad2 = (n: number): string => String(n).padStart(2, "0");

const lastDayOfMonth = (month: number, year: number): number => new Date(year, month, 0).getDate();

const formatDate = (year: number, month: number, day: number): string =>
  `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;

/** Subtrai `months` meses de (month, year), tratando viradas de ano. */
const shiftMonth = (month: number, year: number, months: number): { month: number; year: number } => {
  const total = year * 12 + (month - 1) + months;
  return { month: ((total % 12) + 12) % 12 + 1, year: Math.floor(total / 12) };
};

export function parseHoursFromText(text: string): number {
  if (!text) return 0;
  if (/\b(7-19|07-19|19-7|19-07)\b/.test(text)) return 12;
  if (/\b(7-13|07-13|13-19)\b/.test(text)) return 6;
  // Intervalos genéricos: "19-07", "13-7", "13:00-07:00", "13h-7h"
  const m = text.match(/\b(\d{1,2})(?::(\d{2})|h)?-(\d{1,2})(?::(\d{2})|h)?(?![\d])/);
  if (m) {
    const start = parseInt(m[1], 10) * 60 + (m[2] ? parseInt(m[2], 10) : 0);
    let end = parseInt(m[3], 10) * 60 + (m[4] ? parseInt(m[4], 10) : 0);
    if (start === end) return 24;
    if (end < start) end += 1440;
    return (end - start) / 60;
  }
  return 0;
}

export function parseHoursFromTimes(startTime?: string | null, endTime?: string | null): number {
  if (!startTime || !endTime) return 0;
  const [sh, sm] = startTime.split(":").map(Number);
  const [eh, em] = endTime.split(":").map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return 0;
  const start = sh * 60 + sm;
  let end = eh * 60 + em;
  if (start === end) return 24;
  if (end < start) end += 1440;
  return (end - start) / 60;
}

function getSavedValue(event: ShiftEvent): number {
  const parsedValue =
    event.value !== null && event.value !== undefined && event.value !== ""
      ? parseFloat(String(event.value))
      : 0;
  return Number.isFinite(parsedValue) ? parsedValue : 0;
}

export function calcShift(event: ShiftEvent, hourlyRate: number): ShiftResult {
  if (event.isCancelled || event.isPassed) return { hours: 0, value: 0 };

  let hours = parseHoursFromTimes(event.startTime, event.endTime);
  if (hours <= 0) {
    hours = parseHoursFromText(`${event.type ?? ""} ${event.description ?? ""}`);
  }

  const savedValue = getSavedValue(event);

  if (savedValue > 0) return { hours, value: savedValue };
  return { hours, value: round2(hours * hourlyRate) };
}

/**
 * Mês trabalhado (competência) a partir do mês de recebimento.
 * delay = 0 → recebimento no mês seguinte ao trabalhado (subtrai delay + 1 meses).
 */
export function getWorkedMonthYear(
  receivingMonth: number,
  receivingYear: number,
  paymentDelayMonths: number,
): { workedMonth: number; workedYear: number } {
  const delay = Number.isFinite(paymentDelayMonths) ? Math.max(0, Math.trunc(paymentDelayMonths)) : 0;
  const { month, year } = shiftMonth(receivingMonth, receivingYear, -(delay + 1));
  return { workedMonth: month, workedYear: year };
}

/**
 * Janela de datas (YYYY-MM-DD) do ciclo de um mês trabalhado.
 * - start <= end: ciclo dentro do mês trabalhado (dias limitados ao último dia do mês).
 * - start > end: ciclo quebrado, começa no mês anterior e termina no mês trabalhado.
 */
export function getCycleDateRange(
  workedMonth: number,
  workedYear: number,
  cycleStartDay: number,
  cycleEndDay: number,
): { startDate: string; endDate: string } {
  const startDay = Math.max(1, Math.trunc(cycleStartDay));
  const endDay = Math.max(1, Math.trunc(cycleEndDay));
  const lastWorked = lastDayOfMonth(workedMonth, workedYear);

  if (startDay <= endDay) {
    return {
      startDate: formatDate(workedYear, workedMonth, Math.min(startDay, lastWorked)),
      endDate: formatDate(workedYear, workedMonth, Math.min(endDay, lastWorked)),
    };
  }

  const prev = shiftMonth(workedMonth, workedYear, -1);
  return {
    startDate: formatDate(prev.year, prev.month, Math.min(startDay, lastDayOfMonth(prev.month, prev.year))),
    endDate: formatDate(workedYear, workedMonth, Math.min(endDay, lastWorked)),
  };
}

/**
 * Extrai YYYY-MM-DD sem deslocamento de fuso.
 * Strings usam os 10 primeiros caracteres; Date usa os componentes locais.
 */
export function normalizeEventDateStr(date: string | Date): string {
  if (typeof date === "string") return date.substring(0, 10);
  return formatDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/** Override de RH explícito: 0 é um override válido (zera horas e valor). */
export function applyRhOverride(
  rawHours: number,
  rawValue: number,
  hourlyRate: number,
  overrideHours: number | null | undefined,
): { totalHours: number; totalValue: number } {
  if (overrideHours !== null && overrideHours !== undefined && !Number.isNaN(overrideHours)) {
    return { totalHours: overrideHours, totalValue: round2(overrideHours * hourlyRate) };
  }
  return { totalHours: rawHours, totalValue: round2(rawValue) };
}

/** Primeiro dia (YYYY-MM-DD) da janela de consulta de eventos para um mês de recebimento. */
export function getQueryStartDate(receivingMonth: number, receivingYear: number): string {
  const { month, year } = shiftMonth(receivingMonth, receivingYear, -QUERY_LOOKBACK_MONTHS);
  return formatDate(year, month, 1);
}

/** Último dia (YYYY-MM-DD) da janela de consulta: fim do mês de recebimento. */
export function getQueryEndDate(receivingMonth: number, receivingYear: number): string {
  return formatDate(receivingYear, receivingMonth, lastDayOfMonth(receivingMonth, receivingYear));
}

function parseOverride(adj: EngineAdjustment | undefined): number | null {
  if (!adj || adj.overrideHours === null || adj.overrideHours === undefined) return null;
  const n = parseFloat(String(adj.overrideHours));
  return Number.isNaN(n) ? null : n;
}

function toSummaryShift(event: ShiftEvent, date: string, result: ShiftResult): SummaryShift {
  return {
    id: event.id ?? 0,
    date,
    type: event.type ?? "",
    description: event.description ?? null,
    startTime: event.startTime ?? null,
    endTime: event.endTime ?? null,
    hours: result.hours,
    value: result.value,
    isFixedValue: getSavedValue(event) > 0,
  };
}

/** Ordena por data, horário de início (nulos por último) e id. */
function compareShifts(a: SummaryShift, b: SummaryShift): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.startTime !== b.startTime) {
    if (a.startTime === null) return 1;
    if (b.startTime === null) return -1;
    return a.startTime < b.startTime ? -1 : 1;
  }
  return a.id - b.id;
}

export function computeMonthlySummary(params: {
  month: number;
  year: number;
  events: ShiftEvent[];
  workplaces: EngineWorkplace[];
  unlinkedRates: EngineUnlinkedRate[];
  adjustments: EngineAdjustment[];
}): MonthlySummary {
  const { month, year, events, workplaces, unlinkedRates, adjustments } = params;
  const { workedMonth, workedYear } = getWorkedMonthYear(month, year, 0);

  const datedEvents = events.map((event) => ({
    event,
    date: event.date !== undefined ? normalizeEventDateStr(event.date) : "",
  }));

  let totalRecebimentos = 0;
  const workplacesSummary: WorkplaceSummary[] = [];

  for (const wp of workplaces) {
    const rate = parseFloat(String(wp.hourlyRate));
    const worked = getWorkedMonthYear(month, year, wp.paymentDelayMonths ?? 0);
    const { startDate, endDate } = getCycleDateRange(
      worked.workedMonth,
      worked.workedYear,
      wp.cycleStartDay ?? 1,
      wp.cycleEndDay ?? 31,
    );

    let rawHours = 0;
    let rawValue = 0;
    const shifts: SummaryShift[] = [];
    for (const { event, date } of datedEvents) {
      if (event.workplaceId !== wp.id) continue;
      if (date < startDate || date > endDate) continue;
      const result = calcShift(event, rate);
      rawHours += result.hours;
      rawValue += result.value;
      if (result.hours > 0 || result.value > 0) shifts.push(toSummaryShift(event, date, result));
    }
    shifts.sort(compareShifts);

    const adj = adjustments.find((a) => a.workplaceId === wp.id);
    const overrideHours = parseOverride(adj);
    const { totalHours, totalValue } = applyRhOverride(rawHours, rawValue, rate, overrideHours);

    totalRecebimentos += totalValue;
    workplacesSummary.push({
      id: wp.id,
      workplaceId: wp.id,
      name: wp.name,
      workplaceName: wp.name,
      hourlyRate: rate,
      hours: totalHours,
      total: totalValue,
      cycleStart: startDate,
      cycleEnd: endDate,
      rawHours,
      overrideHours,
      adjustmentReason: adj?.reason ?? null,
      totalHours,
      totalValue,
      shifts,
    });
  }

  const { startDate: startAvulso, endDate: endAvulso } = getCycleDateRange(workedMonth, workedYear, 1, 31);
  const unlinkedSummary: UnlinkedSummary[] = [];

  for (const rateObj of unlinkedRates) {
    const rateValue = parseFloat(String(rateObj.hourlyRate));
    let hours = 0;
    let value = 0;
    const shifts: SummaryShift[] = [];
    for (const { event, date } of datedEvents) {
      if (event.workplaceId) continue;
      if (date < startAvulso || date > endAvulso) continue;
      if (event.type !== rateObj.name) continue;
      const shift = calcShift(event, rateValue);
      hours += shift.hours;
      value += shift.value;
      if (shift.hours > 0 || shift.value > 0) shifts.push(toSummaryShift(event, date, shift));
    }
    shifts.sort(compareShifts);
    const total = round2(value);
    totalRecebimentos += total;
    unlinkedSummary.push({
      id: rateObj.id,
      name: rateObj.name,
      type: rateObj.type,
      hourlyRate: rateValue,
      hours,
      total,
      shifts,
    });
  }

  return {
    receivingMonth: month,
    receivingYear: year,
    workedMonth,
    workedYear,
    workplacesSummary,
    unlinkedSummary,
    totalRecebimentos: round2(totalRecebimentos),
  };
}
