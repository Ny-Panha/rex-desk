import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import './doc-editor.css';

export type DocImage = { id: string; src: string };
export type DocParagraph = {
  kind: 'p'; id: number; text: string; style: 'h1' | 'h2' | 'h3' | 'h4' | 'p';
  align: 'left' | 'center' | 'right' | 'both'; list: boolean;
  bold: boolean; italic: boolean; mono: boolean; images: DocImage[];
};
export type DocCell = { id: string; paragraphs: DocParagraph[] };
export type DocRow = { id: string; cells: DocCell[] };
export type DocTable = { kind: 'tbl'; id: string; rows: DocRow[] };
export type DocBlock = DocParagraph | DocTable;
type DocInsert = { key: string; after: number; text: string };
type DocDraft = {
  mtime: number; blocks: DocBlock[]; originals: Map<number, string>;
  edits: Map<number, string>; inserts: DocInsert[]; deletes: Set<number>;
};

const drafts = new Map<string, DocDraft>();
let seq = 0;

function collectTableOriginals(table: DocTable, map: Map<number, string>) {
  for (const row of table.rows) {
    for (const cell of row.cells) {
      for (const p of cell.paragraphs) map.set(p.id, p.text);
    }
  }
}

function collectOriginals(blocks: DocBlock[]): Map<number, string> {
  const map = new Map<number, string>();
  for (const block of blocks) {
    if (block.kind === 'p') map.set(block.id, block.text);
    else collectTableOriginals(block, map);
  }
  return map;
}

export function docDirty(path: string): boolean {
  const draft = drafts.get(path);
  return Boolean(draft && (draft.edits.size > 0 || draft.inserts.length > 0 || draft.deletes.size > 0));
}
export function dropDoc(path: string) { drafts.delete(path); }
export function clearDocs() { drafts.clear(); }

export async function saveDocDraft(path: string, mtime: number, force = false): Promise<{ mtime: number; size: number } | null> {
  const draft = drafts.get(path);
  if (!draft) return null;
  const payload = {
    path, mtime, force,
    edits: Object.fromEntries(draft.edits),
    inserts: draft.inserts.map(({ after, text }) => ({ after, text })),
    deletes: [...draft.deletes],
  };
  const saved = await api<{ mtime: number; size: number }>('/files/doc-save', { method: 'POST', data: payload });
  const fresh = await api<{ mtime: number; blocks: DocBlock[] }>(`/files/doc-blocks?path=${encodeURIComponent(path)}`);
  drafts.set(path, {
    mtime: fresh.mtime, blocks: fresh.blocks, originals: collectOriginals(fresh.blocks),
    edits: new Map(), inserts: [], deletes: new Set(),
  });
  return saved;
}

function AutoField({ value, className, label, autoFocus, onValue, onSave, onAddBelow }: {
  value: string; className: string; label: string; autoFocus?: boolean;
  onValue: (next: string) => void; onSave: () => void; onAddBelow: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.height = '0px';
      el.style.height = `${Math.max(24, el.scrollHeight)}px`;
    };
    fit();
    let width = el.clientWidth;
    const ro = typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => { if (el.clientWidth !== width) { width = el.clientWidth; fit(); } })
      : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [value]);
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      onSave();
    } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      onAddBelow();
    }
  };
  return (
    <textarea
      ref={ref} className={`fw-doc-in ${className}`} rows={1} value={value} aria-label={label}
      onChange={event => onValue(event.target.value)} onKeyDown={onKey}
    />
  );
}

type PBlockProps = {
  p: DocParagraph; draft: DocDraft; focusKey: string;
  onEdit: (id: number, text: string) => void;
  onInsert: (after: number) => void;
  onEditInsert: (key: string, text: string) => void;
  onRemove: (id: number) => void;
  onRemoveInsert: (key: string) => void;
  onSave: () => void;
};

