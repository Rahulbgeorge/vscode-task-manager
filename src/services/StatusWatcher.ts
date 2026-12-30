import * as fs from 'fs';
import * as path from 'path';
import type { Task, WorkspaceStatusFile } from '../types';
import { reconcileStatusFile } from '../utils/taskUtils';

export interface StatusWatcherCallbacks {
  onStatusUpdate: (taskId: string, status: WorkspaceStatusFile, checked: boolean) => void;
  onSyncError: (taskId: string, errorMessage: string) => void;
  onPlanUpdate?: (taskId: string, planContent: string) => void;
  onTaskDocUpdate?: (taskId: string, taskContent: string) => void;
}

export class StatusWatcher {
  private watchers = new Map<string, fs.FSWatcher>();
  private debounceTimers = new Map<string, NodeJS.Timeout>();
  private planDebounceTimers = new Map<string, NodeJS.Timeout>();
  private taskDocDebounceTimers = new Map<string, NodeJS.Timeout>();
  private selfWriteIgnoreUntil = new Map<string, number>();
  private selfPlanWriteIgnoreUntil = new Map<string, number>();

  constructor(private readonly callbacks: StatusWatcherCallbacks) {}

  public ignoreBriefly(taskId: string, ms = 600): void {
    this.selfWriteIgnoreUntil.set(taskId, Date.now() + ms);
  }

  public ignorePlanBriefly(taskId: string, ms = 1000): void {
    this.selfPlanWriteIgnoreUntil.set(taskId, Date.now() + ms);
  }

  public syncWatches(tasks: Task[]): void {
    const activeIds = new Set<string>();

    for (const task of tasks) {
      if (task.archived || task.isDraft) continue;
      const workdocDir = path.join(task.workspacePath, 'workdoc');
      if (!fs.existsSync(workdocDir)) continue;
      activeIds.add(task.id);

      if (this.watchers.has(task.id)) continue;

      try {
        // Watch the workdoc/ directory so atomic write-and-rename updates are always caught
        const watcher = fs.watch(workdocDir, (_eventType, filename) => {
          const name = filename ? filename.toString() : '';
          if (!name || name === 'status.json') {
            this.scheduleRead(task.id, task.code, path.join(workdocDir, 'status.json'));
          }
          if (!name || name === 'PLAN.md') {
            this.schedulePlanRead(task.id, path.join(workdocDir, 'PLAN.md'));
          }
          if (!name || name === 'TASK.md') {
            this.scheduleTaskDocRead(task.id, path.join(workdocDir, 'TASK.md'));
          }
        });
        watcher.on('error', () => {
          this.disposeWatch(task.id);
        });
        this.watchers.set(task.id, watcher);
      } catch {
        // Ignore watch setup failures (e.g. deleted directory)
      }
    }

    for (const id of Array.from(this.watchers.keys())) {
      if (!activeIds.has(id)) {
        this.disposeWatch(id);
      }
    }
  }

  public resyncTask(task: Task): void {
    const statusPath = path.join(task.workspacePath, 'workdoc', 'status.json');
    this.readAndEmit(task.id, task.code, statusPath, true);
  }

  private scheduleRead(taskId: string, taskCode: string, statusPath: string): void {
    const ignoreUntil = this.selfWriteIgnoreUntil.get(taskId) ?? 0;
    if (Date.now() < ignoreUntil) return;

    const existing = this.debounceTimers.get(taskId);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      this.debounceTimers.delete(taskId);
      this.readAndEmit(taskId, taskCode, statusPath, false);
    }, 250);
    this.debounceTimers.set(taskId, timer);
  }

  private readAndEmit(taskId: string, taskCode: string, statusPath: string, force: boolean): void {
    if (!force) {
      const ignoreUntil = this.selfWriteIgnoreUntil.get(taskId) ?? 0;
      if (Date.now() < ignoreUntil) return;
    }

    if (!fs.existsSync(statusPath)) {
      this.callbacks.onSyncError(taskId, 'workdoc/status.json not found.');
      return;
    }

    let rawText: string;
    try {
      rawText = fs.readFileSync(statusPath, 'utf8');
    } catch (err) {
      this.callbacks.onSyncError(taskId, `Unable to read status.json: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }

    if (!rawText.trim()) return;

    try {
      const parsed = JSON.parse(rawText);
      const { status, checked } = reconcileStatusFile(parsed, taskCode);
      this.callbacks.onStatusUpdate(taskId, status, checked);
    } catch (err) {
      this.callbacks.onSyncError(
        taskId,
        `Invalid status.json: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private schedulePlanRead(taskId: string, planPath: string): void {
    if (!this.callbacks.onPlanUpdate) return;
    const ignoreUntil = this.selfPlanWriteIgnoreUntil.get(taskId) ?? 0;
    if (Date.now() < ignoreUntil) return;

    const existing = this.planDebounceTimers.get(taskId);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      this.planDebounceTimers.delete(taskId);
      const nowIgnore = this.selfPlanWriteIgnoreUntil.get(taskId) ?? 0;
      if (Date.now() < nowIgnore) return;
      if (!fs.existsSync(planPath)) return;
      try {
        const content = fs.readFileSync(planPath, 'utf8');
        this.callbacks.onPlanUpdate?.(taskId, content);
      } catch {
        // ignore transient read errors
      }
    }, 400);
    this.planDebounceTimers.set(taskId, timer);
  }

  private scheduleTaskDocRead(taskId: string, taskDocPath: string): void {
    if (!this.callbacks.onTaskDocUpdate) return;
    const existing = this.taskDocDebounceTimers.get(taskId);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      this.taskDocDebounceTimers.delete(taskId);
      if (!fs.existsSync(taskDocPath)) return;
      try {
        const content = fs.readFileSync(taskDocPath, 'utf8');
        this.callbacks.onTaskDocUpdate?.(taskId, content);
      } catch {
        // ignore transient read errors
      }
    }, 400);
    this.taskDocDebounceTimers.set(taskId, timer);
  }

  private disposeWatch(taskId: string): void {
    const watcher = this.watchers.get(taskId);
    if (watcher) {
      watcher.close();
      this.watchers.delete(taskId);
    }
    const timer = this.debounceTimers.get(taskId);
    if (timer) {
      clearTimeout(timer);
      this.debounceTimers.delete(taskId);
    }
    const planTimer = this.planDebounceTimers.get(taskId);
    if (planTimer) {
      clearTimeout(planTimer);
      this.planDebounceTimers.delete(taskId);
    }
    const taskDocTimer = this.taskDocDebounceTimers.get(taskId);
    if (taskDocTimer) {
      clearTimeout(taskDocTimer);
      this.taskDocDebounceTimers.delete(taskId);
    }
  }

  public dispose(): void {
    for (const id of Array.from(this.watchers.keys())) {
      this.disposeWatch(id);
    }
  }
}
