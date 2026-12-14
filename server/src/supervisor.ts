// Keeps Tidepool running and restarts it when it asks to (exit code 75), for example right
// after a backup is restored. Unraid doesn't restart containers on its own, so the restart has
// to happen inside the container. Signals are passed through so `docker stop` still works.
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RESTART = 75;
const entry = fileURLToPath(new URL('./index.js', import.meta.url));
let child: ChildProcess | null = null;
let stopping = false;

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
