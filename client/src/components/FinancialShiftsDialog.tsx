import { useState } from "react";
import { List } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export interface FinancialShift {
  id: number;
  date: string; // YYYY-MM-DD
  type: string;
  description: string | null;
  startTime: string | null;
  endTime: string | null;
  hours: number;
  value: number;
  isFixedValue: boolean;
}

interface FinancialShiftsDialogProps {
  /** Nome do local de trabalho (ou tipo de plantão avulso). */
  title: string;
  /** Período do ciclo (YYYY-MM-DD). */
  cycleStart: string;
  cycleEnd: string;
  shifts: FinancialShift[];
  /** Horas somadas automaticamente a partir dos plantões. */
  rawHours: number;
  /** Horas ajustadas pelo RH, quando houver. */
  overrideHours?: number | null;
  className?: string;
}

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const formatCurrency = (value: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);

const formatIsoDate = (iso: string) => iso.split("-").reverse().join("/");

/** Faz o parsing de YYYY-MM-DD pelos componentes (sem `new Date(string)`), evitando desvio de fuso. */
function formatShiftDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  const weekday = WEEKDAYS[new Date(year, month - 1, day).getDay()];
  return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")} (${weekday})`;
}

function formatTimeRange(startTime: string | null, endTime: string | null): string {
  if (!startTime || !endTime) return "Por texto";
  return `${startTime.slice(0, 5)}–${endTime.slice(0, 5)}`;
}

/** Primeiro e último dia de um mês, usado como período dos plantões avulsos. */
export function getMonthRange(month: number, year: number): { start: string; end: string } {
  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(year, month, 0).getDate();
  return { start: `${year}-${mm}-01`, end: `${year}-${mm}-${String(lastDay).padStart(2, "0")}` };
}

export default function FinancialShiftsDialog({
  title,
  cycleStart,
  cycleEnd,
  shifts,
  rawHours,
  overrideHours = null,
  className,
}: FinancialShiftsDialogProps) {
  const [open, setOpen] = useState(false);
  const totalValue = shifts.reduce((acc, s) => acc + s.value, 0);
  const hasOverride = overrideHours !== null && overrideHours !== undefined;

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={`h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground ${className ?? ""}`}
        onClick={() => setOpen(true)}
      >
        <List className="w-3 h-3 mr-1" />
        Ver plantões ({shifts.length})
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle className="text-base">{title}</DialogTitle>
            <DialogDescription>
              {formatIsoDate(cycleStart)} a {formatIsoDate(cycleEnd)} · {shifts.length}{" "}
              {shifts.length === 1 ? "plantão" : "plantões"}
            </DialogDescription>
          </DialogHeader>

          {shifts.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Nenhum plantão somado neste ciclo.
            </p>
          ) : (
            <ul className="max-h-[60vh] overflow-y-auto divide-y divide-border rounded-md border border-border">
              {shifts.map((shift) => (
                <li key={shift.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium tabular-nums">{formatShiftDate(shift.date)}</div>
                    <div className="text-xs text-muted-foreground break-words">
                      {shift.type}
                      {shift.description ? ` · ${shift.description}` : ""}
                    </div>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      {formatTimeRange(shift.startTime, shift.endTime)}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-xs text-muted-foreground tabular-nums">{shift.hours}h</div>
                    <div className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                      {formatCurrency(shift.value)}
                    </div>
                    {shift.isFixedValue && (
                      <Badge variant="secondary" className="mt-0.5 text-[10px] px-1.5 py-0">
                        Fixo
                      </Badge>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="space-y-1 border-t border-border pt-3 text-sm">
            <div className="flex justify-between font-semibold">
              <span>Horas calculadas</span>
              <span className="tabular-nums">{rawHours}h</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>Valor total</span>
              <span className="font-mono text-emerald-700 dark:text-emerald-400">{formatCurrency(totalValue)}</span>
            </div>
            {hasOverride && (
              <p className="text-xs text-blue-700 dark:text-blue-300">
                Ajuste de RH ativo: somadas automaticamente {rawHours}h, ajustadas pelo RH {overrideHours}h.
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
