const fs = require('fs');
const path = require('path');

const configPath = path.join(process.cwd(), 'config.json');

function loadConfig() {
  if (!fs.existsSync(configPath)) {
    throw new Error(`Config file not found: ${configPath}`);
  }
  return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
}

function validateConfig(config) {
  const required = ['STB_HOSTNAME', 'STB_MAC', 'STB_SERIAL_NUMBER', 'STB_DEVICE_ID'];
  const missing = required.filter(k => !config[k]);
  if (missing.length) {
    throw new Error(`Missing required config fields: ${missing.join(', ')}`);
  }

  const placeholders = ['YOUR_', 'CHANGE_ME', 'REPLACE_'];
  const hasPlaceholder = placeholders.some(p =>
    Object.values(config).some(v => String(v).includes(p))
  );
  if (hasPlaceholder) {
    throw new Error('Config contains placeholder values');
  }

  return true;
}

module.exports = { loadConfig, validateConfig };