import type { ClientMessage, HostMessage } from '../../src/types';

declare global {
  interface Window {
    acquireVsCodeApi?: () => {
      postMessage: (message: unknown) => void;
      getState: () => unknown;
      setState: (state: unknown) => void;
    };
    __AI_TASK_MANAGER_MODE__?: 'sidebar' | 'dashboard';
  }
}

const vscode = typeof window.acquireVsCodeApi === 'function' ? window.acquireVsCodeApi() : null;

export const viewMode: 'sidebar' | 'dashboard' = window.__AI_TASK_MANAGER_MODE__ === 'sidebar' ? 'sidebar' : 'dashboard';

let seq = 0;
export function nextRequestId(prefix = 'req'): string {
  seq += 1;
  return `${prefix}-${Date.now()}-${seq}`;
}

export function postMessage(msg: ClientMessage): void {
  if (vscode) {
    vscode.postMessage(msg);
  }
}

export function subscribeMessages(handler: (msg: HostMessage) => void): () => void {
  const listener = (event: MessageEvent<HostMessage>) => {
    if (event.data && typeof event.data === 'object' && 'type' in event.data) {
      handler(event.data);
    }
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
