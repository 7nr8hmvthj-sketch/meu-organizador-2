import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { ChevronLeft, ChevronRight, Briefcase, AlertTriangle, TrendingUp, Clock, Pencil, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import WorkplaceManager from "@/components/WorkplaceManager";
import FinancialShiftsDialog, { getMonthRange } from "@/components/FinancialShiftsDialog";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";

type MonthlySummary = inferRouterOutputs<AppRouter>["workplaces"]["getMonthlySummary"];
type WorkplaceRow = MonthlySummary["workplacesSummary"][number];

// ─── Helpers ─────────────────────────────────────────────────────────────────

const formatCurrency = (value: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);

const MONTH_NAMES = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

// ─── Componente Principal ─────────────────────────────────────────────────────

export function FinancialSummaryCard() {
  const today = new Date();
  const [month, setMonth] = useState(today.getMonth() + 1); // 1-12
  const [year, setYear] = useState(today.getFullYear());
  const [workplaceManagerOpen, setWorkplaceManagerOpen] = useState(false);

  // ─── Estado do Dialog de Override ────────────────────────────────────────
  const [adjustDialogOpen, setAdjustDialogOpen] = useState(false);
  const [adjustTarget, setAdjustTarget] = useState<{
    workplaceId: number;
    workplaceName: string;
    calculatedHours: number;
    currentOverride: number | null;
    currentReason: string;
  } | null>(null);
  const [overrideHoursInput, setOverrideHoursInput] = useState("");
  const [adjReason, setAdjReason] = useState("");

  // ─── Query: resumo por workplace + avulsos ────────────────────────────────
  const utils = trpc.useUtils();
  const {
    data: summaryData,
    isLoading: loadingSummary,
    isError: summaryError,
    error: summaryErrorObj,
    refetch: refetchSummary,
    isFetching: fetchingSummary,
  } = trpc.workplaces.getMonthlySummary.useQuery({ month, year });
  const summary: WorkplaceRow[] = summaryData?.workplacesSummary ?? [];
  const unlinkedSummary = summaryData?.unlinkedSummary ?? [];
  const unlinkedRange = getMonthRange(
    summaryData?.workedMonth ?? month,
    summaryData?.workedYear ?? year,
  );

  // ─── Query: eventos do mês trabalhado (competência) para detectar plantões sem vínculo ──
  const workedMonth = summaryData?.workedMonth;
  const workedYear = summaryData?.workedYear;
  const startDate = workedMonth && workedYear
    ? `${workedYear}-${String(workedMonth).padStart(2, "0")}-01`
    : "";
  const lastDay = workedMonth && workedYear ? new Date(workedYear, workedMonth, 0).getDate() : 0;
  const endDate = workedMonth && workedYear
    ? `${workedYear}-${String(workedMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`
    : "";

  const { data: monthEvents = [] } = trpc.events.listByDateRange.useQuery(
    { startDate, endDate },
    { enabled: !!summaryData && !!startDate },
  );

  // ─── Mutation: salvar override ────────────────────────────────────────────
  const saveAdjustmentMutation = trpc.workplaces.saveAdjustment.useMutation({
    onSuccess: () => {
      utils.workplaces.getMonthlySummary.invalidate();
      toast.success("Total de horas atualizado com sucesso!");
      setAdjustDialogOpen(false);
    },
    onError: (error) => {
      toast.error(`Erro ao salvar: ${error.message}`);
    },
  });

  // Plantões sem vínculo que não estão cobertos por nenhuma taxa de plantão avulso
  const coveredTypes = new Set(unlinkedSummary.map((u) => u.name));
  const unlinkedShifts = monthEvents.filter(
    (e) =>
      e.isShift &&
      !e.isCancelled &&
      !e.isPassed &&
      !e.workplaceId &&
      !coveredTypes.has(e.type),
  );

  // ─── Totais consolidados (workplaces + avulsos) ───────────────────────────
  const totalHours =
    summary.reduce((acc, wp) => acc + (wp.totalHours ?? 0), 0) +
    unlinkedSummary.reduce((acc, u) => acc + (u.hours ?? 0), 0);
  const totalValue = summaryData?.totalRecebimentos ?? 0;

  // ─── Navegação de mês ─────────────────────────────────────────────────────
  const goToPrevMonth = () => {
    if (month === 1) { setMonth(12); setYear(y => y - 1); }
    else setMonth(m => m - 1);
  };

  const goToNextMonth = () => {
    if (month === 12) { setMonth(1); setYear(y => y + 1); }
    else setMonth(m => m + 1);
  };

  const isCurrentMonth = month === today.getMonth() + 1 && year === today.getFullYear();

  // ─── Abrir Dialog de Override ─────────────────────────────────────────────
  const openAdjustDialog = (wp: WorkplaceRow) => {
    setAdjustTarget({
      workplaceId: wp.workplaceId,
      workplaceName: wp.workplaceName,
      calculatedHours: wp.rawHours ?? 0,
      currentOverride: wp.overrideHours ?? null,
      currentReason: wp.adjustmentReason ?? "",
    });
    // Pré-preenche com o valor atual (override se existir, senão calculado)
    const initialValue = wp.overrideHours !== null && wp.overrideHours !== undefined
      ? String(wp.overrideHours)
      : String(wp.rawHours ?? 0);
    setOverrideHoursInput(initialValue);
    setAdjReason(wp.adjustmentReason ?? "");
    setAdjustDialogOpen(true);
  };

  // ─── Salvar Override ──────────────────────────────────────────────────────
  const handleSaveAdjustment = () => {
    if (!adjustTarget) return;
    const parsed = parseFloat(overrideHoursInput);
    if (isNaN(parsed) || parsed < 0) {
      toast.error("Informe um número de horas válido (maior ou igual a 0).");
      return;
    }
    saveAdjustmentMutation.mutate({
      workplaceId: adjustTarget.workplaceId,
      month,
      year,
      overrideHours: parsed,
      reason: adjReason.trim() || null,
    });
  };

  // ─── Restaurar cálculo automático (remove o override) ─────────────────────
  const handleRestoreAutomatic = () => {
    if (!adjustTarget) return;
    saveAdjustmentMutation.mutate({
      workplaceId: adjustTarget.workplaceId,
      month,
      year,
      overrideHours: null,
      reason: null,
    });
  };

  const hasAnyData = summary.length > 0 || unlinkedSummary.length > 0;
  const hasActiveOverride =
    adjustTarget?.currentOverride !== null && adjustTarget?.currentOverride !== undefined;

  // ─── Render ───────────────────────────────────────────────────────────────
  return (
    <>
      <Card className="border-l-4 border-l-emerald-500 shadow-sm">
        <CardHeader className="pb-3">
          {/* Título + Navegação */}
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-emerald-600" />
              Recebimentos por Local de Trabalho
            </CardTitle>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={goToPrevMonth}>
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <span className="text-sm font-medium min-w-[120px] text-center">
                {MONTH_NAMES[month - 1]} {year}
                {isCurrentMonth && (
                  <span className="ml-1 text-[10px] bg-emerald-100 text-emerald-700 rounded px-1 py-0.5 font-semibold">
                    Atual
                  </span>
                )}
              </span>
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={goToNextMonth}>
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">

          {/* Alerta: plantões sem vínculo */}
          {unlinkedShifts.length > 0 && (
            <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30 px-4 py-3 text-amber-800 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-500" />
              <p className="text-sm leading-snug">
                <span className="font-semibold">Atenção:</span> Você possui{" "}
                <span className="font-bold">{unlinkedShifts.length}</span>{" "}
                {unlinkedShifts.length === 1 ? "plantão" : "plantões"} em{" "}
                {MONTH_NAMES[(workedMonth ?? month) - 1]}/{workedYear ?? year} sem Local de Trabalho vinculado.
                {" "}Eles não estão sendo contabilizados no cálculo abaixo.
              </p>
            </div>
          )}

          {/* Loading */}
          {loadingSummary ? (
            <div className="flex items-center justify-center py-8">
              <div className="w-6 h-6 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin" />
            </div>
          ) : summaryError ? (
            <div className="rounded-lg border border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/30 px-4 py-6 text-center space-y-3">
              <AlertTriangle className="w-8 h-8 mx-auto text-red-500" />
              <p className="text-sm font-medium text-red-700 dark:text-red-300">
                Não foi possível carregar o resumo financeiro.
              </p>
              <p className="text-xs text-red-600/80 dark:text-red-300/80">
                {summaryErrorObj?.message}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => refetchSummary()}
                disabled={fetchingSummary}
              >
                <RefreshCw className={`w-3 h-3 mr-2 ${fetchingSummary ? "animate-spin" : ""}`} />
                Tentar novamente
              </Button>
            </div>
          ) : !hasAnyData ? (
            <div className="py-10 text-center space-y-3">
              <Briefcase className="w-10 h-10 mx-auto text-muted-foreground/30" />
              <p className="text-muted-foreground font-medium text-sm">Nenhum local de trabalho cadastrado.</p>
              <p className="text-xs text-muted-foreground/70 max-w-xs mx-auto">
                Cadastre seu primeiro local de trabalho para que o sistema calcule automaticamente seus recebimentos por plantão.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-2 border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                onClick={() => setWorkplaceManagerOpen(true)}
              >
                <Briefcase className="w-3 h-3 mr-2" />
                Cadastrar meu primeiro local
              </Button>
            </div>
          ) : (
            <>
              {/* Tabela de Resumo */}
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-muted/40 border-b border-border">
                      <th className="text-left px-4 py-2 font-medium text-muted-foreground">Local de Trabalho</th>
                      <th className="text-center px-4 py-2 font-medium text-muted-foreground">
                        <span className="flex items-center justify-center gap-1">
                          <Clock className="w-3 h-3" /> Horas
                        </span>
                      </th>
                      <th className="text-right px-4 py-2 font-medium text-muted-foreground">
                        <span className="flex items-center justify-end gap-1">
                          <TrendingUp className="w-3 h-3" /> Total a Receber
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.map((wp, idx) => (
                      <tr
                        key={wp.workplaceId}
                        className={`border-b border-border last:border-0 transition-colors hover:bg-muted/20 ${
                          idx % 2 === 0 ? "" : "bg-muted/10"
                        }`}
                      >
                        <td className="px-4 py-3 font-medium">
                          {wp.workplaceName}
                          <div>
                            <FinancialShiftsDialog
                              className="-ml-1.5"
                              title={wp.workplaceName}
                              cycleStart={wp.cycleStart}
                              cycleEnd={wp.cycleEnd}
                              shifts={wp.shifts}
                              rawHours={wp.rawHours}
                              overrideHours={wp.overrideHours}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3 text-center tabular-nums text-muted-foreground">
                          <div className="flex items-center justify-center gap-1">
                            {wp.totalHours > 0 || wp.rawHours > 0 ? (
                              <span className="inline-flex items-center gap-1">
                                {wp.totalHours}h
                                {/* Indica que há override ativo */}
                                {wp.overrideHours !== null && wp.overrideHours !== undefined && (
                                  <span className="text-xs font-medium text-blue-600 bg-blue-50 rounded px-1">
                                    RH
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground/60">0h</span>
                            )}
                            {wp.totalHours === 0 && wp.rawHours === 0 && wp.overrideHours !== null && wp.overrideHours !== undefined && (
                              <span className="text-xs font-medium text-blue-600 bg-blue-50 dark:bg-blue-950/40 dark:text-blue-300 rounded px-1">
                                RH
                              </span>
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-5 w-5 ml-1 opacity-50 hover:opacity-100"
                              onClick={() => openAdjustDialog(wp)}
                              title="Definir total de horas (RH)"
                            >
                              <Pencil className="w-3 h-3" />
                            </Button>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700">
                          {formatCurrency(wp.totalValue)}
                        </td>
                      </tr>
                    ))}
                    {unlinkedSummary.map((u) => (
                      <tr key={`unlinked-${u.id}`} className="border-b border-border last:border-0 bg-muted/10">
                        <td className="px-4 py-3 font-medium">
                          {u.name}
                          <span className="ml-2 text-[10px] rounded bg-muted px-1 py-0.5 font-semibold text-muted-foreground">
                            Avulso
                          </span>
                          <div>
                            <FinancialShiftsDialog
                              className="-ml-1.5"
                              title={`${u.name} (avulso)`}
                              cycleStart={unlinkedRange.start}
                              cycleEnd={unlinkedRange.end}
                              shifts={u.shifts}
                              rawHours={u.hours}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3 text-center tabular-nums text-muted-foreground">
                          {u.hours > 0 ? `${u.hours}h` : "0h"}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                          {formatCurrency(u.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>

                  {/* Linha de Total */}
                  <tfoot>
                    <tr className="bg-emerald-50 dark:bg-emerald-950/30 border-t-2 border-emerald-200 dark:border-emerald-900">
                      <td className="px-4 py-3 font-bold text-emerald-800 dark:text-emerald-300">Total do Mês</td>
                      <td className="px-4 py-3 text-center font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
                        {totalHours > 0 ? `${totalHours}h` : "0h"}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-emerald-800 dark:text-emerald-300 text-base">
                        {formatCurrency(totalValue)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Rodapé informativo */}
              {totalValue > 0 && (
                <p className="text-xs text-muted-foreground text-right">
                  * Valores calculados com base nas horas e taxas dos locais de trabalho e plantões avulsos cadastrados.
                </p>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Dialog de Override de Horas (RH) */}
      <Dialog open={adjustDialogOpen} onOpenChange={setAdjustDialogOpen}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="text-base">
              Total de Horas: {adjustTarget?.workplaceName}
            </DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => { e.preventDefault(); handleSaveAdjustment(); }}
            className="space-y-4 py-2"
          >
            <p className="text-xs text-muted-foreground">
              Informe o <strong>total de horas final</strong> informado pelo RH para este mês.
              O sistema usará esse valor no lugar do cálculo automático (
              <span className="font-medium">{adjustTarget?.calculatedHours}h calculadas</span>).
            </p>
            <div className="space-y-2">
              <Label htmlFor="override-hours">Total de Horas Final (RH)</Label>
              <Input
                id="override-hours"
                type="number"
                step="0.5"
                min="0"
                placeholder={`Ex: ${adjustTarget?.calculatedHours ?? 0}`}
                value={overrideHoursInput}
                onChange={(e) => setOverrideHoursInput(e.target.value)}
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="adj-reason">Motivo (opcional)</Label>
              <Input
                id="adj-reason"
                type="text"
                placeholder="Ex: Corte RH, Banco de horas..."
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
              />
            </div>
            <DialogFooter className="gap-2 sm:gap-0">
              {hasActiveOverride && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleRestoreAutomatic}
                  disabled={saveAdjustmentMutation.isPending}
                >
                  Restaurar automático
                </Button>
              )}
              <Button type="button" variant="outline" onClick={() => setAdjustDialogOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saveAdjustmentMutation.isPending}>
                {saveAdjustmentMutation.isPending ? "Salvando..." : "Salvar"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* WorkplaceManager modal — abre ao clicar em 'Cadastrar meu primeiro local' */}
      <WorkplaceManager open={workplaceManagerOpen} onOpenChange={setWorkplaceManagerOpen} />
    </>
  );
}
