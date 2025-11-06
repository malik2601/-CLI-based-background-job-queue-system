import path from 'path';
import fs from 'fs-extra';

const configPath = path.join(process.cwd(), '.queue', 'config.json');
const DEFAULT_CONFIG = {
  max_retries: 3,
  backoff_base: 2 // delay = base ^ attempts
};

function init() {
  if (!fs.existsSync(configPath)) {
    fs.writeJsonSync(configPath, DEFAULT_CONFIG, { spaces: 2 });
  }
}

function getConfig() {
  try {
    return fs.readJsonSync(configPath);
  } catch (e) {
    return DEFAULT_CONFIG;
  }
}

function setConfig(key, value) {
  const config = getConfig();
  // Simple check for numeric values
  const numericKeys = ['max_retries', 'backoff_base'];
  config[key] = numericKeys.includes(key) ? parseInt(value, 10) : value;
  fs.writeJsonSync(configPath, config, { spaces: 2 });
}

export { init, getConfig, setConfig };