import { COOKIE_NAME } from "@shared/const";
import { csvEventKey } from "@shared/csvEventKey";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import * as db from "./db";
import { computeMonthlySummary, getQueryEndDate, getQueryStartDate } from "./financialEngine";
import type { Category } from "../drizzle/schema";

import bcrypt from "bcryptjs";
import crypto from "crypto";

import { ENV } from "./_core/env";

// --- MOTOR DE SEGURANÇA (HMAC) ---
const TEST_SECRET = "test-only-hmac-secret-do-not-use-in-production";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function getSecret(): string {
  const secret = ENV.cookieSecret || process.env.JWT_SECRET || "";
  if (secret) return secret;
  if (process.env.NODE_ENV === "test") return TEST_SECRET;
  throw new Error("[Security] JWT_SECRET não configurado");
}

export function signCookie(data: any) {
  const payload = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + SESSION_TTL_MS })).toString('base64');
  const signature = crypto.createHmac('sha256', getSecret()).update(payload).digest('hex');
  return `${payload}.${signature}`; 
}

// --- RATE LIMIT EM MEMÓRIA (rotas de autenticação) ---
const AUTH_RATE_LIMIT_MAX = 10;
const AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const authAttempts = new Map<string, { count: number; resetAt: number }>();

function checkAuthRateLimit(ip: string | undefined, username: string) {
  const now = Date.now();
  authAttempts.forEach((value, key) => {
    if (value.resetAt <= now) authAttempts.delete(key);
  });
  const key = `${ip ?? "unknown"}:${username.toLowerCase()}`;
  const entry = authAttempts.get(key);
  if (!entry) {
    authAttempts.set(key, { count: 1, resetAt: now + AUTH_RATE_LIMIT_WINDOW_MS });
    return;
  }
  entry.count++;
  if (entry.count > AUTH_RATE_LIMIT_MAX) {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Muitas tentativas. Tente novamente mais tarde." });
  }
}

export function verifyCookie(cookieValue: string) {
  try {
    const decoded = decodeURIComponent(cookieValue);
    const [payload, signature] = decoded.split('.');
    if (!payload || !signature) return null;
    
    const expectedSignature = crypto.createHmac('sha256', getSecret()).update(payload).digest('hex');
    
    // Guard clause: buffers devem ter o mesmo length para timingSafeEqual não lançar erro
    const sigBuffer = Buffer.from(signature, 'hex');
    const expectedBuffer = Buffer.from(expectedSignature, 'hex');
    if (sigBuffer.length !== expectedBuffer.length) return null;
    
    if (!crypto.timingSafeEqual(sigBuffer, expectedBuffer)) return null;
    
    const parsed = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'));
    if (typeof parsed.exp !== "number" || Date.now() >= parsed.exp) return null;
    return parsed;
  } catch {
    return null; 
  }
}

// --- MIDDLEWARES ---

const SIMPLE_AUTH_COOKIE_NAME = "simple_auth";

function getCookieValue(cookieHeader: string, name: string) {
  const prefix = `${name}=`;
  const cookie = cookieHeader
    .split(';')
    .map(part => part.trim())
    .find(part => part.startsWith(prefix));

  return cookie ? cookie.slice(prefix.length) : null;
}

function getBearerToken(authorizationHeader: string | string[] | undefined) {
  const header = Array.isArray(authorizationHeader)
    ? authorizationHeader[0]
    : authorizationHeader;

  if (!header) return null;

  const [scheme, token] = header.split(/\s+/, 2);
  if (scheme?.toLowerCase() !== "bearer" || !token) return null;

  return token;
}

function getSimpleAuthToken(req: { headers: { cookie?: string; authorization?: string | string[] } }) {
  const cookieToken = getCookieValue(req.headers.cookie || "", SIMPLE_AUTH_COOKIE_NAME);
  if (cookieToken) return cookieToken;

  return getBearerToken(req.headers.authorization);
}

function getVerifiedSimpleUser(req: { headers: { cookie?: string; authorization?: string | string[] } }) {
  // Bypass exclusivo para ambiente de desenvolvimento local (sandbox)
  // Em produção (NODE_ENV !== 'development') este bloco é completamente ignorado
  if (process.env.NODE_ENV === 'development') {
    const token = getSimpleAuthToken(req);
    if (!token) {
      // Nenhum cookie presente: injetar usuário de testes para permitir renderização local
      return { username: 'USER', role: 'admin', userId: 1 };
    }
    return verifyCookie(token);
  }

  const token = getSimpleAuthToken(req);
  return token ? verifyCookie(token) : null;
}

const protectedProcedure = publicProcedure.use(async ({ ctx, next }) => {
  const user = getVerifiedSimpleUser(ctx.req);

  if (!user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Login necess\u00e1rio." });
  }

  // Role vem do banco (app_users.role) via cookie assinado — sem overrides hardcoded
  return next({ ctx: { ...ctx, user: user as { username: string; role: string; userId: number } } });
});

const nonTrainerProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  if (ctx.user.role === "trainer") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Acesso não permitido para este perfil." });
  }
  return next();
});

const adminProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  if (ctx.user.role !== "admin") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Apenas administradores." });
  }
  return next();
});

// Auth is now fully handled via database (app_users table with bcrypt hashes)
// VALID_CREDENTIALS removed - all auth goes through DB

