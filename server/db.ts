import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../drizzle/schema";
import { 
  User, InsertUser, users, 
  events, InsertEvent, Event,
  expenses, InsertExpense, Expense,
  medications, InsertMedication, Medication,
  medicationLogs, InsertMedicationLog, MedicationLog,
  userPreferences, InsertUserPreference, UserPreference,
  diaryEntries, InsertDiaryEntry, DiaryEntry,
  categories, InsertCategory, Category,
  monthlyAdjustments, InsertMonthlyAdjustment, MonthlyAdjustment,
  agendaManagers, InsertAgendaManager, AgendaManager,
  workplaces, InsertWorkplace, Workplace,
  unlinkedRates, InsertUnlinkedRate, UnlinkedRate,
  financeItems, InsertFinanceItem, FinanceItem
} from "../drizzle/schema";
import { ENV } from './_core/env';
import { sql, eq, and, gte, lte, asc } from "drizzle-orm";
import { TRPCError } from "@trpc/server";

let _db: ReturnType<typeof drizzle> | null = null;
let _client: ReturnType<typeof postgres> | null = null;
let _tlsWarningLogged = false;

function buildSslConfig(): postgres.Options<{}>["ssl"] {
  const ca = process.env.DATABASE_SSL_CA;
  if (ca) {
    return { ca: ca.replace(/\\n/g, "\n"), rejectUnauthorized: true };
  }
  if (process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === "false") {
    if (!_tlsWarningLogged) {
      _tlsWarningLogged = true;
      console.warn('[Database] TLS certificate verification is DISABLED by explicit configuration (DATABASE_SSL_REJECT_UNAUTHORIZED=false).');
    }
    return { rejectUnauthorized: false };
  }
  return "require";
}

export async function getDb() {
  // Retorna instância existente — o driver postgres.js gerencia o pool internamente
  if (_db && _client) {
    return _db;
  }

  // Se não tem URL, não pode conectar
  if (!ENV.databaseUrl) {
    console.error('[Database] DATABASE_URL not set in ENV');
    return null;
  }

  try {
    _client = postgres(ENV.databaseUrl, {
      ssl: buildSslConfig(),
      prepare: false,
      connect_timeout: 30,
      idle_timeout: 20,
      max: 10
    });

    _db = drizzle(_client, { schema });
    console.log('[Database] Connection pool initialized');
    return _db;
  } catch (error) {
    console.error('[Database] Connection failed:', error instanceof Error ? error.message : error);
    try { _client?.end(); } catch (e) { /* ignore */ }
    _db = null;
    _client = null;
    return null;
  }
}

// ============ USER FUNCTIONS ============

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }

  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert user: database not available");
    return;
  }

  try {
    const values: InsertUser = {
      openId: user.openId,
    };
    const updateSet: Record<string, unknown> = {};

    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];

    const assignNullable = (field: TextField) => {
      if (user[field] !== undefined) {
        values[field] = user[field];
        updateSet[field] = user[field];
      }
    };

    assignNullable("name");
    assignNullable("email");
    assignNullable("loginMethod");

    if (user.role !== undefined) {
      values.role = user.role;
      updateSet.role = user.role;
    }

    const timestamp = new Date();
    updateSet.updatedAt = timestamp;

    await db
      .insert(users)
      .values(values)
      .onConflictDoUpdate({
        target: users.openId,
        set: updateSet,
      });
  } catch (error) {
    console.error("[Database] Upsert user failed:", error);
    throw error;
  }
}

export async function getUserByOpenId(openId: string): Promise<User | null> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return null;
  }

  try {
    const result = await db
      .select()
      .from(users)
      .where(sql`${users.openId} = ${openId}`)
      .limit(1);
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Get user by openId failed:", error);
    return null;
  }
}

export async function getUserById(id: number): Promise<User | null> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return null;
  }

  try {
    const result = await db
      .select()
      .from(users)
      .where(sql`${users.id} = ${id}`)
      .limit(1);
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Get user by id failed:", error);
    return null;
  }
}

// ============ EVENT FUNCTIONS ============

// Normaliza para YYYY-MM-DD (aceita ISO completo) para comparar direto com colunas `date`
const toDateStr = (dateString: string) => dateString.slice(0, 10);

export async function getEventsByDate(userId: number, date: string): Promise<Event[]> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get events: database not available");
    return [];
  }

  try {
    const result = await db
      .select()
      .from(events)
      .where(and(eq(events.userId, userId), eq(events.date, toDateStr(date))))
      .orderBy(sql`${events.startTime} ASC NULLS LAST`, asc(events.id));
    return result;
  } catch (error) {
    console.error("[Database] Get events by date failed:", error);
    return [];
  }
}

