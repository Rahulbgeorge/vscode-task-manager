import * as os from 'os';
import { BaseEditorAdapter } from './BaseEditorAdapter';
import type { ChatLaunchOptions, ChatLaunchResult } from './EditorAdapter';

export class AntigravityAdapter extends BaseEditorAdapter {
  public readonly id = 'antigravity';
  public readonly label = 'Antigravity IDE';
  public readonly supportsNativeChat = true;

  public readonly cliBinaries = [
    'antigravity-ide',
    'antigravity',
    '/Applications/Antigravity IDE.app/Contents/Resources/app/bin/antigravity-ide',
    `${os.homedir()}/Applications/Antigravity IDE.app/Contents/Resources/app/bin/antigravity-ide`,
    '/Applications/Antigravity.app/Contents/Resources/app/bin/antigravity',
    `${os.homedir()}/Applications/Antigravity.app/Contents/Resources/app/bin/antigravity`,
  ];

  public readonly macAppNames = ['Antigravity IDE', 'Antigravity'];

  public matchesHost(appName: string, uriScheme = ''): boolean {
    const haystack = `${appName} ${uriScheme}`.toLowerCase();
    return haystack.includes('antigravity');
  }

  public override async openChat(_opts: ChatLaunchOptions): Promise<ChatLaunchResult> {
    return {
      launched: false,
      hint: 'Starter prompt copied — paste it into Antigravity IDE chat to start.',
    };
  }
}
