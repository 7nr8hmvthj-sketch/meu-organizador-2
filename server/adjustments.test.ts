import { describe, it, expect } from "vitest";
import { applyRhOverride } from "./financialEngine";

describe("Workplace Adjustments Logic (applyRhOverride real)", () => {
  it("override substitui as horas brutas", () => {
    expect(applyRhOverride(100, 5000, 50, 112)).toEqual({ totalHours: 112, totalValue: 5600 });
  });

  it("override menor que o bruto reduz horas e valor", () => {
    expect(applyRhOverride(144, 7200, 50, 132)).toEqual({ totalHours: 132, totalValue: 6600 });
  });

  it("override 0 zera o mês", () => {
    expect(applyRhOverride(100, 5000, 50, 0)).toEqual({ totalHours: 0, totalValue: 0 });
  });

  it("sem override usa o cálculo automático", () => {
    expect(applyRhOverride(100, 5000, 50, null)).toEqual({ totalHours: 100, totalValue: 5000 });
  });

  it("override fracionado é arredondado a 2 casas no valor", () => {
    expect(applyRhOverride(100, 4550, 45.5, 93.5)).toEqual({ totalHours: 93.5, totalValue: 4254.25 });
  });
});

describe("Cycle End Day Detection", () => {
  // Simulate the logic used in CalendarPage for detecting closing days
  const getClosingWorkplaces = (
    dayNumber: number,
    workplaces: Array<{ id: number; name: string; cycleEndDay: number }>
  ) => {
    return workplaces.filter((wp) => wp.cycleEndDay === dayNumber);
  };

  it("should detect workplace closing on matching day", () => {
    const workplaces = [
      { id: 1, name: "ZN", cycleEndDay: 20 },
      { id: 2, name: "HC", cycleEndDay: 25 },
    ];
    const result = getClosingWorkplaces(20, workplaces);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("ZN");
  });

  it("should detect multiple workplaces closing on same day", () => {
    const workplaces = [
      { id: 1, name: "ZN", cycleEndDay: 20 },
      { id: 2, name: "HC", cycleEndDay: 20 },
    ];
    const result = getClosingWorkplaces(20, workplaces);
    expect(result).toHaveLength(2);
  });

  it("should return empty array when no workplace closes on that day", () => {
    const workplaces = [
      { id: 1, name: "ZN", cycleEndDay: 20 },
      { id: 2, name: "HC", cycleEndDay: 25 },
    ];
    const result = getClosingWorkplaces(15, workplaces);
    expect(result).toHaveLength(0);
  });

  it("should handle day 31 (end of month)", () => {
    const workplaces = [
      { id: 1, name: "ZN", cycleEndDay: 31 },
    ];
    const result = getClosingWorkplaces(31, workplaces);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("ZN");
  });

  it("should handle day 1 (start of month)", () => {
    const workplaces = [
      { id: 1, name: "ZN", cycleEndDay: 1 },
    ];
    const result = getClosingWorkplaces(1, workplaces);
    expect(result).toHaveLength(1);
  });
});
