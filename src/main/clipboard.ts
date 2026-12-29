import { clipboard } from 'electron';
import { MAX_LINK_LENGTH } from '../shared/config';
import { checkLink } from '../shared/link';

const EVERY_MS = 1000;
const PRIVATE_FORMATS = ['ExcludeClipboardContentFromMonitorProcessing', 'Clipboard Viewer Ignore'].map(
  (name) => `electron application/osclipboard;format="${name}"`,
);

export class ClipboardWatch {
  private timer: NodeJS.Timeout | null = null;
  private last: string | null = null;

  constructor(private readonly onLink: (link: string) => void) {}

  set(enabled: boolean): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.last = null;
    if (enabled) void this.look(true);
  }

  private async look(first: boolean): Promise<void> {
    const turn = setTimeout(() => void this.look(false), EVERY_MS);
    this.timer = turn;
    const link = await this.read();
    if (this.timer !== turn || link === null || link === this.last) return;
    this.last = link;
    if (!first) this.onLink(link);
  }

  private async read(): Promise<string | null> {
    try {
      const marks = await Promise.all(PRIVATE_FORMATS.map((format) => clipboard.has(format)));
      if (marks.some(Boolean)) return null;
      const text = (await clipboard.readText()).trim();
      if (text.length > MAX_LINK_LENGTH || !/^https?:\/\//i.test(text)) return null;
      const check = checkLink(text);
      return check.ok ? check.url : null;
    } catch {
      return null;
    }
  }
}
