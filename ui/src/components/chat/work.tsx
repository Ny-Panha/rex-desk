import { memo, useMemo } from 'react';
import { workKind } from '../../../../src/work-kind.js';
import { WorkDone, WorkLine, type WorkKind, type WorkPlanStep, type WorkStep } from '../../design';
import { nowText } from '../../classic/rail';
import { hhmm, transcript, type ChatEvent, type Step } from '../../lib/chat';
import { t } from '../../lib/i18n';
import { queryClient } from '../../lib/query';
import { clean } from '../../../../src/doing-line.js';
import type { Now } from '../../lib/tool-line';
import { Diff, linesOf, toolLine } from './activity';

// The working flow of a chat: live Working... header + timer + real step checklist while working, and a compact
// collapsible summary ("Worked for 2m 7s · 5 steps") when finished.
export type Behind = NonNullable<Step['behind']>;
export type RawPlan = { at?: number; changedAt?: string; steps?: { text?: string }[] } | null | undefined;
type Looks = { onTerm?: (id: string) => void; onSteps?: (behind: Behind) => Promise<unknown> };
type Act = Now & { at?: string };

const isShell = (step: Step) => (step.tool === 'Bash' || step.tool === 'PowerShell') && Boolean(step.id);
const isReadTool = (tool = '') => /^(read|read_file|view_file|notebookread)$/i.test(bare(tool));
const bare = (tool = '') => tool.replace(/^mcp__[a-z0-9_-]+?__/i, '').slice(0, 40);
const secondsFrom = (from?: string, to?: string) => { const seconds = (Date.parse(to || '') - Date.parse(from || '')) / 1000; return seconds >= 0 ? seconds : undefined; };
const baseName = (file: string) => file.split(/[\\/]/).filter(Boolean).pop() || file;
const extTag = (file: string) => { const dot = file.lastIndexOf('.'); return dot > 0 && dot < file.length - 1 ? file.slice(dot + 1).toUpperCase().slice(0, 4) : ''; };

function stateOf(step: Step, live: boolean): WorkStep['state'] {
  if (step.failed || step.output?.failed) return 'failed';
  return live && isShell(step) && !step.output ? 'runs' : undefined;
}

function lineSuffix(input?: Record<string, unknown>) {
  if (!input) return '';
  const start = Number(input.StartLine ?? input.offset ?? 0);
  const end = Number(input.EndLine ?? (start && input.limit ? start + Number(input.limit) - 1 : 0));
  if (start > 0 && end >= start) return ` #L${start}-${end}`;
  return start > 0 ? ` #L${start}` : '';
}

function inputPathOf(input?: Record<string, unknown>) {
  for (const key of ['file_path', 'path', 'notebook_path']) {
    const value = input?.[key];
    if (typeof value === 'string' && value) return value;
  }
  return '';
}

function fileInfo(step: Step): Pick<WorkStep, 'verb' | 'file' | 'ext' | 'expandable' | 'thought'> {
  if (step.tool === 'Thinking') return { thought: true, expandable: Boolean(step.text?.trim()) };
  if (step.change) {
    const file = baseName(step.change.file);
    return {
      verb: step.change.created ? t('Created') : t('Edited'),
      file, ext: extTag(file),
      expandable: Boolean(step.change.hidden || step.change.diff?.length),
    };
  }
  const rawPath = inputPathOf(step.input);
  if (rawPath && isReadTool(step.tool) && !/\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(rawPath)) {
    const name = baseName(rawPath);
    return { verb: t('Read'), file: `${name}${lineSuffix(step.input)}`, ext: extTag(name), expandable: true };
  }
  const expandable = isShell(step) || Boolean(rawPath || typeof step.input?.pattern === 'string' || step.text?.trim());
  return { expandable };
}

function stepsOf(steps: Step[], live: boolean) {
  const seen = new Map<string, number>(), source = new Map<string, Step>();
  const list = steps.map((step): WorkStep => {
    if (step.behind) { const id = `behind:${step.behind.from}`; source.set(id, step); return { id, kind: 'think', words: '', behind: step.behind.missing }; }
    const name = `${step.id || ''}:${step.at}`, again = seen.get(name) || 0, id = again ? `${name}:${again}` : name;
    seen.set(name, again + 1); source.set(id, step);
    const { change } = step, info = fileInfo(step);
    const took = step.tool === 'Thinking' && step.durationMs ? step.durationMs / 1000 : secondsFrom(step.at, step.output?.createdAt);
    return {
      id, kind: workKind(step.tool, step.input, step.server) as WorkKind, words: toolLine(step), ...info,
      time: hhmm(step.at), state: stateOf(step, live), took,
      ...(change ? { changed: [change.added, change.removed] as [number, number] } : {}),
    };
  });
  return { list, source };
}

function planState(index: number, at: number): WorkPlanStep['state'] {
  if (index < at - 1) return 'done';
  return index === at - 1 ? 'active' : 'pending';
}

export function planStepsOf(plan: RawPlan, turnBegan = ''): WorkPlanStep[] {
  if (!plan?.steps?.length) return [];
  const at = Number(plan.at || 1);
  if (at > plan.steps.length && turnBegan && String(plan.changedAt || '') < turnBegan) return [];
  return plan.steps
    .map((item, index): WorkPlanStep => ({
      id: `plan:${index}:${item.text || ''}`,
      text: String(item.text || '').trim(),
      state: planState(index, at),
    }))
    .filter(item => Boolean(item.text));
}

