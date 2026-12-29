import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

export function buildWebviewHtml(
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  mode: 'sidebar' | 'dashboard'
): string {
  const distWebviewDir = path.join(extensionUri.fsPath, 'dist', 'webview');
  const indexHtmlPath = path.join(distWebviewDir, 'index.html');
  const nonce = crypto.randomBytes(16).toString('base64');

  const csp = [
    `default-src 'none'`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `img-src ${webview.cspSource} data: https:`,
    `font-src ${webview.cspSource}`,
    `script-src 'nonce-${nonce}' ${webview.cspSource}`,
  ].join('; ');

  if (!fs.existsSync(indexHtmlPath)) {
    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>AI Task Manager</title></head>
<body style="font-family: sans-serif; padding: 16px;">
  <h3>Webview bundle not found</h3>
  <p>Run <code>npm run build</code> to generate <code>dist/webview/</code>.</p>
</body>
</html>`;
  }

  let html = fs.readFileSync(indexHtmlPath, 'utf8');

  // Rewrite relative asset paths to webview URIs
  html = html.replace(/(href|src)="(\.\/[^"]+)"/g, (_match, attr: string, relPath: string) => {
    const cleanRel = relPath.replace(/^\.\//, '');
    const assetUri = webview.asWebviewUri(vscode.Uri.file(path.join(distWebviewDir, cleanRel)));
    return `${attr}="${assetUri.toString()}"`;
  });

  // Add nonce to script tags
  html = html.replace(/<script\b(?![^>]*nonce=)/g, `<script nonce="${nonce}"`);

  // Inject CSP and mode metadata into <head>
  const injection = `<meta http-equiv="Content-Security-Policy" content="${csp}">
  <script nonce="${nonce}">window.__AI_TASK_MANAGER_MODE__ = "${mode}";</script>`;

  html = html.replace('</head>', `${injection}\n</head>`);
  return html;
}
