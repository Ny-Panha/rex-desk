import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { calm } from '../../lib/calm';
import { t } from '../../lib/i18n';
import { ARROW } from './icons';
import { countOf, failedOf, timeParts, type WorkKind, type WorkPlanStep, type WorkStep } from './count';
import { comeUp, fadeIn, makeRoom, move, unroll } from './moves';

// Antigravity-style working flow: live "Working…" header + elapsed timer + real step checklist while working,
// collapsing to a single expandable summary ("Worked for 2m 7s · 5 steps") when finished. Looks: public/work-line.css.
const CHECK = (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.5 8.5 6.5 11.5 12.5 5" />
  </svg>
);
const CIRCLE_CHECK = (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="8" cy="8" r="6" />
    <path d="M5.5 8.2 7.2 10 10.7 6.3" />
  </svg>
);
const CIRCLE_OPEN = (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" aria-hidden="true">
    <circle cx="8" cy="8" r="6" />
  </svg>
);
const FAIL_ICON = (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
    <path d="M8 4.2v4.5M8 11.6h.01" />
  </svg>
);
const CHEV = (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 4.2 10 8l-4 3.8" />
  </svg>
);

export function timeWords(seconds: number) {
  const { form, first, second } = timeParts(seconds);
  if (form === 's') return t`${first}s`;
  if (!second) return form === 'min' ? t`${first}m` : t`${first}h`;
  return form === 'min' ? t`${first}m ${second}s` : t`${first}h ${second}m`;
}

/** Counts by itself, so a second that passes draws nothing else. ahead: remote computer clock offset in ms. */
function Clock({ since, ahead }: { since: string; ahead: number }) {
  const node = useRef<HTMLTimeElement>(null);
  const words = () => timeWords((Date.now() + ahead - Date.parse(since)) / 1000);
  useEffect(() => {
    const timer = setInterval(() => { if (node.current && !document.hidden) node.current.textContent = words(); }, 1000);
    return () => clearInterval(timer);
  });
  return <time ref={node}>{words()}</time>;
}

const Light = ({ words }: { words: string }) => <span className="wl-lit">{words}<i aria-hidden="true"><b data-words={words} /></i></span>;

function StatusMark({ state }: { state: 'active' | 'done' | 'failed' }) {
  if (state === 'active') return <span className="wl-st is-run" aria-hidden="true"><span className="wl-spin" /></span>;
  if (state === 'failed') return <span className="wl-st is-bad" aria-hidden="true">{FAIL_ICON}</span>;
  return <span className="wl-st is-done" aria-hidden="true">{CHECK}</span>;
}

function PlanIcon({ state }: { state: WorkPlanStep['state'] }) {
  if (state === 'done') return CIRCLE_CHECK;
  if (state === 'active') return <span className="wl-spin" />;
  return CIRCLE_OPEN;
}

function PlanBox({ steps }: { steps: WorkPlanStep[] }) {
  return (
    <ul className="wl-plan" aria-label={t('Steps')}>
      {steps.map(step => (
        <li key={step.id} className={`wl-plan-item is-${step.state}`}>
          <span className="wl-plan-ic" aria-hidden="true"><PlanIcon state={step.state} /></span>
          <span className="wl-plan-t">{step.text}</span>
        </li>
      ))}
    </ul>
  );
}

function StepContent({ step, active }: { step: WorkStep; active: boolean }) {
  if (step.thought) {
    const label = step.took !== undefined ? t`Thought for ${timeWords(step.took)}` : t('Thinking');
    return active ? <Light words={label} /> : <span className="wl-t">{label}</span>;
  }
  if (step.file) {
    return (
      <span className="wl-file-line">
        {step.verb ? <span className="wl-verb">{step.verb}</span> : null}
        {step.ext ? <span className="wl-ext" data-ext={step.ext}>{step.ext}</span> : null}
        <span className="wl-file">{active ? <Light words={step.file} /> : step.file}</span>
        {step.changed ? <span className="wl-chg"><b>+{step.changed[0]}</b><i>-{step.changed[1]}</i></span> : null}
      </span>
    );
  }
  return active ? <Light words={step.words} /> : <span className="wl-t">{step.words}</span>;
}

type ListProps = { steps: WorkStep[]; live: boolean; more: (step: WorkStep) => ReactNode; behind?: (step: WorkStep) => ReactNode };

function stepClass(active: boolean, failed: boolean) {
  if (active) return 'step is-active';
  return failed ? 'step bad' : 'step is-done';
}

function statusOf(active: boolean, failed: boolean): 'active' | 'failed' | 'done' {
  if (active) return 'active';
  return failed ? 'failed' : 'done';
}

function Item({ step, live, more }: { step: WorkStep } & Pick<ListProps, 'live' | 'more'>) {
  const [open, setOpen] = useState(false), node = useRef<HTMLLIElement>(null);
  const active = live && step.state === 'runs', failed = step.state === 'failed';
  const mark = statusOf(active, failed);
  const took = step.took ?? 0, canOpen = Boolean(step.expandable);
  const tip = step.time ? `${step.time} · ${step.words}` : step.words;
  const press = () => {
    if (!canOpen) return;
    if (node.current) unroll({ from: node.current, change: () => flushSync(() => setOpen(!open)), fresh: () => node.current?.querySelector('.wl-open') || null, follow: live, duration: 360 });
  };
  const body = (
    <>
      <StatusMark state={mark} />
      <StepContent step={step} active={active} />
      {failed ? <small className="tstate bad">{t('failed')}</small> : null}
      {!active && !step.thought && took >= 1 ? <small>{timeWords(took)}</small> : null}
      {canOpen ? <span className="wl-chev" aria-hidden="true">{CHEV}</span> : null}
    </>
  );
  return (
    <li ref={node} className={stepClass(active, failed)} data-kind={step.kind}>
      {canOpen
        ? <button type="button" className="wl-row" aria-expanded={open} onClick={press} title={tip}>{body}</button>
        : <div className="wl-row is-static" title={tip}>{body}</div>}
      {canOpen && open ? <div className="wl-open">{step.time ? <small className="wl-at">{step.time}</small> : null}{more(step)}</div> : null}
    </li>
  );
}

