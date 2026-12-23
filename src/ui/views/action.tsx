import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Services } from '../services.js';
import { addHistory, addToTray, CONSENT_KEY, lastModel, noteCharge, readTray, rememberModel } from '../services.js';
import type { CatalogAction } from '../../catalog/catalog.js';
import { actionInput, actionTitle } from '../../catalog/catalog.js';
import type { SortOrder } from '../../catalog/models.js';
import { acceptsInput, buildParams, fileFieldPositions, missingInputs, orderedFileSlots, slotsFor, withDefaults, type CommonValues, type InputFit } from '../../gateway/gateway.js';
import { formatUsd, quote } from '../../pricing/price.js';
import { formatBalance } from '../../pricing/money.js';
import type { Account, Job, MediaKind, ModelDetail, ModelSummary, TaskReference, TaskResult, TrayItem } from '../../types.js';
import { CommonFields, SpecificFields } from '../components/fields.js';
import { ConsentCard, HiddenResults, Icon, InputCard, ModelButton, ModelRow, Outputs, PriceBox, RefusalBox, ReportButton, saveFile, useScreened } from '../components/common.js';
import { WiroError } from '../../wiro/client.js';
import type { Refusal } from '../../wiro/refusal.js';
import { outputMode, runContent, runMode, screenReading, screenRun } from '../../safety/screen.js';
import { pauseRefusal, requestRefusal, SAFETY_NOTE } from '../../safety/messages.js';
import type { SafetyBlock } from '../../safety/types.js';

type Phase = 'form' | 'running' | 'done' | 'failed';

function initialValues(job: Job, input: MediaKind | 'text' | 'url'): CommonValues {
  const values: CommonValues = { files: {} };
  if (job.kind === 'selection') values.prompt = job.text ?? '';
  else if (input === 'url') values.url = job.url;
  else if (job.url) values.files[input === 'text' ? 'image' : input] = [job.url];
  return values;
}

/** What a run cost. A model with a discount is charged less than the list price, so its run has no amount until the charge is known. */
function costOf(task: TaskReference, model: ModelDetail | undefined): number | undefined {
  return task.chargedUsd ?? (model?.discountPercent ? undefined : task.costUsd) ?? undefined;
}

