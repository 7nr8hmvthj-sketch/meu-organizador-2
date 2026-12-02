import { describe, it, expect } from "vitest";
import {
  applyRhOverride,
  calcShift,
  computeMonthlySummary,
  getCycleDateRange,
  getQueryStartDate,
  getWorkedMonthYear,
  normalizeEventDateStr,
  parseHoursFromText,
  parseHoursFromTimes,
} from "./financialEngine";

describe("parseHoursFromText", () => {
  it.each<[string, number]>([
    ["ZN 7-19", 12],
    ["HC 07-19", 12],
    ["ZN 19-7", 12],
    ["ZN 7-13", 6],
    ["HC 13-19", 6],
    ["Plantão 8-14", 6],
    ["Plantão 7-7", 24],
    ["Musculação", 0],
    ["", 0],
  ])("%s → %d horas", (text, expected) => {
    expect(parseHoursFromText(text)).toBe(expected);
  });

  it("13-7 cruza a meia-noite e vale 18h", () => {
    expect(parseHoursFromText("13-7")).toBe(18);
    expect(parseHoursFromText("ZN 13-7")).toBe(18);
    expect(parseHoursFromText("13:00-07:00")).toBe(18);
    expect(parseHoursFromText("13h-7h")).toBe(18);
  });
});

describe("parseHoursFromTimes", () => {
  it("calcula intervalos normais, noturnos e 24h", () => {
    expect(parseHoursFromTimes("07:00", "19:00")).toBe(12);
    expect(parseHoursFromTimes("19:00", "07:00")).toBe(12);
    expect(parseHoursFromTimes("07:00", "07:00")).toBe(24);
  });
  it("retorna 0 sem horários", () => {
    expect(parseHoursFromTimes(null, "19:00")).toBe(0);
    expect(parseHoursFromTimes("07:00", undefined)).toBe(0);
  });
});

describe("calcShift", () => {
  it("isPassed retorna 0h e valor 0", () => {
    expect(calcShift({ isPassed: true, startTime: "07:00", endTime: "19:00", value: "500" }, 50)).toEqual({ hours: 0, value: 0 });
  });
  it("isCancelled retorna 0h e valor 0", () => {
    expect(calcShift({ isCancelled: true, startTime: "07:00", endTime: "19:00", value: "500" }, 50)).toEqual({ hours: 0, value: 0 });
  });
  it("valor fixo preserva as horas", () => {
    expect(calcShift({ value: "1500", startTime: "07:00", endTime: "19:00" }, 50)).toEqual({ hours: 12, value: 1500 });
  });
  it("valor fixo preserva horas vindas do texto", () => {
    expect(calcShift({ value: 350, type: "ZN 7-13" }, 50)).toEqual({ hours: 6, value: 350 });
  });
  it("value 0 ou inválido cai para horas * taxa", () => {
    expect(calcShift({ value: "0", startTime: "07:00", endTime: "13:00" }, 50)).toEqual({ hours: 6, value: 300 });
    expect(calcShift({ value: "abc", startTime: "07:00", endTime: "13:00" }, 50)).toEqual({ hours: 6, value: 300 });
  });
  it("prioriza startTime/endTime sobre o texto", () => {
    expect(calcShift({ startTime: "07:00", endTime: "19:00", type: "ZN 7-13" }, 40)).toEqual({ hours: 12, value: 480 });
  });
  it("usa o texto quando não há horários", () => {
    expect(calcShift({ type: "HC 7-19", description: null }, 60)).toEqual({ hours: 12, value: 720 });
  });
  it("arredonda a duas casas", () => {
    expect(calcShift({ startTime: "07:00", endTime: "13:00" }, 33.333).value).toBe(200);
  });
  it("sem horas nem valor retorna 0", () => {
    expect(calcShift({ type: "Musculação" }, 50)).toEqual({ hours: 0, value: 0 });
  });
});

