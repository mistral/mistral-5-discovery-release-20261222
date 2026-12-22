import { chromium } from 'playwright';
import { createServer } from 'vite';

class PhysicsTestFailure extends Error {}

const commonArguments = [
  '--no-sandbox',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
];
const nativeArguments = [...commonArguments, '--enable-unsafe-webgpu'];
const swiftShaderArguments = [
  ...commonArguments,
  '--enable-unsafe-webgpu',
  '--use-angle=swiftshader',
  '--enable-features=Vulkan',
  '--use-webgpu-adapter=swiftshader',
  '--disable-vulkan-surface',
];

const swiftConfigurations = [
  { name: 'SwiftShader full Chromium', options: { channel: 'chromium', headless: true, args: swiftShaderArguments } },
  { name: 'SwiftShader headless shell', options: { headless: true, args: swiftShaderArguments } },
];
const configurations = process.env.WEBGPU_ADAPTER === 'swiftshader'
  ? swiftConfigurations
  : [
      { name: 'native WebGPU', options: { channel: 'chromium', headless: true, args: nativeArguments } },
      ...swiftConfigurations,
    ];

const server = await createServer({
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { host: '127.0.0.1', port: 0 },
});

try {
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('Unable to determine test server port');
  const url = `http://127.0.0.1:${address.port}/quasi2d-webgpu/tests/physics.html`;
  let lastError = 'No WebGPU configuration was attempted';
  let passed = false;

  for (const configuration of configurations) {
    let browser;
    try {
      console.log(`Trying ${configuration.name}`);
      browser = await chromium.launch(configuration.options);
      const page = await browser.newPage();
      page.on('pageerror', (error) => console.error('Page error:', error.message));
      await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
      await page.waitForFunction(() => window.__PHYSICS_TEST__?.done, undefined, { timeout: 45000 });
      const report = await page.evaluate(() => window.__PHYSICS_TEST__);
      if (report.adapterError) {
        lastError = `${configuration.name}: ${report.adapterError}`;
        continue;
      }
      for (const result of report.results) {
        console.log(`${result.passed ? 'PASS' : 'FAIL'} ${result.name}${result.details ? ` — ${result.details}` : ''}`);
        if (result.error) console.error(result.error);
      }
      const failures = report.results.filter((result) => !result.passed);
      if (failures.length) {
        throw new PhysicsTestFailure(`${failures.length} physics test(s) failed with ${configuration.name}`);
      }
      console.log(`All physics tests passed with ${configuration.name}`);
      passed = true;
      break;
    } catch (error) {
      if (error instanceof PhysicsTestFailure) throw error;
      lastError = `${configuration.name}: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      await browser?.close();
    }
  }

  if (!passed) throw new Error(lastError);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await server.close();
}