export async function getEventsByDateRange(userId: number, startDate: string, endDate: string): Promise<Event[]> {
  const db = await getDb();
  if (!db) {
    console.error("[Database] Cannot get events: database not available");
    throw new Error("Banco de dados indisponível");
  }
  try {
    const result = await db
      .select()
      .from(events)
      .where(and(
        eq(events.userId, userId),
        gte(events.date, toDateStr(startDate)),
        lte(events.date, toDateStr(endDate)),
      ))
      .orderBy(asc(events.date), asc(events.id));
    return result;
  } catch (error) {
    console.error("[Database] Get events by date range failed:", error);
    throw error;
  }
}

export async function upsertEvent(event: InsertEvent): Promise<Event | null> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert event: database not available");
    return null;
  }

  try {
    const result = await db
      .insert(events)
      .values(event)
      .onConflictDoUpdate({
        target: events.id,
        set: {
          type: event.type,
          description: event.description,
          isShift: event.isShift,
          isPassed: event.isPassed,
          passedReason: event.passedReason,
          isCancelled: event.isCancelled,
          ...(event.workplaceId !== undefined && { workplaceId: event.workplaceId }),
          ...(event.value !== undefined && { value: event.value }),
          ...(event.startTime !== undefined && { startTime: event.startTime }),
          ...(event.endTime !== undefined && { endTime: event.endTime }),
          ...(event.color !== undefined && { color: event.color }),
          updatedAt: new Date(),
        },
        // Impede sobrescrever evento pertencente a outro usuário
        setWhere: sql`${events.userId} = ${event.userId}`,
      })
      .returning();
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Upsert event failed:", error);
    return null;
  }
}

export async function deleteEvent(id: number, userId: number): Promise<Event[]> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot delete event: database not available");
    return [];
  }

  try {
    const deletedEvents = await db.delete(events).where(sql`${events.id} = ${id} AND ${events.userId} = ${userId}`).returning();
    return deletedEvents as Event[];
  } catch (error) {
    console.error("[Database] Delete event failed:", error);
    return [];
  }
}

// Delete events in series based on type, startTime, and mode
export async function deleteEventSeries(
  userId: number,
  type: string,
  startTime: string | null,
  mode: 'future' | 'all',
  referenceDate: string,
  createdBy?: string
): Promise<Event[]> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot delete event series: database not available");
    return [];
  }

  try {
    let whereCondition = sql`${events.userId} = ${userId} AND ${events.type} = ${type}`;

    if (createdBy) {
      whereCondition = sql`${whereCondition} AND ${events.createdBy} = ${createdBy}`;
    }
    
    // Match startTime (null or specific time)
    if (startTime) {
      whereCondition = sql`${whereCondition} AND ${events.startTime} = ${startTime}`;
    } else {
      whereCondition = sql`${whereCondition} AND ${events.startTime} IS NULL`;
    }
    
    // Match day of week to avoid deleting events from different weekday series (PostgreSQL)
    whereCondition = sql`${whereCondition} AND EXTRACT(DOW FROM ${events.date}) = EXTRACT(DOW FROM DATE(${referenceDate}))`;
    
    // Apply date filter based on mode
    if (mode === 'future') {
      whereCondition = sql`${whereCondition} AND ${events.date} >= ${toDateStr(referenceDate)}`;
    }
    // If mode === 'all', no date filter is applied
    
    const deletedEvents = await db.delete(events).where(whereCondition).returning();
    return deletedEvents as Event[];
  } catch (error) {
    console.error("[Database] Delete event series failed:", error);
    return [];
  }
}

// ============ MEDICATION FUNCTIONS ============

export async function getMedicationsByUserId(userId: number): Promise<Medication[]> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get medications: database not available");
    return [];
  }

  try {
    const result = await db
      .select()
      .from(medications)
      .where(eq(medications.userId, userId))
      .orderBy(asc(medications.order), asc(medications.id));
    return result;
  } catch (error) {
    console.error("[Database] Get medications failed:", error);
    return [];
  }
}

export async function getMedicationLogsByDate(userId: number, date: string): Promise<MedicationLog[]> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get medication logs: database not available");
    return [];
  }

  try {
    const result = await db
      .select()
      .from(medicationLogs)
      .where(sql`${medicationLogs.userId} = ${userId} AND ${medicationLogs.takenDate} = ${toDateStr(date)}`)
      .orderBy(sql`${medicationLogs.takenAt} DESC`);
    return result;
  } catch (error) {
    console.error("[Database] Get medication logs by date failed:", error);
    return [];
  }
}

export async function insertMedicationLog(log: InsertMedicationLog): Promise<MedicationLog | null> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot insert medication log: database not available");
    return null;
  }

  try {
    const result = await db
      .insert(medicationLogs)
      .values(log)
      .returning();
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Insert medication log failed:", error);
    return null;
  }
}

export async function deleteMedicationLog(id: number, userId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot delete medication log: database not available");
    return false;
  }

  try {
    const result = await db
      .delete(medicationLogs)
      .where(sql`${medicationLogs.id} = ${id} AND ${medicationLogs.userId} = ${userId}`)
      .returning();
    return result.length > 0;
  } catch (error) {
    console.error("[Database] Delete medication log failed:", error);
    return false;
  }
}