// Delegação de acesso baseada exclusivamente em relações do banco (agenda_managers)
// Trainers e managers acessam a agenda do owner; demais acessam a própria
let _managedUserIds: Map<number, number[]> = new Map();
let _managedCacheAt = 0;
// TTL curto: não há rota de delegação no app (agenda_managers é gerida direto no banco)
const MANAGED_CACHE_TTL_MS = 30 * 1000;

const getEffectiveUserId = async (user: { role: string; userId: number }): Promise<number> => {
  // Invalidar cache a cada 30 segundos
  const now = Date.now();
  if (now - _managedCacheAt > MANAGED_CACHE_TTL_MS) {
    _managedUserIds.clear();
    _managedCacheAt = now;
  }

  // Consultar agenda_managers: se este usuário gerencia a agenda de outro, retorna o ownerId
  if (!_managedUserIds.has(user.userId)) {
    const managed = await db.getManagedUserIds(user.userId);
    _managedUserIds.set(user.userId, managed);
  }

  const managed = _managedUserIds.get(user.userId) || [];
  if (managed.length > 0) {
    return managed[0]; // Retorna o primeiro owner gerenciado
  }

  // Sem delegação: usuário acessa sua própria agenda
  return user.userId;
};

// Normaliza eventos do PostgreSQL garantindo o workplaceId explícito
const normalizeEvent = (event: any) => ({
  ...event,
  userId: event.userId,
  workplaceId: event.workplaceId ?? null,
  value: event.value ?? null,
  isShift: event.isShift,
  isPassed: event.isPassed,
  passedReason: event.passedReason,
  isCancelled: event.isCancelled,
  createdBy: event.createdBy,
  createdAt: event.createdAt,
  updatedAt: event.updatedAt,
});

const normalizeEvents = (events: any[]) => {
  // Deduplicar por id para evitar erros de key duplicada no React
  const seen = new Set<number>();
  return events
    .filter(e => { if (seen.has(e.id)) return false; seen.add(e.id); return true; })
    .map(normalizeEvent);
};

// Lembretes são privados: trainers nunca recebem eventos do tipo "Lembrete" da agenda delegada
const hideRemindersForTrainer = (events: any[], role: string) =>
  role === "trainer"
    ? events.filter(e => !(e.type || "").toLowerCase().includes("lembrete"))
    : events;

// Normaliza categorias do PostgreSQL (lowercase) para camelCase
const normalizeCategory = (cat: Category): Category => ({
  ...cat,
  isDefault: (cat as any).isdefault ?? cat.isDefault,
  sortOrder: (cat as any).sortorder ?? cat.sortOrder,
  userId: (cat as any).userid ?? cat.userId ?? null,
  createdAt: (cat as any).createdat ?? cat.createdAt,
});

const normalizeCategories = (cats: Category[]) => cats.map(normalizeCategory);
const categoryNameSchema = z.string().trim().min(1, "Nome obrigatório.").max(100, "Nome deve ter no máximo 100 caracteres.");
const categoryColorSchema = z.string().min(1).max(255);

// Divide a coluna de tags (CSV) em tags normalizadas (trim + lowercase), sem vazias
const parseDiaryTags = (tags: string | null | undefined): string[] =>
  (tags ?? "").split(",").map(t => t.trim().toLowerCase()).filter(Boolean);

// Data estrita YYYY-MM-DD
const dateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data deve estar no formato YYYY-MM-DD");

