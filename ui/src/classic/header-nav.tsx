import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { t } from '../lib/i18n';
import { useSnapshot } from '../lib/query';
import { useHeld } from '../lib/held';
import { inboxEntries } from '../lib/inbox';
import { levelsNow } from '../lib/ai-levels';
import type { Snapshot } from '../lib/types';
import { AiMini } from '../components/ai-mini';
import { useClassicOpen } from './open';
import { RAIL } from './icons';
import { Dock, Places } from './rail-bar';
import type { Act } from './rows';

type Accounts = Parameters<typeof levelsNow>[1];
type DeskSnap = Omit<Snapshot, 'tasks'> & {
  devices?: { self?: { named?: boolean } };
  tasks?: { id: string; active?: boolean; demo?: boolean; status?: string }[];
  usage?: Parameters<typeof levelsNow>[0] extends { usage?: infer U } | undefined ? U : never;
  config?: { agentProfiles?: Record<string, string | null> };
};

function taskMeta(snap: DeskSnap, busy: number) {
  const counts = snap.taskCounts;
  const open = counts?.open || 0;
  const waiting = counts?.waiting || 0;
  const done = counts?.done || 0;
  const active = (snap.tasks || []).filter(task => task.active && !task.demo);
  const openTasks = counts ? open + waiting : active.filter(task => task.status !== 'done').length;
  const summary = counts && open + waiting + done ? t`${open} open · ${waiting} waiting · ${done} done` : '';
  const hint = summary || (busy ? t`${busy} being worked on` : '');
  return { count: busy || openTasks, hint };
}

/** Places and tool shortcuts centered in the desktop header bar. */
export function HeaderNav() {
  const { data } = useSnapshot();
  const snap = useMemo(() => (data || {}) as DeskSnap, [data]);
  // Filled by the page "Your AIs"; the header bar asks for nothing itself.
  const { data: aiAccounts } = useQuery<Accounts>({ queryKey: ['agents-accounts'], enabled: false });
  const path = useRouterState({ select: state => state.location.pathname });
  const classicOpen = useClassicOpen();
  const latest = useRef(classicOpen);
  useLayoutEffect(() => { latest.current = classicOpen; });
  const [act] = useState<Act>(() => ({
    open: (type, id) => latest.current(type, id),
    front: () => undefined,
    pin: () => undefined,
  }));

  const held = useHeld(state => state.hidden);
  const line = useMemo(() => inboxEntries(snap as Parameters<typeof inboxEntries>[0]), [snap]);
  const inLine = line.filter(entry => !held.includes(entry.id)).length;
  const busy = (snap.specialists || []).filter(agent => !agent.shadowOf && agent.status?.state === 'busy').length;
  const tasks = taskMeta(snap, busy);
  const unnamed = snap.devices?.self?.named === false;

  return (
    <div data-feature="header-nav" className="win-nav rail-glass">
      <Places
        path={path}
        act={act}
        places={[
          { type: 'inbox', icon: RAIL.needs, name: t('Needs you'), count: inLine, warn: true, hint: t('Replies and approvals') },
          { type: 'tasks', icon: RAIL.tasks, name: t('Tasks'), count: tasks.count, hint: tasks.hint },
          { type: 'person', icon: RAIL.know, name: t('Knowledge') },
        ]}
      />
      <span className="win-nav-sep" aria-hidden="true" />
      <Dock
        path={path}
        act={act}
        tools={[
          { type: 'ais', name: t('Your AIs'), word: t('AIs'), hint: t('Your AIs: what is left and what was used'), icon: <AiMini levels={levelsNow(snap, aiAccounts)} /> },
          { type: 'playbooks', name: t('Playbooks'), word: t('Playbook'), hint: t('Playbooks: the steps each kind of task goes through'), icon: RAIL.steps },
          { type: 'monitor', name: t('Memory'), word: t('Memory'), hint: t('Memory and what uses it'), icon: RAIL.memory },
          { type: 'devices', name: t('Devices'), word: t('Devices'), hint: unnamed ? t('Name this computer') : t('Devices: your other computers and phone'), icon: RAIL.devices, mark: unnamed },
          { type: 'market', name: t('Market'), word: t('Market'), hint: t('Market: skills, commands and MCP servers'), icon: RAIL.market },
          { type: 'exp', name: t('Labs'), word: t('Labs'), hint: t('Experimental'), icon: RAIL.exp },
        ]}
      />
    </div>
  );
}
