const { rebuild } = require('@electron/rebuild');
const path = require('path');

async function rebuildNativeModules() {
  const electronVersion = require(path.join(process.cwd(), 'node_modules/electron/package.json')).version;
  console.log(`Rebuilding native modules for Electron ${electronVersion}...`);

  await rebuild({
    buildPath: process.cwd(),
    electronVersion,
    force: true,
    modules: ['better-sqlite3']
  });

  console.log('Native modules rebuilt successfully');
}

if (require.main === module) {
  rebuildNativeModules().catch(err => {
    console.error('Failed to rebuild native modules:', err);
    process.exit(1);
  });
}

module.exports = { rebuildNativeModules };