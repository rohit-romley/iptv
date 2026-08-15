#!/usr/bin/env node

const { execSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const net = require('net');

const PRODUCT_NAME = 'IPTV Web Player';
const HOST_PLATFORM_MAP = { win: 'win32', mac: 'darwin', linux: 'linux' };

const platform = process.argv.includes('--platform') ?
  process.argv[process.argv.indexOf('--platform') + 1] :
  process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';

console.log(`\n========== Electron Build Script ==========`);
console.log(`Platform: ${platform}`);
console.log(`==========================================\n`);

function run(command, options = {}) {
  console.log(`$ ${command}`);
  try {
    return execSync(command, { stdio: 'inherit', ...options });
  } catch (err) {
    console.error(`Command failed: ${command}`);
    process.exit(1);
  }
}

function checkEnvFile() {
  console.log('[Step 1] Validating .env file...');
  const envPath = path.join(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) {
    console.error('ERROR: .env file not found');
    process.exit(1);
  }
  const envContent = fs.readFileSync(envPath, 'utf-8');
  const required = ['STB_HOSTNAME', 'STB_MAC', 'STB_SERIAL_NUMBER', 'STB_DEVICE_ID'];
  const missing = required.filter(k => !envContent.includes(`${k}=`));
  if (missing.length) {
    console.error(`ERROR: Missing required fields: ${missing.join(', ')}`);
    process.exit(1);
  }
  console.log('Env validation passed\n');
}

function embedConfig() {
  console.log('[Step 2] Embedding config...');
  run('node electron/build/embed-config.js');
  console.log('');
}

function verifyEmbeddedConfig() {
  console.log('[Step 3-5] Verifying embedded config...');
  const verify = require('../electron/build/verify-config.js');
  const config = verify.loadConfig();
  verify.validateConfig(config);
  console.log('Config validation passed\n');
}

function runViteBuild() {
  console.log('[Step 6] Running Vite build...');
  run('npm run build');
  const distPath = path.join(process.cwd(), 'dist', 'index.html');
  if (!fs.existsSync(distPath)) {
    console.error('ERROR: dist/index.html not found after build');
    process.exit(1);
  }
  console.log('');
}

async function rebuildNativeModules() {
  console.log('[Step 7] Rebuilding native modules...');
  const { rebuildNativeModules } = require('../electron/build/rebuild-native-modules');
  await rebuildNativeModules();
  console.log('');
}

function runElectronBuilder() {
  console.log('[Step 8] Running electron-builder...');
  const commandMap = {
    win: 'npx electron-builder --win nsis --x64',
    mac: 'npx electron-builder --mac dir',
    linux: 'npx electron-builder --linux dir'
  };
  const command = commandMap[platform];
  if (!command) {
    throw new Error(`Unsupported build target: ${platform}`);
  }
  run(command);
  console.log('');
}

function resolveRunnableBinaryPath() {
  const releasePath = path.join(process.cwd(), 'release');
  if (!fs.existsSync(releasePath)) {
    throw new Error('release directory not found');
  }

  if (platform === 'win') {
    const unpackedDirs = ['win-unpacked', 'win-arm64-unpacked', 'win-ia32-unpacked'];
    const candidates = unpackedDirs
      .map((dir) => path.join(releasePath, dir, `${PRODUCT_NAME}.exe`))
      .filter((candidate) => fs.existsSync(candidate))
      .map((candidate) => ({ candidate, mtimeMs: fs.statSync(candidate).mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (candidates.length > 0) {
      return candidates[0].candidate;
    }
    return path.join(releasePath, 'win-unpacked', `${PRODUCT_NAME}.exe`);
  }

  if (platform === 'mac') {
    const preferredDirs = process.arch === 'arm64' ? ['mac-arm64', 'mac'] : ['mac', 'mac-arm64'];
    for (const dir of preferredDirs) {
      const appPath = path.join(releasePath, dir, `${PRODUCT_NAME}.app`);
      const binaryPath = path.join(appPath, 'Contents', 'MacOS', PRODUCT_NAME);
      if (fs.existsSync(binaryPath)) {
        return binaryPath;
      }
    }
    return path.join(releasePath, 'mac', `${PRODUCT_NAME}.app`, 'Contents', 'MacOS', PRODUCT_NAME);
  }

  if (platform === 'linux') {
    const entries = fs.readdirSync(releasePath);
    const appImage = entries.find((entry) => entry.endsWith('.AppImage'));
    if (appImage) {
      return path.join(releasePath, appImage);
    }
    return path.join(releasePath, `${PRODUCT_NAME}.AppImage`);
  }

  throw new Error(`Unsupported platform: ${platform}`);
}

function verifyBinaryExists() {
  console.log('[Step 9] Verifying binary exists...');
  const binaryPath = resolveRunnableBinaryPath();
  if (!fs.existsSync(binaryPath)) {
    throw new Error(`Runnable binary not found: ${binaryPath}`);
  }
  console.log(`Found runnable binary: ${binaryPath}`);
  console.log('');
  return binaryPath;
}

function assertNativeRuntimeHost() {
  const expectedHost = HOST_PLATFORM_MAP[platform];
  if (!expectedHost) {
    throw new Error(`No host mapping configured for platform "${platform}"`);
  }
  if (process.platform !== expectedHost) {
    throw new Error(
      `Runtime verification for "${platform}" must run on ${expectedHost}. ` +
      `Current host is ${process.platform}.`
    );
  }
}

function findAvailablePort(start, end) {
  return new Promise((resolve, reject) => {
    const tryPort = (port) => {
      if (port > end) {
        reject(new Error('No available port'));
        return;
      }
      const server = net.createServer();
      server.listen(port, '127.0.0.1', () => {
        server.close(() => resolve(port));
      });
      server.on('error', () => tryPort(port + 1));
    };
    tryPort(start);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stopChildProcess(child) {
  if (!child || child.killed) {
    return;
  }
  child.kill('SIGTERM');
  setTimeout(() => {
    if (!child.killed) {
      child.kill('SIGKILL');
    }
  }, 2000);
}

async function launchAndCheckHealth(binaryPath) {
  console.log('[Steps 10-13] Launching app and checking health...');
  const port = await findAvailablePort(3000, 9000);
  console.log(`Using port ${port} for health check`);
  const urlReadyPattern = new RegExp(`\\[MAIN\\] window-ready http:\\/\\/127\\.0\\.0\\.1:${port}\\b`);

  return new Promise((resolve, reject) => {
    const env = { ...process.env, PORT: String(port) };
    const child = spawn(binaryPath, [], { env, stdio: 'pipe' });
    let output = '';
    let completed = false;
    let healthOk = false;
    let urlReady = false;

    const markFailure = (error) => {
      if (completed) return;
      completed = true;
      stopChildProcess(child);
      reject(error);
    };

    const maybeResolve = async (healthData) => {
      if (completed || !healthOk || !urlReady) {
        return;
      }
      completed = true;
      console.log(`\nHealth check passed: ${JSON.stringify(healthData)}`);
      console.log(`Window readiness confirmed on localhost:${port}`);
      stopChildProcess(child);
      await sleep(300);
      resolve();
    };

    child.on('error', (err) => {
      markFailure(new Error(`Failed to launch binary: ${err.message}`));
    });

    child.on('exit', (code, signal) => {
      if (completed) return;
      markFailure(new Error(`App exited before verification completed (code=${code}, signal=${signal})`));
    });

    const onOutput = (chunk, writer) => {
      const text = chunk.toString();
      output += text;
      writer(text);
      if (!urlReady && urlReadyPattern.test(output)) {
        urlReady = true;
      }
    };

    child.stdout.on('data', (d) => onOutput(d, (text) => process.stdout.write(text)));
    child.stderr.on('data', (d) => onOutput(d, (text) => process.stderr.write(text)));

    const timeout = setTimeout(() => {
      if (!completed) {
        markFailure(new Error('Health and window readiness checks timed out after 30s'));
      }
    }, 30000);

    (async () => {
      for (let i = 0; i < 30; i++) {
        await sleep(1000);
        try {
          const res = await fetch(`http://127.0.0.1:${port}/health`);
          if (res.ok) {
            const data = await res.json();
            if (data.status === 'ok') {
              healthOk = true;
              await maybeResolve(data);
              if (completed) {
                clearTimeout(timeout);
                return;
              }
            }
          }
        } catch (_e) {
          process.stdout.write('.');
        }
      }

      if (!completed) {
        markFailure(new Error('Health endpoint did not return status=ok in time'));
      }
      clearTimeout(timeout);
    })().catch((err) => {
      clearTimeout(timeout);
      markFailure(err);
    });
  });
}

async function build() {
  console.log('\n========== Phase 1: Pre-Build ==========\n');
  checkEnvFile();
  embedConfig();
  verifyEmbeddedConfig();
  runViteBuild();

  console.log('========== Phase 2: Electron Pack ==========\n');
  await rebuildNativeModules();
  runElectronBuilder();
  const runnableBinaryPath = verifyBinaryExists();

  console.log('========== Phase 3: Post-Build Verification ==========\n');
  assertNativeRuntimeHost();
  await launchAndCheckHealth(runnableBinaryPath);

  console.log('\n==========================================');
  console.log('✅ Build verified successfully!');
  console.log('==========================================\n');
}

build().catch(err => {
  console.error('Build failed:', err);
  process.exit(1);
});