function ParagraphView({ p, draft, focusKey, onEdit, onInsert, onEditInsert, onRemove, onRemoveInsert, onSave }: PBlockProps) {
  const deleted = draft.deletes.has(p.id);
  const value = draft.edits.get(p.id) ?? p.text;
  const added = draft.inserts.filter(item => item.after === p.id);
  const cls = [
    `is-${p.style}`, `al-${p.align}`,
    p.bold ? 'is-bold' : '', p.italic ? 'is-italic' : '', p.mono ? 'is-mono' : '', p.list ? 'is-list' : '',
  ].filter(Boolean).join(' ');
  const showField = !deleted && (value.length > 0 || p.images.length === 0);
  return (
    <>
      {deleted ? null : (
        <div className={`fw-doc-p${p.list ? ' has-dot' : ''}`} data-doc-p={p.id}>
          {p.images.length ? (
            <div className="fw-doc-imgs">
              {p.images.map(img => <img key={img.id} src={img.src} alt="" className="fw-doc-img" />)}
            </div>
          ) : null}
          {showField ? (
            <div className="fw-doc-row">
              {p.list ? <span className="fw-doc-dot" aria-hidden="true">•</span> : null}
              <AutoField
                value={value} className={cls} label={t('Paragraph')}
                onValue={next => onEdit(p.id, next)} onSave={onSave} onAddBelow={() => onInsert(p.id)}
              />
              <span className="fw-doc-acts">
                <button type="button" className="fw-doc-act" title={t('Add paragraph')} aria-label={t('Add paragraph')} onClick={() => onInsert(p.id)}>+</button>
                {p.images.length === 0 ? (
                  <button type="button" className="fw-doc-act" title={t('Remove paragraph')} aria-label={t('Remove paragraph')} onClick={() => onRemove(p.id)}>&#215;</button>
                ) : null}
              </span>
            </div>
          ) : null}
        </div>
      )}
      {added.map(item => (
        <div key={item.key} className="fw-doc-p is-added" data-doc-ins={item.key}>
          <div className="fw-doc-row">
            <AutoField
              value={item.text} className={cls} label={t('Paragraph')} autoFocus={focusKey === item.key}
              onValue={next => onEditInsert(item.key, next)} onSave={onSave} onAddBelow={() => onInsert(p.id)}
            />
            <span className="fw-doc-acts">
              <button type="button" className="fw-doc-act" title={t('Remove paragraph')} aria-label={t('Remove paragraph')} onClick={() => onRemoveInsert(item.key)}>&#215;</button>
            </span>
          </div>
        </div>
      ))}
    </>
  );
}

type SharedProps = Omit<PBlockProps, 'p'>;

function TableView({ table, shared }: { table: DocTable; shared: SharedProps }) {
  return (
    <div className="fw-doc-tbl-wrap">
      <table className="fw-doc-tbl">
        <tbody>
          {table.rows.map(row => (
            <tr key={row.id}>
              {row.cells.map(cell => (
                <td key={cell.id}>
                  {cell.paragraphs.map(p => <ParagraphView key={p.id} p={p} {...shared} />)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DocEditor({ path, mtime, rev, onSave, onChange }: {
  path: string; mtime: number; rev: number; onSave: () => void; onChange: () => void;
}) {
  const loadKey = `${path}|${mtime}|${rev}`;
  const [loadErr, setLoadErr] = useState<{ key: string; message: string } | null>(null);
  const [focusKey, setFocusKey] = useState(''), [, setTick] = useState(0);
  const bump = () => { setTick(n => n + 1); onChange(); };

  useEffect(() => {
    const existing = drafts.get(path);
    if (existing && Math.abs(existing.mtime - mtime) < 2) return;
    let alive = true;
    void api<{ mtime: number; blocks: DocBlock[] }>(`/files/doc-blocks?path=${encodeURIComponent(path)}`)
      .then(data => {
        if (!alive) return;
        drafts.set(path, {
          mtime: data.mtime, blocks: data.blocks, originals: collectOriginals(data.blocks),
          edits: new Map(), inserts: [], deletes: new Set(),
        });
        setLoadErr(null);
        setTick(n => n + 1);
      }, (err: Error) => {
        if (!alive) return;
        setLoadErr({ key: loadKey, message: err.message });
      });
    return () => { alive = false; };
  }, [path, mtime, rev, loadKey]);

  const error = loadErr?.key === loadKey ? loadErr.message : '';
  const draft = drafts.get(path);
  const ready = Boolean(draft && Math.abs(draft.mtime - mtime) < 2);
  if (error) return <div className="fw-empty"><p>{error}</p></div>;
  if (!ready || !draft) return <div className="fw-doc-wrap"><p className="muted">{t('Loading document…')}</p></div>;

  const shared: SharedProps = {
    draft, focusKey, onSave,
    onEdit(id, next) {
      if (draft.originals.get(id) === next) draft.edits.delete(id);
      else draft.edits.set(id, next);
      bump();
    },
    onInsert(after) {
      const key = `ins-${++seq}`;
      draft.inserts.push({ key, after, text: '' });
      setFocusKey(key);
      bump();
    },
    onEditInsert(key, next) {
      const hit = draft.inserts.find(item => item.key === key);
      if (hit) { hit.text = next; bump(); }
    },
    onRemove(id) { draft.deletes.add(id); draft.edits.delete(id); bump(); },
    onRemoveInsert(key) { draft.inserts = draft.inserts.filter(item => item.key !== key); bump(); },
  };
  const lastId = [...draft.originals.keys()].at(-1);
  return (
    <div className="fw-doc-wrap">
      <div className="fw-doc-sheet">
        {draft.blocks.map(block => (
          block.kind === 'p'
            ? <ParagraphView key={block.id} p={block} {...shared} />
            : <TableView key={block.id} table={block} shared={shared} />
        ))}
        {lastId !== undefined ? (
          <div className="fw-doc-foot">
            <button type="button" className="btn small" onClick={() => shared.onInsert(lastId)}>+ {t('Add paragraph')}</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