// ============ DIARY FUNCTIONS ============

export async function getDiaryEntry(userId: number, dateStr: string): Promise<DiaryEntry | null> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get diary entry: database not available");
    return null;
  }

  try {
    const result = await db
      .select()
      .from(diaryEntries)
      .where(and(eq(diaryEntries.userId, userId), eq(diaryEntries.date, toDateStr(dateStr))))
      .limit(1);
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Get diary entry failed:", error);
    return null;
  }
}

export async function upsertDiaryEntry(entry: InsertDiaryEntry): Promise<DiaryEntry | null> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert diary entry: database not available");
    return null;
  }

  try {
    // First, try to find existing entry for this date
    const existing = await getDiaryEntry(entry.userId, entry.date as unknown as string);
    
    if (existing) {
      // Update existing entry
      const result = await db
        .update(diaryEntries)
        .set({
          title: entry.title,
          content: entry.content,
          tags: entry.tags,
          updatedAt: new Date(),
        })
        .where(sql`${diaryEntries.id} = ${existing.id}`)
        .returning();
      return result[0] || null;
    } else {
      // Insert new entry
      const result = await db
        .insert(diaryEntries)
        .values(entry)
        .returning();
      return result[0] || null;
    }
  } catch (error) {
    console.error("[Database] Upsert diary entry failed:", error);
    return null;
  }
}

export async function getDiaryEntries(userId: number, startDate: string, endDate: string): Promise<DiaryEntry[]> {
  const db = await getDb();
  if (!db) {
    console.error("[Database] Cannot get diary entries: database not available");
    throw new Error("Banco de dados indisponível");
  }

  try {
    const result = await db
      .select()
      .from(diaryEntries)
      .where(and(
        eq(diaryEntries.userId, userId),
        gte(diaryEntries.date, toDateStr(startDate)),
        lte(diaryEntries.date, toDateStr(endDate)),
      ))
      .orderBy(sql`${diaryEntries.date} DESC`);
    return result;
  } catch (error) {
    console.error("[Database] Get diary entries failed:", error);
    throw error;
  }
}

// ============ EXPENSE FUNCTIONS ============

export async function getExpensesByUserId(userId: number): Promise<Expense[]> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get expenses: database not available");
    return [];
  }

  try {
    const result = await db
      .select()
      .from(expenses)
      .where(sql`${expenses.userId} = ${userId}`)
      .orderBy(sql`${expenses.dueDay} ASC`);
    return result;
  } catch (error) {
    console.error("[Database] Get expenses failed:", error);
    return [];
  }
}

export async function createExpense(expense: InsertExpense): Promise<Expense | null> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot create expense: database not available");
    return null;
  }

  try {
    const result = await db
      .insert(expenses)
      .values(expense)
      .returning();
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Create expense failed:", error);
    return null;
  }
}

export async function updateExpense(id: number, userId: number, data: Partial<InsertExpense>): Promise<Expense | null> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot update expense: database not available");
    return null;
  }

  try {
    const result = await db
      .update(expenses)
      .set({ ...data, updatedAt: new Date() })
      .where(sql`${expenses.id} = ${id} AND ${expenses.userId} = ${userId}`)
      .returning();
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Update expense failed:", error);
    return null;
  }
}

export async function deleteExpense(id: number, userId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot delete expense: database not available");
    return false;
  }

  try {
    const result = await db
      .delete(expenses)
      .where(sql`${expenses.id} = ${id} AND ${expenses.userId} = ${userId}`)
      .returning();
    return result.length > 0;
  } catch (error) {
    console.error("[Database] Delete expense failed:", error);
    return false;
  }
}

export async function resetExpensesPaidStatus(userId: number): Promise<void> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot reset expenses: database not available");
    return;
  }

  try {
    await db
      .update(expenses)
      .set({ isPaid: false, paidMonth: null, paidYear: null })
      .where(sql`${expenses.userId} = ${userId}`);
  } catch (error) {
    console.error("[Database] Reset expenses failed:", error);
  }
}

// ============ EVENT FUNCTIONS (CREATE/UPDATE) ============

export async function createEvent(eventData: InsertEvent): Promise<Event | null> {
  const db = await getDb();
  if (!db) return null;
  try {
    const result = await db.insert(events).values(eventData).returning();
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Create event failed:", error);
    throw error;
  }
}

export async function updateEvent(id: number, userId: number, data: Partial<InsertEvent>): Promise<Event | null> {
  const db = await getDb();
  if (!db) return null;
  try {
    const result = await db
      .update(events)
      .set({ ...data, updatedAt: new Date() })
      .where(sql`${events.id} = ${id} AND ${events.userId} = ${userId}`)
      .returning();
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Update event failed:", error);
    throw error;
  }
}

export async function getEventById(id: number): Promise<Event | null> {
  const db = await getDb();
  if (!db) return null;
  try {
    const result = await db
      .select()
      .from(events)
      .where(sql`${events.id} = ${id}`)
      .limit(1);
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Get event by id failed:", error);
    return null;
  }
}

