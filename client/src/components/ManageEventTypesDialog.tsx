import { useState } from "react";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (name: string) => void;
}

export function ManageEventTypesDialog({ open, onOpenChange, onCreated }: Props) {
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editedName, setEditedName] = useState("");
  const { data: categories = [], isLoading, isError } = trpc.categories.list.useQuery();
  const utils = trpc.useUtils();

  const create = trpc.categories.createUserCategory.useMutation({
    onSuccess: async (category) => {
      setName("");
      onCreated(category.name);
      toast.success("Tipo de evento criado!");
      await utils.categories.list.invalidate();
    },
    onError: (error) => toast.error(error.message),
  });
  const update = trpc.categories.updateUserCategory.useMutation({
    onSuccess: async () => {
      setEditingId(null);
      toast.success("Tipo de evento atualizado!");
      await utils.categories.list.invalidate();
    },
    onError: (error) => toast.error(error.message),
  });
  const remove = trpc.categories.deleteUserCategory.useMutation({
    onSuccess: async () => {
      toast.success("Tipo de evento excluído!");
      await utils.categories.list.invalidate();
    },
    onError: (error) => toast.error(error.message),
  });
  const pending = create.isPending || update.isPending || remove.isPending;

  const createType = () => {
    if (pending || isLoading || isError) return;
    if (!name.trim()) {
      toast.error("Informe o nome do tipo de evento.");
      return;
    }
    create.mutate({ name: name.trim() });
  };
  const saveType = () => {
    if (editingId === null || pending) return;
    if (!editedName.trim()) {
      toast.error("Informe o nome do tipo de evento.");
      return;
    }
    update.mutate({ id: editingId, name: editedName.trim() });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[95vw] sm:max-w-md">
        <DialogHeader><DialogTitle>Gerenciar tipos de evento</DialogTitle></DialogHeader>
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); createType(); }}>
          <Input aria-label="Novo tipo de evento" value={name} onChange={(event) => setName(event.target.value)} maxLength={100} placeholder="Nome do tipo" />
          <Button type="submit" disabled={pending || isLoading || isError}><Plus className="h-4 w-4 mr-1" />Adicionar</Button>
        </form>
        {isLoading ? <p>Carregando tipos...</p> : isError ? <p>Não foi possível carregar os tipos de evento.</p> : (
          <div className="max-h-[55vh] overflow-y-auto space-y-2">
            {categories.map((category) => (
              <div key={category.id} className="flex items-center gap-2">
                {editingId === category.id ? (
                  <>
                    <Input aria-label="Editar tipo de evento" value={editedName} maxLength={100} onChange={(event) => setEditedName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); saveType(); } if (event.key === "Escape") setEditingId(null); }} />
                    <Button type="button" variant="ghost" size="icon" aria-label="Salvar" disabled={pending} onClick={saveType}><Check className="h-4 w-4" /></Button>
                    <Button type="button" variant="ghost" size="icon" aria-label="Cancelar" disabled={pending} onClick={() => setEditingId(null)}><X className="h-4 w-4" /></Button>
                  </>
                ) : (
                  <>
                    <span className="flex-1 break-words">{category.name}</span>
                    <Button type="button" variant="ghost" size="icon" aria-label={`Editar ${category.name}`} disabled={pending} onClick={() => { setEditingId(category.id); setEditedName(category.name); }}><Pencil className="h-4 w-4" /></Button>
                    <Button type="button" variant="ghost" size="icon" aria-label={`Excluir ${category.name}`} disabled={pending} onClick={() => {
                      if (window.confirm(`Excluir "${category.name}"? Os eventos já criados na agenda não serão apagados.`)) remove.mutate({ id: category.id });
                    }}><Trash2 className="h-4 w-4" /></Button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
