# Astra Auto · BB for Codex

Choose reasoning effort from the task, current context, recent token usage and the pace of two Plus quota windows. The decision runs locally in the BB plugin server without an extra model call.

**Experimental · BB 0.52.0 · Plugin SDK 0.6.255 · MIT**

## Install

```sh
bb plugin install https://github.com/lightclove/bb-astra-auto
```

In a new chat, select Codex, type a text prompt and click **Send with Astra Auto** in the composer banner. It sets the native pickers before submitting. BB may remember these defaults. The new chat has no earlier token samples. A native submission may lack plugin attribution in BB history.

Open an idle Codex thread, expand **Astra Auto** under the header, and type a text prompt. **Preview** reads the signals without starting a turn. **Send with Auto** recalculates and starts one turn when allowed. Check the delivery status before retrying. The native composer, CLI, retries and other plugins bypass this policy. BB's dispatch hook in this release only permits proceed, wait or reject. BB may remember the last requested model and effort.

```mermaid
flowchart LR
  A[Auto prompt] --> B[Local complexity estimate]
  C[5h and weekly pace] --> D{Within budget?}
  B --> D
  D -->|No| E[Pause before sending]
  D -->|Yes| F[Select available Astra and effort]
  F --> G[Start one standard tier turn]
  G --> H[Inspect BB request history]
```

## Economy policy

- The newest advertised Codex model matching `gpt-MAJOR.MINOR-astra` from 6.3 onward is preferred. Only advertised low, medium or high levels at or below the calculated ceiling qualify. Version ordering uses numbers. Future compatibility depends on BB's model IDs and metadata. This preference does not compare model prices.
- English and Russian keywords and prompt length estimate complexity. Scores below 2 normally use low, 2–4 medium and 5+ high. Prompts over 500 characters get at least medium before caps. Misclassification is possible.
- At 75% context or 50,000 last reported tokens the ceiling is low. Missing token readings are shown as unknown. The latest sample can include cached input.
- Each 5-hour and 7-day window has a linear target of 95% times the fraction elapsed. More than 5 percentage points ahead caps effort at low. At 20 points ahead, or 95% usage in any valid window, sending pauses until a new check clears it. At 50% usage the ceiling is medium and at 80% low.
- Missing, expired or unrecognized required windows pause sending. BB reports the Codex account on the thread's machine. Use a single signed-in Plus account. Pools or proxies may use a different account. Window names and reset semantics vary by provider. The thresholds are initial heuristics.

## Verify a thread

The header shows the latest request origin. Expand **Thread diagnostics** for up to five BB requests among the last 50 matching events, their requested model, reasoning and tier, plus the latest token sample and reported fallback in the sample. Refresh runs on mount, after sending, on demand and each visible minute. No prompts are included in the diagnostic response. Attribution uses BB's origin plugin ID. Missing history means unknown. A fallback or token reading can belong to a different turn.

BB request records cannot prove what ran inside a provider. Account percentages include other activity. A single turn may consume more than the reserve. This plugin neither interrupts running turns nor sets billing controls. It cannot guarantee a monthly spend, continued availability or savings. It requests the default service tier and does not purchase credits or change permissions.

## Privacy and development

The plugin reads host quota, environment, thread context, event records and model metadata via BB. Preview sends the text to the BB server for classification. Send passes the original prompt to Codex. No separate telemetry, local prompt history or API keys. Standard BB and provider retention applies. Disable in BB plugin settings to remove the header.

Run `npm ci --ignore-scripts`, `bun test`, `bun run typecheck`, `bb plugin types --check` and `bb plugin build`. Synthetic tests cover budget boundaries, model discovery, request options, failures, bypass detection and concurrency. Live provider delivery and monthly outcomes require separate observation.