// ============ CATEGORY FUNCTIONS ============

const DEFAULT_CATEGORY_NAMES = ["Porta", "Observação", "Enfermaria", "Sala de Emergência", "Home Care"];
const DEFAULT_CATEGORY_COLOR = "text-slate-700 bg-slate-50 dark:bg-slate-900/30 border-slate-200";

function categoryName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 100) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "O nome deve ter entre 1 e 100 caracteres." });
  }
  return trimmed;
}

function sameCategoryName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

type CategoryTransaction = Parameters<Parameters<NonNullable<Awaited<ReturnType<typeof getDb>>>["transaction"]>[0]>[0];

async function withCategoryLock<T>(userId: number, callback: (tx: CategoryTransaction) => Promise<T>): Promise<T> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível." });
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(1128354887, ${userId})`);
    return callback(tx);
  });
}

async function userCategories(tx: CategoryTransaction, userId: number): Promise<Category[]> {
  return tx.select().from(categories).where(eq(categories.userId, userId))
    .orderBy(asc(categories.sortOrder), asc(categories.id));
}

export async function listUserCategories(userId: number): Promise<Category[]> {
  return withCategoryLock(userId, async tx => {
    const existing = await userCategories(tx, userId);
    if (existing.some(c => c.isDefault)) return existing;

    const defaults: Category[] = [];
    for (const name of DEFAULT_CATEGORY_NAMES) {
      const found = existing.find(c => sameCategoryName(c.name, name));
      if (found) {
        if (!found.isDefault) {
          await tx.update(categories).set({ isDefault: true })
            .where(and(eq(categories.id, found.id), eq(categories.userId, userId)));
          found.isDefault = true;
        }
        defaults.push(found);
      } else {
        const [created] = await tx.insert(categories).values({
          userId, name, color: DEFAULT_CATEGORY_COLOR, type: "outro", isDefault: true,
        }).returning();
        defaults.push(created);
      }
    }
    if (!defaults.some(c => c.isDefault)) {
      const [marked] = await tx.update(categories).set({ isDefault: true })
        .where(and(eq(categories.id, defaults[0].id), eq(categories.userId, userId))).returning();
      defaults[0] = marked;
    }
    const defaultIds = new Set(defaults.map(c => c.id));
    const ordered = [...defaults, ...existing.filter(c => !defaultIds.has(c.id))];
    for (let sortOrder = 0; sortOrder < ordered.length; sortOrder++) {
      const category = ordered[sortOrder];
      if (category.sortOrder !== sortOrder) {
        await tx.update(categories).set({ sortOrder })
          .where(and(eq(categories.id, category.id), eq(categories.userId, userId)));
        category.sortOrder = sortOrder;
      }
    }
    return ordered;
  });
}

export async function getCategories(userId?: number): Promise<Category[]> {
  const db = await getDb();
  if (!db) {
    console.error("[Database] Cannot get categories: database not available");
    throw new Error("Banco de dados indisponível");
  }
  try {
    // Return ONLY user-specific categories (each user sees only their own)
    if (userId) {
      const result = await db
        .select()
        .from(categories)
        .where(sql`${categories.userId} = ${userId}`)
        .orderBy(asc(categories.sortOrder), asc(categories.id));
      return result;
    }
    return [];
  } catch (error) {
    console.error("[Database] Get categories failed:", error);
    throw error;
  }
}

export async function createCategory(data: InsertCategory, returnExisting = false): Promise<Category> {
  if (data.userId == null) throw new TRPCError({ code: "BAD_REQUEST", message: "Usuário obrigatório." });
  const userId = data.userId;
  const name = categoryName(data.name);
  return withCategoryLock(userId, async tx => {
    const existing = await userCategories(tx, userId);
    const duplicate = existing.find(c => sameCategoryName(c.name, name));
    if (duplicate) {
      if (returnExisting) return duplicate;
      throw new TRPCError({ code: "CONFLICT", message: "Já existe uma categoria com esse nome." });
    }
    let sortOrder = existing.reduce((max, c) => Math.max(max, c.sortOrder), -1) + 1;
    if (sortOrder > 2147483647) {
      for (let index = 0; index < existing.length; index++) {
        const category = existing[index];
        await tx.update(categories).set({ sortOrder: index })
          .where(and(eq(categories.id, category.id), eq(categories.userId, userId)));
      }
      sortOrder = existing.length;
    }
    const [created] = await tx.insert(categories).values({
      userId, name, color: data.color || DEFAULT_CATEGORY_COLOR, type: data.type || "outro",
      icon: data.icon ?? null, sortOrder, isDefault: false,
    }).returning();
    if (!created) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível criar a categoria." });
    return created;
  });
}

export async function updateCategory(id: number, userId: number, data: Partial<InsertCategory>): Promise<Category | null> {
  const name = data.name === undefined ? undefined : categoryName(data.name);
  return withCategoryLock(userId, async tx => {
    const existing = await userCategories(tx, userId);
    if (!existing.some(c => c.id === id)) return null;
    if (name !== undefined && existing.some(c => c.id !== id && sameCategoryName(c.name, name))) {
      throw new TRPCError({ code: "CONFLICT", message: "Já existe uma categoria com esse nome." });
    }
    const updateData: Partial<InsertCategory> = {};
    if (name !== undefined) updateData.name = name;
    if (data.color !== undefined) updateData.color = data.color;
    if (data.type !== undefined) updateData.type = data.type;
    if (data.icon !== undefined) updateData.icon = data.icon;
    if (data.sortOrder !== undefined) updateData.sortOrder = data.sortOrder;
    if (!Object.keys(updateData).length) return existing.find(c => c.id === id)!;
    const result = await tx
      .update(categories)
      .set(updateData)
      .where(sql`${categories.id} = ${id} AND ${categories.userId} = ${userId}`)
      .returning();
    return result[0] || null;
  });
}

export async function deleteCategory(id: number, userId: number): Promise<boolean> {
  return withCategoryLock(userId, async tx => {
    const result = await tx
      .delete(categories)
      .where(sql`${categories.id} = ${id} AND ${categories.userId} = ${userId}`)
      .returning();
    return result.length > 0;
  });
}

export async function createManyEvents(eventsData: InsertEvent[]): Promise<Event[]> {
  const db = await getDb();
  if (!db) return [];
  if (eventsData.length === 0) return [];
  try {
    return await db.insert(events).values(eventsData).returning();
  } catch (error) {
    console.error("[Database] Create many events failed:", error);
    throw error;
  }
}

// ============ DIARY FUNCTIONS (ADDITIONAL) ============

export async function getDiaryEntriesByUserId(userId: number): Promise<DiaryEntry[]> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get diary entries: database not available");
    return [];
  }

  try {
    const result = await db
      .select()
      .from(diaryEntries)
      .where(sql`${diaryEntries.userId} = ${userId}`)
      .orderBy(sql`${diaryEntries.date} DESC`);
    return result;
  } catch (error) {
    console.error("[Database] Get diary entries by userId failed:", error);
    return [];
  }
}

export async function searchDiaryEntries(userId: number, query: string): Promise<DiaryEntry[]> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot search diary entries: database not available");
    return [];
  }

  try {
    const searchPattern = `%${query}%`;
    const result = await db
      .select()
      .from(diaryEntries)
      .where(sql`${diaryEntries.userId} = ${userId} AND (${diaryEntries.title} ILIKE ${searchPattern} OR ${diaryEntries.content} ILIKE ${searchPattern} OR ${diaryEntries.tags} ILIKE ${searchPattern})`)
      .orderBy(sql`${diaryEntries.date} DESC`);
    return result;
  } catch (error) {
    console.error("[Database] Search diary entries failed:", error);
    return [];
  }
}

// ============ DIARY DELETE FUNCTION ============

export async function deleteDiaryEntry(userId: number, dateStr: string): Promise<boolean> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot delete diary entry: database not available");
    return false;
  }
  try {
    const result = await db
      .delete(diaryEntries)
      .where(and(eq(diaryEntries.userId, userId), eq(diaryEntries.date, toDateStr(dateStr))))
      .returning();
    return result.length > 0;
  } catch (error) {
    console.error("[Database] Delete diary entry failed:", error);
    return false;
  }
}

// ============ USER PREFERENCES FUNCTIONS ============

export async function getUserPreferences(userId: number): Promise<UserPreference | null> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user preferences: database not available");
    return null;
  }

  try {
    const result = await db
      .select()
      .from(userPreferences)
      .where(sql`${userPreferences.userId} = ${userId}`)
      .limit(1);
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Get user preferences failed:", error);
    return null;
  }
}

export async function upsertUserPreferences(prefs: InsertUserPreference): Promise<UserPreference | null> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert user preferences: database not available");
    return null;
  }

  try {
    const existing = await getUserPreferences(prefs.userId);
    if (existing) {
      const result = await db
        .update(userPreferences)
        .set({ theme: prefs.theme, updatedAt: new Date() })
        .where(sql`${userPreferences.userId} = ${prefs.userId}`)
        .returning();
      return result[0] || null;
    } else {
      const result = await db
        .insert(userPreferences)
        .values(prefs)
        .returning();
      return result[0] || null;
    }
  } catch (error) {
    console.error("[Database] Upsert user preferences failed:", error);
    return null;
  }
}

// ============ MEDICATION FUNCTIONS (ADDITIONAL) ============

export async function createMedication(data: InsertMedication): Promise<Medication | null> {
  const db = await getDb();
  if (!db) return null;
  try {
    const result = await db.insert(medications).values(data).returning();
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Create medication failed:", error);
    throw error;
  }
}

export async function updateMedication(id: number, userId: number, data: Partial<InsertMedication>): Promise<Medication | null> {
  const db = await getDb();
  if (!db) return null;
  try {
    const result = await db
      .update(medications)
      .set(data)
      .where(sql`${medications.id} = ${id} AND ${medications.userId} = ${userId}`)
      .returning();
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Update medication failed:", error);
    throw error;
  }
}

export async function deleteMedication(id: number, userId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  try {
    const result = await db
      .delete(medications)
      .where(sql`${medications.id} = ${id} AND ${medications.userId} = ${userId}`)
      .returning();
    return result.length > 0;
  } catch (error) {
    console.error("[Database] Delete medication failed:", error);
    return false;
  }
}

// ===== Monthly Adjustments (RH Conciliation) =====

export async function getMonthlyAdjustment(userId: number, month: number, year: number) {
  const db = await getDb();
  if (!db) return null;
  try {
    const result = await db.select()
      .from(monthlyAdjustments)
      .where(sql`${monthlyAdjustments.userId} = ${userId} AND ${monthlyAdjustments.month} = ${month} AND ${monthlyAdjustments.year} = ${year}`)
      .limit(1);
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Error fetching monthly adjustment:", error);
    return null;
  }
}

export async function upsertMonthlyAdjustment(userId: number, month: number, year: number, rhHoursZN: number | null, rhHoursHC: number | null) {
  const db = await getDb();
  if (!db) return null;
  try {
    // Try to find existing record
    const existing = await db.select()
      .from(monthlyAdjustments)
      .where(sql`${monthlyAdjustments.userId} = ${userId} AND ${monthlyAdjustments.month} = ${month} AND ${monthlyAdjustments.year} = ${year}`)
      .limit(1);
    
    if (existing.length > 0) {
      // Update
      const updated = await db.update(monthlyAdjustments)
        .set({
          rhHoursZN: rhHoursZN !== null ? String(rhHoursZN) : null,
          rhHoursHC: rhHoursHC !== null ? String(rhHoursHC) : null,
          updatedAt: new Date(),
        })
        .where(sql`${monthlyAdjustments.id} = ${existing[0].id}`)
        .returning();
      return updated[0];
    } else {
      // Insert
      const inserted = await db.insert(monthlyAdjustments)
        .values({
          userId,
          month,
          year,
          rhHoursZN: rhHoursZN !== null ? String(rhHoursZN) : null,
          rhHoursHC: rhHoursHC !== null ? String(rhHoursHC) : null,
        })
        .returning();
      return inserted[0];
    }
  } catch (error) {
    console.error("[Database] Error upserting monthly adjustment:", error);
    return null;
  }
}

// ==================== APP USERS (Auth via DB) ====================

export async function getAppUserByUsername(username: string) {
  const db = await getDb();
  if (!db) return null;
  try {
    const result = await db.execute(
      sql`SELECT id, username, password_hash, role, user_id FROM app_users WHERE username = ${username} LIMIT 1`
    );
    const rows = (result as any).rows || (result as any);
    return rows.length > 0 ? rows[0] : null;
  } catch (error) {
    console.error("[Database] Error fetching app user:", error);
    return null;
  }
}

export async function createRegisteredUser(params: {
  username: string;
  passwordHash: string;
  role: string;
  openId: string;
  name: string;
  email: string;
  loginMethod: string;
}): Promise<{ userId: number }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  // users.role só aceita user/admin; o papel real (ex.: trainer) fica em app_users.role
  const usersRole = params.role === "admin" ? "admin" : "user";
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE((SELECT MAX(id) FROM users), 1), true)`
      );
      const inserted = await tx.execute(
        sql`INSERT INTO users (openid, name, email, loginmethod, role, createdat, updatedat, lastsignedin)
            VALUES (${params.openId}, ${params.name}, ${params.email}, ${params.loginMethod}, ${usersRole}, NOW(), NOW(), NOW())
            RETURNING id`
      );
      const rows = (inserted as any).rows || (inserted as any);
      const userId = Number(rows[0]?.id);
      if (!userId || isNaN(userId)) {
        throw new Error("Falha ao criar usuário: ID não retornado pelo banco");
      }
      await tx.execute(
        sql`INSERT INTO app_users (username, password_hash, role, user_id)
            VALUES (${params.username}, ${params.passwordHash}, ${params.role}, ${userId})`
      );
      return { userId };
    });
  } catch (error) {
    console.error("[Database] Error creating registered user:", error);
    throw error;
  }
}