export const appRouter = router({
  system: systemRouter,

  auth: router({
    me: publicProcedure.query(({ ctx }) => {
      return getVerifiedSimpleUser(ctx.req);
    }),
    
    simpleLogin: publicProcedure
      .input(z.object({ username: z.string(), password: z.string() }))
      .mutation(async ({ input, ctx }) => {
        const upperUsername = input.username.toUpperCase();
        checkAuthRateLimit(ctx.req.ip, input.username);
        try {
          const dbUser = await db.getAppUserByUsername(upperUsername);
          if (dbUser) {
            const isValid = await bcrypt.compare(input.password, dbUser.password_hash);
            if (isValid) {
              const cookieOptions = getSessionCookieOptions(ctx.req);
              
              const userInfoSigned = signCookie({ username: dbUser.username, role: dbUser.role, userId: dbUser.user_id });
              
              ctx.res.cookie("simple_auth", userInfoSigned, { ...cookieOptions, maxAge: 30 * 24 * 60 * 60 * 1000 });
              return { success: true, role: dbUser.role, username: dbUser.username, userId: dbUser.user_id, token: userInfoSigned };
            }
            return { success: false, error: "Credenciais inválidas" };
          }
        } catch (error) {
          console.error("[Auth] DB auth error:", error);
        }
        return { success: false, error: "Credenciais inválidas" };
      }),
    
    // Criar novo usuário (apenas admin)
    createUser: adminProcedure
      .input(z.object({
        username: z.string().min(2).max(64),
        password: z.string().min(8).max(128),
        role: z.enum(["admin", "trainer", "user"]),
      }))
      .mutation(async ({ input }) => {
        const upperUsername = input.username.toUpperCase();
        
        // Verificar se já existe
        const existing = await db.getAppUserByUsername(upperUsername);
        if (existing) {
          throw new TRPCError({ code: "CONFLICT", message: "Usuário já existe" });
        }
        
        // Hash da senha
        const passwordHash = await bcrypt.hash(input.password, 10);
        
        const { userId: newUserId } = await db.createRegisteredUser({
          username: upperUsername,
          passwordHash,
          role: input.role,
          openId: `${upperUsername.toLowerCase()}-local`,
          name: upperUsername,
          email: `${upperUsername.toLowerCase()}@local.com`,
          loginMethod: 'local',
        });
        
        return { success: true, username: upperUsername, userId: newUserId, role: input.role };
      }),
    
    // Auto-registro com código de convite (público)
    registerWithCode: publicProcedure
      .input(z.object({
        username: z.string().min(2).max(64),
        password: z.string().min(8).max(128),
        inviteCode: z.string().min(1),
      }))
      .mutation(async ({ input, ctx }) => {
        checkAuthRateLimit(ctx.req.ip, input.username);
        // Códigos de convite lidos exclusivamente de variáveis de ambiente
        const VALID_INVITE_CODES: Record<string, string> = {};
        const adminCode = process.env.ADMIN_INVITE_CODE?.trim();
        const trainerCode = process.env.TRAINER_INVITE_CODE?.trim();
        if (adminCode) VALID_INVITE_CODES[adminCode.toUpperCase()] = "admin";
        if (trainerCode) VALID_INVITE_CODES[trainerCode.toUpperCase()] = "trainer";
        
        const codeUpper = input.inviteCode.toUpperCase();
        const assignedRole = Object.prototype.hasOwnProperty.call(VALID_INVITE_CODES, codeUpper)
          ? VALID_INVITE_CODES[codeUpper]
          : undefined;
        if (!assignedRole) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Código de convite inválido" });
        }
        
        const upperUsername = input.username.toUpperCase();
        
        // Verificar se já existe
        const existing = await db.getAppUserByUsername(upperUsername);
        if (existing) {
          throw new TRPCError({ code: "CONFLICT", message: "Usuário já existe" });
        }
        
        // Hash da senha
        const passwordHash = await bcrypt.hash(input.password, 10);
        
        const { userId: newUserId } = await db.createRegisteredUser({
          username: upperUsername,
          passwordHash,
          role: assignedRole,
          openId: `${upperUsername.toLowerCase()}-local`,
          name: upperUsername,
          email: `${upperUsername.toLowerCase()}@local.com`,
          loginMethod: 'local',
        });
        
        // Auto-login após registro
        const cookieOptions = getSessionCookieOptions(ctx.req);
        const userInfoSigned = signCookie({ username: upperUsername, role: assignedRole, userId: newUserId });
        ctx.res.cookie("simple_auth", userInfoSigned, { ...cookieOptions, maxAge: 30 * 24 * 60 * 60 * 1000 });
        
        return { success: true, username: upperUsername, userId: newUserId, role: assignedRole, token: userInfoSigned };
      }),
    
    checkSimpleAuth: publicProcedure.query(({ ctx }) => {
      const user = getVerifiedSimpleUser(ctx.req);
      if (user) {
        // Role vem do banco (app_users.role) via cookie assinado — sem overrides hardcoded
        return { isAuthenticated: true, user };
      }
      return { isAuthenticated: false, user: null };
    }),
    
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      ctx.res.clearCookie("simple_auth", { ...cookieOptions, maxAge: -1 });
      return { success: true };
    }),
  }),

  // Events/Shifts router
  events: router({
    // Cada usuário vê seus eventos; trainers vêem agenda do admin (userId 1)
    list: protectedProcedure.query(async ({ ctx }) => {
      const effectiveUserId = await getEffectiveUserId(ctx.user);
      const currentYear = new Date().getFullYear();
      // Amplia a busca: carrega do ano anterior até 2 anos no futuro
      const events = await db.getEventsByDateRange(effectiveUserId, `${currentYear - 1}-01-01`, `${currentYear + 2}-12-31`);
      return normalizeEvents(hideRemindersForTrainer(events, ctx.user.role));
    }),
    
    listByDateRange: protectedProcedure
      .input(z.object({ startDate: z.string(), endDate: z.string() }))
      .query(async ({ input, ctx }) => {
        const effectiveUserId = await getEffectiveUserId(ctx.user);
        const events = await db.getEventsByDateRange(effectiveUserId, input.startDate, input.endDate);
        return normalizeEvents(hideRemindersForTrainer(events, ctx.user.role));
      }),

    importCsv: nonTrainerProcedure
      .input(z.array(z.object({
        date: dateStringSchema,
        type: z.string().trim().min(1).max(100),
        description: z.string().optional(),
        startTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
        endTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
        workplaceId: z.number().int().positive().optional(),
        isShift: z.boolean(),
        isPassed: z.boolean(),
        isCancelled: z.boolean(),
      })).min(1))
      .mutation(async ({ input, ctx }) => {
        if (ctx.user.role !== "admin" && input.some(e => e.isPassed || e.isCancelled)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Somente administradores podem importar eventos repassados ou cancelados." });
        }
        const userId = await getEffectiveUserId(ctx.user);
        const workplaces = await db.getWorkplaces(ctx.user.userId);
        if (input.some(e => e.workplaceId && !workplaces.some(w => w.id === e.workplaceId))) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Local de trabalho inválido." });
        }
        const dates = input.map(e => e.date).sort();
        const existing = await db.getEventsByDateRange(userId, dates[0], dates[dates.length - 1]);
        const keys = new Set(existing.map(csvEventKey));
        const newEvents = input.filter(e => {
          const key = csvEventKey(e);
          if (keys.has(key)) return false;
          keys.add(key);
          return true;
        });
        const created = await db.createManyEvents(newEvents.map(e => ({
          ...e, userId, createdBy: ctx.user.username,
        })));
        if (created.length !== newEvents.length) {
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível salvar todos os eventos." });
        }
        return { imported: created.length, duplicates: input.length - created.length };
      }),
    
    // ATUALIZADO: Aceita workplaceId
    create: protectedProcedure
      .input(z.object({ date: dateStringSchema, type: z.string(), description: z.string().optional(), startTime: z.string().optional(), endTime: z.string().optional(), color: z.string().optional(), isShift: z.boolean().default(true), workplaceId: z.number().nullable().optional(), value: z.number().nullable().optional() }))
      .mutation(async ({ input, ctx }) => {
        const effectiveUserId = await getEffectiveUserId(ctx.user);
        const eventData: any = {
          userId: effectiveUserId,
          date: input.date.substring(0, 10),
          type: input.type,
          description: input.description || null,
          startTime: input.startTime || null,
          endTime: input.endTime || null,
          color: input.color || null,
          isShift: input.isShift,
          createdBy: ctx.user.username,
        };
        if (input.workplaceId !== undefined) {
           eventData.workplaceId = input.workplaceId;
        }
        if (input.value !== undefined) {
           eventData.value = input.value !== null ? String(input.value) : null;
        }

        const event = await db.createEvent(eventData);
        return event ? normalizeEvent(event) : null;
      }),
    
    // ATUALIZADO: Aceita workplaceId no Lote
    createMany: protectedProcedure
      .input(z.array(z.object({ 
        date: dateStringSchema, 
        type: z.string(), 
        description: z.string().optional(), 
        startTime: z.string().optional(),
        endTime: z.string().optional(),
        color: z.string().optional(),
        isShift: z.boolean().default(true),
        workplaceId: z.number().nullable().optional(),
        value: z.number().nullable().optional()
      })))
      .mutation(async ({ input, ctx }) => {
        const effectiveUserId = await getEffectiveUserId(ctx.user);
        const eventsToCreate = input.map(ev => {
          const e: any = {
            userId: effectiveUserId,
            date: ev.date.substring(0, 10),
            type: ev.type,
            description: ev.description || null,
            startTime: ev.startTime || null,
            endTime: ev.endTime || null,
            color: ev.color || null,
            isShift: ev.isShift,
            createdBy: ctx.user.username,
          };
          if (ev.workplaceId !== undefined) e.workplaceId = ev.workplaceId;
          e.value = ev.value !== undefined && ev.value !== null ? String(ev.value) : null;
          return e;
        });
        const results = await db.createManyEvents(eventsToCreate);
        return results.map(normalizeEvent);
      }),
    
    // ATUALIZADO: Aceita workplaceId e IMPEDE manipulação indevida de isPassed
    update: protectedProcedure
      .input(z.object({ 
        id: z.number(), 
        date: dateStringSchema.optional(), 
        type: z.string().optional(), 
        description: z.string().optional(), 
        startTime: z.string().optional(), 
        endTime: z.string().optional(), 
        color: z.string().optional(), 
        isPassed: z.boolean().optional(), 
        passedReason: z.string().max(500, "Justificativa muito longa").optional(), 
        workplaceId: z.number().nullable().optional(),
        value: z.number().nullable().optional()
      }))
      .mutation(async ({ input, ctx }) => {
        // Verifica se o usuário pode editar (admin ou criador do evento)
        const event = await db.getEventById(input.id);
        if (!event) throw new TRPCError({ code: "NOT_FOUND", message: "Evento não encontrado." });
        
        // Bloqueio de Privacidade: Apenas admin pode alterar isPassed na rota update padrão
        if (input.isPassed !== undefined && ctx.user.role !== "admin") {
          throw new TRPCError({ code: "FORBIDDEN", message: "Apenas administradores podem auditar ou passar eventos." });
        }

        // Treinadoras só podem editar eventos que elas criaram (Musculação/Pilates)
        if (ctx.user.role === "trainer") {
          if (event.createdBy !== ctx.user.username) {
            throw new TRPCError({ code: "FORBIDDEN", message: "Você só pode editar treinos que você criou." });
          }
        }
        
        const { id, ...data } = input;
        const updateData: Record<string, unknown> = {};
        if (data.date) updateData.date = data.date.substring(0, 10);
        if (data.type) updateData.type = data.type;
        if (data.description !== undefined) updateData.description = data.description;
        if (data.startTime !== undefined) updateData.startTime = data.startTime || null;
        if (data.endTime !== undefined) updateData.endTime = data.endTime || null;
        if (data.color !== undefined) updateData.color = data.color || null;
        if (data.isPassed !== undefined) updateData.isPassed = data.isPassed;
        if (data.passedReason !== undefined) updateData.passedReason = data.passedReason;
        if (data.workplaceId !== undefined) updateData.workplaceId = data.workplaceId;
        if (data.value !== undefined) updateData.value = data.value !== null ? String(data.value) : null;
        
        const effectiveUserId = await getEffectiveUserId(ctx.user);
        return await db.updateEvent(id, effectiveUserId, updateData);
      }),
    
    // Assegurado que seja adminProcedure e imposto max chars
    passShift: adminProcedure
      .input(z.object({ id: z.number(), reason: z.string().max(500, "Justificativa muito longa") }))
      .mutation(async ({ input, ctx }) => {
        const effectiveUserId = await getEffectiveUserId(ctx.user);
        const event = await db.updateEvent(input.id, effectiveUserId, { isPassed: true, passedReason: input.reason });
        return event ? normalizeEvent(event) : null;
      }),
    
    undoPass: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input, ctx }) => {
        const effectiveUserId = await getEffectiveUserId(ctx.user);
        const event = await db.updateEvent(input.id, effectiveUserId, { isPassed: false, passedReason: null });
        return event ? normalizeEvent(event) : null;
      }),
    
    // Apenas Admins podem cancelar eventos globalmente
    cancel: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input, ctx }) => {
        const effectiveUserId = await getEffectiveUserId(ctx.user);
        const event = await db.updateEvent(input.id, effectiveUserId, { isCancelled: true });
        return event ? normalizeEvent(event) : null;
      }),
    
    undoCancel: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input, ctx }) => {
        const effectiveUserId = await getEffectiveUserId(ctx.user);
        const event = await db.updateEvent(input.id, effectiveUserId, { isCancelled: false });
        return event ? normalizeEvent(event) : null;
      }),
    
    delete: protectedProcedure
      .input(z.object({ 
        id: z.number(), 
        mode: z.enum(['single', 'future', 'all']).default('single') 
      }))
      .mutation(async ({ input, ctx }) => {
        const event = await db.getEventById(input.id);
        if (!event) throw new TRPCError({ code: "NOT_FOUND", message: "Evento não encontrado." });
        
        const effectiveUserId = await getEffectiveUserId(ctx.user);

        if (event.userId !== effectiveUserId) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Sem permissão para deletar este evento." });
        }

        if (ctx.user.role === "trainer" && event.createdBy !== ctx.user.username) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Você só pode excluir treinos que você criou." });
        }
        
        let deletedEvents = [];
        if (input.mode === 'single') {
          deletedEvents = await db.deleteEvent(input.id, effectiveUserId);
        } else {
          deletedEvents = await db.deleteEventSeries(
            effectiveUserId,
            event.type,
            event.startTime,
            input.mode,
            event.date as unknown as string,
            ctx.user.role === "trainer" ? ctx.user.username : undefined
          );
        }

        return deletedEvents.map(normalizeEvent);
      }),

  }),
  // Expenses router - Admin only
  expenses: router({
    list: adminProcedure.query(async ({ ctx }) => await db.getExpensesByUserId(ctx.user.userId)),
    
    create: adminProcedure
      .input(z.object({ name: z.string(), amount: z.string(), dueDay: z.number(), category: z.enum(["fixed", "variable"]) }))
      .mutation(async ({ input, ctx }) => await db.createExpense({ userId: ctx.user.userId, name: input.name, amount: input.amount, dueDay: input.dueDay, category: input.category })),
    
    update: adminProcedure
      .input(z.object({ id: z.number(), name: z.string().optional(), amount: z.string().optional(), dueDay: z.number().optional(), category: z.enum(["fixed", "variable"]).optional() }))
      .mutation(async ({ input, ctx }) => { const { id, ...data } = input; return await db.updateExpense(id, ctx.user.userId, data); }),
    
    togglePaid: adminProcedure
      .input(z.object({ id: z.number(), isPaid: z.boolean(), month: z.number().optional(), year: z.number().optional() }))
      .mutation(async ({ input, ctx }) => await db.updateExpense(input.id, ctx.user.userId, { isPaid: input.isPaid, paidMonth: input.isPaid ? input.month : null, paidYear: input.isPaid ? input.year : null })),
    
    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input, ctx }) => await db.deleteExpense(input.id, ctx.user.userId)),
    
    resetPaidStatus: adminProcedure.mutation(async ({ ctx }) => { await db.resetExpensesPaidStatus(ctx.user.userId); return { success: true }; }),



    // RH Conciliation - get adjustment for a month
    getAdjustment: adminProcedure
      .input(z.object({ month: z.number().min(1).max(12), year: z.number() }))
      .query(async ({ ctx, input }) => {
        const adj = await db.getMonthlyAdjustment(ctx.user.userId, input.month, input.year);
        return adj ? {
          rhHoursZN: adj.rhHoursZN ? parseFloat(adj.rhHoursZN) : null,
          rhHoursHC: adj.rhHoursHC ? parseFloat(adj.rhHoursHC) : null,
        } : { rhHoursZN: null, rhHoursHC: null };
      }),

    // RH Conciliation - save adjustment for a month
    upsertAdjustment: adminProcedure
      .input(z.object({
        month: z.number().min(1).max(12),
        year: z.number(),
        rhHoursZN: z.number().nullable(),
        rhHoursHC: z.number().nullable(),
      }))
      .mutation(async ({ ctx, input }) => {
        const result = await db.upsertMonthlyAdjustment(
          ctx.user.userId, input.month, input.year, input.rhHoursZN, input.rhHoursHC
        );
        return { success: !!result };
      }),

  }),
  // Medications router
  medications: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      return await db.getMedicationsByUserId(ctx.user.userId);
    }),
    
    create: protectedProcedure
      .input(z.object({ name: z.string(), time: z.string(), order: z.number().optional() }))
      .mutation(async ({ input, ctx }) => {
        return await db.createMedication({ userId: ctx.user.userId, name: input.name, time: input.time, order: input.order || 0 });
      }),
    
    update: protectedProcedure
      .input(z.object({ id: z.number(), name: z.string().optional(), time: z.string().optional(), order: z.number().optional() }))
      .mutation(async ({ input, ctx }) => {
        const { id, ...rest } = input;
        const data: Record<string, unknown> = {};
        if (rest.name !== undefined) data.name = rest.name;
        if (rest.time !== undefined) data.time = rest.time;
        if (rest.order !== undefined) data.order = rest.order;
        return await db.updateMedication(id, ctx.user.userId, data as any);
      }),
    
    delete: protectedProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input, ctx }) => {
        return await db.deleteMedication(input.id, ctx.user.userId);
      }),
    
    getLogs: protectedProcedure
      .input(z.object({ date: z.string() }))
      .query(async ({ input, ctx }) => {
        return await db.getMedicationLogsByDate(ctx.user.userId, input.date);
      }),
    
    logTaken: protectedProcedure
      .input(z.object({ medicationId: z.number(), date: z.string() }))
      .mutation(async ({ input, ctx }) => {
        const now = new Date();
        return await db.insertMedicationLog({
          userId: ctx.user.userId,
          medicationId: input.medicationId,
          takenAt: now,
          takenDate: input.date
        });
      }),
    
    undoTaken: protectedProcedure
      .input(z.object({ medicationId: z.number(), date: z.string() }))
      .mutation(async ({ input, ctx }) => {
        const logs = await db.getMedicationLogsByDate(ctx.user.userId, input.date);
        const log = logs.find(l => l.medicationId === input.medicationId);
        if (log) return await db.deleteMedicationLog(log.id, ctx.user.userId);
        return false;
      }),

  }),
  // Diary router - Admin only (private diary)
  diary: router({
    // Get diary entry for a specific date
    get: adminProcedure
      .input(z.object({ date: z.string() }))
      .query(async ({ input, ctx }) => {
        return await db.getDiaryEntry(ctx.user.userId, input.date);
      }),
    
    // Save or update diary entry
    save: adminProcedure
      .input(z.object({ 
        date: z.string(), 
        title: z.string().nullable().optional(),
        content: z.string().nullable().optional(),
        tags: z.string().nullable().optional()
      }))
      .mutation(async ({ input, ctx }) => {
        return await db.upsertDiaryEntry({
          userId: ctx.user.userId, 
          date: input.date, 
          title: input.title || null, 
          content: input.content || null,
          tags: input.tags || null
        });
      }),
    
    // List all diary entries
    list: adminProcedure.query(async ({ ctx }) => {
      return await db.getDiaryEntriesByUserId(ctx.user.userId);
    }),
    
    // Search diary entries by keyword
    search: adminProcedure
      .input(z.object({ query: z.string() }))
      .query(async ({ input, ctx }) => {
        return await db.searchDiaryEntries(ctx.user.userId, input.query);
      }),
    
    // Get entries by tag
    byTag: adminProcedure
      .input(z.object({ tag: z.string() }))
      .query(async ({ input, ctx }) => {
        const wanted = input.tag.trim().toLowerCase();
        if (!wanted) return [];
        const entries = await db.getDiaryEntriesByUserId(ctx.user.userId);
        return entries.filter(e => parseDiaryTags(e.tags).includes(wanted));
      }),
    
    // Get all tags used
    tags: adminProcedure.query(async ({ ctx }) => {
      const entries = await db.getDiaryEntriesByUserId(ctx.user.userId);
      const tags = new Set<string>();
      entries.forEach(e => parseDiaryTags(e.tags).forEach(tag => tags.add(tag)));
      return Array.from(tags);
    }),
    
    // Delete diary entry
    delete: adminProcedure
      .input(z.object({ date: z.string() }))
      .mutation(async ({ input, ctx }) => {
        const deleted = await db.deleteDiaryEntry(ctx.user.userId, input.date);
        return { success: deleted, message: deleted ? 'Entry deleted' : 'Entry not found or already deleted' };
      }),

  }),
  // Categories router
  categories: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const cats = await db.listUserCategories(ctx.user.userId);
      return normalizeCategories(cats);
    }),

    createUserCategory: protectedProcedure
      .input(z.object({ name: categoryNameSchema, color: categoryColorSchema.optional() }))
      .mutation(async ({ input, ctx }) => normalizeCategory(await db.createCategory({
        userId: ctx.user.userId, name: input.name,
        color: input.color ?? 'text-slate-700 bg-slate-50 dark:bg-slate-900/30 border-slate-200',
      }))),

    updateUserCategory: protectedProcedure
      .input(z.object({
        id: z.number().int(),
        name: categoryNameSchema,
        color: categoryColorSchema.optional(),
        sortOrder: z.number().int().min(-2147483648).max(2147483647).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const { id, ...data } = input;
        const cat = await db.updateCategory(id, ctx.user.userId, data);
        if (!cat) throw new TRPCError({ code: "NOT_FOUND", message: "Categoria não encontrada." });
        return normalizeCategory(cat);
      }),

    deleteUserCategory: protectedProcedure
      .input(z.object({ id: z.number().int() }))
      .mutation(async ({ input, ctx }) => {
        if (!await db.deleteCategory(input.id, ctx.user.userId)) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Categoria não encontrada." });
        }
        return true;
      }),
    
    // Add a custom category for the current user
    addCustom: protectedProcedure
      .input(z.object({
        name: categoryNameSchema,
      }))
      .mutation(async ({ input, ctx }) => {
        const cat = await db.createCategory({
          name: input.name,
          color: 'text-slate-700 bg-slate-50 dark:bg-slate-900/30 border-slate-200',
          type: 'outro',
          icon: null,
          sortOrder: 100,
          userId: ctx.user.userId,
        }, true);
        return cat ? normalizeCategory(cat) : null;
      }),
    
    create: adminProcedure
      .input(z.object({
        name: categoryNameSchema,
        color: categoryColorSchema,
        type: z.string().max(50).default("outro"),
        icon: z.string().max(50).optional(),
        sortOrder: z.number().int().min(-2147483648).max(2147483647).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const cat = await db.createCategory({
          name: input.name,
          color: input.color,
          type: input.type,
          icon: input.icon || null,
          sortOrder: input.sortOrder || 0,
          userId: ctx.user.userId,
        });
        return cat ? normalizeCategory(cat) : null;
      }),
    
    update: adminProcedure
      .input(z.object({
        id: z.number(),
        name: categoryNameSchema.optional(),
        color: categoryColorSchema.optional(),
        type: z.string().max(50).optional(),
        icon: z.string().max(50).optional(),
        sortOrder: z.number().int().min(-2147483648).max(2147483647).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const { id, ...data } = input;
        const updateData: Record<string, unknown> = {};
        if (data.name !== undefined) updateData.name = data.name;
        if (data.color !== undefined) updateData.color = data.color;
        if (data.type !== undefined) updateData.type = data.type;
        if (data.icon !== undefined) updateData.icon = data.icon;
        if (data.sortOrder !== undefined) updateData.sortOrder = data.sortOrder;
        const cat = await db.updateCategory(id, ctx.user.userId, updateData);
        if (!cat) throw new TRPCError({ code: "NOT_FOUND", message: "Categoria não encontrada." });
        return normalizeCategory(cat);
      }),
    
    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input, ctx }) => {
        const deleted = await db.deleteCategory(input.id, ctx.user.userId);
        if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "Categoria não encontrada." });
        return true;
      }),

  }),
  // Workplaces - dynamic billing engine
  workplaces: router({
    list: nonTrainerProcedure.query(async ({ ctx }) => {
      return await db.getWorkplaces(ctx.user.userId);
    }),
    create: nonTrainerProcedure
      .input(z.object({
        name: z.string().min(1).max(100),
        hourlyRate: z.number().positive(),
        cycleStartDay: z.number().min(1).max(31).default(1),
        cycleEndDay: z.number().min(1).max(31).default(31),
        paymentDelayMonths: z.number().min(0).max(12).default(0),
        paymentDay: z.number().min(1).max(31).default(5),
        keywords: z.string().min(1),
      }))
      .mutation(async ({ ctx, input }) => {
        const result = await db.createWorkplace({
          userId: ctx.user.userId,
          name: input.name,
          hourlyRate: String(input.hourlyRate),
          cycleStartDay: input.cycleStartDay,
          cycleEndDay: input.cycleEndDay,
          paymentDelayMonths: input.paymentDelayMonths,
          paymentDay: input.paymentDay,
          keywords: input.keywords,
        });
        if (!result) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to create workplace' });
        return result;
      }),
    update: nonTrainerProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().min(1).max(100).optional(),
        hourlyRate: z.number().positive().optional(),
        cycleStartDay: z.number().min(1).max(31).optional(),
        cycleEndDay: z.number().min(1).max(31).optional(),
        paymentDelayMonths: z.number().min(0).max(12).optional(),
        paymentDay: z.number().min(1).max(31).optional(),
        keywords: z.string().min(1).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const { id, ...data } = input;
        const updateData: any = { ...data };
        if (data.hourlyRate !== undefined) updateData.hourlyRate = String(data.hourlyRate);
        const result = await db.updateWorkplace(id, ctx.user.userId, updateData);
        if (!result) throw new TRPCError({ code: 'NOT_FOUND', message: 'Workplace not found or unauthorized' });
        return result;
      }),
    delete: nonTrainerProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const success = await db.deleteWorkplace(input.id, ctx.user.userId);
        if (!success) throw new TRPCError({ code: 'NOT_FOUND', message: 'Workplace not found or unauthorized' });
        return { success: true };
      }),

    /**
     * getMonthlySummary - Motor de Cálculo Financeiro Unificado
     *
     * Retorna:
     *  - workplacesSummary: horas/valores por Local de Trabalho (com ciclo de pagamento) e `shifts` somados
     *  - unlinkedSummary: plantões avulsos sem vínculo, também com `shifts` somados
     *  - totalRecebimentos: soma geral
     *  - receivingMonth/Year: mês de recebimento (input)
     *  - workedMonth/Year: mês de competência padrão (recebimento - 1)
     *
     * Toda a regra de cálculo vive em ./financialEngine (funções puras e testadas).
     */
    getMonthlySummary: nonTrainerProcedure
      .input(z.object({ month: z.number().min(1).max(12), year: z.number() }))
      .query(async ({ ctx, input }) => {
        const { month, year } = input;

        // A janela de consulta cobre delay máximo (12) + mês de competência + ciclo quebrado
        const queryStart = getQueryStartDate(month, year);
        const queryEnd = getQueryEndDate(month, year);

        const [allEvents, userWorkplaces, unlinked, adjustments] = await Promise.all([
          db.getEventsByDateRange(ctx.user.userId, queryStart, queryEnd),
          db.getWorkplaces(ctx.user.userId),
          db.getUnlinkedRates(ctx.user.userId),
          db.getWorkplaceAdjustments(ctx.user.userId, month, year),
        ]);

        return computeMonthlySummary({
          month,
          year,
          events: allEvents,
          workplaces: userWorkplaces,
          unlinkedRates: unlinked,
          adjustments,
        });
      }),

    saveAdjustment: nonTrainerProcedure
      .input(z.object({
        workplaceId: z.number(),
        month: z.number().min(1).max(12),
        year: z.number(),
        // 0 zera o mês; null limpa o ajuste e volta ao cálculo automático
        overrideHours: z.number().min(0).nullable(),
        reason: z.string().nullable().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const userWorkplaces = await db.getWorkplaces(ctx.user.userId);
        if (!userWorkplaces.some((wp) => wp.id === input.workplaceId)) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Workplace not found" });
        }
        const result = await db.upsertWorkplaceAdjustment(
          ctx.user.userId,
          input.workplaceId,
          input.month,
          input.year,
          input.overrideHours,
          input.overrideHours === null ? null : (input.reason ?? null)
        );
        return { success: !!result };
      }),

  }),

  unlinkedRates: router({
    list: nonTrainerProcedure.query(async ({ ctx }) => await db.getUnlinkedRates(ctx.user.userId)),
    create: nonTrainerProcedure
      .input(z.object({ name: z.string().min(1), hourlyRate: z.number().positive(), type: z.string().default('automatico') }))
      .mutation(async ({ ctx, input }) => await db.createUnlinkedRate({ userId: ctx.user.userId, name: input.name, hourlyRate: String(input.hourlyRate), type: input.type })),
    update: nonTrainerProcedure
      .input(z.object({ id: z.number(), name: z.string().min(1).optional(), hourlyRate: z.number().positive().optional(), type: z.string().optional() }))
      .mutation(async ({ ctx, input }) => {
        const { id, ...data } = input;
        const updateData: any = { ...data };
        if (data.hourlyRate !== undefined) updateData.hourlyRate = String(data.hourlyRate);
        return await db.updateUnlinkedRate(id, ctx.user.userId, updateData);
      }),
    delete: nonTrainerProcedure
      .input(z.object({ id: z.number() }))
       .mutation(async ({ ctx, input }) => await db.deleteUnlinkedRate(input.id, ctx.user.userId)),
  }),

  // Finance Items router — Despesas PJ/PF persistidas
  financeItems: router({
    // Retorna os itens financeiros isolados por usuário com seed dinâmico
    getItems: nonTrainerProcedure
      .input(z.object({ tab: z.enum(['PJ', 'PF']).optional() }))
      .query(async ({ ctx, input }) => {
        const userId = ctx.user.userId;

        // Verificar se o usuário já possui itens cadastrados
        const existingItems = await db.getFinanceItems(userId);

        if (existingItems.length === 0) {
          {
            // Starter Pack com saldos zerados para qualquer usuário
            await db.upsertFinanceItem(userId, { tab: 'PJ', category: 'Saldos', title: 'Saldo Conta Empresa', amount: '0.00' });
            await db.upsertFinanceItem(userId, { tab: 'PJ', category: 'Cartões', title: 'Cartão Corporativo', amount: '0.00' });
            await db.upsertFinanceItem(userId, { tab: 'PJ', category: 'Impostos', title: 'DAS / Simples Nacional', amount: '0.00' });
            await db.upsertFinanceItem(userId, { tab: 'PJ', category: 'Contabilidade', title: 'Honorários Contador', amount: '0.00' });
            await db.upsertFinanceItem(userId, { tab: 'PF', category: 'Cartões', title: 'Fatura de Cartão de Crédito', amount: '0.00' });
            await db.upsertFinanceItem(userId, { tab: 'PF', category: 'Moradia', title: 'Despesas de Consumo (Luz/Água)', amount: '0.00' });
            await db.upsertFinanceItem(userId, { tab: 'PF', category: 'Moradia', title: 'Internet e Telefone', amount: '0.00' });
          }
        }

        const items = await db.getFinanceItems(userId);
        if (input.tab) return items.filter(i => i.tab === input.tab);
        return items;
      }),
    // Cria ou atualiza um item (upsert por id)
    upsertItem: nonTrainerProcedure
      .input(z.object({
        id: z.number().optional(),
        tab: z.enum(['PJ', 'PF']),
        category: z.string().min(1),
        title: z.string().min(1),
        amount: z.number().nonnegative(),
      }))
      .mutation(async ({ ctx, input }) => {
        return await db.upsertFinanceItem(ctx.user.userId, {
          id: input.id,
          tab: input.tab,
          category: input.category,
          title: input.title,
          amount: String(input.amount),
        });
      }),
    // Alterna isPaid do item
    togglePaid: nonTrainerProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        return await db.toggleFinanceItemPaid(ctx.user.userId, input.id);
      }),
    // Remove um item (com proteção para itens críticos)
    deleteItem: nonTrainerProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const allItems = await db.getFinanceItems(ctx.user.userId);
        const itemToDelete = allItems.find(i => i.id === input.id);
        
        if (!itemToDelete) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Item não encontrado' });
        }
        
        const criticalTitles = ['Saldo Conta', 'Cartão Corporativo', 'Saldo Conta Empresa'];
        const isCritical = criticalTitles.some(t => itemToDelete.title.toLowerCase().includes(t.toLowerCase()));
        
        if (isCritical) {
          throw new TRPCError({ 
            code: 'FORBIDDEN', 
            message: `Não é permitido apagar \"${itemToDelete.title}\" — este é um item crítico de controle financeiro.` 
          });
        }
        
        return await db.deleteFinanceItem(ctx.user.userId, input.id);
      }),
  }),

  // User preferences router
  preferences: router({
    get: protectedProcedure.query(async ({ ctx }) => {
      const prefs = await db.getUserPreferences(ctx.user.userId);
      return prefs || { userId: ctx.user.userId, theme: 'light' };
    }),
    setTheme: protectedProcedure
      .input(z.object({ theme: z.enum(["light", "dark"]) }))
      .mutation(async ({ input, ctx }) => await db.upsertUserPreferences({ userId: ctx.user.userId, theme: input.theme })),
  }),
});

export type AppRouter = typeof appRouter;
