import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Layers } from 'lucide-react';
import type { Project } from '../../../src/types';

export const NO_WORKSPACE_KEY = '__none__';

interface WorkspaceFilterDropdownProps {
  projects: Project[];
  /** `null` means all workspaces are selected. */
  selectedWorkspaceIds: Set<string> | null;
  onChange: (next: Set<string> | null) => void;
  counts: Record<string, number>;
}

function getTriggerLabel(
  selectedWorkspaceIds: Set<string> | null,
  allKeys: string[],
  projects: Project[]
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
      : projects.find((p) => p.id === key)?.name ?? key;

  if (count === 1) return labelFor(effective[0]);
  if (count === total - 1) {
    const excluded = allKeys.find((k) => !selectedWorkspaceIds.has(k));
    if (excluded) return `All except ${labelFor(excluded)}`;
  }
  return `${count} Workspaces`;
}

export const WorkspaceFilterDropdown: React.FC<WorkspaceFilterDropdownProps> = ({
  projects,
  selectedWorkspaceIds,
  onChange,
  counts,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);

  const allKeys = useMemo(() => {
    const keys = projects.map((p) => p.id);
    if ((counts[NO_WORKSPACE_KEY] ?? 0) > 0 || keys.length > 0) {
      keys.push(NO_WORKSPACE_KEY);
    }
    return keys;
  }, [projects, counts]);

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

  if (projects.length === 0) return null;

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
        title="Filter tasks by workspace (multi-select)"
      >
        <Layers className="w-3.5 h-3.5 shrink-0 text-purple-300" />
        <span className="truncate max-w-[160px]">
          {getTriggerLabel(selectedWorkspaceIds, allKeys, projects)}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
          style={{ color: 'var(--fg-muted)' }}
        />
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
              {effectiveCount}/{total}
            </span>
          </label>

          <div className="max-h-64 overflow-y-auto py-0.5">
            {projects.map((project) => {
              const checked =
                selectedWorkspaceIds === null || selectedWorkspaceIds.has(project.id);
              const count = counts[project.id] ?? 0;

              return (
                <label
                  key={project.id}
                  className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs cursor-pointer hover:bg-white/5 select-none"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleKey(project.id)}
                      className="accent-sky-500 cursor-pointer shrink-0"
                    />
                    <span className="w-2 h-2 rounded-full shrink-0 bg-purple-400" />
                    <span className="truncate">{project.name}</span>
                  </span>
                  <span
                    className="text-[10.5px] tabular-nums shrink-0"
                    style={{ color: 'var(--fg-muted)' }}
                  >
                    {count}
                  </span>
                </label>
              );
            })}

            <label className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs cursor-pointer hover:bg-white/5 select-none">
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
                <span className="truncate" style={{ color: 'var(--fg-muted)' }}>
                  No Workspace
                </span>
              </span>
              <span
                className="text-[10.5px] tabular-nums shrink-0"
                style={{ color: 'var(--fg-muted)' }}
              >
                {counts[NO_WORKSPACE_KEY] ?? 0}
              </span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
};
