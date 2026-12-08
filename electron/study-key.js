const { app, safeStorage } = require("electron");
const fs = require("fs");
const path = require("path");

function dataDir() {
  const dir = path.join(app.getPath("userData"), "study-planner");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function apiKeyPath() {
  return path.join(dataDir(), "cursor-api-key.bin");
}

function getAppSettings() {
  return {
    cursorApiKeySet: fs.existsSync(apiKeyPath()),
  };
}

function setCursorApiKey(key) {
  const file = apiKeyPath();
  if (!key) {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    return;
  }
  if (safeStorage.isEncryptionAvailable()) {
    const encrypted = safeStorage.encryptString(String(key).trim());
    fs.writeFileSync(file, encrypted);
  } else {
    fs.writeFileSync(file, Buffer.from(String(key).trim(), "utf8"));
  }
}

function getCursorApiKey() {
  const file = apiKeyPath();
  if (!fs.existsSync(file)) return null;
  const buf = fs.readFileSync(file);
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(buf);
    }
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

module.exports = {
  getAppSettings,
  setCursorApiKey,
  getCursorApiKey,
};
