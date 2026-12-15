import { Router, Request, Response, NextFunction } from "express";
import crypto from "crypto";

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
  const tokenEsperado = process.env.MUSE_READ_TOKEN;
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
    const ownerUserId = process.env.MUSE_OWNER_USER_ID;
    if (!ownerUserId) {
      return res.status(500).json({ erro: "Usuário proprietário não configurado." });
    }

    const inicioPadrao = hojeSaoPaulo();
    const fimPadrao = somarDias(inicioPadrao, 14);

    const inicio = typeof req.query.inicio === "string" && req.query.inicio.trim()
      ? req.query.inicio.trim()
      : inicioPadrao;

    const fim = typeof req.query.fim === "string" && req.query.fim.trim()
      ? req.query.fim.trim()
      : fimPadrao;

    if (!validarYMD(inicio) || !validarYMD(fim)) {
      return res.status(400).json({ erro: "Parâmetros 'inicio' e 'fim' devem estar no formato YYYY-MM-DD." });
    }

    if (inicio > fim) {
      return res.status(400).json({ erro: "O parâmetro 'inicio' não pode ser maior que 'fim'." });
    }

    const tipoParam = typeof req.query.tipo === "string" ? req.query.tipo.trim() : "todos";
    if (!["plantao", "evento", "todos"].includes(tipoParam)) {
      return res.status(400).json({ erro: "Parâmetro 'tipo' inválido. Use: plantao, evento ou todos." });
    }

    const incluirCanceladosParam =
      typeof req.query.incluir_cancelados === "string"
        ? req.query.incluir_cancelados.trim().toLowerCase()
        : "false";

    if (!["true", "false"].includes(incluirCanceladosParam)) {
      return res.status(400).json({ erro: "Parâmetro 'incluir_cancelados' deve ser true ou false." });
    }
    const incluirCancelados = incluirCanceladosParam === "true";

    // Intervalo inclusivo no fuso -03:00 para a consulta no banco
    const rangeInicio = new Date(`${inicio}T00:00:00${OFFSET}`);
    const rangeFim = new Date(`${fim}T23:59:59.999${OFFSET}`);

    // =========================================================================
    // PLUGUE AQUI A SUA CONSULTA ATUAL NO SUPABASE/POSTGRES
    // (a mesma lógica que já alimenta o calendário / view do Projeto Residência)
    // =========================================================================
    const registrosBrutos = await buscarEventosExpandidosDoBanco({
      userId: ownerUserId,
      rangeInicio,
      rangeFim,
    });

    const itens: AgendaItemResponse[] = registrosBrutos
      .filter((item) => {
        if (tipoParam !== "todos" && item.tipo !== tipoParam) return false;
        if (!incluirCancelados && item.status === "cancelado") return false;
        return true;
      })
      .map((item) => ({
        id: item.id, // Para recorrentes expandidos, use `${idBase}_${YYYY-MM-DD}` para manter estabilidade
        tipo: item.tipo,
        titulo: item.titulo,
        inicio: formatarIsoSaoPaulo(item.inicio),
        fim: formatarIsoSaoPaulo(item.fim),
        dia_inteiro: Boolean(item.diaInteiro),
        local: item.local ?? null,
        descricao: item.descricao ?? null,
        status: item.status,
        valor: item.valor !== undefined && item.valor !== null ? Number(item.valor) : null,
        moeda: "BRL",
        atualizado_em: formatarIsoSaoPaulo(item.atualizadoEm ?? new Date()),
      }))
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

// Substitua pelo import real do seu service/repositório de eventos e plantões
async function buscarEventosExpandidosDoBanco(_params: {
  userId: string;
  rangeInicio: Date;
  rangeFim: Date;
}): Promise<
  Array<{
    id: string;
    tipo: TipoItem;
    titulo: string;
    inicio: Date | string;
    fim: Date | string;
    diaInteiro?: boolean;
    local?: string | null;
    descricao?: string | null;
    status: StatusItem;
    valor?: number | null;
    atualizadoEm?: Date | string;
  }>
> {
  // TODO: chamar sua função existente que busca eventos/plantões do userId
  // e já expande plantões fixos/recorrentes dentro de [rangeInicio, rangeFim].
  return [];
}

export default router;