export async function updateAppUserPassword(username: string, newPasswordHash: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  try {
    const rows = await db.execute(
      sql`UPDATE app_users SET password_hash = ${newPasswordHash}, updated_at = NOW() WHERE username = ${username} RETURNING id`
    );
    return (((rows as any).rows ?? rows) as unknown[]).length > 0;
  } catch (error) {
    console.error("[Database] Error updating password:", error);
    throw error;
  }
}

// ============ AGENDA MANAGER FUNCTIONS ============

export async function getManagedUserIds(userId: number): Promise<number[]> {
  const db = await getDb();
  if (!db) return [];
  try {
    const result = await db
      .select({ ownerId: agendaManagers.ownerId })
      .from(agendaManagers)
      .where(sql`${agendaManagers.userId} = ${userId}`);
    return result.map(r => r.ownerId);
  } catch (error) {
    console.error("[Database] Get managed user IDs failed:", error);
    return [];
  }
}

// ─── Workplace Adjustments (per-workplace) ─────────────────────────────────────

export async function getWorkplaceAdjustments(userId: number, month: number, year: number) {
  const db = await getDb();
  if (!db) {
    console.error("[Database] Cannot get workplace adjustments: database not available");
    throw new Error("Banco de dados indisponível");
  }
  try {
    const result = await db.select()
      .from(monthlyAdjustments)
      .where(sql`${monthlyAdjustments.userId} = ${userId} AND ${monthlyAdjustments.month} = ${month} AND ${monthlyAdjustments.year} = ${year} AND ${monthlyAdjustments.workplaceId} IS NOT NULL`);
    return result;
  } catch (error) {
    console.error("[Database] Error fetching workplace adjustments:", error);
    throw error;
  }
}

