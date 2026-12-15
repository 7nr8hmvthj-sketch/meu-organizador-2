import { useState } from "react";
import { Settings2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ManageEventTypesDialog } from "@/components/ManageEventTypesDialog";

// PostgreSQL text cannot contain NUL, so this cannot collide with a stored type.
export const CUSTOM_EVENT_TYPE = "\0";
const LOADING_TYPES = ["Porta", "Observação", "Enfermaria", "Sala de Emergência", "Home Care"];

interface Props {
  value: string;
  onChange: (value: string) => void;
}

export function EventTypeSelect({ value, onChange }: Props) {
  const [managing, setManaging] = useState(false);
  const { data, isLoading, isError } = trpc.categories.list.useQuery();
  const types = data ? Array.from(new Set(data.map((category) => category.name))) : isLoading ? LOADING_TYPES : [];
  const missingValue = value && value !== CUSTOM_EVENT_TYPE && !types.includes(value);

  return (
    <div>
      <div className="flex items-center justify-between">
        <Label>Tipo de Evento</Label>
        <Button type="button" variant="ghost" size="sm" onClick={() => setManaging(true)} disabled={isLoading || isError}>
          <Settings2 className="h-4 w-4 mr-1" /> Gerenciar
        </Button>
      </div>
      <Select value={value === CUSTOM_EVENT_TYPE ? "custom" : value ? `type:${value}` : ""} onValueChange={(selected) => onChange(selected === "custom" ? CUSTOM_EVENT_TYPE : selected.slice(5))} disabled={isLoading || isError}>
        <SelectTrigger><SelectValue placeholder={isLoading ? "Carregando..." : isError ? "Erro ao carregar tipos" : "Selecione..."} /></SelectTrigger>
        <SelectContent>
          {missingValue && <SelectItem value={`type:${value}`}>{value}</SelectItem>}
          {types.map((type) => <SelectItem key={type} value={`type:${type}`}>{type}</SelectItem>)}
          <SelectItem value="custom">Personalizado</SelectItem>
        </SelectContent>
      </Select>
      {isError && <p className="text-sm text-destructive">Não foi possível carregar os tipos de evento.</p>}
      <ManageEventTypesDialog open={managing} onOpenChange={setManaging} onCreated={onChange} />
    </div>
  );
}
