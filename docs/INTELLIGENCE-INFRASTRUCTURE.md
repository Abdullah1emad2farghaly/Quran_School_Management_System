# QSMS Intelligence — self-hosted AI infrastructure assessment (zero budget)

Status: **assessment and plan.** No model has been selected or installed, and no server specification is confirmed.

- Phase 1 (`docs/INTELLIGENCE.md`) needs none of this and works with no AI at all.
- 0.97.0 implements the backend side of Phase 2 (`docs/INTELLIGENCE-AI.md`): the Ollama adapter, the `QSMS_AI_*` settings and the benchmark script `npm run ai:benchmark`. It stays OFF until the server below exists and a model is chosen.

Owner constraints (2026-12-23):

- self-hosted Ollama with an open model;
- no paid API, subscription or per-token billing;
- zero budget, most likely a free cloud server;
- the frontend never talks to the model;
- every AI request goes through the authenticated backend;
- the analytics engine stays independent of the model.

Current hosting:

- frontend: Vercel;
- backend: Enzonic;
- AI server: candidate Oracle Cloud Always Free.

## 1. Oracle Cloud Always Free (Ampere A1, ARM64) — what to expect

Checked on 2026-12-23. Verify again before relying on it.

- **Resources:** since June 2026 the free Ampere A1 allowance is 1,500 OCPU hours and 9,000 GB hours per month, which is **2 OCPUs and 12 GB of RAM** in total (one or two instances). Before that it was 4 OCPUs / 24 GB. Instances above the new limits were disabled without notice.
- **Idle reclamation:** Oracle may reclaim an Always Free instance that it considers idle. One criterion is a 95th-percentile CPU use under 20% over 7 days. An inference server that waits for questions is idle most of the time.
  - Users report reclamations even of instances they considered busy.
  - Do **not** run artificial CPU load to dodge the rule.
  - Check Oracle's current policy for upgraded (Pay As You Go) accounts before relying on the instance.
- **Capacity:** many regions report "out of capacity" for A1 (Frankfurt, Tokyo, Amsterdam…). The instance may take time to obtain.
- **ARM64:** Ollama and llama.cpp run on ARM64 Linux. Ampere publishes optimized llama.cpp builds and quantizations for Ampere CPUs.

**Conclusion:** usable for **development and testing**, not a guaranteed production service. The design below therefore treats the AI as optional. If it is down, every analytical answer still comes back complete, phrased by templates.

## 2. Model sizing on CPU only (no GPU)

| Model (Q4_K_M) | Model file | RAM to plan (file + context + runtime) | Expected speed on 2 OCPUs |
|---|---|---|---|
| Qwen3-1.7B | ≈ 1.1–1.3 GB | ≈ 2–3 GB | faster; weaker Arabic and tool calling |
| Qwen3-4B (Instruct 2507) | ≈ 2.5 GB | ≈ 3.5–4.5 GB with a 4–8k context | a few tokens/s generated; prompt reading tens of tokens/s |

- **File size is not RAM.** The context (KV cache) and the runtime add to the model file. Keep the context small (4,096–8,192 tokens) and one model loaded.
- **Measured references, other hardware:**
  - Qwen3-4B on a 16-thread CPU generates about 5–6 tokens/s at Q5/Q6.
  - Qwen3.5-4B Q4_K_M on a 4-core x86 cgroup generated about 4.3 tokens/s and read prompts at about 24 tokens/s.
  - 2 Ampere OCPUs should be in the same range or slower. **Measure on the real server** (section 5).
- **What that means:**
  - A request carrying a ~1,500-token prompt (system text and tool definitions) plus a 150-token answer takes about one to three minutes.
  - Only **one** request at a time is realistic (`OLLAMA_NUM_PARALLEL=1`); others queue.
- **Tool calling through Ollama:** there are open reports of tool-calling template problems with some Qwen versions in Ollama. Pin the Ollama version once a model passes the tests below, and validate every model output in the backend (Phase 2 design).

## 3. Recommended zero-budget architecture

