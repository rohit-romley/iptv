const fs = require('fs');
const path = require('path');

const envPath = path.join(process.cwd(), '.env');
const outputPath = path.join(__dirname, '../../config.json');

const envContent = fs.readFileSync(envPath, 'utf-8');
const config = {};

envContent.split('\n').forEach(line => {
  line = line.trim();
  if (!line || line.startsWith('#')) return;
  const [key, ...valueParts] = line.split('=');
  if (key && valueParts.length) {
    config[key.trim()] = valueParts.join('=').trim();
  }
});

const required = ['STB_HOSTNAME', 'STB_MAC', 'STB_SERIAL_NUMBER', 'STB_DEVICE_ID'];
const missing = required.filter(k => !config[k]);
if (missing.length) {
  console.error(`Missing required fields: ${missing.join(', ')}`);
  process.exit(1);
}

fs.writeFileSync(outputPath, JSON.stringify(config, null, 2));
console.log(`Config written to ${outputPath}`);