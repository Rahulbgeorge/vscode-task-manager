import React, { useEffect, useState } from 'react';
import { FileCode2, Folder, FolderGit2, Layers } from 'lucide-react';
import type { MentionItem } from '../../../src/types';

interface MentionPickerProps {
  items: MentionItem[];
  loading?: boolean;
  emptyHint?: string;
  onSelect: (item: MentionItem) => void;
  onClose?: () => void;
}

function KindIcon({ kind }: { kind: MentionItem['kind'] }) {
  switch (kind) {
    case 'project':
      return <Layers className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
    case 'repo':
      return <FolderGit2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
    case 'folder':
      return <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
    case 'file':
      return <FileCode2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  }
}

export const MentionPicker: React.FC<MentionPickerProps> = ({
  items,
  loading = false,
  emptyHint = 'No matching repos, folders, or files.',
  onSelect,
  onClose,
}) => {
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    setActiveIndex(0);
  }, [items]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        if (items.length === 0) return;
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % items.length);
      } else if (e.key === 'ArrowUp') {
        if (items.length === 0) return;
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        if (items[activeIndex]) {
          e.preventDefault();
          e.stopPropagation();
          onSelect(items[activeIndex]);
        }
      } else if (e.key === 'Escape') {
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [items, activeIndex, onSelect, onClose]);

  return (
    <div
      className="z-50 w-full max-h-60 overflow-y-auto rounded-lg border shadow-xl"
      style={{
        background: 'var(--bg-card)',
        borderColor: 'var(--border)',
      }}
    >
      {loading ? (
        <div className="px-3 py-2.5 text-xs" style={{ color: 'var(--fg-muted)' }}>
          Searching…
        </div>
      ) : items.length === 0 ? (
        <div className="px-3 py-2.5 text-xs" style={{ color: 'var(--fg-muted)' }}>
          {emptyHint}
        </div>
      ) : (
        <ul className="py-1">
          {items.map((item, idx) => {
            const active = idx === activeIndex;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onSelect(item);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left transition-colors"
                  style={{
                    background: active ? 'var(--bg-hover)' : 'transparent',
                    color: 'var(--fg)',
                  }}
                >
                  <KindIcon kind={item.kind} />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium truncate">
                      <span style={{ color: 'var(--fg-muted)' }}>@</span>
                      {item.label}
                    </div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--fg-muted)' }}>
                      {item.subtitle}
                    </div>
                  </div>
                  <span
                    className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded shrink-0"
                    style={{
                      background: 'rgba(148,163,184,0.14)',
                      color: 'var(--fg-muted)',
                    }}
                  >
                    {item.kind}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
