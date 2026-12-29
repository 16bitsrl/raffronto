// Runs JavaScript inside a development build of the app (see src-tauri/src/debug.rs): used by check-app.mjs and check-update.mjs.
import { spawn } from 'node:child_process';
import net from 'node:net';

export const sleep = ms => new Promise(r => setTimeout(r, ms));

// the app stays behind the other windows during the checks (debug.rs), where WebKit draws no frames: a timer stands in for them
const FRAMES = 'window.requestAnimationFrame = f => setTimeout(() => f(performance.now()), 16); window.cancelAnimationFrame = clearTimeout; return 1';

export function drive(bin) {
  const port = 47000 + Math.floor(Math.random() * 900);
  // its own process group, so an app that restarts itself is stopped too
  const app = spawn(bin, [], { env: { ...process.env, RAFFRONTO_DEBUG_PORT: String(port) }, detached: true });
  const pageErrors = [], waiting = new Map();
  let buffer = '', seq = 0;
  app.stderr.on('data', chunk => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
      const m = /^\[page log\] __R (\d+) (.*)$/.exec(line);
      if (m) { waiting.get(+m[1])?.(JSON.parse(m[2])); continue; }
      if (/^\[page error\]/.test(line)) pageErrors.push(line);
      if (process.env.VERBOSE || /^\[page (error|warn)\]/.test(line)) console.log('   ' + line);
    }
  });

  function page(body, timeout = 60e3) {
    const id = ++seq;
    const js = `//raffronto-debug\n(async () => { let r; try { r = await (async () => { ${body} })(); } catch (e) { r = { error: String(e) + (e && e.stack ? " @ " + e.stack : "") }; }
      console.log('__R ${id} ' + JSON.stringify(r === undefined ? null : r)); })();`;
    return new Promise((ok, fail) => {
      const t = setTimeout(() => { waiting.delete(id); fail(new Error('timeout: ' + body.slice(0, 80))); }, timeout);
      waiting.set(id, r => { clearTimeout(t); waiting.delete(id); ok(r); });
      const s = net.connect(port, '127.0.0.1', () => s.end(js));
      s.on('error', e => { clearTimeout(t); waiting.delete(id); fail(e); });
    });
  }
  const ready = async () => { for (let i = 0; i < 100; i++) { try { await page(FRAMES, 500); return; } catch { await sleep(200); } } throw new Error('the app does not answer'); };
  const stop = () => { try { process.kill(-app.pid); } catch { /* already closed */ } };
  return { app, page, pageErrors, ready, stop };
}

const results = [];
export function check(name, ok, detail = '') { results.push(!!ok); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ': ' + detail : ''}`); }
export function finish() {
  console.log(results.every(Boolean) ? '\nTutto OK' : `\n${results.filter(r => !r).length} controlli falliti`);
  process.exit(results.every(Boolean) ? 0 : 1);
}