export async function upsertWorkplaceAdjustment(
  userId: number,
  workplaceId: number,
  month: number,
  year: number,
  overrideHours: number | null,
  reason: string | null
) {
  const db = await getDb();
  if (!db) return null;
  try {
    const existing = await db.select()
      .from(monthlyAdjustments)
      .where(sql`${monthlyAdjustments.userId} = ${userId} AND ${monthlyAdjustments.workplaceId} = ${workplaceId} AND ${monthlyAdjustments.month} = ${month} AND ${monthlyAdjustments.year} = ${year}`)
      .limit(1);

    if (existing.length > 0) {
      const updated = await db.update(monthlyAdjustments)
        .set({
          overrideHours: overrideHours === null ? null : String(overrideHours),
          reason,
          updatedAt: new Date(),
        })
        .where(sql`${monthlyAdjustments.id} = ${existing[0].id}`)
        .returning();
      return updated[0];
    } else {
      const inserted = await db.insert(monthlyAdjustments)
        .values({
          userId,
          workplaceId,
          month,
          year,
          overrideHours: overrideHours === null ? null : String(overrideHours),
          reason,
        } as any)
        .returning();
      return inserted[0];
    }
  } catch (error) {
    console.error("[Database] Error upserting workplace adjustment:", error);
    return null;
  }
}

