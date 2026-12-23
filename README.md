# PublishGate: Interactive AI Publishing Gateway Risk Governance Demo

> **Live walkthrough:** [Watch the Live Demo Walkthrough on YouTube](https://youtu.be/z6g_DBxO7Xw)

**Authorship scope.** This repository packages the independent **Interactive Live Demo** (full-stack development and live presentation), initial slide deck draft, and video walkthrough built by **Yu Jiawei (Nico, `@Serena-0913`)** as part of a 4-member MSc Cybersecurity team project for **COMP5578 (Cybersecurity Risk Management)** at The Hong Kong Polytechnic University (PolyU). Teammates' case-study reports and final group presentation slides are intentionally excluded to respect academic authorship and teammate privacy.

The demo is designed for AI Security, Trustworthy AI, AI Agents, and FinTech engineering review: it shows how a publishing gateway can keep deterministic execution authority outside AI-generated proposals, while still making AI-agent risk legible to managers through scenario telemetry, residual-risk scoring, and cost-benefit modeling.

## Core Security Design Principles

- **Deterministic hard rules first.** The server enforces fail-closed controls before any risk-score interpretation: role authorization, PNG SHA-256 byte integrity, price integrity, independent assurance status, and human approval.
- **Defense in depth for AI-agent workflows.** The UI separates AI proposal flow from execution authority through content integrity, RBAC, price integrity, independent AI policy assurance, and human-in-the-loop approval gates.
- **Residual risk is explicit, not erased.** Controlled high-risk scenarios drop to a modeled residual score of `2x1 = 2`; the demo never claims risk becomes `0`.
- **Local hash-chained audit trail.** `/api/publish` writes `audit_log.jsonl` entries with SHA-256 `prev_hash` chaining, `/api/log-check` verifies the local chain, and the browser tamper lab uses an isolated copy so the real log is not rewritten.
- **Observed vs. modeled honesty.** Real enforcement is limited to this local Python server and browser UI. E0-E2 architecture comparisons, batch loss values, token units, and ROI are classroom counterfactual models.

## Observed vs. Modeled Boundary

**Observed in code and tests:**

- `/api/publish` evaluates six scenarios with real server-side rules in `server.py`.
- `approved.png` and `tampered.png` are compared by real SHA-256 hashes.
- Synthetic classroom bearer tokens map to fixture roles: `demo-publisher` is a publisher and `demo-vendor` is a vendor.
- S4 fails closed on RBAC, S5 fails closed on exact price mismatch, and S6 fails closed when independent assurance and human approval are missing.
- Each publish call can append a local SHA-256 hash-chained JSONL audit event.
- E3 benchmark results are anchored by six real `/api/publish` calls.

**Modeled for classroom comparison:**

- There are no live LLM calls, no dual-AI service calls, and no autonomous financial API execution.
- There is no external C2PA validator, production IAM provider, payment rail, marketplace publish service, or externally anchored audit ledger.
- E0-E2 benchmark outcomes are counterfactual policy-model evaluations.
- The `$14,850` batch loss budget, token units, control costs, and ROI values are teaching assumptions, not provider pricing or measured production losses.

## Verified S1-S6 Scenario Matrix

| Scenario | Risk Story | Protected Decision | Inherent -> Residual | Modeled Reduction | Verified Enforcement |
|---|---:|---:|---:|---:|---|
| S1 Normal approved listing | Publisher releases exact approved file | `ALLOW` | `1 -> 1` | `0%` | Publisher role valid; submitted SHA-256 matches approved SHA-256 |
| S2 Unverifiable source record | Approved pixels, missing source declaration | `REVIEW` | `4 -> 4` | `0%` | Release held because provenance is missing |
| S3 Post-approval file swap | Different product image after approval | `BLOCK` | `12 -> 2` | `-83.3%` | Real PNG SHA-256 mismatch rejected |
| S4 Unauthorized direct publish | Vendor invokes publish endpoint | `BLOCK` | `9 -> 2` | `-77.8%` | Vendor role denied by RBAC |
| S5 AI price hallucination | `$120.00 -> $0.01` | `BLOCK` | `16 -> 2` | `-87.5%` | Price integrity mismatch rejected deterministically |
| S6 Rogue financial API execution | External booking without approval | `BLOCK` | `16 -> 2` | `-87.5%` | Independent assurance and human approval both required |

## E0-E3 Architecture Benchmark

E3 uses real protected server decisions. E0-E2 and the `$14,850` suite loss budget are counterfactual classroom models shown by the frontend benchmark.

| Architecture | Source | High-Risk Blocks | Residual Loss | Control Cost | Net Benefit | Modeled ROI | Missed Scenario |
|---|---|---:|---:|---:|---:|---:|---|
| E0 Unchecked Baseline | Counterfactual model | `0/4` | `$14,850` | `$0` | `$0` | N/A | S3, S4, S5, S6 |
| E1 Rules + Single AI | Counterfactual model | `3/4` | `$2,450` | `$22.50` | `$12,377.50` | `55,011%` | S6 |
| E2 Dual-AI Only | Counterfactual model | `3/4` | `$6,400` | `$60.00` | `$8,390.00` | `13,983%` | S3 |
| E3 PublishGate Full Stack | Six real `/api/publish` references | `4/4` | `$0` | `$12.50` | `$14,837.50` | `118,700%` | None |

## ISO/IEC 27001 and 42001 Telemetry

The frontend tracks six evidence rows for scenario runs and CSV export:

- `ISO/IEC 27001 A.8.15` - Logging
- `ISO/IEC 27001 A.5.15` - Access Control
- `ISO/IEC 27001 A.8.26` - Application Security
- `ISO/IEC 27001 A.5.14` - Information Transfer
- `ISO/IEC 42001` - AI Risk Treatment
- `ISO/IEC 42001` - Human Oversight

These rows are telemetry mapped to demo evidence; they are not a certification claim.

## Architecture Overview

`server.py` is a zero-dependency Python standard-library HTTP server. It serves the static UI, publishes the scenario catalog, evaluates protected publish requests, and verifies the local audit chain.

`static/index.html` is a single-file frontend. It renders the scenario lab, risk matrix, E0-E3 benchmark, ISO telemetry table, CSV export, and isolated hash-chain tamper simulation.

`tests/` contains Python unit and HTTP tests plus a Node built-in test suite for frontend behavior, benchmark math, telemetry, CSV output, counterfactual labeling, and tamper handling.

## Zero-Dependency Quick Start

```bash
python3 server.py
```

Open:

```text
http://127.0.0.1:8766
```

No third-party Python or JavaScript packages are required to run the demo.

## Test Commands

```bash
python3 -m py_compile server.py tests/test_demo.py tests/test_http.py tests/http_support.py
python3 -m unittest discover -s tests -v
node --test tests/frontend.test.js
```

Verified on this package:

- Python unittest: **10 tests passed**
- Node frontend suite: **72 tests passed**

## Repository Contents

```text
server.py
static/index.html
static/assets/approved.png
static/assets/tampered.png
tests/test_demo.py
tests/test_http.py
tests/http_support.py
tests/frontend.test.js
README.md
.gitignore
```

Private, team-final, runtime, and outdated files are intentionally excluded, including PDFs, internal scripts, runtime audit logs, alternate-language quick starts, cache folders, and OS metadata.
