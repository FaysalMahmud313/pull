import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/ui',
  fullyParallel: true,
  workers: 3,
  timeout: 30_000,
  reporter: 'list',
  outputDir: 'test-results',
});
