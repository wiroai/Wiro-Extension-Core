import { useEffect, useState } from 'preact/hooks';
import type { Account, Job, ModelSummary, TaskOutput } from '../../types.js';
import type { SafetyBlock, SafetyGate, SafetyMode } from '../../safety/types.js';
import { resultRefusal } from '../../safety/messages.js';
import { offerPricing, shortPricing } from '../../pricing/price.js';
import type { PriceQuote } from '../../pricing/price.js';
import { formatBalance, inUnit } from '../../pricing/money.js';
import { REPORT_NOTE_MAX, REPORT_REASONS, type ReportReason, type WiroApi } from '../../wiro/api.js';
import { READ_ACCESS_LINE } from '../../wiro/client.js';
import { ADD_FUNDS_PATH, type Refusal } from '../../wiro/refusal.js';

export const Icon = {
  dots: () => <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></svg>,
  download: () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>,
  link: () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>,
  external: () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>,
};

export function initials(text: string): string {
  return text.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).map(word => word.charAt(0)).join('').slice(0, 2);
}

export function ownerOf(slug: string): string {
  return slug.split('/')[0] ?? slug;
}

/** Two letters for a model's tile, from the model part of its owner/slug. */
export function modelInitials(slug: string): string {
  return initials(slug.split('/').pop() ?? slug);
}

export function hostOf(url?: string): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function fileNameOf(url?: string): string {
  if (!url) return '';
  try {
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
    return name || hostOf(url);
  } catch {
    return url.slice(0, 60);
  }
}

export function Header(props: {
  account?: Account | null;
  /** A build sold through an app store: credits, bought in the app, and no account page on wiro.ai. */
  store?: boolean;
  onHistory: () => void;
  onTray: () => void;
  onAccount: () => void;
  onGetCredits?: () => void;
  onSignOut: () => void;
  onHome: () => void;
}) {
  const [open, setOpen] = useState(false);
  const balance = props.account?.balance?.totalUsd;
  const workspace = props.account?.workspace;
  const name = workspace?.kind === 'team' ? (workspace.teamName || workspace.organizationName || 'Team') : 'Personal';
  return (
    <div class="top">
      <button class="back" style="font-weight:550;color:var(--ink)" onClick={props.onHome} title="Home">{name}</button>
      {typeof balance === 'number' && <span class={`bal${balance < 1 ? ' low' : ''}`} title={props.store ? 'Wiro credit balance' : 'Wiro wallet balance'}>{formatBalance(balance)}</span>}
      <button class="icon-btn" aria-label="Menu" onClick={() => setOpen(!open)}><Icon.dots /></button>
      {open && (
        <div class="menu-pop" onClick={() => setOpen(false)}>
          <button onClick={props.onHistory}>History</button>
          <button onClick={props.onTray}>Tray</button>
          {props.onGetCredits && <button onClick={props.onGetCredits}>Get credits</button>}
          {/* The account can be deleted from here (App Store guideline 5.1.1(v)): on wiro.ai's account page, or in a
              store build on wiro.ai's deletion page, which links to no purchase. */}
          <button onClick={props.onAccount}>{props.store ? 'Delete account' : 'Account and deletion'}</button>
          <button onClick={props.onSignOut}>Sign out</button>
        </div>
      )}
    </div>
  );
}

export function InputCard({ job }: { job: Job }) {
  if (job.kind === 'selection') {
    return (
      <div class="card quote">
        <div class="label">Selected text</div>
        <q>{job.text}</q>
        <div class="meta"><span>{(job.text ?? '').length.toLocaleString('en-US')} characters</span><span>{hostOf(job.pageUrl)}</span></div>
      </div>
    );
  }
  const media = job.kind === 'image'
    ? <img src={job.url} alt="" />
    : job.kind === 'video'
      ? <video src={job.url} muted preload="metadata" />
      : <span class="thumb">{job.kind === 'audio' ? '♪' : 'WWW'}</span>;
  return (
    <div class="card src">
      {media}
      <div style="min-width:0">
        <div class="n">{job.kind === 'page' ? (job.pageTitle || hostOf(job.url)) : fileNameOf(job.url)}</div>
        <div class="s">{job.kind === 'page' ? job.url : hostOf(job.pageUrl)}</div>
      </div>
    </div>
  );
}

// Models go by owner/slug, as on wiro.ai and in the API. The title is the
// model page's headline, so it sits below in small type.

/** The picked model: owner/slug, then its title and price in small type. */
export function ModelButton({ model, onClick, hint }: { model?: ModelSummary; onClick: () => void; hint?: string }) {
  return (
    <button class="mbtn" onClick={onClick}>
      <span class="mi">{model ? modelInitials(model.slug) : '?'}</span>
      <span class="mt">
        <b>{model?.slug ?? 'Choose a model'}</b>
        {model && <span>{model.title}</span>}
        <span>{model ? <>{shortPricing(model)} <OfferBadge percent={model.discountPercent} /></> : hint}</span>
      </span>
      <span class="ch">Change ▾</span>
    </button>
  );
}

