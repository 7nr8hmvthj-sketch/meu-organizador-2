import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const MIN_DOCTORS = 2;
const MAX_DOCTORS = 10;
const DAY_MINUTES = 24 * 60;

interface ShiftDividerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const pad = (n: number) => String(n).padStart(2, "0");
const formatClock = (totalMinutes: number) =>
  `${pad(Math.floor((totalMinutes % DAY_MINUTES) / 60))}:${pad(totalMinutes % 60)}`;
const formatDuration = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h}h${m}m` : `${h}h`;
};

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback para WebViews/navegadores que bloqueiam a Clipboard API
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
}

export function ShiftDividerDialog({ open, onOpenChange }: ShiftDividerDialogProps) {
  const [doctorsCount, setDoctorsCount] = useState("2");
  const [startTime, setStartTime] = useState("01:00");
  const [endTime, setEndTime] = useState("07:00");
  const [dividedShifts, setDividedShifts] = useState<string[]>([]);

  useEffect(() => {
    if (open) setDividedShifts([]);
  }, [open]);

  const calculateDivision = () => {
    const count = Number(doctorsCount);
    if (!Number.isInteger(count) || count < MIN_DOCTORS || count > MAX_DOCTORS) {
      toast.error(`Informe entre ${MIN_DOCTORS} e ${MAX_DOCTORS} médicos`);
      return;
    }
    if (!startTime || !endTime) {
      toast.error("Preencha os horários");
      return;
    }

    const [startH, startM] = startTime.split(":").map(Number);
    const [endH, endM] = endTime.split(":").map(Number);
    if ([startH, startM, endH, endM].some(Number.isNaN)) {
      toast.error("Horário inválido");
      return;
    }

    const startTotal = startH * 60 + startM;
    let endTotal = endH * 60 + endM;
    // Matemática da madrugada
    if (endTotal <= startTotal) endTotal += DAY_MINUTES;

    const diff = endTotal - startTotal;
    const base = Math.floor(diff / count);
    const remainder = diff % count;

    // Os minutos que sobram vão 1 a 1 para os últimos médicos, sem descartar nada
    const result: string[] = [];
    let current = startTotal;
    for (let i = 0; i < count; i++) {
      const slice = base + (i >= count - remainder ? 1 : 0);
      const next = current + slice;
      result.push(`Médico ${i + 1}: ${formatClock(current)} às ${formatClock(next)} (${formatDuration(slice)})`);
      current = next;
    }
    setDividedShifts(result);
  };

  const copyToClipboard = async () => {
    const ok = await copyText(dividedShifts.join("\n"));
    if (ok) toast.success("Copiado para a área de transferência!");
    else toast.error("Não foi possível copiar. Selecione o texto e copie manualmente.");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[95vw] sm:max-w-md">
        <DialogHeader><DialogTitle>Divisor de Plantões</DialogTitle></DialogHeader>
        <div className="space-y-4 py-4">
          <div>
            <Label>Número de Médicos</Label>
            <Input
              type="number"
              min={MIN_DOCTORS}
              max={MAX_DOCTORS}
              step={1}
              value={doctorsCount}
              onChange={e => setDoctorsCount(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>Horário Início</Label>
              <Input type="time" value={startTime} onChange={e => setStartTime(e.target.value)} />
            </div>
            <div>
              <Label>Horário Fim</Label>
              <Input type="time" value={endTime} onChange={e => setEndTime(e.target.value)} />
            </div>
          </div>
          <Button onClick={calculateDivision} className="w-full">Calcular Divisão</Button>

          {dividedShifts.length > 0 && (
            <div className="mt-4 p-3 bg-muted rounded-md space-y-2">
              <h4 className="font-semibold text-sm">Resultado:</h4>
              {dividedShifts.map(shift => (
                <div key={shift} className="text-sm font-mono">{shift}</div>
              ))}
              <Button variant="outline" size="sm" onClick={copyToClipboard} className="w-full mt-2">Copiar para WhatsApp</Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
