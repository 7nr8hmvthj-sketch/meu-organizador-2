import { useState, useMemo, useRef } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ChevronLeft, ChevronRight, Calendar as CalendarIcon, Pencil, Trash2, Plus, Tags, DollarSign, Building } from "lucide-react";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import CategoryManager from "./CategoryManager";
import WorkplaceManager from "../components/WorkplaceManager";
import { UnlinkedRateManager } from "../components/UnlinkedRateManager";
import FinancialDashboard from "../components/FinancialDashboard";
import { MobileCalendar } from "@/components/MobileCalendar";
import { ShiftDividerDialog } from "@/components/ShiftDividerDialog";
import { format, startOfMonth, endOfMonth, eachDayOfInterval, isSameMonth, isToday, addMonths, subMonths, getDay, getDate } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toast } from "sonner";
import { normalizeDateKey } from "@/lib/dateUtils";
import { getEventColor, getEventLabel, getEventIndicator, isShiftEvent } from "@/lib/eventUtils";

// Tipos globais fixos (sempre visíveis para todos)
const GLOBAL_EVENT_TYPES = [
  { value: "Porta", label: "Porta" },
  { value: "Observação", label: "Observação" },
  { value: "Enfermaria", label: "Enfermaria" },
  { value: "Sala de Emergência", label: "Sala de Emergência" },
  { value: "Home Care", label: "Home Care" },
  { value: "Personalizado", label: "Personalizado" },
];

// --- CALCULADOR DE HORAS ZN (ciclo do workplace Zona Norte) ---
// O ciclo termina em cycleEndDay do mês de targetDate e começa em cycleStartDay (mês anterior quando start > end).
function calculateZNHours(events: any[], targetDate: Date, workplacesSummary?: any[]): number {
  const znWorkplace = workplacesSummary?.find((w: any) => (w.name || "").toLowerCase().includes("zona norte"));
  if (!znWorkplace) return 0;

  const startDay = Number(znWorkplace.cycleStartDay) || 1;
  const year = targetDate.getFullYear();
  const month = targetDate.getMonth();
  const endDay = Math.min(Number(znWorkplace.cycleEndDay) || 31, new Date(year, month + 1, 0).getDate());

  const startRef = startDay > endDay ? new Date(year, month - 1, startDay) : new Date(year, month, startDay);
  const endRef = new Date(year, month, endDay);
  const startKey = normalizeDateKey(startRef);
  const endKey = normalizeDateKey(endRef);

  let totalHours = 0;

  events.forEach(event => {
    if (event.isCancelled || event.isPassed) return;
    if (event.workplaceId !== znWorkplace.id) return;

    const eventKey = normalizeDateKey(event.date);
    if (!eventKey || eventKey < startKey || eventKey > endKey) return;

    if (event.startTime && event.endTime) {
      const [startH, startM] = event.startTime.split(':').map(Number);
      const [endH, endM] = event.endTime.split(':').map(Number);
      if ([startH, startM, endH, endM].some(Number.isNaN)) return;
      const startMins = startH * 60 + startM;
      let endMins = endH * 60 + endM;

      if (endMins <= startMins) endMins += 1440;
      totalHours += (endMins - startMins) / 60;
    }
  });
  return totalHours;
}

