import * as os from 'os';
import { BaseEditorAdapter } from './BaseEditorAdapter';
import type { ChatLaunchOptions, ChatLaunchResult } from './EditorAdapter';

export class CursorAdapter extends BaseEditorAdapter {
  public readonly id = 'cursor';
  public readonly label = 'Cursor';
  public readonly supportsNativeChat = true;

  public readonly cliBinaries = [
    'cursor',
    '/Applications/Cursor.app/Contents/Resources/app/bin/cursor',
    `${os.homedir()}/Applications/Cursor.app/Contents/Resources/app/bin/cursor`,
  ];

  public readonly macAppNames = ['Cursor'];

  public matchesHost(appName: string, uriScheme = ''): boolean {
    const haystack = `${appName} ${uriScheme}`.toLowerCase();
    return haystack.includes('cursor');
  }

  public override async openChat(opts: ChatLaunchOptions): Promise<ChatLaunchResult> {
    if (opts.isCurrentHost && opts.executeCommand) {
      try {
        await opts.executeCommand('composer.startComposerPrompt', opts.starterPrompt);
        return { launched: true };
      } catch {
        // Fall through to manual hint when command is unavailable
      }
    }
    return {
      launched: false,
      hint: 'Starter prompt copied — paste it into Cursor chat to start.',
    };
  }
}
