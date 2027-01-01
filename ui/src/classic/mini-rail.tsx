import { useEffect, useRef, useState, type FocusEvent, type ReactNode, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../lib/i18n';
import type { Agent } from '../lib/types';
import { arrange, type Mood } from '../lib/desks';
import { Av, WithDot } from './av';
import { RAIL } from './icons';
import type { Seat, Team } from './desks';
import type { Room } from './meetings';
import type { News, Tab } from './rail-bar';
import type { Act } from './rows';

type Tip = { title: string; sub: string; ask: boolean; x: number; y: number };
export type MiniMain = {
  avatar: ReactNode; name: string; sub: string; mood: Mood | ''; badge: number;
  active: boolean; apart: string; warm: string; ttl: number; open: () => void;
};
type Saved = { pins?: string[]; order?: string[] };
type Props = {
  main: MiniMain; tab: Tab; pickTab: (tab: Tab) => void; news: Record<Tab, News>;
  teams: Team[]; rooms: Room[]; roomSaved?: Saved; agents: Agent[]; currentRoom: string;
  unread: (key: string) => number; detached: Set<string>; act: Act;
};

const scaleOf = (node: HTMLElement) => node.getBoundingClientRect().width / node.offsetWidth || 1;
const focusTip = (event: FocusEvent<HTMLElement>, run: (event: SyntheticEvent) => void) => {
  if (event.currentTarget.matches(':focus-visible')) run(event);
};
function tipAt(event: SyntheticEvent, title: string, sub = '', ask = false): Tip | null {
  const tile = event.currentTarget as HTMLElement, rail = document.getElementById('rail');
  if (!tile || !rail) return null;
  const scale = scaleOf(rail), box = tile.getBoundingClientRect();
  return { title, sub, ask, x: rail.getBoundingClientRect().right / scale + 8, y: (box.top + box.height / 2) / scale };
}
function warmText(seat: Seat): string {
  if (seat.apart) return t('In its own window');
  if (seat.mood === 'asleep' && seat.warm) {
    const left = Math.round((Date.parse(seat.warm) - Date.now()) / 1000);
    if (left > 0) return t`Warm ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  }
  return seat.text;
}
function dotTone(seat: Seat): string {
  if (seat.dot === 'good') return 'good';
  if (seat.mood === 'stopped') return 'warn';
  return '';
}
function roomStatus(room: Room, apart: string, talks: boolean): string {
  if (apart) return t('In its own window');
  if (talks) return t('Someone is typing…');
  if (room.members.length === 1) return t('1 agent');
  return t`${room.members.length} agents`;
}

function MiniTag({ tip }: { tip: Tip | null }) {
  const shell = tip ? document.querySelector('.chat-shell') : null;
  if (!tip || !shell) return null;
  return createPortal(
    <span className={`desk-tag${tip.ask ? ' ask' : ''}`} style={{ left: tip.x, top: tip.y }} aria-hidden="true">
      <b>{tip.title}</b>{tip.sub ? <small>{tip.sub}</small> : null}
    </span>,
    shell,
  );
}

function AgentTile({ seat, act, show }: { seat: Seat; act: Act; show: (tip: Tip | null) => void }) {
  const baseSub = seat.apart ? t('In its own window') : seat.text;
  const label = [seat.name, baseSub, seat.unread ? t`${seat.unread} unread` : ''].filter(Boolean).join(', ');
  const clonesBusy = seat.clones.some(clone => clone.mood === 'working');
  const open = () => { if (seat.apart) act.front(seat.apart); else act.open('specialist', seat.id); };
  const peek = (event: SyntheticEvent) => show(tipAt(event, seat.name, warmText(seat), seat.mood === 'waiting'));
  const classes = `item mini-tile is-${seat.mood}${seat.active ? ' active' : ''}${seat.apart ? ' is-apart' : ''}`;
  return (
    <button
      type="button" className={classes} data-drag-kind="agents" data-drag-id={seat.id}
      data-warm={seat.mood === 'asleep' && seat.warm ? seat.warm : undefined}
      data-ttl={seat.mood === 'asleep' && seat.warm ? seat.ttl : undefined}
      aria-label={label} aria-current={seat.active ? 'page' : undefined}
      onClick={open} onPointerEnter={peek} onFocus={event => focusTip(event, peek)}
    >
      <WithDot dot={dotTone(seat)}><Av name={seat.name} agent={seat.agent} size="sm" /></WithDot>
      {seat.mood === 'waiting' ? <i className="hand" aria-hidden="true">{RAIL.hand}</i> : null}
      {seat.unread ? <b className="new">{seat.unread > 99 ? '99+' : seat.unread}</b> : null}
      {seat.clones.length ? <i className={`mini-cl${clonesBusy ? ' on' : ''}`} aria-hidden="true" /> : null}
    </button>
  );
}

type RoomTileProps = {
  room: Room; agents: Agent[]; active: boolean; count: number; apart: string;
  act: Act; show: (tip: Tip | null) => void;
};
function RoomTile({ room, agents, active, count, apart, act, show }: RoomTileProps) {
  const talks = room.members.some(member => member.writing);
  const sub = roomStatus(room, apart, talks);
  const label = [room.name, sub, count ? t`${count} unread` : ''].filter(Boolean).join(', ');
  const open = () => { if (apart) act.front(apart); else act.open('room', room.id); };
  const peek = (event: SyntheticEvent) => show(tipAt(event, room.name, sub));
  const members = room.image ? null : room.members.map(member => member.id);
  const classes = `item mini-tile${talks ? ' is-working' : ''}${active ? ' active' : ''}${apart ? ' is-apart' : ''}${room.endedAt ? ' is-away' : ''}`;
  return (
    <button
      type="button" className={classes} data-drag-kind="rooms" data-drag-id={room.id}
      aria-label={label} aria-current={active ? 'page' : undefined}
      onClick={open} onPointerEnter={peek} onFocus={event => focusTip(event, peek)}
    >
      <WithDot dot={talks ? 'working' : ''}>
        <Av name={room.name} image={room.image} roomId={room.id} members={members} at={room.imageAt || ''} size="sm" agents={agents} />
      </WithDot>
      {count ? <b className="new">{count > 99 ? '99+' : count}</b> : null}
    </button>
  );
}

function MiniSwitch({ tab, news, pickTab, show }: { tab: Tab; news: Record<Tab, News>; pickTab: (tab: Tab) => void; show: (tip: Tip | null) => void }) {
  const entries: [Tab, string, ReactNode][] = [['agents', t('Agents'), RAIL.agents], ['rooms', t('Meetings'), RAIL.rooms]];
  return (
    <div className="mini-tabs" role="tablist" aria-label={t('Sections')} data-on={tab}>
      {entries.map(([key, word, icon]) => {
        const on = tab === key, dot = on ? '' : news[key];
        const dotWord = dot === 'ask' ? t('Needs you') : t('Unread');
        const label = dot ? `${word}, ${dotWord}` : word;
        const peek = (event: SyntheticEvent) => show(tipAt(event, word, dot === 'ask' ? t('Needs you') : '', dot === 'ask'));
        return (
          <button
            key={key} type="button" role="tab" id={`rail-tab-${key}`}
            className={`mini-tab${on ? ' on' : ''}`} aria-selected={on} aria-label={label}
            onClick={() => pickTab(key)} onPointerEnter={peek} onFocus={event => focusTip(event, peek)}
          >
            <span className="pic">{icon}{dot ? <i className={`news ${dot}`} /> : null}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Collapsed desktop icon rail: Rex Agent, quick Agents/Meetings switch, clickable faces/rooms, and a + button. */
export function MiniRail({ main, tab, pickTab, news, teams, rooms, roomSaved, agents, currentRoom, unread, detached, act }: Props) {
  const [tip, setTip] = useState<Tip | null>(null), box = useRef<HTMLDivElement>(null), scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = scroll.current, off = () => setTip(null);
    if (!tip || !list) return;
    list.addEventListener('scroll', off, { passive: true, once: true });
    return () => list.removeEventListener('scroll', off);
  }, [tip]);
  const nonEmpty = teams.filter(team => team.list.length > 0);
  const { pinned, rest } = arrange(rooms, roomSaved), orderedRooms = [...pinned, ...rest];
  const shownRooms = orderedRooms.filter(room => !room.endedAt || pinned.includes(room));
  const roomList = shownRooms.length ? shownRooms : orderedRooms;
  const mainSub = main.apart ? t('In its own window') : main.sub;
  const mainLabel = [main.name, mainSub, main.badge ? t`${main.badge} unread` : ''].filter(Boolean).join(', ');
  const addLabel = tab === 'agents' ? t('New agent') : t('New meeting');
  const onBlur = (event: FocusEvent) => { if (!box.current?.contains(event.relatedTarget as Node | null)) setTip(null); };
  const mainPeek = (event: SyntheticEvent) => setTip(tipAt(event, main.name, mainSub, main.mood === 'waiting'));
  const addPeek = (event: SyntheticEvent) => setTip(tipAt(event, addLabel));
  const mainClass = `item mini-tile${main.mood ? ` is-${main.mood}` : ''}${main.active ? ' active' : ''}${main.apart ? ' is-apart' : ''}`;
  return (
    <div ref={box} className="rail-desk rail-mini" onPointerLeave={() => setTip(null)} onBlur={onBlur}>
      <div className="mini-top">
        <button
          type="button" className={mainClass} data-spot="rex"
          data-warm={main.mood === 'asleep' && main.warm ? main.warm : undefined}
          data-ttl={main.mood === 'asleep' && main.warm ? main.ttl : undefined}
          aria-label={mainLabel} aria-current={main.active ? 'page' : undefined}
          onClick={() => main.apart ? act.front(main.apart) : main.open()}
          onPointerEnter={mainPeek} onFocus={event => focusTip(event, mainPeek)}
        >
          {main.avatar}
          {main.mood === 'waiting' ? <i className="hand" aria-hidden="true">{RAIL.hand}</i> : null}
          {main.badge ? <b className="new">{main.badge > 99 ? '99+' : main.badge}</b> : null}
        </button>
        <MiniSwitch tab={tab} news={news} pickTab={pickTab} show={setTip} />
      </div>
      <div ref={scroll} className="mini-scroll" role="tabpanel" aria-labelledby={`rail-tab-${tab}`}>
        {tab === 'agents' ? (
          nonEmpty.map((team, index) => (
            <div key={team.key} className="mini-group">
              {index > 0 ? <i className="mini-sep" aria-hidden="true" /> : null}
              {team.list.map(seat => <AgentTile key={seat.id} seat={seat} act={act} show={setTip} />)}
            </div>
          ))
        ) : (
          <div className="mini-group">
            {roomList.map(room => (
              <RoomTile
                key={room.id} room={room} agents={agents} active={currentRoom === room.id}
                count={unread(`room:${room.id}`)} apart={detached.has(`room:${room.id}`) ? `room:${room.id}` : ''}
                act={act} show={setTip}
              />
            ))}
          </div>
        )}
      </div>
      <div className="mini-foot">
        <button
          type="button" className="mini-add rail-glass" data-spot="add" aria-label={addLabel}
          onClick={() => act.open(tab === 'agents' ? 'agents' : 'rooms')}
          onPointerEnter={addPeek} onFocus={event => focusTip(event, addPeek)}
        >
          {RAIL.plus}
        </button>
      </div>
      <MiniTag tip={tip} />
    </div>
  );
}