function List({ steps, live, more, behind }: ListProps) {
  const list = useRef<HTMLUListElement>(null), had = useRef(steps.length);
  useLayoutEffect(() => {
    const last = list.current?.lastElementChild, came = steps.length - had.current; had.current = steps.length;
    if (!live || !last || came < 1 || came > 3) return;
    makeRoom(last); if (calm()) fadeIn(last, 260); else move(last, [{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 280 });
  }, [steps.length, live]);
  const renderRow = (step: WorkStep) => {
    if (step.behind === undefined) return <Item key={step.id} step={step} live={live} more={more} />;
    return behind ? <li key={step.id} className="step behind">{behind(step)}</li> : null;
  };
  return <ul className="wl-list" ref={list}>{steps.map(renderRow)}</ul>;
}

type Shared = {
  /** What stands in an opened step. */ more?: (step: WorkStep) => ReactNode;
  /** The place of steps not read yet. */ behind?: (step: WorkStep) => ReactNode;
  /** Its name in the chat's own bookkeeping. */ name?: string;
};
const nothing = () => null;

type LineProps = Shared & {
  kind: WorkKind; words: string; /** Finished steps, the oldest first. */ steps?: WorkStep[];
  /** The active step right now. */ now?: WorkStep; /** Real plan checklist steps when present in state. */ plan?: WorkPlanStep[];
  /** When the turn began; without it no time stands there. */ since?: string; ahead?: number; /** It waits: nothing moves. */ rests?: boolean;
};

/** While an agent works: Working… + live timer + expanded real checklist. */
export function WorkLine({ words, steps = [], now, plan = [], since, ahead = 0, rests = false, more = nothing, behind, name }: LineProps) {
  const [open, setOpen] = useState(true), place = useRef<HTMLDivElement>(null);
  const all = now ? [...steps, now] : steps, hasList = all.length > 0 || plan.length > 0;
  useLayoutEffect(() => {
    const row = place.current; if (!row) return;
    makeRoom(row); comeUp(row);
  }, []);
  if (rests) {
    return (
      <div className="steps live" ref={place} data-steps={name}>
        <div className="wl live rests">
          <span className="wl-st is-rest" aria-hidden="true" />
          <span className="wl-head-t">{words}</span>
        </div>
      </div>
    );
  }
  const toggle = () => {
    if (!hasList) return;
    if (place.current) unroll({ from: place.current, change: () => flushSync(() => setOpen(!open)), fresh: () => place.current?.querySelector('.wl-body') || null, follow: true, duration: 360 });
  };
  return (
    <div className="steps live" ref={place} data-steps={name}>
      <button type="button" className="wl live" aria-expanded={hasList ? open : undefined} onClick={toggle} title={hasList ? t('Show the steps') : undefined}>
        <StatusMark state="active" />
        <span className="wl-head-t" role="status">{open && now ? words : <Light words={words} />}</span>
        {since && !Number.isNaN(Date.parse(since)) ? <Clock since={since} ahead={ahead} /> : null}
        {hasList ? <span className="wl-more" aria-hidden="true">{ARROW}</span> : null}
      </button>
      {open && hasList ? (
        <div className="wl-body">
          {plan.length ? <PlanBox steps={plan} /> : null}
          {all.length ? <List steps={all} live more={more} behind={behind} /> : null}
        </div>
      ) : null}
    </div>
  );
}

const countWords = (count: number, failed: number) => {
  const all = count === 1 ? t('1 step') : t`${count} steps`;
  return failed ? <>{all}, <b className="wl-bad">{t`${failed} failed`}</b></> : all;
};

/** When work finishes: timer stops and the whole block collapses to "Worked for 2m 7s · 5 steps" (expandable). */
export function WorkDone({ steps, seconds, more = nothing, behind, name }: Shared & { steps: WorkStep[]; seconds?: number }) {
  const [open, setOpen] = useState(false), place = useRef<HTMLDivElement>(null);
  const count = countOf(steps), failed = failedOf(steps);
  const press = () => {
    if (!steps.length) return;
    if (place.current) unroll({ from: place.current, change: () => flushSync(() => setOpen(!open)), fresh: () => place.current?.querySelector('.wl-list') || null, follow: false, duration: 380 });
  };
  return (
    <div className="steps done" ref={place} data-steps={name}>
      <button type="button" className="wl did" aria-expanded={open} onClick={press} title={t('Show the steps')}>
        <StatusMark state={failed ? 'failed' : 'done'} />
        <span className="wl-n count">
          {seconds === undefined ? countWords(count, failed) : <>{t`Worked for ${timeWords(seconds)}`} · {countWords(count, failed)}</>}
        </span>
        <span className="wl-more" aria-hidden="true">{ARROW}</span>
      </button>
      {open ? <List steps={steps} live={false} more={more} behind={behind} /> : null}
    </div>
  );
}
