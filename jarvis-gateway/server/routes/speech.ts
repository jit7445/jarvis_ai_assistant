import express from "express";
import { ModelInputError } from "../models.ts";
import { requireOrigin } from "../security.ts";
import type { SpeechSettings } from "../speech.ts";

/** The speech-to-text engine for spoken commands, on the Settings page. */
export function speechRoutes(settings: SpeechSettings) {
  const router = express.Router();

  router.get("/", (_req, res) => res.json(settings.view()));

  router.put("/", requireOrigin, async (req, res) => {
    try {
      res.json(await settings.update(req.body ?? {}));
    } catch (error) {
      if (error instanceof ModelInputError) return res.status(422).json({ error: error.message });
      console.error("speech route failed:", (error as Error)?.name ?? "error");
      res.status(500).json({ error: "Something went wrong. Nothing was changed." });
    }
  });

  return router;
}
