import * as vscode from 'vscode';
import { TaskManagerController } from './webview/TaskManagerController';

let controller: TaskManagerController | undefined;

export function activate(context: vscode.ExtensionContext): void {
  controller = new TaskManagerController(context);
  context.subscriptions.push(controller);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      'aiTaskManager.sidebarView',
      {
        resolveWebviewView: (webviewView) => {
          controller?.attachSidebarView(webviewView);
        },
      },
      { webviewOptions: { retainContextWhenHidden: true } }
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('aiTaskManager.openDashboard', () => {
      controller?.openDashboard();
    }),
    vscode.commands.registerCommand('aiTaskManager.newTask', () => {
      controller?.openDashboard('newTask');
    }),
    vscode.commands.registerCommand('aiTaskManager.openSettings', () => {
      controller?.openDashboard('settings');
    }),
    vscode.commands.registerCommand('aiTaskManager.rescanRepos', () => {
      void controller?.rescanRepos();
    })
  );
}

export function deactivate(): void {
  controller?.dispose();
  controller = undefined;
}
