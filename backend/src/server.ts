/**
 * Entry point. Loads the environment, builds the issuer and provider, and
 * starts listening.
 */

import "dotenv/config"; // must stay first: fills process.env before loadConfig runs
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { Issuer } from "./crypto.js";
import { DojahProvider } from "./providers/dojah.js";
import { MockProvider } from "./providers/mock.js";

async function main() {
  const config = loadConfig();
  const issuer = await Issuer.create(config.issuerPrivateKey, config.idHashPepper);

  const provider =
    config.provider === "mock"
      ? new MockProvider()
      : new DojahProvider(config.dojah.baseUrl, config.dojah.appId, config.dojah.secretKey);

  const app = createApp({
    issuer,
    provider,
    corsOrigins: config.corsOrigins,
    rateLimitPerMinute: config.rateLimitPerMinute,
    trustProxyHops: config.trustProxyHops,
  });

  app.listen(config.port, () => {
    console.log(`Althea issuer listening on port ${config.port} (provider: ${provider.name})`);
    console.log(`Issuer public key Ax: ${issuer.publicKey.Ax}`);
    console.log(`Issuer public key Ay: ${issuer.publicKey.Ay}`);
  });
}

main().catch((error) => {
  // Configuration errors name the variable but never print its value.
  console.error("Failed to start:", error instanceof Error ? error.message : error);
  process.exit(1);
});
