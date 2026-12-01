import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Briefcase, DollarSign, Receipt } from "lucide-react";
import { FinancialSummaryCard } from "@/components/FinancialSummaryCard";
import WorkplaceManager from "@/components/WorkplaceManager";
import { UnlinkedRateManager } from "@/components/UnlinkedRateManager";

export default function FinancePage() {
  const [showWorkplaceManager, setShowWorkplaceManager] = useState(false);
  const [showUnlinkedManager, setShowUnlinkedManager] = useState(false);

  return (
    <div className="space-y-6 animate-in fade-in duration-500 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2 text-primary">
            <DollarSign className="w-6 h-6" /> Gestão Financeira
          </h1>
          <p className="text-muted-foreground text-sm">
            Recebimentos de plantões por local de trabalho, plantões avulsos e ajustes de RH.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowWorkplaceManager(true)}>
            <Briefcase className="w-4 h-4 mr-2" /> Locais de Trabalho
          </Button>
          <Button variant="outline" size="sm" onClick={() => setShowUnlinkedManager(true)}>
            <Receipt className="w-4 h-4 mr-2" /> Plantões Avulsos
          </Button>
        </div>
      </div>

      <FinancialSummaryCard />

      <WorkplaceManager open={showWorkplaceManager} onOpenChange={setShowWorkplaceManager} />
      <UnlinkedRateManager open={showUnlinkedManager} onOpenChange={setShowUnlinkedManager} />
    </div>
  );
}