export default function CalendarPage() {
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [showAddTrainingModal, setShowAddTrainingModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showAddEventModal, setShowAddEventModal] = useState(false);

  const [showShiftDivider, setShowShiftDivider] = useState(false);
  
  const [deleteMode, setDeleteMode] = useState<'single' | 'future' | 'all'>('single');

  const [trainingType, setTrainingType] = useState<string>("");
  const [trainingTime, setTrainingTime] = useState<string>("");
  const [trainingDescription, setTrainingDescription] = useState<string>("");
  
  const [eventType, setEventType] = useState<string>("");
  const [customEventType, setCustomEventType] = useState<string>("");
  const [eventDescription, setEventDescription] = useState<string>("");
  
  // Adições de Estado para Workplace
  const [workplaceId, setWorkplaceId] = useState<number | "">("");
  
  const [editingEvent, setEditingEvent] = useState<{ id: number; type: string; description: string | null; createdBy?: string | null; date?: string; isPassed?: boolean; workplaceId?: number | null } | null>(null);
  const [eventToDelete, setEventToDelete] = useState<{ id: number; type: string } | null>(null);
  const [isPassed, setIsPassed] = useState(false);
  
  const [isRecurring, setIsRecurring] = useState(false);
  const [recurrenceType, setRecurrenceType] = useState<"weekly" | "monthly">("weekly");
  const [monthlyOccurrences, setMonthlyOccurrences] = useState<number[]>([1, 2, 3, 4, 5]);
  const [recurrenceEndDate, setRecurrenceEndDate] = useState(() => `${new Date().getFullYear()}-12-31`);
  
  const [startTime, setStartTime] = useState<string>("");
  const [endTime, setEndTime] = useState<string>("");
  const [eventValue, setEventValue] = useState<string>("");
  const [viewMode, setViewMode] = useState<'text' | 'dots'>('text');
  
  const [showCategoryManager, setShowCategoryManager] = useState(false);
  const [showWorkplaceManager, setShowWorkplaceManager] = useState(false);
  const [showUnlinkedManager, setShowUnlinkedManager] = useState(false);
  const [showFinanceModal, setShowFinanceModal] = useState(false);
  const [financialDate, setFinancialDate] = useState<Date>(() => new Date());

  const resetForm = () => {
    setEventType("");
    setCustomEventType("");
    setStartTime("");
    setEndTime("");
    setEventDescription("");
    setEventValue("");
    setIsPassed(false);
    setWorkplaceId("");
    setIsRecurring(false);
    setEditingEvent(null);
    setTrainingType("");
    setTrainingTime("");
    setTrainingDescription("");
  };

  const { data: dbCategories = [] } = trpc.categories.list.useQuery();

  const EVENT_TYPES = useMemo(() => {
    const types = [...GLOBAL_EVENT_TYPES];
    const seenValues = new Set(GLOBAL_EVENT_TYPES.map(g => g.value.toLowerCase()));
    dbCategories.forEach((cat: any) => {
      const catUserId = cat.userId ?? cat.userid;
      const nameLower = (cat.name || "").toLowerCase();
      if (catUserId && !seenValues.has(nameLower)) {
        seenValues.add(nameLower);
        const persoIdx = types.findIndex(t => t.value === "Personalizado");
        if (persoIdx >= 0) {
          types.splice(persoIdx, 0, { value: cat.name, label: cat.name });
        } else {
          types.push({ value: cat.name, label: cat.name });
        }
      }
    });
    return types;
  }, [dbCategories]);

  const { data: rawEvents = [] } = trpc.events.list.useQuery();
  const { data: authData } = trpc.auth.checkSimpleAuth.useQuery();
  const utils = trpc.useUtils();

  const isTrainer = authData?.user?.role === "trainer";
  const isAdmin = authData?.user?.role === "admin";

  const { data: workplaces = [] } = trpc.workplaces.list.useQuery(undefined, {
    enabled: Boolean(authData?.user) && !isTrainer,
  });

  // Privacidade: trainers não veem lembretes (reforçado também no backend)
  const allEvents = useMemo(() => {
    if (!isTrainer) return rawEvents;
    return rawEvents.filter((e: any) => !(e.type || "").toLowerCase().includes("lembrete"));
  }, [rawEvents, isTrainer]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, any[]>();
    allEvents.forEach((event: any) => {
      const key = normalizeDateKey(event.date);
      const list = map.get(key);
      if (list) list.push(event);
      else map.set(key, [event]);
    });
    return map;
  }, [allEvents]);

  const calendarDays = useMemo(() => {
    const start = startOfMonth(currentMonth);
    const end = endOfMonth(currentMonth);
    return eachDayOfInterval({ start, end });
  }, [currentMonth]);

  const createEventMutation = trpc.events.create.useMutation({
    onSuccess: () => {
      utils.events.list.invalidate();
      utils.workplaces.getMonthlySummary.invalidate();
      toast.success("Evento criado com sucesso");
      resetForm();
      setShowAddEventModal(false);
      setShowAddTrainingModal(false);
    },
    onError: (error) => {
      toast.error(`Erro: ${error.message}`);
    },
  });

  const updateEventMutation = trpc.events.update.useMutation({
    onSuccess: () => {
      utils.events.list.invalidate();
      utils.workplaces.getMonthlySummary.invalidate();
      toast.success("Evento atualizado com sucesso");
      resetForm();
      setShowEditModal(false);
    },
    onError: (error) => {
      toast.error(`Erro: ${error.message}`);
    },
  });

  const createManyMutation = trpc.events.createMany.useMutation({
    onSuccess: (created) => {
      utils.events.list.invalidate();
      utils.workplaces.getMonthlySummary.invalidate();
      toast.success(`${created.length} evento(s) criado(s) com sucesso`);
      resetForm();
      setShowAddEventModal(false);
    },
    onError: (error) => {
      toast.error(`Erro ao criar eventos: ${error.message}`);
    },
  });

  const deleteEventMutation = trpc.events.delete.useMutation({
    onSuccess: (deletedEvents) => {
      utils.events.list.invalidate();
      utils.workplaces.getMonthlySummary.invalidate();
      toast.success(`Plantão(ões) excluído(s).`, {
        action: {
          label: 'Desfazer',
          onClick: () => {
            // createMany não suporta isPassed/passedReason; value é preservado
            const payload = deletedEvents.map((ev: any) => ({
              date: normalizeDateKey(ev.date),
              type: ev.type,
              description: ev.description || undefined,
              startTime: ev.startTime || undefined,
              endTime: ev.endTime || undefined,
              color: ev.color || undefined,
              isShift: ev.isShift,
              workplaceId: ev.workplaceId || undefined,
              value: ev.value != null && ev.value !== "" && !Number.isNaN(Number(ev.value)) ? Number(ev.value) : undefined,
            }));
            createManyMutation.mutate(payload);
          }
        },
        duration: 6000,
      });
      setShowDeleteConfirm(false);
      setEventToDelete(null);
    },
    onError: (error) => {
      toast.error(`Erro: ${error.message}`);
    },
  });

  // Gera array de datas para eventos recorrentes (comparação por chave YYYY-MM-DD)
  const generateRecurringDates = (startDate: Date): string[] => {
    const dates: string[] = [];
    const endKey = normalizeDateKey(recurrenceEndDate) || `${startDate.getFullYear()}-12-31`;
    let cursor = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());

    while (format(cursor, "yyyy-MM-dd") <= endKey) {
      if (recurrenceType === "weekly") {
        dates.push(format(cursor, "yyyy-MM-dd"));
      } else {
        // Mensal: avança semana a semana mas filtra pela semana do mês (1-5)
        const weekOfMonth = Math.ceil(cursor.getDate() / 7);
        if (monthlyOccurrences.includes(weekOfMonth)) {
          dates.push(format(cursor, "yyyy-MM-dd"));
        }
      }
      cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 7);
    }
    return dates;
  };

  const handleAddEvent = () => {
    if (!selectedDate || !eventType) {
      toast.error("Selecione uma data e tipo de evento");
      return;
    }

    const dateStr = format(selectedDate, "yyyy-MM-dd");
    const type = eventType === "Personalizado" ? customEventType : eventType;

    if (!type.trim()) {
      toast.error("Digite o tipo de evento personalizado");
      return;
    }

    const wpId = workplaceId ? Number(workplaceId) : undefined;
    const basePayload = {
      type,
      description: eventDescription ? eventDescription.trim() : undefined,
      startTime: startTime || undefined,
      endTime: endTime || undefined,
      isShift: isShiftEvent(type, wpId),
      workplaceId: wpId,
      value: eventValue ? Number(eventValue) : undefined,
    };

    if (!isRecurring) {
      createEventMutation.mutate({ ...basePayload, date: dateStr });
    } else {
      const dates = generateRecurringDates(selectedDate);
      if (dates.length === 0) {
        toast.error("Nenhuma data gerada. Verifique a data de término.");
        return;
      }
      const batch = dates.map((d) => ({ ...basePayload, date: d }));
      createManyMutation.mutate(batch);
    }
  };

  const handleUpdateEvent = () => {
    if (!editingEvent) return;

    const type = eventType === "Personalizado" ? customEventType : eventType;
    if (!type.trim()) {
      toast.error("Digite o tipo de evento personalizado");
      return;
    }

    const wpId = workplaceId ? Number(workplaceId) : null;

    updateEventMutation.mutate({
      id: editingEvent.id,
      type,
      description: eventDescription ? eventDescription.trim() : undefined,
      startTime: startTime || undefined,
      endTime: endTime || undefined,
      // isPassed só pode ser alterado por admin (o backend rejeita os demais)
      ...(isAdmin ? { isPassed } : {}),
      workplaceId: wpId,
      value: eventValue ? Number(eventValue) : null,
    });
  };

  const handleDeleteEvent = () => {
    if (!eventToDelete) return;

    deleteEventMutation.mutate({
      id: eventToDelete.id,
      mode: deleteMode,
    });
  };

  const handleEditEventClick = (event: any) => {
    setEditingEvent(event);
    const knownType = EVENT_TYPES.some(t => t.value === event.type);
    setEventType(knownType ? event.type : "Personalizado");
    setCustomEventType(event.type);
    setEventDescription(event.description ?? "");
    setStartTime(event.startTime ?? "");
    setEndTime(event.endTime ?? "");
    setIsPassed(event.isPassed || false);
    setWorkplaceId(event.workplaceId ?? "");
    setEventValue(event.value ? String(event.value) : "");
    setShowEditModal(true);
  };

  const handleDeleteClick = (event: any) => {
    setEventToDelete(event);
    setDeleteMode("single");
    setShowDeleteConfirm(true);
  };

  const handleAddTraining = () => {
    if (!selectedDate || !trainingType) {
      toast.error("Selecione uma data e tipo de treinamento");
      return;
    }

    const dateStr = format(selectedDate, "yyyy-MM-dd");

    createEventMutation.mutate({
      date: dateStr,
      type: trainingType,
      description: trainingDescription || undefined,
      startTime: trainingTime || undefined,
      isShift: false,
    });
  };

  const dayEventsRef = useRef<HTMLDivElement>(null);

  const handleDayClick = (day: Date) => {
    setSelectedDate(day);
    if (isTrainer) setShowAddTrainingModal(true);
    // Desktop: scroll para a lista de eventos inline
    setTimeout(() => {
      dayEventsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 50);
  };

  const handleNavigateMonth = (direction: "prev" | "next") => {
    setCurrentMonth(direction === "prev" ? subMonths(currentMonth, 1) : addMonths(currentMonth, 1));
  };

  // Faturamento visível para todos os admins e users (não trainers)
  const isRestrictedUser = isTrainer;

  return (
    <div className="w-full max-w-full -mt-6 lg:-mt-12 space-y-4 animate-in fade-in duration-500 pb-10">
      {/* Header */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <CalendarIcon className="w-6 h-6 shrink-0 text-primary" />
          <h1 className="text-2xl font-bold truncate text-primary">Agenda Mensal</h1>
        </div>

          <div className="flex items-center gap-1 shrink-0">
            {!isRestrictedUser && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowFinanceModal(true)}
                className="px-2"
                title="Faturamento"
              >
                <DollarSign className="w-4 h-4" />
                <span className="hidden sm:inline ml-1">Faturamento</span>
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowCategoryManager(true)}
              className="px-2"
              title="Categorias"
            >
              <Tags className="w-4 h-4" />
              <span className="hidden sm:inline ml-1">Categorias</span>
            </Button>
            {/* CSV button hidden for now */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowShiftDivider(true)}
              className="px-2 font-bold"
              title="Divisor de Plantões"
            >
              ÷
            </Button>
          </div>
        </div>

      {/* Main Content */}
      <div>
        {/* Mobile Calendar */}
        <div className="block md:hidden">
        <MobileCalendar
          currentMonth={currentMonth}
          days={calendarDays}
          startDayOfWeek={getDay(startOfMonth(currentMonth))}
          selectedDate={selectedDate}
          eventsByDate={eventsByDate}
          selectedDateEvents={selectedDate ? (eventsByDate.get(normalizeDateKey(selectedDate)) || []) : []}
          isTrainer={isTrainer}
          onDayClick={(day) => { setSelectedDate(day); }}
          onAddEvent={() => (isTrainer ? setShowAddTrainingModal(true) : setShowAddEventModal(true))}
          onEditEvent={handleEditEventClick}
          onDeleteEvent={handleDeleteClick}
          onTodayClick={() => { setCurrentMonth(new Date()); setSelectedDate(new Date()); }}
          onPrevMonth={() => setCurrentMonth(subMonths(currentMonth, 1))}
          onNextMonth={() => setCurrentMonth(addMonths(currentMonth, 1))}
          normalizeDateKey={normalizeDateKey}
        />
        </div>

        {/* Desktop Calendar Header */}
        <div className="hidden md:flex items-center justify-between gap-4 w-full mb-4">
          <Button variant="ghost" size="icon" className="h-10 w-10 flex-shrink-0" onClick={() => setCurrentMonth(subMonths(currentMonth, 1))}><ChevronLeft className="w-5 h-5" /></Button>
          <h2 className="text-lg font-semibold capitalize flex-1 text-center whitespace-nowrap overflow-hidden text-ellipsis">{format(currentMonth, "MMMM yyyy", { locale: ptBR })}</h2>
          <div className="flex items-center bg-muted/50 rounded-md p-0.5 mx-2">
            <Button variant={viewMode === "text" ? "default" : "ghost"} size="sm" className="h-6 text-[10px] px-2" onClick={() => setViewMode("text")}>Texto</Button>
            <Button variant={viewMode === "dots" ? "default" : "ghost"} size="sm" className="h-6 text-[10px] px-2" onClick={() => setViewMode("dots")}>Bolinhas</Button>
          </div>
          <div className="flex gap-2 items-center">
            <Button variant="outline" size="sm" onClick={() => setShowShiftDivider(true)} title="Divisor de Plantões">
              <span className="hidden sm:inline">Dividir Plantão</span>
              <span className="sm:hidden font-bold">÷ Horas</span>
            </Button>
            <Button variant="ghost" size="icon" className="h-10 w-10 flex-shrink-0" onClick={() => setCurrentMonth(addMonths(currentMonth, 1))}><ChevronRight className="w-5 h-5" /></Button>
          </div>
        </div>

        {/* Calendar Grid - Desktop Only */}
        <div className="hidden md:block bg-white dark:bg-background rounded-xl p-3 border border-slate-200 dark:border-slate-700">
          {/* Day Headers */}
          <div className="grid grid-cols-7 gap-1.5 mb-2">
            {["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"].map((day) => (
              <div key={day} className="text-center text-xs font-bold text-slate-500 dark:text-slate-400 uppercase py-1">
                {day}
              </div>
            ))}
          </div>

          {/* Day Grid */}
          <div className="grid grid-cols-7 gap-1.5 mb-4">
            {Array.from({ length: getDay(startOfMonth(currentMonth)) }).map((_, i) => (
              <div key={`empty-${i}`} className="min-h-[100px] lg:min-h-[13vh] bg-slate-100 dark:bg-slate-800/30 rounded-lg border border-slate-200 dark:border-slate-700/40" />
            ))}
            {calendarDays.map((day) => {
              const dayKey = normalizeDateKey(day);
              const dayEvents = eventsByDate.get(dayKey) || [];
              const dayNumber = getDate(day);
              const closingWorkplaces = workplaces.filter((wp: any) => wp.cycleEndDay === dayNumber);
              const znWorkplace = workplaces.find((wp: any) => (wp.name || "").toLowerCase().includes("zona norte"));

              return (
                <button
                  key={dayKey}
                  onClick={() => handleDayClick(day)}
                  className={`relative min-h-[100px] lg:min-h-[13vh] flex flex-col items-center justify-start pt-2 rounded-lg text-sm font-semibold transition-all border ${
                    isToday(day)
                      ? "bg-primary/15 border-primary/60 ring-2 ring-primary/30 text-primary shadow-sm"
                      : selectedDate && normalizeDateKey(selectedDate) === dayKey
                        ? "bg-slate-200 dark:bg-slate-700 border-slate-400 dark:border-slate-500 shadow-md text-foreground"
                        : "bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-foreground hover:bg-slate-200 dark:hover:bg-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600 hover:shadow-sm"
                  } ${!isSameMonth(day, currentMonth) ? "opacity-30" : ""}`}
                >
                  <span className={`text-sm font-bold ${isToday(day) ? "text-primary" : ""}`}>{format(day, "d")}</span>
                  
                  {viewMode === 'dots' ? (
                    <div className="flex flex-wrap justify-center gap-[3px] mt-1 px-1">
                      {dayEvents.slice(0, 6).map((e: any) => {
                        const indicator = getEventIndicator(e, "dot");
                        return (
                          <div
                            key={e.id}
                            className={`w-2 h-2 rounded-full ${indicator.className} ${e.isPassed ? "opacity-40" : ""}`}
                            style={indicator.style}
                            title={getEventLabel({type: e.type, description: e.description})}
                          />
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-0.5 w-full px-1 mt-1 overflow-hidden">
                      {dayEvents.slice(0, 4).map((e: any) => {
                        const customColor = e.color && e.color !== "default" && !String(e.color).startsWith("#") ? e.color : null;
                        const baseColorClasses = customColor ? (e.isPassed ? "opacity-50 " + customColor : customColor) : getEventColor(e.type, e.isPassed);
                        return (
                          <div key={e.id} className={`text-[9px] px-1 py-0.5 rounded-sm truncate w-full border-l-4 text-left font-medium ${baseColorClasses} ${e.isPassed ? "line-through opacity-60" : ""}`}>
                            {e.startTime && <span className="font-extrabold mr-0.5">{e.startTime}</span>}
                            {getEventLabel({type: e.type, description: e.description}, Boolean(e.startTime))}
                          </div>
                        );
                      })}
                      {dayEvents.length > 4 && (
                        <span className="text-[8px] text-muted-foreground text-center">+{dayEvents.length - 4}</span>
                      )}
                    </div>
                  )}
                  {/* Legenda de Horas ZN no dia de fechamento do ciclo */}
                  {znWorkplace && dayNumber === Math.min(znWorkplace.cycleEndDay || 31, getDate(endOfMonth(day))) && (() => {
                    const znH = calculateZNHours(allEvents, day, workplaces);
                    return znH > 0 ? (
                      <div className="absolute top-0.5 right-0.5">
                        <span className="text-[7px] font-bold text-amber-700 bg-amber-100 border border-amber-300 rounded px-0.5 py-0" title={`Total de horas ZN do ciclo (dia ${znWorkplace.cycleStartDay} ao ${znWorkplace.cycleEndDay})`}>
                          {Number.isInteger(znH) ? znH : znH.toFixed(1)}h ZN
                        </span>
                      </div>
                    ) : null;
                  })()}
                  {/* Badge de Fechamento de Ciclo */}
                  {closingWorkplaces.length > 0 && (
                    <div className="absolute bottom-0.5 left-0.5 right-0.5">
                      {closingWorkplaces.slice(0, 1).map((wp: any) => (
                        <span key={wp.id} className="block text-[7px] leading-tight font-bold text-amber-700 bg-amber-100 border border-amber-300 rounded px-0.5 py-0 truncate text-center" title={`Fechamento: ${wp.name}`}>
                          💰 {wp.name.length > 6 ? wp.name.slice(0, 6) : wp.name}
                        </span>
                      ))}
                    </div>
                  )}
                </button>
              );
            })}
          </div>


        </div>

        {/* Eventos do Dia Selecionado - Inline (Desktop) */}
        <div ref={dayEventsRef} className="hidden md:block border-t pt-4 mt-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold">
              {selectedDate
                ? format(selectedDate, "dd 'de' MMMM", { locale: ptBR })
                : "Selecione um dia"}
            </h3>
            {!isTrainer && selectedDate && (
              <Button size="sm" onClick={() => setShowAddEventModal(true)}>
                <Plus className="w-4 h-4 mr-1" /> Novo Evento
              </Button>
            )}
          </div>
          <div className="space-y-2 max-h-[50vh] overflow-y-auto">
            {(() => {
              const dayKey = selectedDate ? normalizeDateKey(selectedDate) : "";
              const dayEvents = dayKey ? (eventsByDate.get(dayKey) || []) : [];
              if (!selectedDate) return <p className="text-center text-muted-foreground text-sm py-4">Clique num dia para ver os eventos.</p>;
              if (dayEvents.length === 0) return <p className="text-center text-muted-foreground text-sm py-4">Sem eventos neste dia.</p>;
              return dayEvents.map((event: any) => {
                const indicator = getEventIndicator(event, "bar");
                const hasValue = Number(event.value) > 0 && !Number.isNaN(Number(event.value));
                return (
                  <div key={event.id} className="flex shadow-sm rounded-md bg-card border overflow-hidden">
                    <div className={`w-3 shrink-0 ${indicator.className} ${event.isPassed ? "opacity-50" : ""}`} style={indicator.style}></div>
                    <div className={`flex-1 p-3 flex justify-between items-center ${event.isPassed ? "opacity-60" : ""}`}>
                      <div className="flex-1 pr-2">
                        {event.startTime && (
                          <div className="text-[11px] text-muted-foreground font-medium mb-0.5">
                            {event.startTime} {event.endTime ? `- ${event.endTime}` : ""}
                          </div>
                        )}
                        <div className="text-sm font-bold text-foreground leading-tight">
                          {event.description && event.description.length > 2 && event.description !== event.type
                            ? event.description
                            : event.type}
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          {event.type} {event.isPassed && "(Repassado)"}
                          {hasValue && <span className="ml-2 text-emerald-600 dark:text-emerald-400 font-semibold">R$ {Number(event.value).toFixed(2).replace('.', ',')}</span>}
                        </div>
                      </div>
                      {!isTrainer && (
                        <div className="flex gap-2 shrink-0">
                          <Button variant="ghost" size="icon" className="h-8 w-8 bg-muted/50" onClick={() => handleEditEventClick(event)}>
                            <Pencil className="w-3.5 h-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-8 w-8 bg-red-50 dark:bg-red-900/20 text-red-500 hover:text-red-700" onClick={() => handleDeleteClick(event)}>
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              });
            })()}
          </div>
        </div>
      </div>

      {/* Financial Modal */}
      <Dialog open={showFinanceModal} onOpenChange={setShowFinanceModal}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Painel Financeiro</DialogTitle>
          </DialogHeader>
          
          {/* Navegação de mês do painel financeiro */}
          <div className="flex items-center justify-between mb-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setFinancialDate(prev => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))}
            >
              &#8249; Mês anterior
            </Button>
            <span className="text-sm font-semibold text-muted-foreground">
              {String(financialDate.getMonth() + 1).padStart(2, '0')}/{financialDate.getFullYear()}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setFinancialDate(prev => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))}
            >
              Próximo mês &#8250;
            </Button>
          </div>
          <FinancialDashboard targetDate={financialDate} />

          <DialogFooter className="flex gap-2 justify-end">
            <Button
              variant="outline"
              onClick={() => setShowWorkplaceManager(true)}
            >
              <Building className="w-4 h-4 mr-1" />
              Locais de Trabalho
            </Button>
            <Button
              variant="outline"
              onClick={() => setShowUnlinkedManager(true)}
            >
              <DollarSign className="w-4 h-4 mr-1" />
              Plantões Avulsos
            </Button>
            <Button onClick={() => setShowFinanceModal(false)}>
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Workplace Manager */}
      <WorkplaceManager
        open={showWorkplaceManager}
        onOpenChange={setShowWorkplaceManager}
      />

      {/* Unlinked Rate Manager */}
      <UnlinkedRateManager
        open={showUnlinkedManager}
        onOpenChange={setShowUnlinkedManager}
      />

      {/* Category Manager Dialog */}
      <Dialog open={showCategoryManager} onOpenChange={setShowCategoryManager}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Gerenciador de Categorias</DialogTitle>
          </DialogHeader>
          <CategoryManager open={showCategoryManager} onOpenChange={setShowCategoryManager} />
        </DialogContent>
      </Dialog>

      {/* Add Event Modal */}
      <Dialog open={showAddEventModal} onOpenChange={setShowAddEventModal}>
        <DialogContent className="max-w-[95vw] sm:max-w-md max-h-[90vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle>Adicionar Evento</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2 max-h-[70vh] overflow-y-auto px-2 flex-1">
            <div>
              <Label>Tipo de Evento</Label>
              <Select value={eventType} onValueChange={setEventType}>
                <SelectTrigger>
                  <SelectValue placeholder="Selecione..." />
                </SelectTrigger>
                <SelectContent>
                  {EVENT_TYPES.map((type) => (
                    <SelectItem key={type.value} value={type.value}>
                      {type.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {eventType === "Personalizado" && (
              <div>
                <Label>Nome Personalizado</Label>
                <Input
                  value={customEventType}
                  onChange={(e) => setCustomEventType(e.target.value)}
                  placeholder="Ex: Pilates"
                />
              </div>
            )}

            <div>
              <Label>Descrição (opcional)</Label>
              <Textarea
                value={eventDescription}
                onChange={(e) => setEventDescription(e.target.value)}
                placeholder="Adicione detalhes..."
              />
            </div>

            {/* Local de Trabalho — oculto para trainers (eventos delas são treinos, não plantões) */}
            {!isTrainer && (
              <div>
                <Label>Local de Trabalho (opcional)</Label>
                <Select
                  value={workplaceId ? String(workplaceId) : ""}
                  onValueChange={(val) => setWorkplaceId(val ? Number(val) : "")}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Nenhum" />
                  </SelectTrigger>
                  <SelectContent>
                    {workplaces.map((wp: any) => (
                      <SelectItem key={wp.id} value={String(wp.id)}>
                        {wp.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* Horário com botões rápidos */}
            <div className="space-y-3 w-full">
              <div className="w-full">
                <label className="text-xs text-muted-foreground mb-2 block font-medium">Horários Rápidos (Plantões)</label>
                <div className="flex flex-wrap gap-2 mb-4">
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("07:00"); setEndTime("13:00"); }}>7-13</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("13:00"); setEndTime("19:00"); }}>13-19</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("19:00"); setEndTime("01:00"); }}>19-01</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("19:00"); setEndTime("07:00"); }}>19-07</Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => { setStartTime(""); setEndTime(""); }}>Limpar</Button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 w-full border-t pt-3">
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Início Manual</label>
                  <Input type="time" value={startTime} onChange={e => setStartTime(e.target.value)} className="w-full" />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Fim Manual</label>
                  <Input type="time" value={endTime} onChange={e => setEndTime(e.target.value)} className="w-full" />
                </div>
              </div>
            </div>

            {/* Recorrência */}
            <div className="border-t pt-3">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="isRecurring"
                  checked={isRecurring}
                  onChange={(e) => setIsRecurring(e.target.checked)}
                  className="w-4 h-4 accent-primary"
                />
                <Label htmlFor="isRecurring" className="cursor-pointer font-medium">Repetir Evento</Label>
              </div>

              {isRecurring && (
                <div className="mt-3 space-y-3 pl-1">
                  <div>
                    <Label className="text-xs text-muted-foreground mb-1 block">Frequência</Label>
                    <Select value={recurrenceType} onValueChange={(v) => setRecurrenceType(v as "weekly" | "monthly")}>
                      <SelectTrigger className="h-8">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="weekly">Semanal (todo semana)</SelectItem>
                        <SelectItem value="monthly">Mensal (semanas específicas)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {recurrenceType === "monthly" && (
                    <div>
                      <Label className="text-xs text-muted-foreground mb-1 block">Semanas do mês</Label>
                      <div className="flex gap-1">
                        {[1, 2, 3, 4, 5].map((week) => (
                          <button
                            key={week}
                            type="button"
                            onClick={() => {
                              setMonthlyOccurrences((prev) =>
                                prev.includes(week)
                                  ? prev.filter((w) => w !== week)
                                  : [...prev, week].sort()
                              );
                            }}
                            className={`w-8 h-8 rounded text-xs font-semibold border transition-colors ${
                              monthlyOccurrences.includes(week)
                                ? "bg-primary text-primary-foreground border-primary"
                                : "bg-muted text-muted-foreground border-border hover:bg-muted/80"
                            }`}
                          >
                            {week}ª
                          </button>
                        ))}
                      </div>
                      <p className="text-[10px] text-muted-foreground mt-1">Selecione as semanas em que o evento ocorre</p>
                    </div>
                  )}

                  <div>
                    <Label className="text-xs text-muted-foreground mb-1 block">Repetir até</Label>
                    <Input
                      type="date"
                      value={recurrenceEndDate}
                      onChange={(e) => setRecurrenceEndDate(e.target.value)}
                      className="h-8"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAddEventModal(false)}>
              Cancelar
            </Button>
            <Button
              onClick={handleAddEvent}
              disabled={createEventMutation.isPending || createManyMutation.isPending}
            >
              Criar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Event Modal */}
      <Dialog open={showEditModal} onOpenChange={setShowEditModal}>
        <DialogContent className="max-w-[95vw] sm:max-w-md max-h-[90vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle>Editar Evento</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2 max-h-[70vh] overflow-y-auto px-2 flex-1">
            <div>
              <Label>Tipo</Label>
              <Select value={eventType} onValueChange={setEventType}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EVENT_TYPES.map((type) => (
                    <SelectItem key={type.value} value={type.value}>
                      {type.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {eventType === "Personalizado" && (
              <div>
                <Label>Nome Personalizado</Label>
                <Input
                  value={customEventType}
                  onChange={(e) => setCustomEventType(e.target.value)}
                />
              </div>
            )}

            <div>
              <Label>Descrição</Label>
              <Textarea
                value={eventDescription}
                onChange={(e) => setEventDescription(e.target.value)}
              />
            </div>

            {isAdmin && (
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="isPassed"
                  checked={isPassed}
                  onChange={(e) => setIsPassed(e.target.checked)}
                />
                <Label htmlFor="isPassed">Marcar como Passado/Repassado</Label>
              </div>
            )}

            {/* Local de Trabalho — oculto para trainers */}
            {!isTrainer && (
              <div>
                <Label>Local de Trabalho</Label>
                <Select
                  value={workplaceId ? String(workplaceId) : ""}
                  onValueChange={(val) => setWorkplaceId(val ? Number(val) : "")}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Nenhum" />
                  </SelectTrigger>
                  <SelectContent>
                    {workplaces.map((wp: any) => (
                      <SelectItem key={wp.id} value={String(wp.id)}>
                        {wp.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* Horário com botões rápidos */}
            <div className="space-y-3 w-full">
              <div className="w-full">
                <label className="text-xs text-muted-foreground mb-2 block font-medium">Horários Rápidos (Plantões)</label>
                <div className="flex flex-wrap gap-2 mb-4">
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("07:00"); setEndTime("13:00"); }}>7-13</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("13:00"); setEndTime("19:00"); }}>13-19</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("19:00"); setEndTime("01:00"); }}>19-01</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("19:00"); setEndTime("07:00"); }}>19-07</Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => { setStartTime(""); setEndTime(""); }}>Limpar</Button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 w-full border-t pt-3">
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Início Manual</label>
                  <Input type="time" value={startTime} onChange={e => setStartTime(e.target.value)} className="w-full" />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Fim Manual</label>
                  <Input type="time" value={endTime} onChange={e => setEndTime(e.target.value)} className="w-full" />
                </div>
              </div>
            </div>

            <div>
              <Label>Valor do Plantão - R$ (opcional)</Label>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={eventValue}
                onChange={(e) => setEventValue(e.target.value)}
                placeholder="Ex: 150.00"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowEditModal(false)}>
              Cancelar
            </Button>
            <Button onClick={handleUpdateEvent} disabled={updateEventMutation.isPending}>Atualizar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirm Modal */}
      <Dialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Deletar Evento</DialogTitle>
          </DialogHeader>

          <p className="text-sm text-muted-foreground">
            Como você gostaria de deletar este evento?
          </p>

          <RadioGroup value={deleteMode} onValueChange={(val: any) => setDeleteMode(val)}>
            <div className="flex items-center gap-2">
              <RadioGroupItem value="single" id="single" />
              <Label htmlFor="single">Apenas este evento</Label>
            </div>
            <div className="flex items-center gap-2">
              <RadioGroupItem value="future" id="future" />
              <Label htmlFor="future">Este e os próximos</Label>
            </div>
            <div className="flex items-center gap-2">
              <RadioGroupItem value="all" id="all" />
              <Label htmlFor="all">Todos desta série</Label>
            </div>
          </RadioGroup>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDeleteConfirm(false)}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={handleDeleteEvent} disabled={deleteEventMutation.isPending}>
              Deletar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Training Modal */}
      <Dialog open={showAddTrainingModal} onOpenChange={setShowAddTrainingModal}>
        <DialogContent className="max-w-[95vw] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Adicionar Treinamento</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-4 max-h-[65vh] overflow-y-auto px-2">
            <div>
              <Label>Tipo de Treinamento</Label>
              <Input
                value={trainingType}
                onChange={(e) => setTrainingType(e.target.value)}
                placeholder="Ex: Musculação, Pilates"
              />
            </div>

            <div>
              <Label>Horário (opcional)</Label>
              <Input
                type="time"
                value={trainingTime}
                onChange={(e) => setTrainingTime(e.target.value)}
              />
            </div>

            <div>
              <Label>Descrição (opcional)</Label>
              <Textarea
                value={trainingDescription}
                onChange={(e) => setTrainingDescription(e.target.value)}
                placeholder="Adicione detalhes..."
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAddTrainingModal(false)}>
              Cancelar
            </Button>
            <Button onClick={handleAddTraining} disabled={createEventMutation.isPending}>Criar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ShiftDividerDialog open={showShiftDivider} onOpenChange={setShowShiftDivider} />
    </div>
  );
}