// ─── Workplaces CRUD ─────────────────────────────────────────────────────────

export async function getWorkplaces(userId: number): Promise<Workplace[]> {
  const db = await getDb();
  if (!db) {
    console.error("[Database] Cannot get workplaces: database not available");
    throw new Error("Banco de dados indisponível");
  }
  try {
    const result = await db
      .select()
      .from(workplaces)
      .where(sql`${workplaces.userId} = ${userId}`)
      .orderBy(workplaces.createdAt);
    return result;
  } catch (error) {
    console.error("[Database] Get workplaces failed:", error);
    throw error;
  }
}

export async function createWorkplace(data: InsertWorkplace): Promise<Workplace | null> {
  const db = await getDb();
  if (!db) return null;
  try {
    const result = await db.insert(workplaces).values(data).returning();
    return result[0] ?? null;
  } catch (error) {
    console.error("[Database] Create workplace failed:", error);
    return null;
  }
}

export async function updateWorkplace(
  id: number,
  userId: number,
  data: Partial<Omit<InsertWorkplace, "id" | "userId" | "createdAt">>
): Promise<Workplace | null> {
  const db = await getDb();
  if (!db) return null;
  try {
    const result = await db
      .update(workplaces)
      .set(data)
      .where(sql`${workplaces.id} = ${id} AND ${workplaces.userId} = ${userId}`)
      .returning();
    return result[0] ?? null;
  } catch (error) {
    console.error("[Database] Update workplace failed:", error);
    return null;
  }
}

export async function deleteWorkplace(id: number, userId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  try {
    const result = await db
      .delete(workplaces)
      .where(sql`${workplaces.id} = ${id} AND ${workplaces.userId} = ${userId}`)
      .returning();
    return result.length > 0;
  } catch (error) {
    console.error("[Database] Delete workplace failed:", error);
    return false;
  }
}


// ─── Unlinked Rates (Plantões Avulsos) CRUD ──────────────────────────────────
export async function getUnlinkedRates(userId: number): Promise<UnlinkedRate[]> {
  const db = await getDb();
  if (!db) {
    console.error("[Database] Cannot get unlinked rates: database not available");
    throw new Error("Banco de dados indisponível");
  }
  try {
    return await db.select().from(unlinkedRates).where(sql`${unlinkedRates.userId} = ${userId}`).orderBy(unlinkedRates.createdAt);
  } catch (error) {
    console.error("[Database] Get unlinked rates failed:", error);
    throw error;
  }
}

