import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { LifecycleStage } from '../../../src/types';
import { LIFECYCLE_STAGES, STAGE_LABELS } from '../../../src/utils/taskUtils';

export type StageFilterKey = LifecycleStage | 'draft';

export const ALL_STAGE_FILTER_KEYS: StageFilterKey[] = ['draft', ...LIFECYCLE_STAGES];

interface StageFilterDropdownProps {
  selectedStages: Set<StageFilterKey>;
  onChange: (next: Set<StageFilterKey>) => void;
  counts: Record<string, number>;
  stageStyles: Record<LifecycleStage, { bg: string; text: string; dot: string }>;
}

function getStageLabel(key: StageFilterKey): string {
  return key === 'draft' ? 'Drafts (Delayed)' : STAGE_LABELS[key];
}

function getTriggerLabel(selectedStages: Set<StageFilterKey>): string {
  const total = ALL_STAGE_FILTER_KEYS.length;
  const count = selectedStages.size;
  if (count === total) return 'All Stages';
  if (count === 0) return 'No Stages';
  if (count === 1) {
    const [only] = selectedStages;
    return getStageLabel(only);
  }
  if (count === total - 1) {
    const excluded = ALL_STAGE_FILTER_KEYS.find((k) => !selectedStages.has(k));
    if (excluded) {
      return `All except ${excluded === 'draft' ? 'Drafts' : STAGE_LABELS[excluded]}`;
    }
  }
  return `${count} Stages`;
}

export const StageFilterDropdown: React.FC<StageFilterDropdownProps> = ({
  selectedStages,
  onChange,
  counts,
  stageStyles,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);

  const total = ALL_STAGE_FILTER_KEYS.length;
  const allSelected = selectedStages.size === total;
  const noneSelected = selectedStages.size === 0;
  const someSelected = !allSelected && !noneSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const toggleAll = () => {
    if (allSelected) {
      onChange(new Set());
    } else {
      onChange(new Set(ALL_STAGE_FILTER_KEYS));
    }
  };

  const toggleStage = (key: StageFilterKey) => {
    const next = new Set(selectedStages);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    onChange(next);
  };

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs transition-colors hover:bg-white/5"
        style={{
          background: 'var(--bg-input)',
          borderColor: allSelected ? 'var(--border)' : 'var(--border-strong)',
          color: 'var(--fg)',
        }}
        title="Filter tasks by status (multi-select)"
      >
        <span className="truncate max-w-[180px]">{getTriggerLabel(selectedStages)}</span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} style={{ color: 'var(--fg-muted)' }} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-0 sm:left-auto sm:right-0 mt-1 w-56 rounded-lg border shadow-xl z-40 py-1"
          style={{
            background: 'var(--bg-card)',
            borderColor: 'var(--border)',
          }}
        >
          {/* Select All / Exclude All toggle */}
          <label
            className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs font-medium cursor-pointer hover:bg-white/5 select-none border-b mb-1"
            style={{ borderColor: 'var(--border)' }}
          >
            <span className="inline-flex items-center gap-2">
              <input
                ref={selectAllRef}
                type="checkbox"
                checked={allSelected}
                onChange={toggleAll}
                className="accent-sky-500 cursor-pointer"
              />
              <span>{allSelected ? 'Exclude all' : 'Select all'}</span>
            </span>
            <span className="text-[10.5px] tabular-nums" style={{ color: 'var(--fg-muted)' }}>
              {selectedStages.size}/{total}
            </span>
          </label>

          {/* Drafts & Lifecycle Stage checkboxes */}
          <div className="max-h-64 overflow-y-auto py-0.5">
            {ALL_STAGE_FILTER_KEYS.map((key) => {
              const checked = selectedStages.has(key);
              const dotColor = key === 'draft' ? '#fbbf24' : stageStyles[key].dot;
              const count = counts[key] ?? 0;

              return (
                <label
                  key={key}
                  className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs cursor-pointer hover:bg-white/5 select-none"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleStage(key)}
                      className="accent-sky-500 cursor-pointer shrink-0"
                    />
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: dotColor }}
                    />
                    <span className="truncate">{getStageLabel(key)}</span>
                  </span>
                  <span className="text-[10.5px] tabular-nums shrink-0" style={{ color: 'var(--fg-muted)' }}>
                    {count}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
