export interface DictationEntry {
  id: string;
  text: string;
  latencyMs: number;
  engine: string;
  createdAt: number;
}

const STORAGE_KEY = "nex-voice:history:v1";
const MAX_ENTRIES = 40;

export function loadHistory(): DictationEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is DictationEntry =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as DictationEntry).id === "string" &&
        typeof (item as DictationEntry).text === "string" &&
        typeof (item as DictationEntry).latencyMs === "number" &&
        typeof (item as DictationEntry).createdAt === "number",
    );
  } catch {
    return [];
  }
}

export function appendHistory(
  current: DictationEntry[],
  entry: Omit<DictationEntry, "id" | "createdAt">,
): DictationEntry[] {
  const text = entry.text.trim();
  if (!text) return current;
  const next: DictationEntry[] = [
    {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      text,
      latencyMs: entry.latencyMs,
      engine: entry.engine,
      createdAt: Date.now(),
    },
    ...current,
  ].slice(0, MAX_ENTRIES);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function formatEntryTime(ts: number): string {
  const diffMs = Date.now() - ts;
  if (diffMs < 60_000) return "Agora";
  const d = new Date(ts);
  return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}
