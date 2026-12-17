import { Router, Request, Response, NextFunction } from "express";
import { matchExtraCredential, parseExtraCredentials, safeEqual } from "../middleware/extraCredentials";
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
  passado: boolean;
  motivo_passado: string | null;
  avisos?: string[];
}

const MOTIVO_PASSADO_MAX = 500;

const CAMPOS_PERMITIDOS_ESCRITA = new Set([
  "tipo",
  "titulo",
  "inicio",
  "fim",
  "dia_inteiro",
  "local",
  "descricao",
  "status",
  "valor",
  "passado",
  "motivo_passado",
]);

// Cache em memória para Idempotency-Key (TTL de 24h)
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const idempotencyCache = new Map<string, { payload: AgendaItemResponse; createdAt: number }>();

function limparIdempotencyExpirado() {
  const agora = Date.now();
  for (const [key, entry] of Array.from(idempotencyCache.entries())) {
    if (agora - entry.createdAt > IDEMPOTENCY_TTL_MS) {
      idempotencyCache.delete(key);
    }
  }
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** userId resolved on the server from the authenticated secretario token. */
      secretarioUserId?: number | null;
    }
  }
}

function resolverMainOwnerUserId(): number | null {
  const id = Number(process.env.MUSE_OWNER_USER_ID || "1");
  return Number.isInteger(id) && id > 0 ? id : null;
}

// --- Autenticação Bearer Token (comparação segura contra timing attack) ---
function autenticarSecretario(req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");

  const tokenEsperado = (
    process.env.MUSE_READ_TOKEN || process.env.SECRETARIO_API_TOKEN
  )?.trim();
  const extras = parseExtraCredentials(process.env.MUSE_EXTRA_TOKENS);

  if (!tokenEsperado && extras.length === 0) {
    return res.status(500).json({ erro: "Token de integração não configurado no servidor." });
  }

  const authHeader = req.headers.authorization ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const tokenRecebido = match?.[1]?.trim() ?? "";

  // O token principal tem precedência sobre os extras.
  if (tokenEsperado && safeEqual(tokenEsperado, tokenRecebido)) {
    req.secretarioUserId = resolverMainOwnerUserId();
    return next();
  }

  const extraUserId = matchExtraCredential(extras, tokenRecebido);
  if (extraUserId !== null) {
    req.secretarioUserId = extraUserId;
    return next();
  }

  return res.status(401).json({ erro: "não autorizado" });
}

function getOwnerUserId(req: Request): number | null {
  const id = req.secretarioUserId;
  return typeof id === "number" && Number.isInteger(id) && id > 0 ? id : null;
}

function validarCamposCorpo(body: Record<string, unknown>): string | null {
  for (const key of Object.keys(body)) {
    if (!CAMPOS_PERMITIDOS_ESCRITA.has(key)) {
      return `Campo não permitido no corpo da requisição: '${key}'.`;
    }
  }
  return null;
}

// Valida `passado` (boolean) e `motivo_passado` (string | null, trim + máx. 500 chars; vazio vira null).
function validarCamposPassado(
  body: Record<string, unknown>
): { erro: string } | { passado?: boolean; motivo?: string | null } {
  const resultado: { passado?: boolean; motivo?: string | null } = {};

  if (body.passado !== undefined) {
    if (typeof body.passado !== "boolean") {
      return { erro: "Campo 'passado' deve ser boolean." };
    }
    resultado.passado = body.passado;
  }

  if (body.motivo_passado !== undefined) {
    const motivo = body.motivo_passado;
    if (motivo !== null && typeof motivo !== "string") {
      return { erro: "Campo 'motivo_passado' deve ser string ou null." };
    }
    resultado.motivo =
      motivo === null ? null : motivo.trim().slice(0, MOTIVO_PASSADO_MAX) || null;
  }

  return resultado;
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

// Exige ISO 8601 com offset explícito (ex.: -03:00 ou Z)
function parseIsoDateComOffset(valor: unknown): Date | null {
  if (typeof valor !== "string" || !valor.trim()) return null;
  const trimmed = valor.trim();
  if (!/(Z|[+-]\d{2}:\d{2})$/i.test(trimmed)) return null;
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

function extrairDataHoraSaoPaulo(dt: Date): { ymd: string; hhmm: string } {
  const iso = formatarIsoSaoPaulo(dt); // YYYY-MM-DDTHH:MM:SS-03:00
  return {
    ymd: iso.slice(0, 10),
    hhmm: iso.slice(11, 16),
  };
}

function mapearEventoParaResposta(
  ev: any,
  workplaceMap: Map<number, string>
): AgendaItemResponse {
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
    const dataFimYmd = horaFim < startHHMM ? somarDias(dataYmd, 1) : dataYmd;
    fimIso = `${dataFimYmd}T${horaFim}:00${OFFSET}`;
  }

  const tipo: TipoItem = ev.isShift ? "plantao" : "evento";
  const status: StatusItem = ev.isCancelled || ev.isPassed ? "cancelado" : "confirmado";
  const wpId = ev.workplaceId ?? ev.workplaceid ?? null;
  const local = wpId ? (workplaceMap.get(Number(wpId)) ?? null) : null;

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
    passado: Boolean(ev.isPassed),
    motivo_passado: ev.passedReason ?? null,
  };
}

