// Makes the 3D pictures of the library's presets, public/presets/<id>.webp, by using the app itself: it opens each
// preset, simulates it, saves it to the library and takes the picture stored there.
//
//   npm install --no-save playwright
//   node scripts/preset_pictures.mjs [--frames=400] [--quality=high] [--only=pillow] [browser flags]
//
// It uses the installed Chrome, or the browser in CHROME_PATH. Without a graphics card, add these flags; it is slow:
//   --enable-unsafe-webgpu --enable-features=Vulkan --use-vulkan=swiftshader --use-webgpu-adapter=swiftshader
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const options = { frames: '400', quality: 'high', only: '' };
const flags = process.argv.slice(2).filter((arg) => {
  const [, name, value] = /^--(\w+)=(.*)$/.exec(arg) ?? [];
  if (!(name in options)) return true;
  options[name] = value;
  return false;
});

const server = await createServer({ server: { port: 5178 }, logLevel: 'error' });
await server.listen();
const { PRESETS } = await server.ssrLoadModule('/src/pattern/presets.ts');
const { CHROME_PATH } = process.env;
const browser = await chromium.launch({ args: flags, ...(CHROME_PATH ? { executablePath: CHROME_PATH } : { channel: 'chrome' }) });
mkdirSync('public/presets', { recursive: true });
try {
  for (const [index, { id, name }] of PRESETS.entries()) {
    if (options.only && options.only !== id) continue;
    const page = await browser.newPage({ viewport: { width: 700, height: 400 } });
    page.setDefaultTimeout(0);
    page.on('pageerror', (err) => console.error(err.message));
    page.on('console', (message) => message.type() === 'error' && console.error(message.text()));
    // Counts the 3D frames, and starts none before the graphics card has finished the last one.
    await page.addInitScript(() => {
      window.frames3d = 0;
      let device;
      let screen;
      // The 3D view draws into a texture that is never shown: headless browsers without a graphics card lose the canvas.
      GPUCanvasContext.prototype.configure = function (config) {
        device = config.device;
        this.format = config.format;
      };
      GPUCanvasContext.prototype.getCurrentTexture = function () {
        window.frames3d++; // each drawing of the 3D view is one step of the simulation
        const { width, height } = this.canvas;
        if (screen?.width !== width || screen.height !== height) {
          screen = device.createTexture({ size: [width, height], format: this.format, usage: GPUTextureUsage.RENDER_ATTACHMENT });
        }
        return screen;
      };
      const nextFrame = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (run) =>
        nextFrame(async (now) => {
          await device?.queue.onSubmittedWorkDone();
          run(now);
        });
    });
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForFunction(() => window.frames3d > 5);
    const press = (selector) => page.evaluate((s) => document.querySelector(s).click(), selector);
    await page.evaluate((quality) => {
      const select = document.querySelector('#quality-select');
      select.value = quality;
      select.dispatchEvent(new Event('change'));
    }, options.quality);
    await press('#mi-new-project');
    await page.locator('#library-presets .library-open').nth(index + 1).click(); // after Blank pattern
    await press('#btn-sim-toggle');
    const start = await page.evaluate(() => window.frames3d);
    await page.waitForFunction((end) => window.frames3d >= end, start + Number(options.frames));
    await press('#mi-save-library');
    await press('#btn-save-library');
    await page.waitForFunction(() => document.querySelector('#save-library-modal').hidden);
    const picture = await page.evaluate(async (key) => {
      const { listOwnPatterns } = await import('/src/project/ownPatterns.ts');
      return (await listOwnPatterns()).find((own) => own.name === key)?.picture;
    }, name);
    if (!picture) throw new Error(`No picture of ${name}`);
    writeFileSync(`public/presets/${id}.webp`, Buffer.from(picture.split(',')[1], 'base64'));
    console.log(`public/presets/${id}.webp`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
