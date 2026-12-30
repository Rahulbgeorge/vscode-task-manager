import * as os from 'os';
import { BaseEditorAdapter } from './BaseEditorAdapter';

export class VsCodeAdapter extends BaseEditorAdapter {
  public readonly id = 'code';
  public readonly label = 'VS Code';
  public readonly supportsNativeChat = false;

  public readonly cliBinaries = [
    'code',
    '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code',
    `${os.homedir()}/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code`,
  ];

  public readonly macAppNames = ['Visual Studio Code'];

  public matchesHost(appName: string, uriScheme = ''): boolean {
    const name = appName.toLowerCase();
    const scheme = uriScheme.toLowerCase();
    return (
      name.includes('visual studio code') ||
      name.includes('vscode') ||
      name === 'code' ||
      scheme === 'vscode' ||
      scheme === 'vscode-insiders'
    );
  }
}
