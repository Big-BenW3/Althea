/**
 * The HTTP layer. `createApp` takes its dependencies as arguments, so tests
 * can build the app with a fake provider and no environment variables.
 *
 * Privacy rules this file keeps:
 *   - request bodies are never logged;
 *   - nothing is stored: an id number lives only for the length of a request;
 *   - responses carry hashes and a signature, never the id number.
 */

import cors from "cors";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { CREDENTIAL_VERSION, MAXIMUM_AGE, MINIMUM_AGE } from "./constants.js";
import type { Issuer } from "./crypto.js";
import { ageInYears } from "./dates.js";
import { ProviderUnavailableError, type IdentityProvider } from "./providers/types.js";
import { validateVerifyRequest } from "./validation.js";

export interface AppOptions {
  issuer: Issuer;
  provider: IdentityProvider;
  corsOrigins?: string[] | "*";
  rateLimitPerMinute?: number;
  /** Number of reverse proxies in front of the app (1 on Render or Railway). */
  trustProxyHops?: number;
  /** Clock, replaceable in tests. */
  now?: () => Date;
}

export function createApp(options: AppOptions): Express {
  const { issuer, provider } = options;
  const now = options.now ?? (() => new Date());

  const app = express();
  app.disable("x-powered-by");
  // Needed so the rate limiter sees the caller's address, not the proxy's.
  app.set("trust proxy", options.trustProxyHops ?? 0);

  app.use(helmet());
  app.use(cors({ origin: options.corsOrigins ?? "*", methods: ["GET", "POST"] }));
  app.use(express.json({ limit: "2kb" }));

  /** Liveness check for the hosting platform. */
  app.get("/health", (_req, res) => {
    res.json({ status: "ok", provider: provider.name });
  });

  /**
   * The issuer's public key. The same two numbers are stored in the
   * on-chain program; a proof only verifies if they match.
   */
  app.get("/api/issuer", (_req, res) => {
    res.json({ credentialVersion: CREDENTIAL_VERSION, publicKey: issuer.publicKey });
  });

  const verifyLimiter = rateLimit({
    windowMs: 60_000,
    limit: options.rateLimitPerMinute ?? 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "rate_limited", message: "Too many attempts. Please wait a minute." },
  });

  /**
   * POST /api/verify  { idType, idNumber, dob }
   *
   * Confirms the identity with the provider, then returns a signed
   * credential the SDK turns into a zero-knowledge proof.
   */
  app.post("/api/verify", verifyLimiter, async (req: Request, res: Response) => {
    const validation = validateVerifyRequest(req.body, now());
    if (!validation.ok) {
      res.status(400).json({
        error: "invalid_request",
        message: "Check the ID type, 11-digit NIN/BVN number, and date of birth (YYYY-MM-DD).",
        details: validation.errors,
      });
      return;
    }
    const claim = validation.claim;

    try {
      const result = await provider.confirm(claim);

      // "Not found" and "wrong date of birth" get the same answer on
      // purpose. Telling them apart would let anyone test which id numbers
      // are real.
      if (!result.confirmed) {
        res.status(422).json({
          error: "identity_not_confirmed",
          message: "We could not confirm these details. Please check them and try again.",
        });
        return;
      }

      const age = ageInYears(result.dateOfBirth, now());
      if (age < MINIMUM_AGE || age > MAXIMUM_AGE) {
        res.status(422).json({
          error: "not_eligible",
          message: `Verification is only available to people aged ${MINIMUM_AGE} or over.`,
        });
        return;
      }

      // Stamped after the provider answered, so the time is the time of the check.
      const issuedAt = Math.floor(now().getTime() / 1000);
      res.status(200).json({ credential: issuer.issue(claim.idType, claim.idNumber, age, issuedAt) });
    } catch (error) {
      if (error instanceof ProviderUnavailableError) {
        // The message never contains personal data (see providers/dojah.ts).
        console.error(`[verify] provider unavailable: ${error.message}`);
        res.status(503).json({
          error: "provider_unavailable",
          message: "The verification service is temporarily unavailable. Please try again.",
        });
        return;
      }
      console.error("[verify] unexpected error:", error instanceof Error ? error.name : "unknown");
      res.status(500).json({ error: "internal_error", message: "Something went wrong." });
    }
  });

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found", message: "No such route." });
  });

  // Catches malformed JSON and oversized bodies thrown by express.json().
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (error as { status?: number })?.status;
    if (status === 400 || status === 413) {
      res.status(400).json({
        error: "invalid_request",
        message: "The request is not valid.",
        details: ["Request body must be a small, valid JSON object."],
      });
      return;
    }
    console.error("[app] unexpected error:", error instanceof Error ? error.name : "unknown");
    res.status(500).json({ error: "internal_error", message: "Something went wrong." });
  });

  return app;
}
