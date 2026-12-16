import { Router, type Request } from "express";
import * as db from "../db";
import {
  computeMonthlySummary,
  getQueryEndDate,
  getQueryStartDate,
  normalizeEventDateStr,
  parseHoursFromText,
  parseHoursFromTimes,
} from "../financialEngine";
import { requireExternalApiKey } from "../middleware/externalAuth";

export type ShiftPeriod = "MANHA" | "TARDE" | "NOITE" | "NOTURNO_12H" | "OUTRO";

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function getAuthenticatedUserId(req: Request): number {
  const userId = req.externalUserId;
  if (typeof userId !== "number" || !Number.isSafeInteger(userId) || userId <= 0) {
    throw new Error("externalUserId ausente: requireExternalApiKey não executado");
  }
  return userId;
}

function classifyShiftPeriod(
  startTime: string | null,
  hours: number,
  type: string,
  description: string | null
): ShiftPeriod {
  if (startTime) {
    const startHour = Number.parseInt(startTime.split(":")[0] || "", 10);
    if (!Number.isNaN(startHour)) {
      if (startHour >= 18 || startHour < 5) {
        return hours >= 10 ? "NOTURNO_12H" : "NOITE";
      }
      if (startHour >= 5 && startHour < 12) {
        return hours >= 10 ? "OUTRO" : "MANHA";
      }
      if (startHour >= 12 && startHour < 18) {
        return hours >= 10 ? "OUTRO" : "TARDE";
      }
    }
  }

  const text = `${type} ${description ?? ""}`;
  if (/\b(19-7|19-07|noturno)\b/i.test(text)) return "NOTURNO_12H";
  if (/\b(19-1|19-01)\b/i.test(text)) return "NOITE";
  if (/\b(7-13|07-13)\b/i.test(text)) return "MANHA";
  if (/\b(13-19)\b/i.test(text)) return "TARDE";
  return "OUTRO";
}

export const externalRouter = Router();

externalRouter.use(requireExternalApiKey);

externalRouter.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "meu-organizador",
    timestamp: new Date().toISOString(),
  });
});

externalRouter.get("/shifts", async (req, res) => {
  try {
    const startDate = String(req.query.startDate || "").trim();
    const endDate = String(req.query.endDate || "").trim();
    const includeInactive =
      req.query.includeInactive === "true" || req.query.includeInactive === "1";

    if (!DATE_REGEX.test(startDate) || !DATE_REGEX.test(endDate) || startDate > endDate) {
      res.status(400).json({
        error: "Parâmetros startDate e endDate obrigatórios no formato YYYY-MM-DD.",
      });
      return;
    }

    const userId = getAuthenticatedUserId(req);
    const [events, workplaces] = await Promise.all([
      db.getEventsByDateRange(userId, startDate, endDate),
      db.getWorkplaces(userId),
    ]);

    const workplaceMap = new Map<number, string>(
      workplaces.map((wp) => [wp.id, wp.name])
    );

    const shifts = events
      .filter((event) => includeInactive || (!event.isCancelled && !event.isPassed))
      .map((event) => {
        const date = event.date ? normalizeEventDateStr(event.date) : "";
        const type = event.type ?? "";
        const description = event.description ?? null;
        const startTime = event.startTime ?? null;
        const endTime = event.endTime ?? null;

        let hours = parseHoursFromTimes(startTime, endTime);
        if (hours <= 0) {
          hours = parseHoursFromText(`${type} ${description ?? ""}`);
        }

        const rawValue =
          event.value !== null && event.value !== undefined && String(event.value) !== ""
            ? Number(event.value)
            : null;
        const value = rawValue !== null && Number.isFinite(rawValue) ? rawValue : null;

        const workplaceId = event.workplaceId ?? null;
        const workplaceName =
          workplaceId !== null ? (workplaceMap.get(workplaceId) ?? null) : null;

        return {
          id: event.id,
          date,
          type,
          description,
          startTime,
          endTime,
          hours,
          workplaceId,
          workplaceName,
          isPassed: Boolean(event.isPassed),
          isCancelled: Boolean(event.isCancelled),
          value,
          shiftPeriod: classifyShiftPeriod(startTime, hours, type, description),
        };
      })
      .sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? -1 : 1;
        if (a.startTime !== b.startTime) {
          if (a.startTime === null) return 1;
          if (b.startTime === null) return -1;
          return a.startTime < b.startTime ? -1 : 1;
        }
        return a.id - b.id;
      });

    res.json({
      startDate,
      endDate,
      includeInactive,
      count: shifts.length,
      shifts,
    });
  } catch (err) {
    console.error("[external/shifts] error:", err);
    res.status(500).json({ error: "Erro ao consultar plantões." });
  }
});

externalRouter.get("/financial", async (req, res) => {
  try {
    const year = Number.parseInt(String(req.query.year || ""), 10);
    const month = Number.parseInt(String(req.query.month || ""), 10);

    if (!Number.isFinite(year) || year < 2000 || year > 2100 || !Number.isFinite(month) || month < 1 || month > 12) {
      res.status(400).json({
        error: "Parâmetros year (YYYY) e month (1-12) são obrigatórios.",
      });
      return;
    }

    const userId = getAuthenticatedUserId(req);
    const queryStart = getQueryStartDate(month, year);
    const queryEnd = getQueryEndDate(month, year);

    const [allEvents, userWorkplaces, unlinked, adjustments] = await Promise.all([
      db.getEventsByDateRange(userId, queryStart, queryEnd),
      db.getWorkplaces(userId),
      db.getUnlinkedRates(userId),
      db.getWorkplaceAdjustments(userId, month, year),
    ]);

    const summary = computeMonthlySummary({
      month,
      year,
      events: allEvents,
      workplaces: userWorkplaces,
      unlinkedRates: unlinked,
      adjustments,
    });

    res.json(summary);
  } catch (err) {
    console.error("[external/financial] error:", err);
    res.status(500).json({ error: "Erro ao calcular resumo financeiro." });
  }
});
