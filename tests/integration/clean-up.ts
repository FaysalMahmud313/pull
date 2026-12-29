import { rm } from 'node:fs/promises';

export async function cleanUp(folder: string): Promise<void> {
  const end = Date.now() + 15_000;
  for (;;) {
    try {
      await rm(folder, { recursive: true, force: true });
      return;
    } catch (error) {
      if (Date.now() > end) throw error;
      await new Promise((done) => setTimeout(done, 200));
    }
  }
}
