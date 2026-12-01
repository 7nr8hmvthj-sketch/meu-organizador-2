import { useState, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ChevronLeft, ChevronRight, Pencil, Trash2, Plus } from "lucide-react";
import { format, startOfWeek, addDays, addWeeks, subWeeks, isToday } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toast } from "sonner";
import { normalizeDateKey } from "@/lib/dateUtils";
import { getEventColor, getEventLabel, getEventIndicator, extractTimeFromDescription, isShiftEvent } from "@/lib/eventUtils";
import { ShiftDividerDialog } from "@/components/ShiftDividerDialog";

// --- COMPONENT ---

// Tipos globais fixos (sempre visíveis para todos)
const GLOBAL_EVENT_TYPES = [
  { value: "Porta", label: "Porta" },
  { value: "Observação", label: "Observação" },
  { value: "Enfermaria", label: "Enfermaria" },
  { value: "Sala de Emergência", label: "Sala de Emergência" },
  { value: "Home Care", label: "Home Care" },
  { value: "Personalizado", label: "Personalizado" },
];

const isTrainingType = (type: string) => {
  const t = type.toLowerCase();
  return t.includes("musculação") || t.includes("musculacao") || t.includes("pilates");
};

export default function WeeklyCalendarPage() {
  // Começa no domingo da semana atual
  const [currentWeekStart, setCurrentWeekStart] = useState(() => {
    const today = new Date();
    return startOfWeek(today, { weekStartsOn: 0 }); // 0 = Domingo
  });
  
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [showAddTrainingModal, setShowAddTrainingModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  
  // Estados do modal moderno (espelho do CalendarPage)
  const [eventType, setEventType] = useState<string>("");
  const [customEventType, setCustomEventType] = useState<string>("");
  const [eventDescription, setEventDescription] = useState<string>("");
  const [workplaceId, setWorkplaceId] = useState<number | "">("");
  const [startTime, setStartTime] = useState<string>("");
  const [endTime, setEndTime] = useState<string>("");
  const [isPassed, setIsPassed] = useState(false);
  const [eventColor, setEventColor] = useState<string | undefined>(undefined);
  const [eventValue, setEventValue] = useState<string>("");
  
  const [editingEvent, setEditingEvent] = useState<{ id: number; type: string; description: string | null; createdBy?: string | null } | null>(null);
  const [eventToDelete, setEventToDelete] = useState<{ id: number; type: string } | null>(null);

  const [showShiftDivider, setShowShiftDivider] = useState(false);

  const { data: rawEvents = [] } = trpc.events.list.useQuery();
  const { data: authData } = trpc.auth.checkSimpleAuth.useQuery();
  const { data: dbCategories = [] } = trpc.categories.list.useQuery();
  const isTrainer = authData?.user?.role === "trainer";
  const isAdmin = authData?.user?.role === "admin";
  const currentUsername = authData?.user?.username;
  const { data: workplaces = [] } = trpc.workplaces.list.useQuery(undefined, { enabled: Boolean(authData?.user) && !isTrainer });
  const utils = trpc.useUtils();

  // Filtro de privacidade: oculta Lembretes apenas de trainers (reforçado no backend)
  const events = useMemo(() => {
    if (!isTrainer) return rawEvents;
    return rawEvents.filter(event => !(event.type || "").toLowerCase().includes("lembrete"));
  }, [rawEvents, isTrainer]);

  const invalidateEvents = () => {
    utils.events.list.invalidate();
    utils.workplaces.getMonthlySummary.invalidate();
  };

  const createEventMutation = trpc.events.create.useMutation({
    onSuccess: () => {
      toast.success("Evento adicionado!");
      invalidateEvents();
      setShowAddTrainingModal(false);
      resetForm();
    },
    onError: (error) => toast.error(`Erro: ${error.message}`),
  });

  const updateEventMutation = trpc.events.update.useMutation({
    onSuccess: () => {
      toast.success("Evento atualizado!");
      invalidateEvents();
      setShowEditModal(false);
      setEditingEvent(null);
      resetForm();
    },
    onError: (error) => toast.error(`Erro: ${error.message}`),
  });

  const deleteEventMutation = trpc.events.delete.useMutation({
    onSuccess: () => {
      toast.success("Evento excluído!");
      invalidateEvents();
      setShowDeleteConfirm(false);
      setEventToDelete(null);
    },
    onError: (error) => toast.error(`Erro: ${error.message}`),
  });

  const EVENT_TYPES = useMemo(() => {
    const types = [...GLOBAL_EVENT_TYPES];
    const globalNames = GLOBAL_EVENT_TYPES.map(g => g.value.toLowerCase());
    dbCategories.forEach((cat: any) => {
      const catUserId = cat.userId ?? cat.userid;
      if (catUserId && !globalNames.includes(cat.name.toLowerCase())) {
        types.unshift({ value: cat.name, label: cat.name });
      }
    });
    return types;
  }, [dbCategories]);

  const resetForm = () => {
    setEventType("");
    setCustomEventType("");
    setEventDescription("");
    setWorkplaceId("");
    setStartTime("");
    setEndTime("");
    setIsPassed(false);
    setEventColor(undefined);
    setEventValue("");
  };

  // Gera os 7 dias da semana (domingo a sábado)
  const weekDays = useMemo(() => {
    const days = [];
    for (let i = 0; i < 7; i++) { // 0=dom, 1=seg, 2=ter, 3=qua, 4=qui, 5=sex, 6=sáb
      days.push(addDays(currentWeekStart, i));
    }
    return days;
  }, [currentWeekStart]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, typeof events>();
    const processedIds = new Set<number>();

    if (!events) return map;

    events.forEach(e => {
      if (e.id && processedIds.has(e.id)) return;
      if (e.id) processedIds.add(e.id);

      const dateStr = normalizeDateKey(e.date);
      
      if (!map.has(dateStr)) {
        map.set(dateStr, []);
      }
      map.get(dateStr)!.push(e);
    });
    return map;
  }, [events]);

  const selectedDateEvents = useMemo(() => {
    if (!selectedDate) return [];
    const dateStr = format(selectedDate, 'yyyy-MM-dd');
    return eventsByDate.get(dateStr) || [];
  }, [selectedDate, eventsByDate]);

  // Eventos que o usuário pode editar/excluir: admin/user editam qualquer evento do dia;
  // trainer edita apenas os treinos que ele mesmo criou
  const editableEvents = useMemo(() => {
    if (isTrainer) {
      return selectedDateEvents.filter(e => e.createdBy === currentUsername && isTrainingType(e.type));
    }
    return selectedDateEvents;
  }, [selectedDateEvents, currentUsername, isTrainer]);

  const handleDayClick = (day: Date) => {
    setSelectedDate(day);
    setShowAddTrainingModal(true);
  };

  const handleAddEvent = () => {
    if (!selectedDate || !eventType) {
      toast.error("Selecione uma data e tipo de evento");
      return;
    }
    const type = eventType === "Personalizado" ? customEventType : eventType;
    if (!type.trim()) {
      toast.error("Digite o tipo de evento personalizado");
      return;
    }
    const dateStr = format(selectedDate, 'yyyy-MM-dd');
    const wpId = workplaceId ? Number(workplaceId) : undefined;
    createEventMutation.mutate({
      date: dateStr,
      type,
      description: eventDescription || undefined,
      startTime: startTime || undefined,
      endTime: endTime || undefined,
      isShift: isShiftEvent(type, wpId),
      workplaceId: wpId,
      value: eventValue ? Number(eventValue) : undefined,
    });
  };

  const handleEditClick = (event: typeof editableEvents[0]) => {
    setEditingEvent(event);
    const knownType = EVENT_TYPES.some(t => t.value === event.type);
    setEventType(knownType ? event.type : "Personalizado");
    setCustomEventType(event.type);
    setEventDescription(event.description || "");
    setStartTime(event.startTime || "");
    setEndTime(event.endTime || "");
    setWorkplaceId(event.workplaceId ?? "");
    setIsPassed(Boolean(event.isPassed));
    setEventColor(event.color || undefined);
    setEventValue(event.value && Number(event.value) > 0 ? String(event.value) : "");
    setShowAddTrainingModal(false);
    setShowEditModal(true);
  };

  const handleUpdateEvent = () => {
    if (!editingEvent || !eventType) {
      toast.error("Selecione o tipo de evento.");
      return;
    }
    const type = eventType === "Personalizado" ? customEventType : eventType;
    if (!type.trim()) {
      toast.error("Digite o tipo de evento personalizado");
      return;
    }
    updateEventMutation.mutate({
      id: editingEvent.id,
      type,
      description: eventDescription || undefined,
      startTime: startTime || undefined,
      endTime: endTime || undefined,
      color: eventColor,
      // Desvincula o local quando nenhum é selecionado
      workplaceId: workplaceId ? Number(workplaceId) : null,
      value: eventValue ? Number(eventValue) : null,
      // O backend só aceita isPassed de administradores
      ...(isAdmin ? { isPassed } : {}),
    });
  };

  const handleDeleteClick = (event: typeof editableEvents[0]) => {
    setEventToDelete({ id: event.id, type: event.type });
    setShowDeleteConfirm(true);
  };

  const confirmDelete = () => {
    if (eventToDelete) {
      deleteEventMutation.mutate({ id: eventToDelete.id });
    }
  };

  const goToToday = () => {
    setCurrentWeekStart(startOfWeek(new Date(), { weekStartsOn: 0 }));
  };

  const dayNames = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

  // Formata o período da semana para exibição
  const weekPeriod = useMemo(() => {
    const endOfWeekDate = addDays(currentWeekStart, 6); // Sábado
    const startMonth = format(currentWeekStart, "MMM", { locale: ptBR });
    const endMonth = format(endOfWeekDate, "MMM", { locale: ptBR });
    
    if (startMonth === endMonth) {
      return `${format(currentWeekStart, "d")} - ${format(endOfWeekDate, "d")} ${startMonth}`;
    }
    return `${format(currentWeekStart, "d MMM", { locale: ptBR })} - ${format(endOfWeekDate, "d MMM", { locale: ptBR })}`;
  }, [currentWeekStart]);

  return (
    <div className="space-y-4 animate-in fade-in duration-500 pb-20">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-primary">Agenda Semanal</h1>
          <p className="text-muted-foreground text-xs">Toque em um dia para adicionar um evento</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowShiftDivider(true)} title="Divisor de Plantões">
            <span className="font-bold">÷ Horas</span>
          </Button>
          <Button variant="outline" size="sm" onClick={goToToday}>
            Hoje
          </Button>
        </div>
      </div>

      {/* Navegação da Semana */}
      <Card className="shadow-sm">
        <CardContent className="py-3 px-2">
          <div className="flex items-center justify-between">
            <Button variant="ghost" size="icon" onClick={() => setCurrentWeekStart(subWeeks(currentWeekStart, 1))}>
              <ChevronLeft className="w-5 h-5" />
            </Button>
            <span className="text-sm font-semibold capitalize">{weekPeriod}</span>
            <Button variant="ghost" size="icon" onClick={() => setCurrentWeekStart(addWeeks(currentWeekStart, 1))}>
              <ChevronRight className="w-5 h-5" />
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Grid de dias da semana - 2 colunas x 3 linhas */}
      <div className="grid grid-cols-2 gap-3">
        {weekDays.map((day, index) => {
          const dateStr = format(day, 'yyyy-MM-dd');
          const dayEvents = eventsByDate.get(dateStr) || [];
          const isCurrentDay = isToday(day);
          
          return (
            <Card 
              key={dateStr}
              className={`cursor-pointer transition-all hover:shadow-md ${isCurrentDay ? "ring-2 ring-primary" : ""}`}
              onClick={() => handleDayClick(day)}
            >
              <CardContent className="p-3">
                {/* Header do dia */}
                <div className={`flex items-center justify-between mb-2 pb-2 border-b ${isCurrentDay ? "border-primary/30" : "border-border"}`}>
                  <span className={`text-xs font-bold uppercase ${isCurrentDay ? "text-primary" : "text-muted-foreground"}`}>
                    {dayNames[index]}
                  </span>
                  <span className={`text-lg font-bold ${isCurrentDay ? "bg-primary text-primary-foreground w-8 h-8 rounded-full flex items-center justify-center" : "text-foreground"}`}>
                    {format(day, "d")}
                  </span>
                </div>
                
                {/* Eventos do dia */}
                <div className="space-y-1.5 min-h-[80px]">
                  {dayEvents.length === 0 ? (
                    <p className="text-xs text-muted-foreground/50 text-center py-4">Sem eventos</p>
                  ) : (
                    dayEvents.slice(0, 4).map((e) => {
                      const dot = getEventIndicator(e, "dot");

                      return (
                        <div 
                          key={e.id} 
                          className={`text-xs px-2 py-1 rounded border-l-4 ${getEventColor(e.type, Boolean(e.isPassed))} ${e.isPassed ? "line-through opacity-60" : ""}`}
                          style={dot.style ? { borderLeftColor: dot.style.backgroundColor } : undefined}
                        >
                          <div className="flex items-center gap-1.5">
                            <div className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${dot.className}`} style={dot.style}></div>
                            <span className="truncate font-medium">{getEventLabel(e, Boolean(e.startTime))}</span>
                          </div>
                        </div>
                      );
                    })
                  )}
                  {dayEvents.length > 4 && (
                    <p className="text-[10px] text-muted-foreground text-center">+{dayEvents.length - 4} mais</p>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Legenda compacta */}


      {/* Modal para adicionar treino */}
      <Dialog open={showAddTrainingModal} onOpenChange={setShowAddTrainingModal}>
        <DialogContent className="max-w-[95vw] sm:max-w-md max-h-[90vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Plus className="w-5 h-5 text-primary" />
              {selectedDate && format(selectedDate, "EEEE, d 'de' MMMM", { locale: ptBR })}
            </DialogTitle>
          </DialogHeader>
          
          {/* Mostrar eventos existentes no dia */}
          {selectedDateEvents.length > 0 && (
            <div className="bg-muted/50 rounded-md p-3 mb-2 max-h-[30vh] overflow-y-auto">
              <p className="text-xs font-medium text-muted-foreground mb-2">Eventos neste dia:</p>
              <div className="space-y-2">
                {selectedDateEvents.map(e => {
                  const isTraining = isTrainingType(e.type);
                  const time = extractTimeFromDescription(e.description || "");
                  const descWithoutTypeAndTime = (e.description || "")
                    .replace(e.type, '')
                    .replace(time, '')
                    .trim();
                  const dot = getEventIndicator(e, "dot");
                  
                  return (
                    <div key={e.id} className={`text-xs ${e.isPassed ? 'opacity-60' : ''}`}>
                      <div className="flex items-center gap-2">
                        <div className={`w-2 h-2 rounded-full flex-shrink-0 ${dot.className}`} style={dot.style}></div>
                        {e.startTime && <span className="font-extrabold mr-0.5">{e.startTime}</span>}
                        <span className={`font-medium ${e.isPassed ? 'line-through text-gray-500' : ''}`}>{getEventLabel(e, Boolean(e.startTime))}</span>
                        {isTraining && e.createdBy && (
                          <span className="text-muted-foreground">({e.createdBy})</span>
                        )}
                      </div>
                      {isTraining && descWithoutTypeAndTime && (
                        <p className="ml-4 text-muted-foreground italic">{descWithoutTypeAndTime}</p>
                      )}
                      {e.isPassed && e.passedReason && (
                        <p className="ml-4 text-xs text-yellow-600 dark:text-yellow-400 italic">Passado: {e.passedReason}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Treinos editáveis pela treinadora */}
          {editableEvents.length > 0 && (
            <div className="bg-green-50 dark:bg-green-900/20 rounded-md p-3 mb-2 border border-green-200 dark:border-green-800">
              <p className="text-xs font-medium text-green-700 dark:text-green-300 mb-2">{isTrainer ? "Seus treinos:" : "Editar eventos:"}</p>
              <div className="space-y-2">
                {editableEvents.map(e => {
                  const time = extractTimeFromDescription(e.description || "");
                  const descWithoutTypeAndTime = (e.description || "")
                    .replace(e.type, '')
                    .replace(time, '')
                    .trim();
                  
                  return (
                    <div key={e.id} className="text-xs bg-white dark:bg-gray-800 rounded p-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          {e.startTime && <span className="font-extrabold">{e.startTime}</span>}
                          <span className="font-medium">{getEventLabel(e, Boolean(e.startTime))}</span>
                        </div>
                        <div className="flex gap-1">
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            className="h-7 w-7"
                            onClick={(ev) => { ev.stopPropagation(); handleEditClick(e); }}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </Button>
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            className="h-7 w-7 text-red-500 hover:text-red-700"
                            onClick={(ev) => { ev.stopPropagation(); handleDeleteClick(e); }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </div>
                      {descWithoutTypeAndTime && (
                        <p className="text-muted-foreground italic mt-1">{descWithoutTypeAndTime}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          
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
                rows={2}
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
                <div className="grid grid-cols-3 gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("07:00"); setEndTime("13:00"); }}>7-13</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("13:00"); setEndTime("19:00"); }}>13-19</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("19:00"); setEndTime("01:00"); }}>19-01</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("19:00"); setEndTime("07:00"); }}>19-07</Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => { setStartTime(""); setEndTime(""); }}>Limpar</Button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 w-full border-t pt-3">
                <div className="w-full">
                  <label className="text-xs text-muted-foreground mb-1 block">Início Manual</label>
                  <Input type="time" value={startTime} onChange={e => setStartTime(e.target.value)} className="w-full" />
                </div>
                <div className="w-full">
                  <label className="text-xs text-muted-foreground mb-1 block">Fim Manual</label>
                  <Input type="time" value={endTime} onChange={e => setEndTime(e.target.value)} className="w-full" />
                </div>
              </div>
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => { setShowAddTrainingModal(false); resetForm(); }}>
              Cancelar
            </Button>
            <Button onClick={handleAddEvent} disabled={createEventMutation.isPending}>
              {createEventMutation.isPending ? "Salvando..." : "Salvar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal de edição */}
      <Dialog open={showEditModal} onOpenChange={(open) => { setShowEditModal(open); if (!open) { setEditingEvent(null); resetForm(); } }}>
        <DialogContent className="max-w-[95vw] sm:max-w-md max-h-[90vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle>Editar Evento</DialogTitle>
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
                />
              </div>
            )}

            <div>
              <Label>Descrição</Label>
              <Textarea
                value={eventDescription}
                onChange={(e) => setEventDescription(e.target.value)}
                placeholder="Adicione detalhes..."
                rows={2}
              />
            </div>

            {!isTrainer && (
              <>
                <div>
                  <Label>Local de Trabalho (opcional)</Label>
                  <Select
                    value={workplaceId ? String(workplaceId) : "none"}
                    onValueChange={(val) => setWorkplaceId(val === "none" ? "" : Number(val))}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Nenhum" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Nenhum</SelectItem>
                      {workplaces.map((wp: any) => (
                        <SelectItem key={wp.id} value={String(wp.id)}>
                          {wp.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Valor (R$)</Label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={eventValue}
                    onChange={(e) => setEventValue(e.target.value)}
                    placeholder="0,00"
                  />
                </div>
              </>
            )}

            {isAdmin && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={isPassed} onChange={(e) => setIsPassed(e.target.checked)} />
                Marcar como passado
              </label>
            )}

            {/* Horário com botões rápidos */}
            <div className="space-y-3 w-full">
              <div className="w-full">
                <label className="text-xs text-muted-foreground mb-2 block font-medium">Horários Rápidos (Plantões)</label>
                <div className="grid grid-cols-3 gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("07:00"); setEndTime("13:00"); }}>7-13</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("13:00"); setEndTime("19:00"); }}>13-19</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("19:00"); setEndTime("01:00"); }}>19-01</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => { setStartTime("19:00"); setEndTime("07:00"); }}>19-07</Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => { setStartTime(""); setEndTime(""); }}>Limpar</Button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 w-full border-t pt-3">
                <div className="w-full">
                  <label className="text-xs text-muted-foreground mb-1 block">Início Manual</label>
                  <Input type="time" value={startTime} onChange={e => setStartTime(e.target.value)} className="w-full" />
                </div>
                <div className="w-full">
                  <label className="text-xs text-muted-foreground mb-1 block">Fim Manual</label>
                  <Input type="time" value={endTime} onChange={e => setEndTime(e.target.value)} className="w-full" />
                </div>
              </div>
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => { setShowEditModal(false); setEditingEvent(null); resetForm(); }}>
              Cancelar
            </Button>
            <Button onClick={handleUpdateEvent} disabled={updateEventMutation.isPending}>
              {updateEventMutation.isPending ? "Salvando..." : "Atualizar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal de confirmação de exclusão */}
      <Dialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <DialogContent className="max-w-[95vw] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Confirmar Exclusão</DialogTitle>
          </DialogHeader>
          <p className="py-4">
            Tem certeza que deseja excluir o evento <strong>{eventToDelete?.type}</strong>?
          </p>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => { setShowDeleteConfirm(false); setEventToDelete(null); }}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={confirmDelete} disabled={deleteEventMutation.isPending}>
              {deleteEventMutation.isPending ? "Excluindo..." : "Excluir"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ShiftDividerDialog open={showShiftDivider} onOpenChange={setShowShiftDivider} />
    </div>
  );
}