export function ActionView(props: {
  services: Services;
  job: Job;
  action: CatalogAction;
  account?: Account | null;
  onBack: () => void;
  onError: (error: unknown) => void;
  onBalanceChange: () => void;
  /** Set in a store build: credits are bought in the app. */
  onGetCredits?: () => void;
}) {
  const { services, job, action } = props;
  const { platform, api, directory, config } = services;
  const store = Boolean(platform.store);
  const input = actionInput(action);
  const actionKey = `${action.kind}:${action.id}`;

  const [sort, setSort] = useState<SortOrder>('popular');
  const [models, setModels] = useState<ModelSummary[] | null>(null);
  const [fits, setFits] = useState<Record<string, InputFit>>({});
  const [selected, setSelected] = useState<string>();
  const [explicitPick, setExplicitPick] = useState(false);
  const [detail, setDetail] = useState<ModelDetail>();
  const [picking, setPicking] = useState(false);
  const [filter, setFilter] = useState('');
  const [values, setValues] = useState<CommonValues>(() => initialValues(job, input));
  const [specific, setSpecific] = useState<Record<string, string | boolean>>({});
  const [phase, setPhase] = useState<Phase>('form');
  const [progress, setProgress] = useState<TaskResult>();
  const [result, setResult] = useState<TaskResult>();
  const [message, setMessage] = useState<string>();
  const [refusal, setRefusal] = useState<Refusal>();
  const [mediaSeconds, setMediaSeconds] = useState<number>();
  const [tray, setTray] = useState<TrayItem[]>([]);
  // The on-device filter (Safari): why it refused the last run, whether it asks for consent first, whether it is looking.
  const [safetyBlock, setSafetyBlock] = useState<SafetyBlock>();
  const [askConsent, setAskConsent] = useState(false);
  const [checking, setChecking] = useState(false);
  const [startedAt, setStartedAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const abort = useRef<AbortController | undefined>(undefined);

  // The category's models, live from Wiro.
  useEffect(() => {
    let live = true;
    setModels(null);
    directory.list(action.categories, sort, { skipLive: action.skipLive, exclude: action.exclude })
      .then(async list => {
        if (!live) return;
        setModels(list);
        void directory.checkInputs(list, input, (slug, fit) => live && setFits(current => ({ ...current, [slug]: fit })));
        if (!selected) {
          const remembered = await lastModel(platform, actionKey);
          const pick = list.some(model => model.slug === remembered)
            ? remembered
            : await directory.pickDefault(action.categories, input, { skipLive: action.skipLive, exclude: action.exclude });
          if (live && pick) setSelected(pick);
        }
      })
      .catch(props.onError);
    return () => { live = false; };
  }, [action.id, sort]);

  // The picked model's schema. If it cannot take the clicked item, move on to the next one.
  useEffect(() => {
    if (!selected) return;
    let live = true;
    setDetail(undefined);
    directory.detail(selected)
      .then(model => {
        if (!live) return;
        if (!acceptsInput(model, input) && !explicitPick && models) {
          setFits(current => ({ ...current, [model.slug]: 'none' }));
          const next = models.find(candidate => candidate.slug !== model.slug && fits[candidate.slug] !== 'none' && models.indexOf(candidate) > models.findIndex(m => m.slug === model.slug));
          if (next) {
            setSelected(next.slug);
            return;
          }
        }
        setDetail(model);
      })
      .catch(props.onError);
    return () => { live = false; };
  }, [selected]);

  // Seconds of the clicked video or audio, for per-second prices.
  useEffect(() => {
    if ((job.kind !== 'video' && job.kind !== 'audio') || !job.url) return;
    const element = document.createElement(job.kind);
    element.preload = 'metadata';
    element.src = job.url;
    element.onloadedmetadata = () => Number.isFinite(element.duration) && setMediaSeconds(element.duration);
  }, [job.url]);

  useEffect(() => {
    void readTray(platform).then(setTray);
  }, [props.account]);

  useEffect(() => {
    if (phase !== 'running') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [phase]);

  const slots = useMemo(() => (detail ? slotsFor(detail) : undefined), [detail]);
  const params = useMemo(() => (detail ? buildParams(detail, values, specific) : {}), [detail, values, specific]);
  const priceQuote = detail ? quote(detail, withDefaults(detail, params), { promptChars: (values.prompt ?? '').length, mediaSeconds }) : undefined;
  const missing = detail ? missingInputs(detail, params) : [];
  const balance = props.account?.balance?.totalUsd;
  // What the run is expected to take from the wallet, after any discount.
  const payable = priceQuote?.amount;
  const payLabel = priceQuote?.label ?? '';
  const tooLow = typeof balance === 'number' && payable !== undefined && balance < payable;
  const current = models?.find(model => model.slug === selected);
  const title = actionTitle(action);
  const screened = useScreened(platform.safety, phase === 'done' ? result?.outputs : undefined, outputMode(action));

  // File fields other than the one the clicked item fills (a last frame, a second clip, a garment).
  const extraFileFields = useMemo(() => {
    if (!slots) return [];
    const clickedKind = job.url && job.kind !== 'page' && job.kind !== 'selection' ? job.kind : undefined;
    const ordered = orderedFileSlots(slots);
    return fileFieldPositions(slots).filter(({ slot, position }) => {
      if (position !== 0) return true;
      const takesClicked = slot.kind === clickedKind
        || (slot.kind === 'file' && clickedKind !== undefined && !ordered.some(other => other.kind === clickedKind));
      return !takesClicked;
    });
  }, [slots, job]);

  function setExtraFile(kind: MediaKind, index: number, url: string) {
    const list = [...(values.files[kind] ?? [])];
    while (list.length < index) list.push('');
    list[index] = url;
    setValues({ ...values, files: { ...values.files, [kind]: list } });
  }

  /** The on-device filter's look at the run (Safari). True when it may go. */
  async function passesFilter(agreed: boolean): Promise<boolean> {
    const safety = platform.safety;
    if (!safety || !detail) return true;
    setSafetyBlock(undefined);
    setMessage(undefined);
    setRefusal(undefined);
    const paused = await safety.pausedFor();
    if (paused > 0) {
      setPhase('failed');
      setMessage(pauseRefusal(paused));
      return false;
    }
    const content = runContent(detail, params);
    if (content.media.length > 0 && !agreed && !(await platform.storage.get(CONSENT_KEY))) {
      setAskConsent(true);
      return false;
    }
    setChecking(true);
    try {
      const mode = runMode(action, content);
      const block = mode === 'read' ? await screenReading(safety, detail, content, job.text) : await screenRun(safety, detail, content, mode);
      if (!block) return true;
      setSafetyBlock(block);
      if (block.category !== 'unchecked') {
        const left = await safety.noteBlock();
        if (left > 0) setMessage(pauseRefusal(left));
      }
      return false;
    } finally {
      setChecking(false);
    }
  }

  async function agree() {
    await platform.storage.set(CONSENT_KEY, { at: Date.now() });
    setAskConsent(false);
    await run(true);
  }

  async function run(agreed = false) {
    if (!detail) return;
    if (!(await passesFilter(agreed))) return;
    setPhase('running');
    setMessage(undefined);
    setRefusal(undefined);
    setProgress(undefined);
    setStartedAt(Date.now());
    const controller = new AbortController();
    abort.current = controller;
    try {
      const final = await api.runToEnd(detail.slug, params, setProgress, controller.signal);
      setResult(final);
      if (final.state === 'completed') {
        setPhase('done');
        await rememberModel(platform, actionKey, detail.slug);
        const id = final.task.id ?? final.task.token ?? String(Date.now());
        const cost = costOf(final.task, detail);
        await addHistory(platform, {
          id,
          ...(final.task.id ? { taskId: final.task.id } : {}),
          model: detail.slug,
          modelTitle: detail.title,
          actionLabel: title,
          outputs: final.outputs,
          chargedUsd: cost ?? null,
          at: Date.now(),
          ...(platform.safety ? { safetyMode: outputMode(action) } : {}),
        });
        props.onBalanceChange();
        if (cost === undefined) void showCharge(final, id).catch(() => undefined);
      } else {
        setPhase('failed');
        setMessage(final.error || (final.state === 'cancelled' ? 'The run was cancelled.' : 'The run failed. Failed runs are not charged.'));
      }
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        setPhase('form');
        return;
      }
      setPhase('failed');
      // A refusal (a Model Access rule, a spend limit, the balance): shown once, here, with what changes it.
      if (error instanceof WiroError && error.refusal) {
        setRefusal(error.refusal);
        return;
      }
      // A read key: the panel offers another project at the top.
      if (!(error instanceof WiroError && error.readAccess)) setMessage(error instanceof Error ? error.message : String(error));
      props.onError(error);
    }
  }

  /** Adds the charge of a finished run to its result, which is on screen already, and to its history entry. */
  async function showCharge(final: TaskResult, id: string) {
    const chargedUsd = await api.readCharge(final.task);
    if (chargedUsd === undefined) return;
    setResult(shown => (shown === final ? { ...final, task: { ...final.task, chargedUsd } } : shown));
    await noteCharge(platform, id, chargedUsd);
  }

  async function cancel() {
    const task = progress?.task;
    abort.current?.abort();
    if (task?.id || task?.token) {
      try {
        await api.cancelTask(task);
      } catch {
        // It may have started or finished already; History shows the result.
      }
    }
    setPhase('form');
  }

  if (picking) {
    const shown = (models ?? []).filter(model => fits[model.slug] !== 'none')
      .filter(model => !filter || `${model.title} ${model.slug}`.toLowerCase().includes(filter.toLowerCase()));
    return (
      <>
        <button class="back" onClick={() => setPicking(false)}>← Back</button>
        <div>
          <div class="title">Choose a model</div>
          <div class="sub mono">{action.categories.join(' + ')} · {models ? `${shown.length} shown` : 'loading'}</div>
        </div>
        <input type="text" placeholder={`Search ${action.categories[0] ?? ''} models`} value={filter} onInput={event => setFilter((event.currentTarget as HTMLInputElement).value)} />
        <div class="chips">
          {(['price', 'popular', 'newest'] as SortOrder[]).map(order => (
            <button class="chip" aria-pressed={sort === order} onClick={() => setSort(order)}>
              {order === 'price' ? 'Lowest price' : order === 'popular' ? 'Popular' : 'Newest'}
            </button>
          ))}
        </div>
        {!models && <div class="empty">Loading models from Wiro…</div>}
        {models && shown.length === 0 && <div class="empty">No model in this category takes this yet.</div>}
        <div class="list">
          {shown.map(model => (
            <ModelRow model={model} selected={model.slug === selected}
              note={fits[model.slug] === 'partial' ? 'needs another file' : undefined}
              onPick={() => { setExplicitPick(true); setSelected(model.slug); setPicking(false); }} />
          ))}
        </div>
        <p class="fine">Live from Wiro's {action.categories.join(' and ')} {action.categories.length > 1 ? 'categories' : 'category'}. New models show up here on their own.</p>
      </>
    );
  }

  if (phase === 'running') {
    const seconds = Math.max(0, Math.round((now - startedAt) / 1000));
    return (
      <>
        <div class="title">{title}</div>
        <InputCard job={job} />
        <div class="run">
          <div class="spin" />
          <div>
            <div style="font-weight:550">{progress?.state === 'running' ? 'Running on Wiro' : 'Starting'}</div>
            <div class="sub mono">{detail?.slug} · {seconds} s</div>
          </div>
        </div>
        <div class="bar"><span /></div>
        <button class="btn sm" onClick={cancel}>Stop</button>
        <p class="fine">You can close this panel. Finished runs stay under History and in your Wiro task history.</p>
      </>
    );
  }

  if (phase === 'done' && result) {
    const charged = costOf(result.task, detail);
    // Only results the filter let through (Safari) show, save or copy.
    const first = screened.shown.find(output => output.url);
    return (
      <>
        <div class="title">{title}</div>
        <HiddenResults screened={screened} />
        {!screened.checking && (screened.shown.length > 0 || screened.hidden.length === 0) && <Outputs outputs={screened.shown} />}
        <div class="meta"><span>{detail?.slug}</span><span class="mono">{result.task.durationSeconds ? `${Math.round(result.task.durationSeconds)} s` : ''}</span></div>
        <div class="btnrow">
          {first?.url && <button class="btn pri sm" onClick={() => saveFile(first.url as string, first.name)}><Icon.download />Download</button>}
          {first?.url && <button class="btn sm" onClick={() => navigator.clipboard.writeText(first.url as string)}><Icon.link />Copy link</button>}
          {first?.url && <button class="btn sm" onClick={() => addToTray(platform, { kind: first.kind === 'text' ? 'text' : (first.kind as MediaKind), url: first.url, title: first.name || title, from: 'Wiro result' })}>Add to tray</button>}
        </div>
        <div class="box ok">Done{typeof charged === 'number' ? ` · charged ${formatUsd(charged)}` : ''}</div>
        <div class="btnrow">
          <button class="btn sm" onClick={() => setPhase('form')}>Run again</button>
          {!store && <button class="btn sm" onClick={() => platform.openTab(`${config.site}/panel/task-history`)}>Task history <Icon.external /></button>}
        </div>
        {result.task.id && <ReportButton key={result.task.id} api={api} taskId={result.task.id} />}
      </>
    );
  }

  return (
    <>
      <button class="back" onClick={props.onBack}>← Home</button>
      <div class="title">{title}</div>
      {job.kind !== 'page' || input === 'url' ? <InputCard job={job} /> : null}
      {phase === 'failed' && refusal && <RefusalBox refusal={refusal} site={config.site} openTab={url => platform.openTab(url)} onGetCredits={props.onGetCredits} />}
      {phase === 'failed' && !refusal && message && <div class="box err">{message}</div>}
      {safetyBlock && <div class="box err">{requestRefusal(safetyBlock)}</div>}
      {safetyBlock && message && phase !== 'failed' && <div class="box err">{message}</div>}
      {askConsent && <ConsentCard onAgree={() => void agree()} onCancel={() => setAskConsent(false)} />}
      <div class="fld">
        <div class="l">Model <em>{action.categories.join(' + ')}{models ? ` · ${models.length} models` : ''}</em></div>
        <ModelButton model={current} onClick={() => setPicking(true)} hint={models ? 'No model yet' : 'Loading models…'} />
      </div>
      {models && models.length === 0 && (
        <div class="box warn">Wiro has no models in the {action.categories.join(' or ')} {action.categories.length > 1 ? 'categories' : 'category'} yet. They show up here as soon as they are added.</div>
      )}
      {!detail && selected && <div class="empty">Loading the model…</div>}
      {detail && slots && (
        <>
          <CommonFields slots={slots} values={values} onChange={setValues} promptMode={action.prompt ?? 'optional'} promptHint={action.promptHint} />
          {extraFileFields.map(({ slot, position: index }) => {
            const fromTray = tray.filter(item => (item.kind === slot.kind || slot.kind === 'file') && item.url);
            return (
              <div class="fld">
                <div class="l">{slot.param.label} <em>{slot.param.required ? 'required' : 'optional'}</em></div>
                <input type="url" placeholder={`Link to the ${slot.kind}`} value={values.files[slot.kind]?.[index] ?? ''}
                  onInput={event => setExtraFile(slot.kind, index, (event.currentTarget as HTMLInputElement).value)} />
                {fromTray.length > 0 && (
                  <select value="" onChange={event => setExtraFile(slot.kind, index, (event.currentTarget as HTMLSelectElement).value)}>
                    <option value="">From the tray…</option>
                    {fromTray.map(item => <option value={item.url}>{item.title}</option>)}
                  </select>
                )}
              </div>
            );
          })}
          <SpecificFields params={slots.rest} values={specific} onChange={setSpecific} />
          {priceQuote && <PriceBox quote={priceQuote} />}
          {missing.length > 0 && <div class="box warn">Fill in: {missing.map(param => param.label).join(', ')}.</div>}
          {tooLow && (
            <div class="box warn">
              <span>Your {store ? '' : 'Wiro '}balance is {formatBalance(balance ?? 0)} and this run costs {payLabel}.</span>
              {/* A store build sells credits in the app and may not point to a purchase outside it (App Store guideline 3.1.1). */}
              {props.onGetCredits
                ? <button class="btn sm" onClick={props.onGetCredits}>Get credits</button>
                : !store && <button class="btn sm" onClick={() => platform.openTab(`${config.site}/panel/wallet/deposit/credit-card`)}>Add funds on wiro.ai <Icon.external /></button>}
            </div>
          )}
          <button class="btn pri wide" disabled={missing.length > 0 || tooLow || checking || askConsent} onClick={() => void run()}>
            {checking ? 'Checking on your Mac…' : `${title} · ${payLabel}`}
          </button>
          <p class="fine">{store ? 'Paid with your Wiro credits.' : 'Paid from your Wiro wallet.'} Failed runs are not charged.{platform.safety ? ` ${SAFETY_NOTE}` : ''}</p>
        </>
      )}
    </>
  );
}
