import { describe, expect, it } from "vitest";
import { exportCsvEvents, parseCsvEvents } from "../client/src/lib/csvEvents";

const workplaces = [{ id: 1, name: "Hospital São José" }];

describe("CSV de eventos", () => {
  it("exporta com BOM, separador brasileiro e aspas, e reimporta sem duplicar", () => {
    const events = [{ date: "2026-03-01", type: "Plantão", startTime: "07:00", endTime: "13:00",
      description: 'Linha 1;\n"atenção"', workplaceId: 1, isPassed: true, isCancelled: false }];
    const csv = exportCsvEvents(events, workplaces);
    expect(csv).toMatch(/^\uFEFFData;Tipo;Horario Inicio;Horario Fim;Descricao;Local;Status/);
    const fresh = parseCsvEvents(csv, [], workplaces, true);
    expect(fresh.events).toMatchObject([{ ...events[0], isShift: true }]);
    expect(parseCsvEvents(csv, events, workplaces, true)).toMatchObject({ total: 1, duplicates: 1, events: [], invalid: [] });
  });

  it("interpreta ISO do Plantãozinho, normaliza duplicados internos e informa linhas inválidas", () => {
    const csv = 'start_date,end_date,title,notes\n2026-05-01T07:00:00-03:00,2026-05-01T13:00:00-03:00,Plantão,Olá\n2026-05-01T07:00:00-03:00,, plantao ,\n2026-02-30T25:00:00-03:00,,Outro,';
    const result = parseCsvEvents(csv, [], workplaces, true);
    expect(result).toMatchObject({ total: 3, duplicates: 1, events: [{ date: "2026-05-01", startTime: "07:00", endTime: "13:00", description: "Olá" }], invalid: [{ row: 4, reason: "Data ausente ou inválida." }] });
  });

  it("rejeita locais desconhecidos, horários inválidos e estados restritos", () => {
    const csv = "Data;Tipo;Horario Inicio;Local;Status\n01/05/26;HC;25:00;;Ativo\n02/05/26;HC;07:00;Desconhecido;Ativo\n03/05/26;HC;07:00;;Cancelado";
    const result = parseCsvEvents(csv, [], workplaces, false);
    expect(result.invalid.map(e => e.reason)).toEqual([
      "Horário inválido; use HH:mm.",
      "Local não encontrado ou ambíguo na agenda.",
      "Somente administradores podem importar eventos repassados ou cancelados.",
    ]);
    expect(result.events).toHaveLength(0);
  });

  it("identifica divergência no número de colunas", () => {
    const result = parseCsvEvents("Data;Tipo\n2026-05-01;HC;extra", [], workplaces, true);
    expect(result.invalid[0].reason).toContain("CSV inválido");
    expect(result.events).toHaveLength(0);
  });
});
