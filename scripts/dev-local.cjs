/**
 * Local Vite + Express stack.
 * Electron usually owns :3000, so this prefers :3001 and only starts a new
 * server.js when that port is free or the occupant is not a healthy /health.
 */

const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { probeHealth, resolveDevBackend } = require('../services/dev-listen');

const REPO_ROOT = path.resolve(__dirname, '..');
const PREFERRED_PORT = Number(process.env.PORT || 3001);
const VITE_PORT = Number(process.env.VITE_PORT || 5173);
const WANT_HOST = process.argv.includes('--host');

function listenPids(port) {
  try {
    const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], {
      encoding: 'utf8'
    });
    return out.split('\n').map((line) => line.trim()).filter(Boolean);
  } catch (_) {
    return [];
  }
}

function processCwd(pid) {
  try {
    const out = execFileSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], {
      encoding: 'utf8'
    });
    const line = out.split('\n').find((entry) => entry.startsWith('n'));
    return line ? line.slice(1) : '';
  } catch (_) {
    return '';
  }
}

function processCommand(pid) {
  try {
    return execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).trim();
  } catch (_) {
    return '';
  }
}

function isUnderRepo(pid) {
  const cwd = processCwd(pid);
  const command = processCommand(pid);
  return cwd === REPO_ROOT || cwd.startsWith(`${REPO_ROOT}/`) || command.includes(REPO_ROOT);
}

function isOurVite(pid) {
  const command = processCommand(pid);
  return isUnderRepo(pid) && /\bvite\b/.test(command);
}

function isOurServerJs(pid) {
  const command = processCommand(pid);
  return isUnderRepo(pid) && /node(?:\s+\S+)*\s+server\.js\b/.test(command);
}

const CURRENT_SERVER_FILES = [
  'server.js',
  'services/dev-listen.js',
  'services/title-matcher.js',
  'services/tmdb-client.js'
];

function parseEtime(etime) {
  const parts = String(etime || '').trim().split(/[-:]/).map(Number);
  if (parts.length === 0 || parts.some((n) => !Number.isFinite(n))) {
    return Number.POSITIVE_INFINITY;
  }
  if (parts.length === 2) return (parts[0] * 60) + parts[1];
  if (parts.length === 3) return (parts[0] * 3600) + (parts[1] * 60) + parts[2];
  if (parts.length === 4) {
    return (parts[0] * 86400) + (parts[1] * 3600) + (parts[2] * 60) + parts[3];
  }
  return Number.POSITIVE_INFINITY;
}

function processElapsedSec(pid) {
  try {
    return parseEtime(execFileSync('ps', ['-p', String(pid), '-o', 'etime='], {
      encoding: 'utf8'
    }).trim());
  } catch (_) {
    return Number.POSITIVE_INFINITY;
  }
}

function isCurrentServerJs(pid) {
  if (!isOurServerJs(pid)) return false;
  const elapsedSec = processElapsedSec(pid);
  if (!Number.isFinite(elapsedSec)) return false;
  const startMs = Date.now() - (elapsedSec * 1000);
  let newest = 0;
  for (const rel of CURRENT_SERVER_FILES) {
    try {
      const mtime = fs.statSync(path.join(REPO_ROOT, rel)).mtimeMs;
      if (mtime > newest) newest = mtime;
    } catch (_) {
      // ignore missing
    }
  }
  return startMs >= newest - 2000;
}

function killPid(pid, label) {
  console.warn(`[DEV] Killing ${label} (pid ${pid})`);
  try {
    process.kill(Number(pid), 'SIGTERM');
  } catch (_) {
    // already gone
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntilPortFree(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (listenPids(port).length === 0) return true;
    await sleep(150);
  }
  return listenPids(port).length === 0;
}

async function killOurVite(port) {
  const pids = listenPids(port).filter(isOurVite);
  for (const pid of pids) {
    killPid(pid, `stale Vite on ${port}`);
  }
  if (pids.length) await waitUntilPortFree(port, 3000);
}

async function freeUnhealthyOurServer(port) {
  const pids = listenPids(port).filter(isOurServerJs);
  if (pids.length === 0) return;
  const health = await probeHealth(port, { timeoutMs: 1500 });
  const stale = pids.some((pid) => !isCurrentServerJs(pid));
  if (health.healthy && !stale) return;
  const label = health.healthy ? 'stale' : 'unresponsive';
  for (const pid of pids) {
    killPid(pid, `${label} server.js on ${port}`);
  }
  if (!(await waitUntilPortFree(port, 4000))) {
    for (const pid of pids) {
      try {
        process.kill(Number(pid), 'SIGKILL');
      } catch (_) {
        // already gone
      }
    }
    await waitUntilPortFree(port, 2000);
  }
}

function spawnInherit(command, args, env) {
  const child = spawn(command, args, {
    cwd: REPO_ROOT,
    env,
    stdio: 'inherit'
  });
  return child;
}

async function main() {
  await killOurVite(VITE_PORT);
  await killOurVite(VITE_PORT + 1);
  await freeUnhealthyOurServer(PREFERRED_PORT);

  const decision = await resolveDevBackend({ preferredPort: PREFERRED_PORT });
  const apiTarget = `http://localhost:${decision.port}`;
  const children = [];

  if (decision.action === 'reuse') {
    console.log(`[DEV] Reusing healthy Express on ${apiTarget}`);
  } else {
    if (decision.port !== PREFERRED_PORT) {
      console.log(`[DEV] ${PREFERRED_PORT} busy or unresponsive; starting Express on ${decision.port}`);
    }
    const backend = spawnInherit(process.execPath, ['server.js'], {
      ...process.env,
      PORT: String(decision.port),
      CATALOG_SYNC_ON_START: process.env.CATALOG_SYNC_ON_START || 'true'
    });
    children.push(backend);
  }

  const viteArgs = [
    path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js'),
    '--port',
    String(VITE_PORT),
    '--strictPort'
  ];
  if (WANT_HOST) viteArgs.push('--host');
  const vite = spawnInherit(process.execPath, viteArgs, {
    ...process.env,
    VITE_API_TARGET: apiTarget
  });
  children.push(vite);

  const shutdown = (signal) => {
    for (const child of children) {
      if (child && !child.killed) child.kill(signal);
    }
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  const fail = (label, code, signal) => {
    if (code === 0 || signal === 'SIGINT' || signal === 'SIGTERM') return;
    console.error(`[DEV] ${label} exited ${code != null ? `code ${code}` : signal}`);
    shutdown('SIGTERM');
    process.exit(code || 1);
  };
  for (const child of children) {
    child.on('exit', (code, signal) => {
      if (child === vite) {
        shutdown('SIGTERM');
        process.exit(code == null ? 0 : code);
      }
      fail('backend', code, signal);
    });
  }
}

main().catch((err) => {
  console.error(`[DEV] ${err.message}`);
  process.exit(1);
});
