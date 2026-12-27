import { defineConfig } from '@playwright/test';
import { temporary } from '../helper.js';

const PORT = Number(process.env.FCS_TEST_PORT ?? 4791);
process.env.FCS_TEST_WORKSPACE ??= temporary('browser');
export default defineConfig({
  testDir: '.', fullyParallel: true, outputDir: `../../test-results/browser-${PORT}`, workers: 1, timeout: 45_000, reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}`, viewport: { width: 1440, height: 900 }, trace: 'off', screenshot: 'only-on-failure', launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } },
  webServer: { command: 'node ../../server/index.js --no-open', url: `http://127.0.0.1:${PORT}/api/health`, env: { PORT: String(PORT), FCS_WORKSPACE: process.env.FCS_TEST_WORKSPACE }, reuseExistingServer: false },
});