async function resolverWorkplaceId(
  ownerUserId: number,
  local?: string | null
): Promise<{ workplaceId: number | null; workplaceMap: Map<number, string> }> {
  const workplaces = await db.getWorkplaces(ownerUserId);
  const workplaceMap = new Map<number, string>();
  let matchedId: number | null = null;

  const alvo = typeof local === "string" ? local.trim().toLowerCase() : "";

  for (const w of workplaces) {
    workplaceMap.set(w.id, w.name);
    if (alvo && w.name.trim().toLowerCase() === alvo) {
      matchedId = w.id;
    }
  }

  return { workplaceId: matchedId, workplaceMap };
}

async function detectarSobreposicoes(
  ownerUserId: number,
  workplaceMap: Map<number, string>,
  inicioIso: string,
  fimIso: string,
  ignorarId?: number
): Promise<string[]> {
  const inicioMs = new Date(inicioIso).getTime();
  const fimMs = new Date(fimIso).getTime();
  const dataBase = inicioIso.slice(0, 10);

  const candidatos = await db.getEventsByDateRange(
    ownerUserId,
    somarDias(dataBase, -1),
    somarDias(dataBase, 1)
  );

  const avisos: string[] = [];
  for (const ev of candidatos as any[]) {
    if (ignorarId !== undefined && Number(ev.id) === ignorarId) continue;
    if (ev.isCancelled || ev.isPassed) continue;

    const item = mapearEventoParaResposta(ev, workplaceMap);
    const evInicioMs = new Date(item.inicio).getTime();
    const evFimMs = new Date(item.fim).getTime();

    if (inicioMs < evFimMs && fimMs > evInicioMs) {
      avisos.push(`sobrepoe_item:${item.id}`);
    }
  }
  return avisos;
}

router.use(autenticarSecretario);

// --- 1. GET /api/secretario/ping ---
router.get("/ping", (_req: Request, res: Response) => {
  return res.json({ ok: true });
});

