import { trpc } from "@/lib/trpc";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Building, Clock, DollarSign, AlertTriangle, RefreshCw } from "lucide-react";
import FinancialShiftsDialog, { getMonthRange } from "@/components/FinancialShiftsDialog";

const formatCurrency = (value: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);

const formatIsoDate = (iso: string) => iso.split("-").reverse().join("/");

export default function FinancialDashboard({ targetDate }: { targetDate: Date }) {
  const currentMonthNum = targetDate.getMonth() + 1;
  const currentYearNum = targetDate.getFullYear();

  const { data: financialData, isLoading, isError, error, refetch, isFetching } =
    trpc.workplaces.getMonthlySummary.useQuery({
      month: currentMonthNum,
      year: currentYearNum,
    });

  if (isLoading) return <div className="p-4 text-center text-sm text-muted-foreground">Carregando painel financeiro...</div>;

  if (isError || !financialData) {
    return (
      <Card className="border-red-200 bg-red-50 dark:bg-red-900/20" role="alert">
        <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2 text-red-700 dark:text-red-300">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <div className="text-sm">
              <p className="font-semibold">Não foi possível carregar o painel financeiro.</p>
              {error?.message && <p className="text-xs break-words">{error.message}</p>}
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => { void refetch(); }} disabled={isFetching}>
            <RefreshCw className={`w-3 h-3 mr-2 ${isFetching ? "animate-spin" : ""}`} />
            Tentar novamente
          </Button>
        </CardContent>
      </Card>
    );
  }

  const unlinkedRange = getMonthRange(financialData.workedMonth, financialData.workedYear);

  return (
    <div className="w-full space-y-4">
      <Card className="bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200">
        <CardContent className="p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-emerald-600 font-semibold uppercase">
              Total a Receber ({String(financialData.receivingMonth).padStart(2, "0")}/{financialData.receivingYear})
            </p>
            <p className="text-xs text-muted-foreground">
              Competência padrão: {String(financialData.workedMonth).padStart(2, "0")}/{financialData.workedYear}
            </p>
          </div>
          <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400">
            {formatCurrency(financialData.totalRecebimentos)}
          </div>
        </CardContent>
      </Card>

      <h3 className="text-sm font-bold mt-4 flex items-center gap-2">
        <Building className="w-4 h-4" /> Locais de Trabalho (Ciclos Específicos)
      </h3>
      {financialData.workplacesSummary.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum local de trabalho cadastrado.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {financialData.workplacesSummary.map((wp) => (
            <Card className="shadow-sm" key={wp.id}>
              <CardContent className="p-3">
                <div className="flex justify-between border-b pb-2 mb-2">
                  <div>
                    <div className="font-bold text-sm">{wp.name}</div>
                    <div className="text-[10px] text-muted-foreground">
                      Competência: {formatIsoDate(wp.cycleStart)} a {formatIsoDate(wp.cycleEnd)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-muted-foreground">{formatCurrency(wp.hourlyRate)}/h</div>
                  </div>
                </div>
                <div className="flex justify-between items-center">
                  <div className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                    <Clock className="w-3 h-3" /> {wp.hours}h
                    {wp.overrideHours !== null && wp.overrideHours !== undefined && (
                      <span
                        className="ml-1 text-[10px] font-semibold text-blue-600 bg-blue-50 dark:bg-blue-900/30 dark:text-blue-300 rounded px-1"
                        title={wp.adjustmentReason ?? "Ajuste de RH ativo"}
                      >
                        RH
                      </span>
                    )}
                  </div>
                  <div className="font-bold text-sm text-emerald-600">{formatCurrency(wp.total)}</div>
                </div>
                <FinancialShiftsDialog
                  className="mt-2 -ml-1.5"
                  title={wp.name}
                  cycleStart={wp.cycleStart}
                  cycleEnd={wp.cycleEnd}
                  shifts={wp.shifts}
                  rawHours={wp.rawHours}
                  overrideHours={wp.overrideHours}
                />
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {financialData.unlinkedSummary.length > 0 && (
        <>
          <h3 className="text-sm font-bold mt-4 flex items-center gap-2">
            <DollarSign className="w-4 h-4" /> Plantões Avulsos (Mês Cheio)
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {financialData.unlinkedSummary.map((avulso) => (
              <Card className="shadow-sm bg-amber-50/30 dark:bg-amber-900/10 border-amber-200" key={avulso.id}>
                <CardContent className="p-3">
                  <div className="flex justify-between border-b border-amber-100 pb-2 mb-2">
                    <div className="font-bold text-sm text-amber-800 dark:text-amber-300">{avulso.name}</div>
                    <div className="text-xs text-amber-700 dark:text-amber-400">{formatCurrency(avulso.hourlyRate)}/h</div>
                  </div>
                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                      <Clock className="w-3 h-3" /> {avulso.hours}h
                    </div>
                    <div className="font-bold text-sm text-emerald-600">{formatCurrency(avulso.total)}</div>
                  </div>
                  <FinancialShiftsDialog
                    className="mt-2 -ml-1.5"
                    title={`${avulso.name} (avulso)`}
                    cycleStart={unlinkedRange.start}
                    cycleEnd={unlinkedRange.end}
                    shifts={avulso.shifts}
                    rawHours={avulso.hours}
                  />
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