describe("getWorkedMonthYear", () => {
  it("delay 0 significa mês seguinte ao trabalhado", () => {
    expect(getWorkedMonthYear(4, 2026, 0)).toEqual({ workedMonth: 3, workedYear: 2026 });
    expect(getWorkedMonthYear(1, 2026, 0)).toEqual({ workedMonth: 12, workedYear: 2025 });
  });
  it("delay 3 volta quatro meses", () => {
    expect(getWorkedMonthYear(4, 2026, 3)).toEqual({ workedMonth: 12, workedYear: 2025 });
  });
  it("delay de 12 meses atravessa o ano", () => {
    expect(getWorkedMonthYear(1, 2026, 12)).toEqual({ workedMonth: 12, workedYear: 2024 });
    expect(getWorkedMonthYear(12, 2026, 12)).toEqual({ workedMonth: 11, workedYear: 2025 });
  });
});

describe("getCycleDateRange", () => {
  it("ciclo 1..31 não sobrepõe fevereiro e março", () => {
    expect(getCycleDateRange(2, 2026, 1, 31)).toEqual({ startDate: "2026-02-01", endDate: "2026-02-28" });
    expect(getCycleDateRange(3, 2026, 1, 31)).toEqual({ startDate: "2026-03-01", endDate: "2026-03-31" });
  });
  it("fevereiro bissexto termina em 29", () => {
    expect(getCycleDateRange(2, 2028, 1, 31).endDate).toBe("2028-02-29");
  });
  it("ciclo 1..30 em mês de 30 dias", () => {
    expect(getCycleDateRange(4, 2026, 1, 30)).toEqual({ startDate: "2026-04-01", endDate: "2026-04-30" });
  });
  it("ciclo quebrado 20..19 começa no mês anterior", () => {
    expect(getCycleDateRange(3, 2026, 20, 19)).toEqual({ startDate: "2026-02-20", endDate: "2026-03-19" });
    expect(getCycleDateRange(1, 2026, 20, 19)).toEqual({ startDate: "2025-12-20", endDate: "2026-01-19" });
  });
  it("ciclo quebrado limita o início ao último dia do mês anterior", () => {
    expect(getCycleDateRange(3, 2026, 30, 29)).toEqual({ startDate: "2026-02-28", endDate: "2026-03-29" });
  });
});

describe("normalizeEventDateStr", () => {
  it("extrai YYYY-MM-DD de strings", () => {
    expect(normalizeEventDateStr("2026-03-01")).toBe("2026-03-01");
    expect(normalizeEventDateStr("2026-03-01T00:00:00.000Z")).toBe("2026-03-01");
  });
  it("usa componentes locais de Date (sem deslocar de fuso)", () => {
    expect(normalizeEventDateStr(new Date(2026, 2, 1))).toBe("2026-03-01");
  });
});

describe("applyRhOverride", () => {
  it("override 0 zera horas e valor", () => {
    expect(applyRhOverride(100, 5000, 50, 0)).toEqual({ totalHours: 0, totalValue: 0 });
  });
  it("override null/undefined/NaN usa horas e valor brutos", () => {
    expect(applyRhOverride(100, 5000, 50, null)).toEqual({ totalHours: 100, totalValue: 5000 });
    expect(applyRhOverride(100, 5000, 50, undefined)).toEqual({ totalHours: 100, totalValue: 5000 });
    expect(applyRhOverride(100, 5000, 50, NaN)).toEqual({ totalHours: 100, totalValue: 5000 });
  });
  it("override positivo substitui horas e valor (inclusive valores fixos)", () => {
    expect(applyRhOverride(100, 5300, 50, 90.5)).toEqual({ totalHours: 90.5, totalValue: 4525 });
  });
});

describe("getQueryStartDate", () => {
  it("começa 15 meses antes do mês de recebimento", () => {
    expect(getQueryStartDate(4, 2026)).toBe("2025-01-01");
    expect(getQueryStartDate(1, 2026)).toBe("2024-10-01");
  });
});

