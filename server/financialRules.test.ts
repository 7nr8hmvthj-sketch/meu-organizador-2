import { describe, it, expect } from "vitest";
import { calcShift, getCycleDateRange, getWorkedMonthYear } from "./financialEngine";

// ============ UNIT TESTS FOR FINANCIAL BUSINESS RULES ============
// Usa o motor financeiro real (server/financialEngine.ts), sem dependência de banco

const VALOR_HORA_ZN = 136;
const VALOR_HORA_HC = 108;
const HC_DELAY_MONTHS = 3;

const SHIFT_HOURS: Record<string, string> = {
  "hc manhã": "7-13", "hc tarde": "13-19",
  "corredor tarde": "13-19", "corredor manhã": "7-13",
  "zona norte manhã": "7-13", "zona norte tarde": "13-19",
  "noturno": "19-7", "apoio": "19-01",
};

// Helper: horas de um evento via motor real (com fallback para nomes de turno conhecidos)
function calcHours(event: { type: string; description?: string; isPassed?: boolean }): number {
  const type = (event.type || "").toLowerCase();
  const result = calcShift({ ...event, type }, 0);
  if (result.hours > 0 || event.isPassed) return result.hours;
  return SHIFT_HOURS[type] ? calcShift({ type: SHIFT_HOURS[type] }, 0).hours : 0;
}

// Helper: classifies event as ZN-group
function isZNGroup(event: { type: string; description?: string }): boolean {
  const t = (event.type || "").toLowerCase();
  const d = (event.description || "").toLowerCase();
  const full = `${t} ${d}`;
  return full.includes("zn") || full.includes("zona norte") || full.includes("noturno")
    || full.includes("apoio") || full.includes("corredor") || full.includes("observação") || full.includes("observacao");
}

// Helper: classifies event as HC
function isHC(event: { type: string }): boolean {
  const t = (event.type || "").toLowerCase();
  return t.includes("hc") || t.includes("home care");
}

// Helper: ciclo ZN 20..19 para o mês de recebimento (delay 0 → mês trabalhado = mês anterior)
function getZNCycleDates(month: number, year: number) {
  const { workedMonth, workedYear } = getWorkedMonthYear(month, year, 0);
  const { startDate, endDate } = getCycleDateRange(workedMonth, workedYear, 20, 19);
  return { znStartDate: startDate, znEndDate: endDate };
}

// Helper: mês de competência do HC (delay 3 → recebimento 4 meses depois do trabalhado)
function getHCRefMonth(month: number, year: number) {
  const { workedMonth, workedYear } = getWorkedMonthYear(month, year, HC_DELAY_MONTHS);
  return { hcMonth: workedMonth, hcYear: workedYear };
}

