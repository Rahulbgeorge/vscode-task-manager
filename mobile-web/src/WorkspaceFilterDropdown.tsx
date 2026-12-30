import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Layers } from 'lucide-react';

export const NO_WORKSPACE_KEY = '__none__';

export interface WorkspaceOption {
  id: string;
  name: string;
}

interface WorkspaceFilterDropdownProps {
  workspaces: WorkspaceOption[];
  /** `null` means all workspaces are selected. */
  selectedWorkspaceIds: Set<string> | null;
  onChange: (next: Set<string> | null) => void;
  counts: Record<string, number>;
}

function getTriggerLabel(
  selectedWorkspaceIds: Set<string> | null,
  allKeys: string[],
  workspaces: WorkspaceOption[]
): string {
  const total = allKeys.length;
  if (selectedWorkspaceIds === null) return 'All Workspaces';

  const effective = allKeys.filter((k) => selectedWorkspaceIds.has(k));
  const count = effective.length;
  if (count === total) return 'All Workspaces';
  if (count === 0) return 'No Workspaces';

  const labelFor = (key: string) =>
    key === NO_WORKSPACE_KEY
      ? 'No Workspace'
      : workspaces.find((w) => w.id === key)?.name ?? key;

  if (count === 1) return labelFor(effective[0]);
  if (count === total - 1) {
    const excluded = allKeys.find((k) => !selectedWorkspaceIds.has(k));
    if (excluded) return `All except ${labelFor(excluded)}`;
  }
  return `${count} Workspaces`;
}

export const WorkspaceFilterDropdown: React.FC<WorkspaceFilterDropdownProps> = ({
  workspaces,
  selectedWorkspaceIds,
  onChange,
  counts,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);

  const allKeys = useMemo(() => {
    const keys = workspaces.map((w) => w.id);
    if ((counts[NO_WORKSPACE_KEY] ?? 0) > 0 || keys.length > 0) {
      keys.push(NO_WORKSPACE_KEY);
    }
    return keys;
  }, [workspaces, counts]);

  const total = allKeys.length;
  const effectiveCount = useMemo(() => {
    if (selectedWorkspaceIds === null) return total;
    return allKeys.filter((k) => selectedWorkspaceIds.has(k)).length;
  }, [selectedWorkspaceIds, allKeys, total]);

  const allSelected = effectiveCount === total;
  const noneSelected = effectiveCount === 0;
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
      onChange(null);
    }
  };

  const toggleKey = (key: string) => {
    const next = selectedWorkspaceIds === null ? new Set(allKeys) : new Set(selectedWorkspaceIds);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    const allNowSelected = allKeys.every((k) => next.has(k));
    onChange(allNowSelected ? null : next);
  };

  if (workspaces.length === 0) return null;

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
            : 'bg-purple-500/15 text-purple-200 border-purple-500/40'
        }`}
        title="Filter tasks by workspace (multi-select)"
      >
        <Layers className="w-3.5 h-3.5 shrink-0 text-purple-300" />
        <span className="truncate max-w-[160px]">
          {getTriggerLabel(selectedWorkspaceIds, allKeys, workspaces)}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 opacity-70 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 sm:left-0 sm:right-auto mt-1.5 w-56 rounded-xl border border-slate-700 bg-slate-900 shadow-2xl z-30 py-1"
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
              {effectiveCount}/{total}
            </span>
          </label>

          <div className="max-h-64 overflow-y-auto py-0.5">
            {workspaces.map((ws) => {
              const checked = selectedWorkspaceIds === null || selectedWorkspaceIds.has(ws.id);
              const count = counts[ws.id] ?? 0;

              return (
                <label
                  key={ws.id}
                  className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-slate-200 cursor-pointer hover:bg-slate-800/80 select-none"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleKey(ws.id)}
                      className="accent-sky-500 cursor-pointer shrink-0"
                    />
                    <span className="w-2 h-2 rounded-full shrink-0 bg-purple-400" />
                    <span className="truncate">{ws.name}</span>
                  </span>
                  <span className="text-[11px] tabular-nums shrink-0 text-slate-400">{count}</span>
                </label>
              );
            })}

            <label className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-slate-200 cursor-pointer hover:bg-slate-800/80 select-none">
              <span className="inline-flex items-center gap-2 min-w-0">
                <input
                  type="checkbox"
                  checked={
                    selectedWorkspaceIds === null || selectedWorkspaceIds.has(NO_WORKSPACE_KEY)
                  }
                  onChange={() => toggleKey(NO_WORKSPACE_KEY)}
                  className="accent-sky-500 cursor-pointer shrink-0"
                />
                <span className="w-2 h-2 rounded-full shrink-0 bg-slate-500" />
                <span className="truncate text-slate-400">No Workspace</span>
              </span>
              <span className="text-[11px] tabular-nums shrink-0 text-slate-400">
                {counts[NO_WORKSPACE_KEY] ?? 0}
              </span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
};
