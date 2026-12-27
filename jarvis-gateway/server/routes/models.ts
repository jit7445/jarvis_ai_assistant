import express, { type Response } from "express";
import { LLMError } from "../llm.ts";
import { ModelInputError, type ModelService } from "../models.ts";
import { requireOrigin } from "../security.ts";
import { SecretStoreError } from "../store/secrets.ts";

const WHY: Record<LLMError["kind"], string> = {
  setup: "The provider refused: check the API key and the model name.",
  busy: "The provider is rate-limiting this key. Try again in a minute.",
  upstream: "Couldn't reach it. Check the address, your connection, or that the local server is running.",
  bad: "It answered, but not in a way Jarvis understands.",
};

function failed(res: Response, error: unknown) {
  if (error instanceof ModelInputError) return res.status(422).json({ error: error.message });
  if (error instanceof SecretStoreError) return res.status(500).json({ error: error.message });
  if (error instanceof LLMError) {
    return res.status(error.kind === "busy" ? 429 : 502).json({ error: WHY[error.kind], kind: error.kind });
  }
  console.error("models route failed:", (error as Error)?.name ?? "error");
  return res.status(500).json({ error: "Something went wrong. Nothing was changed." });
}

/** The Models page. Reads are same-origin by the Host guard and browser CORS; every change and
 * every request that spends a key needs this page's Origin. */
export function modelRoutes(models: ModelService) {
  const router = express.Router();

  router.get("/", (_req, res) => res.json(models.view()));

  router.post("/providers", requireOrigin, async (req, res) => {
    try {
      const id = await models.addProvider(req.body ?? {});
      res.status(201).json({ id, ...models.view() });
    } catch (error) { failed(res, error); }
  });

  router.patch("/providers/:id", requireOrigin, async (req, res) => {
    try {
      await models.updateProvider(req.params.id, req.body ?? {});
      res.json(models.view());
    } catch (error) { failed(res, error); }
  });

  router.delete("/providers/:id", requireOrigin, async (req, res) => {
    try {
      await models.removeProvider(req.params.id);
      res.json(models.view());
    } catch (error) { failed(res, error); }
  });

  router.post("/providers/:id/discover", requireOrigin, async (req, res) => {
    try {
      res.json({ models: await models.discover(req.params.id) });
    } catch (error) { failed(res, error); }
  });

  router.post("/providers/:id/test", requireOrigin, async (req, res) => {
    try {
      res.json(await models.test(req.params.id, req.body?.model));
    } catch (error) { failed(res, error); }
  });

  router.put("/selection", requireOrigin, async (req, res) => {
    try {
      await models.choose(req.body ?? {});
      res.json(models.view());
    } catch (error) { failed(res, error); }
  });

  return router;
}
