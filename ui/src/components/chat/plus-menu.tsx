import type { ReactNode, Ref } from 'react';
import { t } from '../../lib/i18n';

export type PlusAction = {
  id: string;
  label: string;
  title?: string;
  icon: ReactNode;
  chevron?: boolean;
  expanded?: boolean;
  keepOpen?: boolean;
  run: () => void | Promise<void>;
};

export type PlusGroups = { main: PlusAction[]; sub: PlusAction[] };

export type PlusOptions = {
  embedded: boolean;
  canAttachFolder: boolean;
  actionsOpen: boolean;
  onFile: () => void;
  onFolder: () => void | Promise<void>;
  onProjectFiles: () => void;
  onMention: () => void;
  onToggleActions: () => void;
  onRoom: () => void;
  onAgent: () => void;
  onScan: () => void;
  onVoice: () => void;
};

const svg = {
  viewBox: '0 0 24 24', width: 15, height: 15, fill: 'none', stroke: 'currentColor',
  strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true as const,
};

const ICONS = {
  clip: <svg {...svg}><path d="M21.44 11.05l-8.49 8.49a5.5 5.5 0 0 1-7.78-7.78l8.49-8.49a3.5 3.5 0 0 1 4.95 4.95l-8.5 8.49a1.5 1.5 0 0 1-2.12-2.12l7.78-7.78" /></svg>,
  folder: <svg {...svg}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>,
  project: <svg {...svg}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M10 13l-2 2 2 2M14 13l2 2-2 2" /></svg>,
  at: <svg {...svg}><circle cx="12" cy="12" r="4" /><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" /></svg>,
  slashBox: <svg {...svg}><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M9.5 15.5l5-7" /></svg>,
  chevron: (
    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 4l4 4-4 4" />
    </svg>
  ),
  room: <svg {...svg}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>,
  userPlus: <svg {...svg}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M19 8v6M22 11h-6" /></svg>,
  scan: <svg {...svg}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1" /><path d="M3 7v10a2 2 0 0 0 2 2h5" /><circle cx="17" cy="17" r="3" /><path d="M19.5 19.5L22 22" /></svg>,
  mic: <svg {...svg}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" /></svg>,
};

export function buildPlusGroups(opts: PlusOptions): PlusGroups {
  const files: PlusAction = { id: 'files', label: t('Files'), title: t('Attach a file or image'), icon: ICONS.clip, run: opts.onFile };
  if (opts.embedded) return { main: [files], sub: [] };
  const main: PlusAction[] = [
    files,
    ...(opts.canAttachFolder ? [{ id: 'folder', label: t('Folder'), title: t('Attach a folder'), icon: ICONS.folder, run: opts.onFolder }] : []),
    { id: 'project', label: t('Project files'), title: t('Attach from the project'), icon: ICONS.project, run: opts.onProjectFiles },
    { id: 'mentions', label: t('Mentions'), title: t('Mention an agent (@)'), icon: ICONS.at, run: opts.onMention },
    { id: 'actions', label: t('Actions'), title: t('Rooms, agents, projects and voice'), icon: ICONS.slashBox, chevron: true, expanded: opts.actionsOpen, keepOpen: true, run: opts.onToggleActions },
  ];
  const sub: PlusAction[] = opts.actionsOpen ? [
    { id: 'room', label: t('Start a room'), icon: ICONS.room, run: opts.onRoom },
    { id: 'agent', label: t('Create an agent'), icon: ICONS.userPlus, run: opts.onAgent },
    { id: 'scan', label: t('Scan for projects'), icon: ICONS.scan, run: opts.onScan },
    { id: 'voice', label: t('Voice engine and language'), icon: ICONS.mic, run: opts.onVoice },
  ] : [];
  return { main, sub };
}

export const flatPlusItems = (groups: PlusGroups): PlusAction[] => [...groups.main, ...groups.sub];

function PlusRow({ item, active, onPick }: { item: PlusAction; active: boolean; onPick: (item: PlusAction) => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      data-plus={item.id}
      className={`plus-item${active ? ' on' : ''}${item.expanded ? ' open' : ''}`}
      title={item.title}
      aria-expanded={item.chevron ? Boolean(item.expanded) : undefined}
      onMouseDown={event => event.preventDefault()}
      onClick={() => onPick(item)}
    >
      <span className="plus-ic">{item.icon}</span>
      <span className="plus-lbl">{item.label}</span>
      {item.chevron ? <span className="plus-chev">{ICONS.chevron}</span> : null}
    </button>
  );
}

export function PlusMenu({ menuRef, groups, pick, onPick }: {
  menuRef: Ref<HTMLDivElement>;
  groups: PlusGroups;
  pick: number;
  onPick: (item: PlusAction) => void;
}) {
  return (
    <div ref={menuRef} className="menu plus-menu" role="menu" aria-label={t('Add Context')}>
      <div className="plus-title">{t('Add Context')}</div>
      <div className="plus-list">
        {groups.main.map((item, index) => <PlusRow key={item.id} item={item} active={index === pick} onPick={onPick} />)}
      </div>
      {groups.sub.length ? (
        <div className="plus-sub">
          {groups.sub.map((item, index) => <PlusRow key={item.id} item={item} active={groups.main.length + index === pick} onPick={onPick} />)}
        </div>
      ) : null}
    </div>
  );
}
