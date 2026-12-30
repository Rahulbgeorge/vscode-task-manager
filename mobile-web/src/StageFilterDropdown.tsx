import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Filter } from 'lucide-react';

export type LifecycleStage =
  | 'created'
  | 'in_progress'
  | 'under_completion'
  | 'completed'
  | 'pr_created'
  | 'in_production'
  | 'blocked';

export const ALL_STAGES: LifecycleStage[] = [
  'created',
  'in_progress',
  'under_completion',
  'completed',
  'pr_created',
  'in_production',
  'blocked',
];

export const STAGE_LABELS: Record<LifecycleStage, string> = {
  created: 'Created',
  in_progress: 'In Progress',
  under_completion: 'Completed Coding',
  completed: 'Completed',
  pr_created: 'PR Created',
  in_production: 'In Production',
  blocked: 'Blocked',
};

const STAGE_DOT_CLASS: Record<LifecycleStage, string> = {
  created: 'bg-slate-400',
  in_progress: 'bg-sky-400',
  under_completion: 'bg-indigo-400',
  completed: 'bg-emerald-400',
  pr_created: 'bg-violet-400',
  in_production: 'bg-teal-400',
  blocked: 'bg-rose-400',
};

interface StageFilterDropdownProps {
  selectedStages: Set<LifecycleStage>;
  onChange: (next: Set<LifecycleStage>) => void;
  counts: Record<LifecycleStage, number>;
}

function getTriggerLabel(selectedStages: Set<LifecycleStage>): string {
  const total = ALL_STAGES.length;
  const count = selectedStages.size;
  if (count === total) return 'All Statuses';
  if (count === 0) return 'No Statuses';
  if (count === 1) {
    const [only] = selectedStages;
    return STAGE_LABELS[only];
  }
  if (count === total - 1) {
    const excluded = ALL_STAGES.find((k) => !selectedStages.has(k));
    if (excluded) return `All except ${STAGE_LABELS[excluded]}`;
  }
  return `${count} Statuses`;
}

export const StageFilterDropdown: React.FC<StageFilterDropdownProps> = ({
  selectedStages,
  onChange,
  counts,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);

  const total = ALL_STAGES.length;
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
      onChange(new Set(ALL_STAGES));
    }
  };

  const toggleStage = (stage: LifecycleStage) => {
    const next = new Set(selectedStages);
    if (next.has(stage)) {
      next.delete(stage);
    } else {
      next.add(stage);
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
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
          allSelected
            ? 'bg-slate-900 text-slate-200 border-slate-800 hover:border-slate-700'
            : 'bg-sky-500/15 text-sky-200 border-sky-500/40'
        }`}
        title="Filter tasks by status (multi-select)"
      >
        <Filter className="w-3.5 h-3.5 shrink-0 opacity-80" />
        <span className="truncate max-w-[160px]">{getTriggerLabel(selectedStages)}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 opacity-70 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-0 mt-1.5 w-56 rounded-xl border border-slate-700 bg-slate-900 shadow-2xl z-30 py-1"
        >
          <label className="flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-slate-200 cursor-pointer hover:bg-slate-800/80 select-none border-b border-slate-800 mb-1">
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
            <span className="text-[11px] tabular-nums text-slate-400">
              {selectedStages.size}/{total}
            </span>
          </label>

          <div className="max-h-64 overflow-y-auto py-0.5">
            {ALL_STAGES.map((stage) => {
              const checked = selectedStages.has(stage);
              const count = counts[stage] ?? 0;
              return (
                <label
                  key={stage}
                  className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-slate-200 cursor-pointer hover:bg-slate-800/80 select-none"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleStage(stage)}
                      className="accent-sky-500 cursor-pointer shrink-0"
                    />
                    <span className={`w-2 h-2 rounded-full shrink-0 ${STAGE_DOT_CLASS[stage]}`} />
                    <span className="truncate">{STAGE_LABELS[stage]}</span>
                  </span>
                  <span className="text-[11px] tabular-nums shrink-0 text-slate-400">{count}</span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