describe("computeMonthlySummary", () => {
  const znWorkplace = { id: 1, name: "ZN", hourlyRate: "100", cycleStartDay: 1, cycleEndDay: 31, paymentDelayMonths: 0 };
  const hcWorkplace = { id: 2, name: "HC", hourlyRate: "50", cycleStartDay: 20, cycleEndDay: 19, paymentDelayMonths: 3 };

  const base = { month: 4, year: 2026, unlinkedRates: [], adjustments: [] };

  it("soma plantões vinculados no ciclo, ignorando passados e cancelados", () => {
    const events = [
      { date: "2026-03-01", workplaceId: 1, startTime: "07:00", endTime: "19:00" },
      { date: "2026-03-31", workplaceId: 1, startTime: "07:00", endTime: "13:00" },
      { date: "2026-03-10", workplaceId: 1, startTime: "07:00", endTime: "19:00", isPassed: true },
      { date: "2026-03-11", workplaceId: 1, startTime: "07:00", endTime: "19:00", isCancelled: true },
      { date: "2026-04-01", workplaceId: 1, startTime: "07:00", endTime: "19:00" },
    ];
    const res = computeMonthlySummary({ ...base, events, workplaces: [znWorkplace] });
    expect(res.workedMonth).toBe(3);
    expect(res.workedYear).toBe(2026);
    expect(res.workplacesSummary[0]).toMatchObject({ rawHours: 18, totalHours: 18, totalValue: 1800, cycleStart: "2026-03-01", cycleEnd: "2026-03-31" });
    expect(res.totalRecebimentos).toBe(1800);
  });

  it("não exige isShift quando há workplaceId e aplica ciclo quebrado com delay 3", () => {
    const events = [
      { date: "2025-11-20", workplaceId: 2, startTime: "07:00", endTime: "13:00", isShift: false },
      { date: "2025-12-19", workplaceId: 2, startTime: "07:00", endTime: "13:00" },
      { date: "2025-12-20", workplaceId: 2, startTime: "07:00", endTime: "13:00" },
    ];
    const res = computeMonthlySummary({ ...base, events, workplaces: [hcWorkplace] });
    expect(res.workplacesSummary[0]).toMatchObject({ cycleStart: "2025-11-20", cycleEnd: "2025-12-19", rawHours: 12, totalValue: 600 });
  });

  it("valor fixo soma ao total preservando horas", () => {
    const events = [{ date: "2026-03-05", workplaceId: 1, startTime: "07:00", endTime: "19:00", value: "1500" }];
    const res = computeMonthlySummary({ ...base, events, workplaces: [znWorkplace] });
    expect(res.workplacesSummary[0]).toMatchObject({ rawHours: 12, totalValue: 1500 });
  });

  it("override 0 zera o workplace e override null usa o cálculo automático", () => {
    const events = [{ date: "2026-03-05", workplaceId: 1, startTime: "07:00", endTime: "19:00" }];
    const zeroed = computeMonthlySummary({ ...base, events, workplaces: [znWorkplace], adjustments: [{ workplaceId: 1, overrideHours: "0.00", reason: "RH" }] });
    expect(zeroed.workplacesSummary[0]).toMatchObject({ overrideHours: 0, totalHours: 0, totalValue: 0, rawHours: 12, adjustmentReason: "RH" });
    const cleared = computeMonthlySummary({ ...base, events, workplaces: [znWorkplace], adjustments: [{ workplaceId: 1, overrideHours: null }] });
    expect(cleared.workplacesSummary[0]).toMatchObject({ overrideHours: null, totalHours: 12, totalValue: 1200 });
  });

  it("plantões avulsos usam o mês anterior ao recebimento e ignoram passados/cancelados", () => {
    const events = [
      { date: "2026-03-10", type: "Extra", startTime: "07:00", endTime: "13:00" },
      { date: "2026-03-11", type: "Extra", startTime: "07:00", endTime: "13:00", isPassed: true },
      { date: "2026-03-12", type: "Extra", startTime: "07:00", endTime: "13:00", isCancelled: true },
      { date: "2026-04-02", type: "Extra", startTime: "07:00", endTime: "13:00" },
      { date: "2026-03-13", type: "Extra", workplaceId: 1, startTime: "07:00", endTime: "13:00" },
    ];
    const res = computeMonthlySummary({ ...base, events, workplaces: [], unlinkedRates: [{ id: 9, name: "Extra", type: "automatico", hourlyRate: "80" }] });
    expect(res.unlinkedSummary[0]).toMatchObject({ hours: 6, total: 480 });
    expect(res.totalRecebimentos).toBe(480);
  });

  describe("shifts (detalhamento dos plantões somados)", () => {
    it("soma das horas de shifts bate com rawHours e exclui passados/cancelados/fora do ciclo", () => {
      const events = [
        { id: 1, date: "2026-03-01", workplaceId: 1, startTime: "07:00", endTime: "19:00" },
        { id: 2, date: "2026-03-31", workplaceId: 1, startTime: "07:00", endTime: "13:00" },
        { id: 3, date: "2026-03-10", workplaceId: 1, startTime: "07:00", endTime: "19:00", isPassed: true },
        { id: 4, date: "2026-03-11", workplaceId: 1, startTime: "07:00", endTime: "19:00", isCancelled: true },
        { id: 5, date: "2026-04-01", workplaceId: 1, startTime: "07:00", endTime: "19:00" },
        { id: 6, date: "2026-03-15", workplaceId: 1 },
      ];
      const { shifts, rawHours } = computeMonthlySummary({ ...base, events, workplaces: [znWorkplace] }).workplacesSummary[0];
      expect(shifts.map((s) => s.id)).toEqual([1, 2]);
      expect(shifts.reduce((s, x) => s + x.hours, 0)).toBe(rawHours);
      expect(shifts.some((s) => [3, 4].includes(s.id))).toBe(false);
    });

    it("ordena por data, horário (nulos por último) e id, e marca valor fixo", () => {
      const events = [
        { id: 10, date: "2026-03-05", workplaceId: 1, type: "ZN 7-19" },
        { id: 11, date: "2026-03-05", workplaceId: 1, startTime: "19:00", endTime: "23:00" },
        { id: 12, date: "2026-03-05", workplaceId: 1, startTime: "07:00", endTime: "13:00", value: "700" },
        { id: 9, date: "2026-03-06", workplaceId: 1, startTime: "07:00", endTime: "13:00" },
        { id: 8, date: "2026-03-06", workplaceId: 1, startTime: "07:00", endTime: "13:00" },
        { id: 13, date: "2026-03-02", workplaceId: 1, startTime: "07:00", endTime: "13:00" },
      ];
      const { shifts } = computeMonthlySummary({ ...base, events, workplaces: [znWorkplace] }).workplacesSummary[0];
      expect(shifts.map((s) => s.id)).toEqual([13, 12, 11, 10, 8, 9]);
      expect(shifts.find((s) => s.id === 12)).toMatchObject({ isFixedValue: true, value: 700, hours: 6 });
      expect(shifts.find((s) => s.id === 11)).toMatchObject({ isFixedValue: false, value: 400, hours: 4 });
      expect(shifts.find((s) => s.id === 10)).toMatchObject({ startTime: null, endTime: null, description: null, hours: 12 });
    });

    it("avulsos também retornam shifts coerentes com as horas somadas", () => {
      const events = [
        { id: 1, date: "2026-03-10", type: "Extra", startTime: "07:00", endTime: "13:00" },
        { id: 2, date: "2026-03-11", type: "Extra", startTime: "07:00", endTime: "13:00", isPassed: true },
        { id: 3, date: "2026-03-12", type: "Extra", startTime: "07:00", endTime: "13:00", isCancelled: true },
        { id: 4, date: "2026-03-13", type: "Extra", workplaceId: 1, startTime: "07:00", endTime: "13:00" },
      ];
      const res = computeMonthlySummary({ ...base, events, workplaces: [], unlinkedRates: [{ id: 9, name: "Extra", type: "automatico", hourlyRate: "80" }] });
      const [avulso] = res.unlinkedSummary;
      expect(avulso.shifts.map((s) => s.id)).toEqual([1]);
      expect(avulso.shifts.reduce((s, x) => s + x.hours, 0)).toBe(avulso.hours);
    });
  });
});
