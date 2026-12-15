import { Router, Request, Response, NextFunction } from "express";
import crypto from "crypto";
import * as db from "../db";

const router = Router();
const TIMEZONE = "America/Sao_Paulo";
const OFFSET = "-03:00";

type TipoItem = "plantao" | "evento";
type StatusItem = "confirmado" | "pendente" | "cancelado";

interface AgendaItemResponse {
  id: string;
  tipo: TipoItem;
  titulo: string;
  inicio: string;
  fim: string;
  dia_inteiro: boolean;
  local: string | null;
  descricao: string | null;
  status: StatusItem;
  valor: number | null;
  moeda: "BRL";
  atualizado_em: string;
}

// --- Autenticação Bearer Token (comparação segura contra timing attack) ---
function autenticarSecretario(req: Request, res: Response, next: NextFunction) {
  const tokenEsperado = process.env.MUSE_READ_TOKEN?.trim();
  if (!tokenEsperado) {
    return res.status(500).json({ erro: "Token de integração não configurado no servidor." });
  }

  const authHeader = req.headers.authorization ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const tokenRecebido = match?.[1]?.trim() ?? "";

  const bufEsperado = Buffer.from(tokenEsperado, "utf8");
  const bufRecebido = Buffer.from(tokenRecebido, "utf8");

  const valido =
    bufEsperado.length === bufRecebido.length &&
    crypto.timingSafeEqual(bufEsperado, bufRecebido);

  if (!valido) {
    return res.status(401).json({ erro: "Token inválido ou ausente." });
  }

  return next();
}

// --- Helpers de Data/Fuso (America/Sao_Paulo -> -03:00) ---
function hojeSaoPaulo(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function somarDias(ymd: string, dias: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + dias));
  return dt.toISOString().slice(0, 10);
}

function validarYMD(valor: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const [y, m, d] = valor.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function normalizarDataYMD(dateValue: Date | string): string {
  if (typeof dateValue === "string") return dateValue.slice(0, 10);
  return dateValue.toISOString().slice(0, 10);
}

function normalizarHoraHHMM(hora?: string | null): string | null {
  if (!hora) return null;
  const match = hora.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hh = match[1].padStart(2, "0");
  const mm = match[2];
  return `${hh}:${mm}`;
}

function formatarIsoSaoPaulo(date: Date | string): string {
  const dt = date instanceof Date ? date : new Date(date);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(dt);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const hora = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hora}:${get("minute")}:${get("second")}${OFFSET}`;
}

router.use(autenticarSecretario);

// --- 1. GET /api/secretario/ping ---
router.get("/ping", (_req: Request, res: Response) => {
  return res.json({ ok: true });
});

// --- 2. GET /api/secretario/agenda ---
router.get("/agenda", async (req: Request, res: Response) => {
  try {
    const ownerUserId = Number(process.env.MUSE_OWNER_USER_ID || "1");
    if (!Number.isInteger(ownerUserId) || ownerUserId <= 0) {
      return res.status(500).json({ erro: "Usuário proprietário não configurado." });
    }

    const inicioPadrao = hojeSaoPaulo();
    const fimPadrao = somarDias(inicioPadrao, 14);

    const inicio =
      typeof req.query.inicio === "string" && req.query.inicio.trim()
        ? req.query.inicio.trim()
        : inicioPadrao;

    const fim =
      typeof req.query.fim === "string" && req.query.fim.trim()
        ? req.query.fim.trim()
        : fimPadrao;

    if (!validarYMD(inicio) || !validarYMD(fim)) {
      return res
        .status(400)
        .json({ erro: "Parâmetros 'inicio' e 'fim' devem estar no formato YYYY-MM-DD." });
    }

    if (inicio > fim) {
      return res.status(400).json({ erro: "O parâmetro 'inicio' não pode ser maior que 'fim'." });
    }

    const tipoParam = typeof req.query.tipo === "string" ? req.query.tipo.trim() : "todos";
    if (!["plantao", "evento", "todos"].includes(tipoParam)) {
      return res
        .status(400)
        .json({ erro: "Parâmetro 'tipo' inválido. Use: plantao, evento ou todos." });
    }

    const incluirCanceladosParam =
      typeof req.query.incluir_cancelados === "string"
        ? req.query.incluir_cancelados.trim().toLowerCase()
        : "false";

    if (!["true", "false"].includes(incluirCanceladosParam)) {
      return res
        .status(400)
        .json({ erro: "Parâmetro 'incluir_cancelados' deve ser true ou false." });
    }
    const incluirCancelados = incluirCanceladosParam === "true";

    // Busca real no Supabase via server/db.ts
    const [eventos, workplaces] = await Promise.all([
      db.getEventsByDateRange(ownerUserId, inicio, fim),
      db.getWorkplaces(ownerUserId),
    ]);

    const workplaceMap = new Map<number, string>();
    for (const w of workplaces) {
      workplaceMap.set(w.id, w.name);
    }

    const itens: AgendaItemResponse[] = eventos
      .map((ev: any): AgendaItemResponse => {
        const dataYmd = normalizarDataYMD(ev.date);
        const startHHMM = normalizarHoraHHMM(ev.startTime);
        const endHHMM = normalizarHoraHHMM(ev.endTime);

        const diaInteiro = !startHHMM;
        let inicioIso: string;
        let fimIso: string;

        if (diaInteiro) {
          inicioIso = `${dataYmd}T00:00:00${OFFSET}`;
          fimIso = `${dataYmd}T23:59:59${OFFSET}`;
        } else {
          inicioIso = `${dataYmd}T${startHHMM}:00${OFFSET}`;
          const horaFim = endHHMM ?? startHHMM;
          // Se o plantão vira a meia-noite (ex: 19:00 -> 07:00), o fim é no dia seguinte
          const dataFimYmd = horaFim < startHHMM ? somarDias(dataYmd, 1) : dataYmd;
          fimIso = `${dataFimYmd}T${horaFim}:00${OFFSET}`;
        }

        const tipo: TipoItem = ev.isShift ? "plantao" : "evento";
        const status: StatusItem = ev.isCancelled || ev.isPassed ? "cancelado" : "confirmado";
        const local = ev.workplaceId ? (workplaceMap.get(ev.workplaceId) ?? null) : null;

        return {
          id: String(ev.id),
          tipo,
          titulo: ev.type || "Evento",
          inicio: inicioIso,
          fim: fimIso,
          dia_inteiro: diaInteiro,
          local,
          descricao: ev.description ?? null,
          status,
          valor: ev.value !== undefined && ev.value !== null ? Number(ev.value) : null,
          moeda: "BRL",
          atualizado_em: formatarIsoSaoPaulo(ev.updatedAt ?? ev.createdAt ?? new Date()),
        };
      })
      .filter((item) => {
        if (tipoParam !== "todos" && item.tipo !== tipoParam) return false;
        if (!incluirCancelados && item.status === "cancelado") return false;
        return true;
      })
      .sort((a, b) => a.inicio.localeCompare(b.inicio));

    return res.json({
      periodo: { inicio, fim },
      timezone: TIMEZONE,
      itens,
    });
  } catch (err) {
    console.error("[/api/secretario/agenda] erro:", err);
    return res.status(500).json({ erro: "Erro interno ao consultar a agenda." });
  }
});

export default router;