const SHOWN = 6;
function Command({ step, onTerm }: { step: Step } & Pick<Looks, 'onTerm'>) {
  const lines = linesOf(step).slice(-SHOWN), command = step.input?.command;
  return (
    <>
      <code>{step.tool === 'PowerShell' ? 'PS>' : '$'} {typeof command === 'string' ? command : ''}</code>
      {lines.length ? <pre className="wl-out">{lines.join('\n')}</pre> : null}
      <button type="button" className="linkish" onClick={() => onTerm?.(step.id || '')}>{t('view')}</button>
    </>
  );
}
function More({ step, words, onTerm }: { step: Step; words: string } & Pick<Looks, 'onTerm'>) {
  if (step.tool === 'Thinking') return step.text ? <p className="wl-thought">{step.text}</p> : null;
  if (isShell(step)) return <Command step={step} onTerm={onTerm} />;
  if (step.change) return <><code>{step.change.file}</code><Diff change={step.change} /></>;
  const about = step.input?.file_path || step.input?.path || step.input?.notebook_path || step.input?.pattern;
  return <>{typeof about === 'string' ? <code>{clean(about)}</code> : <p>{words}</p>}{step.text ? <pre className="wl-out">{clean(step.text)}</pre> : null}</>;
}

/** Steps not read yet stand as a click-to-load button, never auto-fetching hundreds of older events. */
function StepsBehind({ behind, onSteps }: { behind: Behind; onSteps: (behind: Behind) => Promise<unknown> }) {
  return <button type="button" className="wl-behind-btn" onClick={() => void onSteps(behind)}>{t`${behind.missing} earlier steps`}</button>;
}

function looksOf(source: Map<string, Step>, { onTerm, onSteps }: Looks) {
  return {
    more: (step: WorkStep) => { const found = source.get(step.id); return found ? <More step={found} words={step.words} onTerm={onTerm} /> : null; },
    behind: (step: WorkStep) => { const found = source.get(step.id)?.behind; return found && onSteps ? <StepsBehind behind={found} onSteps={onSteps} /> : null; },
  };
}

/** A group of steps that is over: "Worked for 2m 7s · 5 steps" (collapsed by default, expandable). */
export const StepsDone = memo(function StepsDone({ steps, began, ended, ...looks }: Looks & { steps: Step[]; began?: string; ended?: string }) {
  const { list, source } = stepsOf(steps, false);
  return <WorkDone steps={list} seconds={secondsFrom(began, ended)} name={String(steps[0].at)} {...looksOf(source, looks)} />;
});

/** Is the last step the one it is on? It stays that until the agent does, or says, something else. */
function isOn(step: Step | undefined, act: Act, words: string) {
  if (!step || step.behind || step.failed || step.tool === 'Thinking') return '';
  if (isShell(step) && !step.output) return 'shell';
  if (act.tool ? bare(step.tool) === bare(act.tool) : toolLine(step) === words) return 'said';
  return act.at && step.at > act.at ? 'ahead' : '';
}

type LiveProps = Looks & {
  runId: string; steps: Step[]; act?: Act; /** Said instead of what it does, like "Preparing…". */ says?: string;
  /** Before the words, in a group chat. */ who?: string; since?: string;
  /** Optional real plan checklist from run.workNotes.plan or doing.plan. */ plan?: RawPlan;
};

function lineNow(steps: Step[], act: Act, says: string) {
  const doing: Act = act.verb ? act : { verb: 'Thinking' }, heard = says || nowText(doing), last = steps.at(-1), how = isOn(last, doing, heard);
  const kind = doing.tool ? workKind(doing.tool, {}, '', doing.says) as WorkKind : 'think';
  return { on: how ? last : undefined, words: how === 'ahead' && last && !says ? toolLine(last) : heard, kind };
}

export function LiveLine({ runId, steps, act = {}, says = '', who = '', since, plan, ...looks }: LiveProps) {
  const { on, words, kind } = lineNow(steps, act, says);
  const { list, source } = useMemo(() => stepsOf(steps, true), [steps]);
  const doing = queryClient.getQueryData<{ ahead?: number; plan?: RawPlan }>(['doing', runId]);
  const ahead = doing?.ahead || 0;
  const planSteps = useMemo(() => planStepsOf(plan || doing?.plan, since), [plan, doing?.plan, since]);
  const lastStep = list.at(-1);
  const active: WorkStep = on && lastStep
    ? { ...lastStep, state: 'runs' }
    : { id: 'live-now', kind, words, state: 'runs', expandable: false };
  const doneSteps = on && lastStep ? list.slice(0, -1) : list;
  const head = who ? t`${who}: ${t('Working…')}` : t('Working…');
  return (
    <WorkLine kind={active.kind} words={head} steps={doneSteps} now={active} plan={planSteps} since={since} ahead={ahead}
      name={String(steps[0]?.at || '')} {...looksOf(source, looks)} />
  );
}

/** One agent of a group chat that answers: the same working panel with its name in front. */
type MemberProps = { runId: string; name: string; events: ChatEvent[]; act?: Act; /** When its turn began. */ began?: string; onTerm?: () => void };
export function MemberLine({ runId, name, events, act, began, onTerm }: MemberProps) {
  const { steps, since } = useMemo(() => {
    const { items } = transcript(events), from = items.findLastIndex(item => item.role !== 'tool');
    return { steps: items.slice(from + 1).filter((item): item is Step => item.role === 'tool' && !item.behind), since: items[from]?.at };
  }, [events]);
  return <LiveLine runId={runId} who={name} steps={steps} act={act} since={began || since} onTerm={onTerm} />;
}

/** It waits for something: a quiet single line, standing still. */
export const RestLine = ({ words }: { words: string }) => <WorkLine kind="think" words={words} rests />;