```
Browser (Vercel) ──HTTPS──► QSMS backend (Enzonic) ──HTTPS + Bearer token──► Caddy (443) ──► Ollama (127.0.0.1:11434)
                              │  auth, scope, analytics engine (Module 43)        AI server (Oracle A1, ARM64)
                              │  sends ONLY: the question + pseudonymous facts
                              └─ never exposes the AI URL or token to the browser
```

- **Ollama listens on localhost only** (`OLLAMA_HOST=127.0.0.1:11434`). Its raw API is never public.
- **Caddy** terminates HTTPS with a free Let's Encrypt certificate (a domain or free subdomain pointing to the server). It accepts only:
  - requests carrying the long random `Authorization: Bearer` token held in the backend's environment;
  - the needed paths (`/api/chat`, `/api/version`).
  Everything else gets 401.
- **Oracle firewall:** the security list / NSG and the host firewall open only 443 (plus SSH limited to your IP). Port 11434 stays closed.
- **Private overlay (better, if possible):** Tailscale or WireGuard between the backend and the AI server, with 443 closed entirely.
  - I could not find public documentation that Enzonic supports running Tailscale or WireGuard. Do not assume it; ask Enzonic or try it.
  - If it works, point the backend at the overlay address and keep the token.
- **Not used:** Vercel Static IPs or Secure Compute (paid). The browser never calls the AI.
- **Data minimization (owner decision):** the backend sends pseudonymous ids (S1, G2…), not names. It maps them back to real names only for users authorized to see them. The model never reaches MariaDB and never generates SQL.

## 4. Setup outline (on the AI server, after section 5 confirms the resources)

1. **Install Ollama** (official script, ARM64 supported). It creates the `ollama` systemd service.
2. **Configure the service** with `sudo systemctl edit ollama`:
   ```ini
   [Service]
   Environment="OLLAMA_HOST=127.0.0.1:11434"
   Environment="OLLAMA_NUM_PARALLEL=1"
   Environment="OLLAMA_MAX_LOADED_MODELS=1"
   Environment="OLLAMA_MAX_QUEUE=8"
   Environment="OLLAMA_KEEP_ALIVE=30m"
   Environment="OLLAMA_CONTEXT_LENGTH=8192"
   Environment="OLLAMA_MODELS=/var/lib/ollama/models"
   ```
   Then run `sudo systemctl daemon-reload && sudo systemctl restart ollama`.
3. **Pull the candidate models** (only after section 5), for example `ollama pull qwen3:1.7b` and `ollama pull qwen3:4b`. Models persist in `OLLAMA_MODELS` on the boot volume (free minimum 47 GB).
4. **Install Caddy** from its official repository. `/etc/caddy/Caddyfile`:
   ```
   ai.example.org {
     @allowed {
       header Authorization "Bearer {$QSMS_AI_TOKEN}"
       path /api/chat /api/version
     }
     handle @allowed {
       reverse_proxy 127.0.0.1:11434
     }
     respond 401
   }
   ```
   Put `QSMS_AI_TOKEN` (at least 48 random characters) in Caddy's systemd environment file. It must never appear in Git, logs or answers.
5. **Health checks:**
   - On the server: `curl -s localhost:11434/api/version` and `ollama ps` (the loaded model and its memory).
   - From the backend: `GET https://ai.example.org/api/version` with the token, at startup and periodically. If it fails, the backend keeps answering with templates.
6. **Monitoring:**
   - Logs: `journalctl -u ollama -u caddy`.
   - Memory and CPU: `free -m`, `top`. Oracle's free metrics show CPU / memory.
   - The backend logs each AI call's duration, tokens and outcome, never the content.
7. **Backup and recovery:** the AI server holds no QSMS data. Back up only:
   - the Caddyfile;
   - the systemd overrides;
   - a note of the pinned Ollama and model versions.
   The token lives in the backend's secret store. If the instance is lost or reclaimed, a new one is rebuilt with steps 1–4 and the models are pulled again.

## 5. Before choosing a model: measure on the real server

