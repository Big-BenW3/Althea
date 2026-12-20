/**
 * Reads and validates environment variables.
 *
 * Nothing here runs at import time. `loadConfig()` is called once from
 * server.ts after dotenv has loaded, so no module can read an environment
 * variable before it exists.
 */

export interface Config {
  port: number;
  /** 32-byte EdDSA private key, hex. Signs every credential. */
  issuerPrivateKey: Buffer;
  /** 32-byte secret mixed into every id hash. See crypto.ts for why. */
  idHashPepper: Buffer;
  provider: "dojah" | "mock";
  dojah: { baseUrl: string; appId: string; secretKey: string };
  /** Allowed browser origins. "*" allows any origin. */
  corsOrigins: string[] | "*";
  rateLimitPerMinute: number;
  /** Reverse proxies in front of the app: 0 locally, 1 on Render or Railway. */
  trustProxyHops: number;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

function hex32(env: NodeJS.ProcessEnv, name: string): Buffer {
  const value = required(env, name);
  if (!/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error(`${name} must be 64 hex characters (32 bytes)`);
  }
  return Buffer.from(value, "hex");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const provider = (env.IDENTITY_PROVIDER ?? "dojah").trim();
  if (provider !== "dojah" && provider !== "mock") {
    throw new Error(`IDENTITY_PROVIDER must be "dojah" or "mock"`);
  }
  // The mock provider approves anything, so it must never run in production.
  if (provider === "mock" && env.NODE_ENV === "production") {
    throw new Error("IDENTITY_PROVIDER=mock is not allowed when NODE_ENV=production");
  }

  const port = Number(env.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be a valid port number");
  }

  const rateLimitPerMinute = Number(env.RATE_LIMIT_PER_MINUTE ?? 10);
  if (!Number.isInteger(rateLimitPerMinute) || rateLimitPerMinute < 1) {
    throw new Error("RATE_LIMIT_PER_MINUTE must be a positive whole number");
  }

  const trustProxyHops = Number(env.TRUST_PROXY_HOPS ?? 0);
  if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0) {
    throw new Error("TRUST_PROXY_HOPS must be zero or a positive whole number");
  }

  const origins = (env.CORS_ORIGINS ?? "*").trim();

  return {
    port,
    issuerPrivateKey: hex32(env, "ISSUER_PRIVATE_KEY"),
    idHashPepper: hex32(env, "ID_HASH_PEPPER"),
    provider,
    dojah: {
      baseUrl: (env.DOJAH_BASE_URL ?? "https://sandbox.dojah.io").replace(/\/+$/, ""),
      appId: provider === "dojah" ? required(env, "DOJAH_APP_ID") : "",
      secretKey: provider === "dojah" ? required(env, "DOJAH_SECRET_KEY") : "",
    },
    corsOrigins: origins === "*" ? "*" : origins.split(",").map((o) => o.trim()).filter(Boolean),
    rateLimitPerMinute,
    trustProxyHops,
  };
}
