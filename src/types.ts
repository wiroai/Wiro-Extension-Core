// Shapes shared by the background script and the panel. The Wiro shapes are
// read from the Wiro API's answers (wiro/shapes.ts, wiro/studio.ts), in the
// form the Wiro MCP server (@wiro-ai/wiro-mcp) gives them too.

/** What the user right-clicked. */
export type ContentKind = 'image' | 'video' | 'audio' | 'selection' | 'page';

/** The file kinds a model parameter can take. */
export type MediaKind = 'image' | 'video' | 'audio' | 'file';

/** One right-click, handed from the background script to the panel. */
export interface Job {
  id: string;
  kind: ContentKind;
  /** The catalog action the user picked, or undefined for "More actions". */
  actionId?: string;
  /** The image, video or audio URL (srcUrl), or the link URL. */
  url?: string;
  /** The page the click happened on. */
  pageUrl?: string;
  pageTitle?: string;
  /** Selected text. */
  text?: string;
  createdAt: number;
}

/** A model in a list (Tool/List). */
export interface ModelSummary {
  slug: string;
  title: string;
  description?: string;
  categories: string[];
  pricing?: string;
  estimatedCostUsd?: number | null;
  discountPercent?: number;
}

export interface ModelParameter {
  id: string;
  type: string;
  label: string;
  description?: string;
  default?: string;
  sample?: string;
  required: boolean;
  placeholder?: string;
  note?: string;
  options: Array<{ label: string; value: string }>;
  min?: number;
  max?: number;
  step?: number;
  advanced: boolean;
}

/** One row of a model's price list, as Wiro stores it (dynamicprice). */
export interface PriceRow {
  price: number;
  priceMethod: string;
  inputs?: Record<string, unknown>;
  note?: string;
  priceExtra?: number;
  /** On a price per output file: what each input image adds to every output file. On a megapixel price: per block of each input image. */
  priceInput?: number;
  /** On a price per second of input audio or video: the most seconds each input counts. */
  maxSeconds?: number;
}

/** A model with its form (Tool/Detail). `priceList` is the model's price rows, for pricing each setting. */
export interface ModelDetail extends ModelSummary {
  pricingNotes?: string[];
  parameters: Array<{ title: string; items: ModelParameter[] }>;
  priceList?: PriceRow[];
  /** Settings sent on every run at this value and never shown: the strictest provider filter, in the App Store build. */
  fixed?: Record<string, string>;
}

export type TaskState = 'submitted' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface TaskOutput {
  name?: string;
  mimeType: string;
  sizeBytes: number | null;
  url?: string;
  kind: 'image' | 'video' | 'audio' | 'text' | 'file';
  text?: string;
}

export interface TaskReference {
  id?: string;
  token?: string;
  model?: string;
  status?: string;
  durationSeconds?: number | null;
  costUsd?: number | null;
  chargedUsd?: number | null;
}

export interface TaskResult {
  state: TaskState;
  task: TaskReference;
  outputs: TaskOutput[];
  /** The text answer of a model that writes one. */
  response?: string;
  error?: string;
}

export interface Account {
  /** The project the sign-in is for. */
  projectId?: string;
  workspace: { kind: 'personal' | 'team' | 'unknown'; teamName?: string; organizationName?: string; role?: 'admin' | 'member' };
  balance: { currency: 'USD'; totalUsd: number; depositUsd: number; couponCreditUsd: number; storeRevenueUsd: number } | null;
}

export interface StudioRun {
  id: string;
  model?: string;
  modelTitle?: string;
  status: string;
  state: 'running' | 'completed' | 'failed' | 'cancelled';
  outputs: Array<{ url: string; name?: string; mimeType?: string; sizeBytes?: number | null }>;
  text?: string;
  costUsd?: number | null;
}

export interface AgentTurn {
  agent: string;
  session: string;
  done: boolean;
  message: {
    messageId: string;
    state: string;
    status: string;
    reply?: string;
    /** Wiro-hosted files the reply links. */
    mediaUrls: string[];
    creditsUsed?: number | null;
  };
  llmCostUsd?: number | null;
  modelRuns?: StudioRun[];
  /** Model runs of the turn are still going, or have yet to start. */
  modelRunsPending?: boolean;
}

/** An item kept in the tray to combine later. */
export interface TrayItem {
  id: string;
  kind: MediaKind | 'text';
  url?: string;
  text?: string;
  title: string;
  from?: string;
  addedAt: number;
}

/** A finished run, kept locally for the History view. */
export interface HistoryEntry {
  id: string;
  /** Wiro's task id, for a report on the result. */
  taskId?: string;
  model: string;
  modelTitle?: string;
  actionLabel?: string;
  outputs: TaskOutput[];
  chargedUsd?: number | null;
  at: number;
  /** How the on-device filter reads this run's text results (Safari); `chat` when left out. */
  safetyMode?: 'generate' | 'edit' | 'chat' | 'read';
}