- Record the real `nproc`, `free -g` and `df -h` (do not trust the plan's figures).
- For each candidate (Qwen3-1.7B, Qwen3-4B Q4_K_M), run `ollama run <model> --verbose` with a representative prompt and note:
  - the prompt evaluation rate and generation rate (tokens/s);
  - the peak memory (`ollama ps`);
  - the total time.
- Run `npm run ai:benchmark` (35 representative Arabic, Egyptian, English and mixed questions, with the backend's real prompt and schema). It reports the valid-JSON rate, the correct-request rate per language and the latency.
- **Pick** the smallest model that is reliable enough and answers within the timeout. Otherwise, **report** that the free server is insufficient for production and keep it for testing only.

## 6. Phase 2 design that fits this hardware (implemented in 0.97.0; see docs/INTELLIGENCE-AI.md)

**The model only routes the question.** It returns one short JSON object, validated strictly by the backend against the Module 43 catalog, for example:

```json
{ "analysis": "RANKING", "entityType": "STUDENT", "metric": "TAJWEED_SCORE", "period": "THIS_MONTH" }
```

- The backend checks the role, the scope and every id again, then runs the deterministic engine.
- The model never computes or changes a number.
- Optionally, the model rephrases the engine's template summary from pseudonymous facts. On timeout, overload or invalid output, the template text is used.

Backend environment variables (implemented in 0.97.0; see `.env.example` and `docs/INTELLIGENCE-AI.md`):

| Variable | Meaning |
|---|---|
| `QSMS_AI_ENABLED` | Turns the AI on or off |
| `QSMS_AI_BASE_URL` | The URL of the Caddy proxy |
| `QSMS_AI_TOKEN` | The bearer token |
| `QSMS_AI_MODEL` | The model name |
| `QSMS_AI_TIMEOUT_MS` | The request timeout |
| `QSMS_AI_MAX_CONCURRENCY` | The concurrency limit |
| `QSMS_AI_MAX_QUEUE` | Calls allowed to wait (default 4) |
| `QSMS_AI_DAILY_MESSAGES_PER_USER` | Questions per user in any 24 hours (default 30, owner decision) |
| `QSMS_AI_PHRASING` | Lets the model phrase the explanation (default true, owner decision) |
| `QSMS_AI_CONVERSATION_RETENTION_DAYS` | Days without activity before a conversation is deleted (default 90, owner decision) |

These three were decided on 2026-12-23: 90 days retention, 30 questions per day, phrasing allowed with checks.

**Still to do:** provision the server, run `npm run ai:benchmark` per candidate model (section 5 and `docs/INTELLIGENCE-AI.md`), choose the model, then enable the AI. Each of these steps needs explicit approval.

## Sources

- [Oracle — Always Free Resources](https://docs.oracle.com/iaas/Content/FreeTier/resourceref.htm)
- [Oracle — idle Always Free reclamation](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm)
- [Oracle Free Tier Limits 2026: The A1 Halving (DEV Community)](https://dev.to/tinyvpslab/oracle-free-tier-limits-2026-the-a1-halving-15ki)
- [InfoQ — Oracle halves free tier Ampere A1 limits](https://infoq.com/news/2026/07/oracle-cloud-free-tier-limits/)
- [Oracle Community — Arm compute capacity and disabled instances](https://community.oracle.com/CustomerConnect/categories/oci-arm-compute)
- [Ollama — tool calling](https://docs.ollama.com/capabilities/tool-calling)
- [Ollama issue — Qwen tool-calling template problems](https://github.com/ollama/ollama/issues/14493)
- [Qwen3-4B CPU-only quantization ladder (Hugging Face)](https://huggingface.co/b4ph/models)
- [CPU tool-calling benchmarks of ~4B models](https://deemwar-products.github.io/llama-cpu-benchmarks/article)
- [Ampere-optimized Qwen3-4B GGUF](https://huggingface.co/AmpereComputing/qwen-3-4b-2507-instruct-gguf/blob/main/README.md)
- [Vercel — Secure Compute (Enterprise)](https://vercel.com/docs/networking/secure-compute)
- [Vercel — Static IPs pricing](https://vercel.com/docs/connectivity)
