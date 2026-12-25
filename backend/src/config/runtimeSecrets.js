const fs = require("fs");

function hydrateSecretFiles(environment = process.env) {
  for (const [key, value] of Object.entries(environment)) {
    if (!key.endsWith("_FILE") || typeof value !== "string" || !value) continue;
    const target = key.slice(0, -5);
    if (environment[target]) continue;
    try {
      environment[target] = fs.readFileSync(value, "utf8").trim();
    } catch (error) {
      throw new Error(`Could not read secret file for ${target}: ${error.code || error.message}`);
    }
  }
}

module.exports = { hydrateSecretFiles };
