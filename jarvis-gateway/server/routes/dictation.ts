import express from "express";
import type { DictationSettings } from "../dictation.ts";
import { ModelInputError } from "../models.ts";
import { requireOrigin } from "../security.ts";

/** The dictation engine on the Settings page. */
export function dictationRoutes(settings: DictationSettings) {
  const router = express.Router();

  router.get("/", (_req, res) => res.json(settings.view()));

  router.put("/", requireOrigin, async (req, res) => {
    try {
      res.json(await settings.update(req.body ?? {}));
    } catch (error) {
      if (error instanceof ModelInputError) return res.status(422).json({ error: error.message });
      console.error("dictation route failed:", (error as Error)?.name ?? "error");
      res.status(500).json({ error: "Something went wrong. Nothing was changed." });
    }
  });

  return router;
}
