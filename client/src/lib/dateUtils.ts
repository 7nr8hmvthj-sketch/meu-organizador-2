/**
 * Utilitários de data compartilhados entre páginas.
 * Usa hora LOCAL do navegador para extrair YYYY-MM-DD,
 * garantindo que o dia exibido corresponda ao dia percebido pelo usuário.
 */

const DATE_KEY_PREFIX = /^\d{4}-\d{2}-\d{2}/;

function dateToLocalKey(date: Date): string {
  if (Number.isNaN(date.getTime())) return "";
  // Hora LOCAL (não UTC) para evitar troca de dia em UTC-3
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function normalizeDateKey(dateInput: string | Date | null | undefined): string {
  if (!dateInput) return "";

  if (typeof dateInput === "string") {
    const trimmed = dateInput.trim();
    // Já é YYYY-MM-DD ou ISO: mantém a parte da data sem criar Date
    if (DATE_KEY_PREFIX.test(trimmed)) return trimmed.substring(0, 10);
    return dateToLocalKey(new Date(trimmed));
  }

  if (dateInput instanceof Date) return dateToLocalKey(dateInput);
  return "";
}