// --- 2. GET /api/secretario/agenda ---
router.get("/agenda", async (req: Request, res: Response) => {
  try {
    const ownerUserId = getOwnerUserId(req);
    if (!ownerUserId) {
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

    const [eventos, workplaces] = await Promise.all([
      db.getEventsByDateRange(ownerUserId, inicio, fim),
      db.getWorkplaces(ownerUserId),
    ]);

    const workplaceMap = new Map<number, string>();
    for (const w of workplaces) {
      workplaceMap.set(w.id, w.name);
    }

    const itens: AgendaItemResponse[] = eventos
      .map((ev: any) => mapearEventoParaResposta(ev, workplaceMap))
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
    console.error("[GET /api/secretario/agenda] erro:", err);
    return res.status(500).json({ erro: "Erro interno ao consultar a agenda." });
  }
});

// --- 3. POST /api/secretario/agenda ---
router.post("/agenda", async (req: Request, res: Response) => {
  try {
    const ownerUserId = getOwnerUserId(req);
    if (!ownerUserId) {
      return res.status(500).json({ erro: "Usuário proprietário não configurado." });
    }

    const idempotencyHeader = req.header("Idempotency-Key")?.trim();
    const idempotencyKey = idempotencyHeader
      ? `${ownerUserId}:${req.method}:${req.baseUrl}${req.path}:${idempotencyHeader}`
      : undefined;
    if (idempotencyKey) {
      limparIdempotencyExpirado();
      const cached = idempotencyCache.get(idempotencyKey);
      if (cached) {
        return res.status(201).json(cached.payload);
      }
    }

    const body = req.body ?? {};
    const erroCampo = validarCamposCorpo(body);
    if (erroCampo) {
      return res.status(400).json({ erro: erroCampo });
    }

    const { tipo, titulo, inicio, fim, dia_inteiro, local, descricao, status, valor } = body;

    if (!["plantao", "evento"].includes(tipo)) {
      return res.status(400).json({ erro: "Campo 'tipo' obrigatório: use 'plantao' ou 'evento'." });
    }
    if (typeof titulo !== "string" || !titulo.trim()) {
      return res.status(400).json({ erro: "Campo 'titulo' é obrigatório." });
    }

    const dtInicio = parseIsoDateComOffset(inicio);
    const dtFim = parseIsoDateComOffset(fim);
    if (!dtInicio || !dtFim) {
      return res
        .status(400)
        .json({ erro: "Campos 'inicio' e 'fim' devem ser datas ISO 8601 válidas com offset (ex.: -03:00)." });
    }
    if (dtFim.getTime() <= dtInicio.getTime()) {
      return res.status(400).json({ erro: "O campo 'fim' deve ser posterior a 'inicio'." });
    }

    const statusFinal: StatusItem = status ?? "confirmado";
    if (!["confirmado", "pendente", "cancelado"].includes(statusFinal)) {
      return res
        .status(400)
        .json({ erro: "Campo 'status' inválido: use 'confirmado', 'pendente' ou 'cancelado'." });
    }

    if (
      valor !== undefined &&
      valor !== null &&
      (typeof valor !== "number" || Number.isNaN(valor) || valor < 0)
    ) {
      return res.status(400).json({ erro: "Campo 'valor' deve ser um número não negativo ou null." });
    }

    const passadoValidado = validarCamposPassado(body);
    if ("erro" in passadoValidado) {
      return res.status(400).json({ erro: passadoValidado.erro });
    }

    const diaInteiro = Boolean(dia_inteiro);
    const inicioSp = extrairDataHoraSaoPaulo(dtInicio);
    const fimSp = extrairDataHoraSaoPaulo(dtFim);

    const { workplaceId, workplaceMap } = await resolverWorkplaceId(ownerUserId, local);

    const eventData: any = {
      userId: ownerUserId,
      date: inicioSp.ymd,
      type: titulo.trim(),
      description: typeof descricao === "string" ? descricao : null,
      startTime: diaInteiro ? null : inicioSp.hhmm,
      endTime: diaInteiro ? null : fimSp.hhmm,
      isShift: tipo === "plantao",
      isCancelled: statusFinal === "cancelado",
      isPassed: passadoValidado.passado ?? false,
      passedReason: passadoValidado.motivo ?? null,
      workplaceId,
      value: valor !== undefined && valor !== null ? String(valor) : null,
      createdBy: "muse",
    };

    const created = await db.createEvent(eventData);
    if (!created) {
      return res.status(500).json({ erro: "Não foi possível criar o item na agenda." });
    }

    const resposta = mapearEventoParaResposta(created, workplaceMap);
    const avisos = await detectarSobreposicoes(
      ownerUserId,
      workplaceMap,
      resposta.inicio,
      resposta.fim,
      Number(created.id)
    );
    if (avisos.length > 0) {
      resposta.avisos = avisos;
    }

    if (idempotencyKey) {
      idempotencyCache.set(idempotencyKey, { payload: resposta, createdAt: Date.now() });
    }

    return res.status(201).json(resposta);
  } catch (err) {
    console.error("[POST /api/secretario/agenda] erro:", err);
    return res.status(500).json({ erro: "Erro interno ao criar item na agenda." });
  }
});

// --- 4. PATCH /api/secretario/agenda/:id ---
router.patch("/agenda/:id", async (req: Request, res: Response) => {
  try {
    const ownerUserId = getOwnerUserId(req);
    if (!ownerUserId) {
      return res.status(500).json({ erro: "Usuário proprietário não configurado." });
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ erro: "ID inválido." });
    }

    const escopo =
      typeof req.query.escopo === "string" ? req.query.escopo.trim().toLowerCase() : "ocorrencia";
    if (!["ocorrencia", "serie"].includes(escopo)) {
      return res.status(400).json({ erro: "Parâmetro 'escopo' deve ser 'ocorrencia' ou 'serie'." });
    }

    const body = req.body ?? {};
    const erroCampo = validarCamposCorpo(body);
    if (erroCampo) {
      return res.status(400).json({ erro: erroCampo });
    }

    const existente: any = await db.getEventById(id);
    if (!existente || Number(existente.userId) !== ownerUserId) {
      return res.status(404).json({ erro: "Item não encontrado." });
    }

    const { tipo, titulo, inicio, fim, dia_inteiro, local, descricao, status, valor } = body;

    if (tipo !== undefined && !["plantao", "evento"].includes(tipo)) {
      return res.status(400).json({ erro: "Campo 'tipo' inválido: use 'plantao' ou 'evento'." });
    }
    if (titulo !== undefined && (typeof titulo !== "string" || !titulo.trim())) {
      return res.status(400).json({ erro: "Campo 'titulo' deve ser uma string não vazia." });
    }
    if (status !== undefined && !["confirmado", "pendente", "cancelado"].includes(status)) {
      return res
        .status(400)
        .json({ erro: "Campo 'status' inválido: use 'confirmado', 'pendente' ou 'cancelado'." });
    }
    if (
      valor !== undefined &&
      valor !== null &&
      (typeof valor !== "number" || Number.isNaN(valor) || valor < 0)
    ) {
      return res.status(400).json({ erro: "Campo 'valor' deve ser um número não negativo ou null." });
    }

    const passadoValidado = validarCamposPassado(body);
    if ("erro" in passadoValidado) {
      return res.status(400).json({ erro: passadoValidado.erro });
    }

    const { workplaceId, workplaceMap } = await resolverWorkplaceId(ownerUserId, local);
    const atualMapeado = mapearEventoParaResposta(existente, workplaceMap);

    const dtInicio =
      inicio !== undefined ? parseIsoDateComOffset(inicio) : new Date(atualMapeado.inicio);
    const dtFim = fim !== undefined ? parseIsoDateComOffset(fim) : new Date(atualMapeado.fim);

    if (!dtInicio || !dtFim) {
      return res
        .status(400)
        .json({ erro: "Campos 'inicio' e 'fim' devem ser datas ISO 8601 válidas com offset (ex.: -03:00)." });
    }
    if (dtFim.getTime() <= dtInicio.getTime()) {
      return res.status(400).json({ erro: "O campo 'fim' deve ser posterior a 'inicio'." });
    }

    const updateData: Record<string, unknown> = {};
    const diaInteiroFinal =
      dia_inteiro !== undefined ? Boolean(dia_inteiro) : atualMapeado.dia_inteiro;

    if (inicio !== undefined || fim !== undefined || dia_inteiro !== undefined) {
      const inicioSp = extrairDataHoraSaoPaulo(dtInicio);
      const fimSp = extrairDataHoraSaoPaulo(dtFim);
      if (inicio !== undefined && escopo === "ocorrencia") {
        updateData.date = inicioSp.ymd;
      }
      updateData.startTime = diaInteiroFinal ? null : inicioSp.hhmm;
      updateData.endTime = diaInteiroFinal ? null : fimSp.hhmm;
    }

    if (tipo !== undefined) updateData.isShift = tipo === "plantao";
    if (titulo !== undefined) updateData.type = titulo.trim();
    if (descricao !== undefined) updateData.description = descricao;
    if (status !== undefined) {
      updateData.isCancelled = status === "cancelado";
      if (status !== "cancelado") updateData.isPassed = false;
    }
    if (local !== undefined) updateData.workplaceId = local ? workplaceId : null;
    if (valor !== undefined) updateData.value = valor !== null ? String(valor) : null;

    // Aplicado após `status` para que um `passado` explícito prevaleça.
    // Mesma regra da interface web (unmarkPassed): passado=false sem motivo explícito limpa passedReason.
    if (passadoValidado.passado !== undefined) {
      updateData.isPassed = passadoValidado.passado;
      if (!passadoValidado.passado && passadoValidado.motivo === undefined) {
        updateData.passedReason = null;
      }
    }
    if (passadoValidado.motivo !== undefined) updateData.passedReason = passadoValidado.motivo;

    if (escopo === "serie") {
      const refYmd = normalizarDataYMD(existente.date);
      const refDow = new Date(`${refYmd}T12:00:00Z`).getUTCDay();
      const todos = await db.getEventsByDateRange(ownerUserId, "2020-01-01", "2035-12-31");

      const daSerie = (todos as any[]).filter((ev) => {
        if (ev.type !== existente.type) return false;
        if ((ev.startTime ?? null) !== (existente.startTime ?? null)) return false;
        const evDow = new Date(`${normalizarDataYMD(ev.date)}T12:00:00Z`).getUTCDay();
        return evDow === refDow;
      });

      let atualizadoAlvo: any = null;
      for (const ev of daSerie) {
        const resUp = await db.updateEvent(Number(ev.id), ownerUserId, updateData);
        if (Number(ev.id) === id) atualizadoAlvo = resUp;
      }

      if (!atualizadoAlvo) {
        return res.status(404).json({ erro: "Item não encontrado." });
      }
      const resposta = mapearEventoParaResposta(atualizadoAlvo, workplaceMap);
      return res.json(resposta);
    }

    const updated = await db.updateEvent(id, ownerUserId, updateData);
    if (!updated) {
      return res.status(404).json({ erro: "Item não encontrado." });
    }

    const resposta = mapearEventoParaResposta(updated, workplaceMap);
    const avisos = await detectarSobreposicoes(
      ownerUserId,
      workplaceMap,
      resposta.inicio,
      resposta.fim,
      id
    );
    if (avisos.length > 0) {
      resposta.avisos = avisos;
    }

    return res.json(resposta);
  } catch (err) {
    console.error("[PATCH /api/secretario/agenda/:id] erro:", err);
    return res.status(500).json({ erro: "Erro interno ao atualizar item na agenda." });
  }
});