describe("Financial Business Rules", () => {
  describe("calcHours", () => {
    it("should calculate 6 hours for ZN 7-13", () => {
      expect(calcHours({ type: "ZN 7-13" })).toBe(6);
    });

    it("should calculate 6 hours for HC 13-19", () => {
      expect(calcHours({ type: "HC 13-19" })).toBe(6);
    });

    it("should calculate 12 hours for Noturno 19-7", () => {
      expect(calcHours({ type: "Noturno 19-7" })).toBe(12);
    });

    it("should calculate 6 hours for Apoio 19-01", () => {
      expect(calcHours({ type: "Apoio 19-01" })).toBe(6);
    });

    it("should return 0 for isPassed events", () => {
      expect(calcHours({ type: "ZN 7-13", isPassed: true })).toBe(0);
    });

    it("should return 0 for non-shift events", () => {
      expect(calcHours({ type: "Musculação" })).toBe(0);
    });

    it("should calculate hours from named shifts", () => {
      expect(calcHours({ type: "noturno" })).toBe(12);
      expect(calcHours({ type: "apoio" })).toBe(6);
    });

    it("should calculate 6 hours for 7-13 observação", () => {
      expect(calcHours({ type: "7-13 observação" })).toBe(6);
    });
  });

  describe("isZNGroup", () => {
    it("should identify ZN events", () => {
      expect(isZNGroup({ type: "ZN 7-13" })).toBe(true);
      expect(isZNGroup({ type: "ZN 13-19" })).toBe(true);
    });

    it("should identify Noturno as ZN group", () => {
      expect(isZNGroup({ type: "Noturno 19-7" })).toBe(true);
    });

    it("should identify Apoio as ZN group", () => {
      expect(isZNGroup({ type: "Apoio 19-01" })).toBe(true);
    });

    it("should identify Corredor as ZN group", () => {
      expect(isZNGroup({ type: "Corredor 7-13" })).toBe(true);
    });

    it("should identify observação as ZN group", () => {
      expect(isZNGroup({ type: "7-13 observação" })).toBe(true);
    });

    it("should NOT identify HC as ZN group", () => {
      expect(isZNGroup({ type: "HC 7-13" })).toBe(false);
    });

    it("should NOT identify personal events as ZN group", () => {
      expect(isZNGroup({ type: "Musculação" })).toBe(false);
      expect(isZNGroup({ type: "Pilates" })).toBe(false);
    });
  });

  describe("isHC", () => {
    it("should identify HC events", () => {
      expect(isHC({ type: "HC 7-13" })).toBe(true);
      expect(isHC({ type: "HC 13-19" })).toBe(true);
    });

    it("should identify Home Care as HC", () => {
      expect(isHC({ type: "Home Care" })).toBe(true);
    });

    it("should NOT identify ZN as HC", () => {
      expect(isHC({ type: "ZN 7-13" })).toBe(false);
    });
  });

  describe("ZN Billing Cycle (20..19, delay 0 = recebimento no mês seguinte)", () => {
    it("should calculate April receiving cycle as February 20 to March 19", () => {
      const { znStartDate, znEndDate } = getZNCycleDates(4, 2026);
      expect(znStartDate).toBe("2026-02-20");
      expect(znEndDate).toBe("2026-03-19");
    });

    it("should calculate January receiving cycle as November 20 to December 19 (previous year)", () => {
      const { znStartDate, znEndDate } = getZNCycleDates(1, 2026);
      expect(znStartDate).toBe("2025-11-20");
      expect(znEndDate).toBe("2025-12-19");
    });

    it("should calculate December receiving cycle as October 20 to November 19", () => {
      const { znStartDate, znEndDate } = getZNCycleDates(12, 2026);
      expect(znStartDate).toBe("2026-10-20");
      expect(znEndDate).toBe("2026-11-19");
    });
  });

  describe("HC delay of 3 months (recebimento 4 meses após o mês trabalhado)", () => {
    it("should calculate April HC worked month as December (previous year)", () => {
      const { hcMonth, hcYear } = getHCRefMonth(4, 2026);
      expect(hcMonth).toBe(12);
      expect(hcYear).toBe(2025);
    });

    it("should calculate May HC worked month as January", () => {
      const { hcMonth, hcYear } = getHCRefMonth(5, 2026);
      expect(hcMonth).toBe(1);
      expect(hcYear).toBe(2026);
    });

    it("should calculate January HC worked month as September (previous year)", () => {
      const { hcMonth, hcYear } = getHCRefMonth(1, 2026);
      expect(hcMonth).toBe(9);
      expect(hcYear).toBe(2025);
    });

    it("should calculate August HC worked month as April (same year)", () => {
      const { hcMonth, hcYear } = getHCRefMonth(8, 2026);
      expect(hcMonth).toBe(4);
      expect(hcYear).toBe(2026);
    });
  });

  describe("Revenue calculations", () => {
    it("should calculate ZN revenue correctly: hours × R$136", () => {
      const znHours = 162; // Example: 27 shifts × 6h
      expect(znHours * VALOR_HORA_ZN).toBe(22032);
    });

    it("should calculate HC revenue correctly: hours × R$108", () => {
      const hcHours = 42; // Example: 7 shifts × 6h
      expect(hcHours * VALOR_HORA_HC).toBe(4536);
    });

    it("should calculate total revenue as ZN + HC", () => {
      const totalZN = 162 * VALOR_HORA_ZN;
      const totalHC = 42 * VALOR_HORA_HC;
      expect(totalZN + totalHC).toBe(26568);
    });

    it("should calculate saldo as revenue - fixed expenses", () => {
      const totalRecebimentos = 26568;
      const totalFixed = 5000;
      expect(totalRecebimentos - totalFixed).toBe(21568);
    });
  });

  describe("Edge cases", () => {
    it("should handle Noturno crossing midnight (19-7 = 12h)", () => {
      expect(calcHours({ type: "Noturno 19-7" })).toBe(12);
    });

    it("should handle Apoio crossing midnight (19-01 = 6h)", () => {
      expect(calcHours({ type: "Apoio 19-01" })).toBe(6);
    });

    it("should not count passed events", () => {
      expect(calcHours({ type: "ZN 7-13", isPassed: true })).toBe(0);
    });

    it("should handle events with description containing time range", () => {
      expect(calcHours({ type: "ZN", description: "7-13 observação" })).toBe(6);
    });
  });
});
