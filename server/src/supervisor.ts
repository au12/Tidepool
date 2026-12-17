// Keeps Tidepool running and restarts it when it asks to (exit code 75), for example right
// after a backup is restored, or when it crashes (up to 5 times in 10 minutes, so a crash at
// start-up doesn't loop forever). Unraid doesn't restart containers on its own, so the restart has
// to happen inside the container. Signals are passed through so `docker stop` still works.
// Crashes are recorded by the server itself (Admin, Diagnostics).
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RESTART = 75;
const entry = fileURLToPath(new URL('./index.js', import.meta.url));
let child: ChildProcess | null = null;
let stopping = false;
const crashes: number[] = [];

function start(): void {
  child = spawn(process.execPath, [...process.execArgv, entry, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, TIDEPOOL_SUPERVISED: '1' },
  });
  child.on('exit', (code, signal) => {
    if (!stopping && code === RESTART) {
      setTimeout(start, 300);
      return;
    }
    if (!stopping && (code !== 0 || signal)) {
      const now = Date.now();
      while (crashes.length && now - crashes[0]! > 10 * 60_000) crashes.shift();
      crashes.push(now);
      if (crashes.length <= 5) {
        console.error(`Tidepool stopped unexpectedly (${signal ?? `exit ${code}`}); starting it again.`);
        setTimeout(start, 2000 * crashes.length);
        return;
      }
      console.error('Tidepool keeps stopping; giving up. Check the log above.');
    }
    process.exit(code ?? (signal ? 1 : 0));
  });
}

for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  process.on(sig, () => {
    stopping = true;
    child?.kill(sig);
  });
}

start();