/**
 * A model in a picker list. owner/slug takes the whole first line, so it is
 * seldom cut; the title and the price share the small second line.
 */
export function ModelRow({ model, selected, note, onPick }: { model: ModelSummary; selected: boolean; note?: string; onPick: () => void }) {
  return (
    <button class="row model" aria-selected={selected} onClick={onPick}>
      <span class="mi">{modelInitials(model.slug)}</span>
      <span class="n">{model.slug}</span>
      <span class="o">{note && `${note} · `}<OfferBadge percent={model.discountPercent} />{model.title}</span>
      <span class="pr" title={inUnit(offerPricing(model))}>{shortPricing(model)}</span>
    </button>
  );
}

/** The caller's offer on a model, as wiro.ai shows it beside the name. */
export function OfferBadge({ percent }: { percent?: number }) {
  if (!percent) return null;
  return <span class="offer" title="Your discount comes off the part of a charge paid from deposits.">{Number(percent.toFixed(2))}% off</span>;
}

/** The price before a run: the struck list price beside the new one when there is an offer. */
export function PriceBox({ quote }: { quote: PriceQuote }) {
  const options = quote.options ?? [];
  return (
    <div class="price">
      <div class="row">
        <span>Price <OfferBadge percent={quote.discountPercent} /></span>
        {quote.listLabel
          ? <strong><s>{quote.listLabel}</s> <ins>{quote.label}</ins></strong>
          : <strong>{quote.label}</strong>}
      </div>
      {quote.note && <p>{quote.note}</p>}
      {options.length > 1 && (
        <details class="price-options">
          <summary>All prices ({options.length})</summary>
          <ul>
            {options.map((option, index) => (
              <li key={index} class={option.current ? 'cur' : undefined} aria-current={option.current ? 'true' : undefined}>
                <span class="c">{option.conditions.length > 0 ? option.conditions.join(' · ') : 'Any settings'}{option.note ? <small>{option.note}</small> : null}</span>
                <span class="p">{option.price}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/**
 * Work that Wiro refused before it started: Wiro's sentence, what can change it,
 * and a button for that: the page on wiro.ai that shows the rule or the limit,
 * or adding funds. A store build shows its own words, offers credits from the
 * store and links to no page on wiro.ai.
 */
export function RefusalBox({ refusal, site, openTab, onGetCredits }: {
  refusal: Refusal;
  site: string;
  openTab: (url: string) => void;
  /** Set in a store build: credits are bought in the app. */
  onGetCredits?: () => void;
}) {
  const store = Boolean(onGetCredits);
  const words = store && refusal.store ? refusal.store : refusal;
  const { action } = refusal;
  return (
    <div class="box err" role="alert">
      <span>{inUnit(words.message)}</span>
      <span>{inUnit(words.help)}</span>
      {action.kind === 'funds' && (store
        ? <button class="btn sm" onClick={onGetCredits}>Get credits</button>
        : <button class="btn sm" onClick={() => openTab(`${site}${ADD_FUNDS_PATH}`)}>Add funds on wiro.ai <Icon.external /></button>)}
      {action.kind === 'page' && !store && <button class="btn sm" onClick={() => openTab(`${site}${action.path}`)}>{action.label} <Icon.external /></button>}
    </div>
  );
}

/** The project picked at sign-in has a read key: another project can run models. */
export function ReadAccessBox({ onSwitch }: { onSwitch: () => void }) {
  return (
    <div class="box err" role="alert">
      <span>{READ_ACCESS_LINE}</span>
      <button class="btn sm" onClick={onSwitch}>Sign in with another project</button>
    </div>
  );
}

const REASON_LABELS: Record<ReportReason, string> = {
  'Harmful or offensive': 'Harmful or offensive',
  'Mature Content': 'Mature content',
  'This uses my art': 'This uses my art',
  'Does not work': 'Does not work',
  Other: 'Other',
};

/** Reports a result to Wiro's team: a reason and a few words. */
export function ReportButton({ api, taskId }: { api: WiroApi; taskId: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason>(REPORT_REASONS[0]);
  const [description, setDescription] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string>();

  async function send() {
    setSending(true);
    setError(undefined);
    try {
      await api.reportResult({ taskId, reason, description: description.trim() });
      setSent(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSending(false);
    }
  }

  if (sent) return <p class="fine">Thanks. Wiro's team reviews every report.</p>;
  if (!open) return <button class="btn xs" onClick={() => setOpen(true)}>Report</button>;
  return (
    <div class="card report">
      <div class="fld">
        <div class="l">Report this result</div>
        <select value={reason} onChange={event => setReason((event.currentTarget as HTMLSelectElement).value as ReportReason)}>
          {REPORT_REASONS.map(item => <option value={item}>{REASON_LABELS[item]}</option>)}
        </select>
        <textarea placeholder="What is wrong with it?" maxLength={REPORT_NOTE_MAX} value={description}
          onInput={event => setDescription((event.currentTarget as HTMLTextAreaElement).value)} />
      </div>
      {error && <div class="box err">{error}</div>}
      <div class="btnrow">
        <button class="btn sm" onClick={() => setOpen(false)}>Cancel</button>
        <button class="btn pri sm" disabled={sending || !description.trim()} onClick={send}>{sending ? 'Sending…' : 'Send report'}</button>
      </div>
    </div>
  );
}

/** Saves a file from the Wiro CDN (it allows any origin) without the downloads permission. */
export async function saveFile(url: string, name?: string): Promise<void> {
  const response = await fetch(url);
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = name || fileNameOf(url) || 'wiro-output';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
}

export function Outputs({ outputs, transparentHint }: { outputs: TaskOutput[]; transparentHint?: boolean }) {
  if (outputs.length === 0) return <div class="empty">The run finished without files.</div>;
  return (
    <>
      {outputs.map((output, index) => {
        const key = `${output.url ?? ''}${index}`;
        if (output.kind === 'text') return <div class="res" key={key}><pre>{output.text ?? ''}</pre></div>;
        if (!output.url) return null;
        if (output.kind === 'image') return <div class={`res${transparentHint || output.mimeType === 'image/png' ? ' cut' : ''}`} key={key}><img src={output.url} alt="" /></div>;
        if (output.kind === 'video') return <div class="res" key={key}><video src={output.url} controls autoplay muted loop playsInline /></div>;
        if (output.kind === 'audio') return <div class="res" key={key}><audio src={output.url} controls /></div>;
        return <div class="res" key={key}><div class="file"><b>{output.name || fileNameOf(output.url)}</b><span class="sub">{output.mimeType}</span></div></div>;
      })}
    </>
  );
}

export interface ScreenedOutputs {
  /** The results that may show. */
  shown: TaskOutput[];
  /** Why the others are hidden. */
  hidden: SafetyBlock[];
  /** True while the filter looks; nothing shows until it is done. */
  checking: boolean;
  /** Looks again at results that could not be checked. */
  retry: () => void;
}

const UNSCREENED = { hidden: [] as SafetyBlock[], checking: false };

/** Results after the on-device filter (Safari). Without a filter, every result shows at once. */
export function useScreened(safety: SafetyGate | undefined, outputs: TaskOutput[] | undefined, mode: SafetyMode): ScreenedOutputs {
  const list = outputs ?? [];
  // By content, so that a list rebuilt on every render is not checked again.
  const key = list.map(output => `${output.kind} ${output.url ?? ''} ${output.text ?? ''}`).join('\n');
  const [state, setState] = useState<{ key: string; shown: TaskOutput[]; hidden: SafetyBlock[]; checking: boolean }>(
    () => ({ key, shown: safety ? [] : list, hidden: [], checking: Boolean(safety && list.length) }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!safety || list.length === 0) {
      setState({ key, shown: list, ...UNSCREENED });
      return;
    }
    let live = true;
    setState({ key, shown: [], hidden: [], checking: true });
    void Promise.all(list.map(output => safety.checkOutput(output, mode)
      .catch((error: unknown): SafetyBlock => ({ category: 'unchecked', reason: String(error) }))))
      .then(blocks => {
        if (live) setState({ key, shown: list.filter((_, index) => !blocks[index]), hidden: blocks.filter((block): block is SafetyBlock => Boolean(block)), checking: false });
      });
    return () => { live = false; };
  }, [safety, key, mode, attempt]);
  // A new list shows nothing until it has been looked at.
  const current = state.key === key ? state : { key, shown: safety ? [] : list, hidden: [], checking: Boolean(safety && list.length) };
  return { shown: current.shown, hidden: current.hidden, checking: current.checking, retry: () => setAttempt(count => count + 1) };
}

/** Says why results are hidden; offers another look when they could not be checked. */
export function HiddenResults({ screened }: { screened: ScreenedOutputs }) {
  if (screened.checking) return <div class="empty">Checking the result on your Mac…</div>;
  if (screened.hidden.length === 0) return null;
  const block = screened.hidden.find(item => item.category !== 'unchecked') ?? screened.hidden[0] as SafetyBlock;
  return (
    <div class="box warn">
      <span>{resultRefusal(block)}</span>
      {block.category === 'unchecked' && <button class="btn sm" onClick={screened.retry}>Check again</button>}
    </div>
  );
}

/** Asked once, before the first run that sends a picture or clip (Safari). */
export function ConsentCard({ onAgree, onCancel }: { onAgree: () => void; onCancel: () => void }) {
  return (
    <div class="card" style="padding:12px;display:grid;gap:10px">
      <div style="font-weight:600">Before you change a photo or clip</div>
      <p style="margin:0;font-size:12.5px">Use only photos and clips you have the right to use, and change people only with their consent. Wiro refuses nudity and sexual changes of anyone, checks every picture, clip and result on your Mac, and pauses runs after repeated requests that break these rules.</p>
      <div class="btnrow">
        <button class="btn pri sm" onClick={onAgree}>I agree</button>
        <button class="btn sm" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