export async function createUnlinkedRate(data: InsertUnlinkedRate): Promise<UnlinkedRate | null> {
  const db = await getDb();
  if (!db) return null;
  try {
    const result = await db.insert(unlinkedRates).values(data).returning();
    return result[0] ?? null;
  } catch (error) {
    console.error("[Database] Create unlinked rate failed:", error);
    return null;
  }
}

export async function updateUnlinkedRate(id: number, userId: number, data: Partial<Omit<InsertUnlinkedRate, "id" | "userId" | "createdAt">>): Promise<UnlinkedRate | null> {
  const db = await getDb();
  if (!db) return null;
  try {
    const result = await db.update(unlinkedRates).set(data).where(sql`${unlinkedRates.id} = ${id} AND ${unlinkedRates.userId} = ${userId}`).returning();
    return result[0] ?? null;
  } catch (error) {
    console.error("[Database] Update unlinked rate failed:", error);
    return null;
  }
}

export async function deleteUnlinkedRate(id: number, userId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  try {
    const result = await db.delete(unlinkedRates).where(sql`${unlinkedRates.id} = ${id} AND ${unlinkedRates.userId} = ${userId}`).returning();
    return result.length > 0;
  } catch (error) {
    console.error("[Database] Delete unlinked rate failed:", error);
    return false;
  }
}

// ============================================================
// FINANCE ITEMS — Despesas PJ/PF persistidas
// ============================================================

export async function getFinanceItems(userId: number): Promise<FinanceItem[]> {
  const db = await getDb();
  if (!db) return [];
  try {
    const rows = await db.execute(
      sql`SELECT id, user_id, tab, category, title, amount::text as amount, is_paid, created_at, updated_at
          FROM finance_items WHERE user_id = ${userId} ORDER BY tab, category, id`
    );
    const data = (rows as any).rows || (rows as any);
    return data.map((r: any) => ({
      id: Number(r.id),
      userId: Number(r.user_id),
      tab: r.tab,
      category: r.category,
      title: r.title,
      amount: r.amount,
      isPaid: r.is_paid,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })) as FinanceItem[];
  } catch (e) {
    console.error('[FinanceItems] getFinanceItems error:', e);
    return [];
  }
}

export async function upsertFinanceItem(
  userId: number,
  data: { id?: number; tab: string; category: string; title: string; amount: string }
): Promise<FinanceItem | null> {
  const db = await getDb();
  if (!db) return null;
  try {
    if (data.id) {
      // UPDATE
      await db.execute(
        sql`UPDATE finance_items SET title = ${data.title}, category = ${data.category}, amount = ${data.amount}::numeric, updated_at = NOW()
            WHERE id = ${data.id} AND user_id = ${userId}`
      );
      const rows = await db.execute(
        sql`SELECT id, user_id, tab, category, title, amount::text as amount, is_paid, created_at, updated_at FROM finance_items WHERE id = ${data.id} AND user_id = ${userId}`
      );
      const r = ((rows as any).rows || (rows as any))[0];
      return r ? { id: Number(r.id), userId: Number(r.user_id), tab: r.tab, category: r.category, title: r.title, amount: r.amount, isPaid: r.is_paid, createdAt: r.created_at, updatedAt: r.updated_at } as FinanceItem : null;
    } else {
      // INSERT
      const rows = await db.execute(
        sql`INSERT INTO finance_items (user_id, tab, category, title, amount) VALUES (${userId}, ${data.tab}, ${data.category}, ${data.title}, ${data.amount}::numeric) RETURNING id, user_id, tab, category, title, amount::text as amount, is_paid, created_at, updated_at`
      );
      const r = ((rows as any).rows || (rows as any))[0];
      return r ? { id: Number(r.id), userId: Number(r.user_id), tab: r.tab, category: r.category, title: r.title, amount: r.amount, isPaid: r.is_paid, createdAt: r.created_at, updatedAt: r.updated_at } as FinanceItem : null;
    }
  } catch (e) {
    console.error('[FinanceItems] upsertFinanceItem error:', e);
    return null;
  }
}

export async function toggleFinanceItemPaid(userId: number, id: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  try {
    const rows = await db.execute(
      sql`UPDATE finance_items SET is_paid = NOT is_paid, updated_at = NOW() WHERE id = ${id} AND user_id = ${userId} RETURNING id`
    );
    return (((rows as any).rows ?? rows) as unknown[]).length > 0;
  } catch (e) {
    console.error('[FinanceItems] toggleFinanceItemPaid error:', e);
    return false;
  }
}

export async function deleteFinanceItem(userId: number, id: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  try {
    const rows = await db.execute(
      sql`DELETE FROM finance_items WHERE id = ${id} AND user_id = ${userId} RETURNING id`
    );
    return (((rows as any).rows ?? rows) as unknown[]).length > 0;
  } catch (e) {
    console.error('[FinanceItems] deleteFinanceItem error:', e);
    return false;
  }
}
