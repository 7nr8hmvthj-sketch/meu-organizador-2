import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Download, Upload } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { normalizeDateKey } from "@/lib/dateUtils";
import { exportCsvEvents, parseCsvEvents, type CsvWorkplace } from "@/lib/csvEvents";
import { toast } from "sonner";
import { endOfMonth, startOfMonth } from "date-fns";

const fullRange = { startDate: "0001-01-01", endDate: "9999-12-31" };

export default function CsvManager({ open, onOpenChange, workplaces, isAdmin }: {
  open: boolean; onOpenChange: (open: boolean) => void; workplaces: CsvWorkplace[]; isAdmin: boolean;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [scope, setScope] = useState("all");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const utils = trpc.useUtils();
  const eventsQuery = trpc.events.listByDateRange.useQuery(fullRange, { enabled: open });
  const preview = useMemo(() => {
    if (!csv || !eventsQuery.data) return null;
    try { return { data: parseCsvEvents(csv, eventsQuery.data, workplaces, isAdmin), error: "" }; }
    catch (error) { return { data: null, error: error instanceof Error ? error.message : "Erro ao ler CSV." }; }
  }, [csv, eventsQuery.data, workplaces, isAdmin]);
  const importMutation = trpc.events.importCsv.useMutation();

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setCsv("");
    setFileName("");
    try {
      setCsv(await file.text());
      setFileName(file.name);
    } catch (error) {
      toast.error(`Não foi possível ler o arquivo: ${error instanceof Error ? error.message : "erro desconhecido"}`);
    }
    event.target.value = "";
  };

  const handleImport = async () => {
    try {
      const current = await eventsQuery.refetch();
      if (current.error || !current.data) throw current.error || new Error("Não foi possível atualizar a agenda.");
      const fresh = parseCsvEvents(csv, current.data, workplaces, isAdmin);
      if (!fresh.events.length) {
        toast.info("Nenhum evento novo para importar; a prévia foi atualizada.");
        return;
      }
      const result = await importMutation.mutateAsync(fresh.events);
      await Promise.all([
        utils.events.list.invalidate(), utils.events.listByDateRange.invalidate(),
        utils.workplaces.getMonthlySummary.invalidate(),
      ]);
      toast.success(`${result.imported} evento(s) importado(s). ${fresh.duplicates + result.duplicates} duplicado(s) ignorado(s).`);
      setCsv("");
      setFileName("");
    } catch (error) {
      toast.error(`Erro ao importar: ${error instanceof Error ? error.message : "erro desconhecido"}`);
    }
  };

  const handleExport = () => {
    if (!eventsQuery.data) return;
    if (scope === "range" && (!start || !end || start > end)) {
      toast.error("Informe um intervalo de datas válido.");
      return;
    }
    const events = eventsQuery.data.filter(e => scope === "all" || (e.date.slice(0, 10) >= start && e.date.slice(0, 10) <= end));
    if (events.some(e => e.workplaceId && !workplaces.some(w => w.id === e.workplaceId))) {
      toast.error("Não foi possível identificar todos os locais de trabalho para exportação.");
      return;
    }
    const blob = new Blob([exportCsvEvents(events, workplaces)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `meu-organizador-eventos-${normalizeDateKey(new Date())}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Importar / Exportar CSV</DialogTitle>
          <DialogDescription>Importe eventos ou exporte sua agenda em CSV.</DialogDescription>
        </DialogHeader>
        {eventsQuery.isLoading && <p>Carregando agenda...</p>}
        {eventsQuery.isError && <p role="alert" className="text-destructive">Não foi possível carregar a agenda: {eventsQuery.error.message}</p>}
        <Tabs defaultValue="importar">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="importar">Importar</TabsTrigger>
            <TabsTrigger value="exportar">Exportar</TabsTrigger>
          </TabsList>
          <TabsContent value="importar" className="space-y-4">
            <p className="text-sm text-muted-foreground">Aceita CSV do Meu Organizador ou Plantãozinho, com vírgula ou ponto e vírgula. Duplicados são ignorados.</p>
            <input ref={fileInputRef} type="file" accept=".csv,text/csv" onChange={handleFile} className="sr-only" aria-label="Selecionar arquivo CSV" />
            <Button type="button" variant="outline" onClick={() => fileInputRef.current?.click()}><Upload className="mr-2 h-4 w-4" />Selecionar CSV</Button>
            {fileName && <p className="text-sm break-all">{fileName}</p>}
            {preview?.error && <p role="alert" className="text-destructive text-sm">{preview.error}</p>}
            {preview?.data && <div className="space-y-2 text-sm" aria-live="polite">
              <p>Linhas lidas: {preview.data.total} · Novos: {preview.data.events.length} · Duplicados: {preview.data.duplicates} · Inválidos: {preview.data.invalid.length}</p>
              {preview.data.invalid.length > 0 && <ul className="max-h-40 overflow-y-auto list-disc pl-5">
                {preview.data.invalid.map(({ row, reason }) => <li key={row}>Linha {row}: {reason}</li>)}
              </ul>}
              <Button onClick={handleImport} disabled={!preview.data.events.length || importMutation.isPending || eventsQuery.isFetching || eventsQuery.isError}>
                {importMutation.isPending ? "Importando..." : "Confirmar importação"}
              </Button>
            </div>}
          </TabsContent>
          <TabsContent value="exportar" className="space-y-4">
            <RadioGroup value={scope} onValueChange={setScope}>
              <div className="flex items-center gap-2"><RadioGroupItem value="all" id="csv-all" /><Label htmlFor="csv-all">Todos os eventos</Label></div>
              <div className="flex items-center gap-2"><RadioGroupItem value="range" id="csv-range" /><Label htmlFor="csv-range">Intervalo de datas</Label></div>
            </RadioGroup>
            {scope === "range" && <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div><Label htmlFor="csv-start">Data início</Label><Input id="csv-start" type="date" value={start} onChange={e => setStart(e.target.value)} /></div>
                <div><Label htmlFor="csv-end">Data fim</Label><Input id="csv-end" type="date" value={end} onChange={e => setEnd(e.target.value)} /></div>
              </div>
              <Button variant="outline" size="sm" onClick={() => { const now = new Date(); setStart(normalizeDateKey(startOfMonth(now))); setEnd(normalizeDateKey(endOfMonth(now))); }}>Mês atual</Button>
            </div>}
            <Button onClick={handleExport} disabled={!eventsQuery.data || eventsQuery.isFetching || eventsQuery.isError}><Download className="mr-2 h-4 w-4" />Exportar CSV</Button>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
