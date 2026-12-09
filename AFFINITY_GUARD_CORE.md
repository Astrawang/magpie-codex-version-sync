# Affinity Guard: core integration design (not implemented by this plugin)

## Objective

When a VPN, DNS resolver, TLS connection or upstream gateway transiently fails, do not turn a currently bound Codex session onto another subscription account. Preserve the existing server-side affinity key and the last known healthy allowance, and let the **same** account be tried again after connectivity recovers.

This document describes an **upstream Magpie core change**. The current plugin is observational and does not implement these behaviors.

## Verified API limitations

Checked against yetone/magpie `main` on 2026-12-09:

- `onAccount(account, ctx)` may only return `{skip: true}`, which **advances to another candidate**. It cannot force an unavailable/resting account to be selected.
- `strategies[name](pool,seats,options)` only returns an ordering permutation. All eligible candidates can still be tried; the core owns rest, affinity and failover.
- `onUsage(row, options)` is asynchronous, may drop rows, and intentionally does not include session ID or raw failure text.
- `onResponse` sees a completed response, too late to undo already-changed affinity or rest/failover state.

Sources:
- https://github.com/yetone/magpie/blob/main/docs/subsystems/gateway-middleware.md
- https://github.com/yetone/magpie/blob/main/internal/middleware/account.go
- https://github.com/yetone/magpie/blob/main/internal/routes/routes.go

## Existing upstream workaround: Stays Strict

The latest upstream Magpie already implements **AffinityStrict** for an established conversation. In a group, `magpie group set <id> stays=strict` will keep that conversation on its previously responding account even if resting or quota-limited, returning errors instead of normal account failover. This can immediately prevent *many* unwanted account switches during a VPN outage without any plugin. See `internal/provider/group.go`, `internal/gateway/affinity.go` and `internal/cli/groups_cli.go` upstream.

**Trade-off:** Strict also declines failover on genuine account exhaustion or limit; provider safety refusals have an explicit exception. The requested **conditional** rule (preserve on transport failure, switch on confirmed account exhaustion) still needs a pre-failover core policy point. This patch proposal is for that conditional behavior, not for the strict workaround.

## Proposed Magpie core hook

Add a synchronous, **pre-failover** policy point inside the candidate transport error handling path, before either account rest or session affinity mutation.

Suggested input (proposed, not an existing API):

```ts
type FailureContext = {
  accountRef: string;             // opaque; no email, token or credentials
  sessionKeyHash?: string;        // opaque, scoped to plugin installation
  provider: string;
  transportErrorCode?: string;    // allow-listed type, not raw string
  httpStatus?: number;
  responseStarted: boolean;      // true if any downstream bytes were written
  retryAttempt: number;
};
type FailureDecision =
  | { action: "default" }
  | { action: "hold-affinity"; retryAfterMs: number };
```

The hook must execute **before** the Magpie core marks an account as resting or changes session bindings. `hold-affinity` must not imply account health, reset allowance, or expose credential details.

## Safety rules

1. Treat EOF, DNS failure, connection refused/reset, TLS handshake failure, and timeouts as *transport candidates*; treat 502/503/504 as **ambiguous upstream/transport errors**, not proof of a VPN issue.
2. If the response has already started (including partial SSE output), never auto-replay a request. Return a transport error to the client while retaining the affinity mapping.
3. On retries, use exponential backoff with jitter and strict overall budgets; honor client cancellation and do not cause an unbounded queue.
4. For non-idempotent tool execution or requests that might have been delivered before a connection reset, automatic replay is unsafe without an idempotency guarantee. Prefer returning a retryable error and let the client choose.
5. Keep errors from valid authentication failures, deliberate account removal, quota exhaustion and explicit manual switching on the core's existing path. An isolated 401/403 may still merit token refresh; do not treat one HTTP status as proof.
6. Make the behavior opt-in, per session, with a kill switch and logs indicating hold vs default failover.
7. Never replace an existing allowance snapshot with "zero" solely because a refresh failed; retain the timestamp and mark the result stale/unknown.
8. Keep a session's account pin across provider retries when safe, but let the user override it manually.

## Acceptance tests for the upstream change

- VPN down: EOF/502 from the same pinned account does not mark it unusable or bind the session to another account.
- VPN restored: the next safe turn uses the prior account, provided it is still authorized and has quota.
- HTTP 429/rate limit, permanent credential revocation, quota exhaustion: behave according to explicit policy rather than conflating with connection failures.
- Partial streaming output and ambiguous delivered requests: no automatic duplicate model request or tool execution.
- Unrelated sessions remain available; bounded retries cannot indefinitely block their requests.
- Restart behavior: original session affinity persistence remains intact; stale-account references safely fall back when the user removes an account.

## Next implementation location

Change `yetone/magpie` (or a maintained fork) in the Go gateway's error / failover / rest handling path. The JS gateway middleware alone cannot provide these guarantees. Once upstream offers a validated pre-failover callback, this repository can add an opt-in policy module and run end-to-end fault injection tests before claiming protection.
