import * as fs from 'fs';
import * as path from 'path';
import type { Task, WorkspaceStatusFile } from '../types';
import { reconcileStatusFile } from '../utils/taskUtils';

export interface StatusWatcherCallbacks {
  onStatusUpdate: (taskId: string, status: WorkspaceStatusFile, checked: boolean) => void;
  onSyncError: (taskId: string, errorMessage: string) => void;
}

export class StatusWatcher {
  private watchers = new Map<string, fs.FSWatcher>();
  private debounceTimers = new Map<string, NodeJS.Timeout>();
  private selfWriteIgnoreUntil = new Map<string, number>();

  constructor(private readonly callbacks: StatusWatcherCallbacks) {}

  public ignoreBriefly(taskId: string, ms = 600): void {
    this.selfWriteIgnoreUntil.set(taskId, Date.now() + ms);
  }

  public syncWatches(tasks: Task[]): void {
    const activeIds = new Set<string>();

    for (const task of tasks) {
      if (task.archived) continue;
      const workdocDir = path.join(task.workspacePath, 'workdoc');
      if (!fs.existsSync(workdocDir)) continue;
      activeIds.add(task.id);

      if (this.watchers.has(task.id)) continue;

      try {
        // Watch the workdoc/ directory so atomic write-and-rename updates are always caught
        const watcher = fs.watch(workdocDir, (_eventType, filename) => {
          if (filename && filename.toString() !== 'status.json') return;
          this.scheduleRead(task.id, task.code, path.join(workdocDir, 'status.json'));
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
  }

  public dispose(): void {
    for (const id of Array.from(this.watchers.keys())) {
      this.disposeWatch(id);
    }
  }
}