// --- 5. DELETE /api/secretario/agenda/:id ---
router.delete("/agenda/:id", async (req: Request, res: Response) => {
  try {
    const ownerUserId = getOwnerUserId(req);
    if (!ownerUserId) {
      return res.status(500).json({ erro: "Usuário proprietário não configurado." });
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ erro: "ID inválido." });
    }

    const escopo =
      typeof req.query.escopo === "string" ? req.query.escopo.trim().toLowerCase() : "ocorrencia";
    if (!["ocorrencia", "serie"].includes(escopo)) {
      return res.status(400).json({ erro: "Parâmetro 'escopo' deve ser 'ocorrencia' ou 'serie'." });
    }

    const existente: any = await db.getEventById(id);
    if (!existente || Number(existente.userId) !== ownerUserId) {
      return res.status(404).json({ erro: "Item não encontrado." });
    }

    let deletados: any[] = [];
    if (escopo === "serie") {
      deletados = await db.deleteEventSeries(
        ownerUserId,
        existente.type,
        existente.startTime ?? null,
        "all",
        normalizarDataYMD(existente.date)
      );
    } else {
      deletados = await db.deleteEvent(id, ownerUserId);
    }

    if (!Array.isArray(deletados) || deletados.length === 0) {
      return res.status(500).json({ erro: "Falha ao efetivar a exclusão no banco de dados." });
    }

    return res.json({ ok: true, id: String(id) });
  } catch (err) {
    console.error("[DELETE /api/secretario/agenda/:id] erro:", err);
    return res.status(500).json({ erro: "Erro interno ao apagar item na agenda." });
  }
});

export default router;
