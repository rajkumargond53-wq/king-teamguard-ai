# Formal assurance specification

The pinned Lean 4 workspace models the normalized Symbolic Core rules and the
modeled-plan approval lifecycle. The browser displays a generated build record.
The Forge runtime does not load Lean or execute proofs.

## What the model covers

- Facts carry known Boolean or numeric values, missing evidence or conflicting
  evidence. An inapplicable rule has no outcome. An unknown guard is itself
  unresolved. Explicit evidence requirements still apply when an AND or OR
  would otherwise settle the condition from another fact. Lean proves that
  typed missing flag and number atoms produce UNKNOWN, that an UNKNOWN guard
  produces an unresolved row, and that a missing required fact produces
  UNKNOWN when the guard applies and no required evidence conflicts. These
  are statements about the initial row before contradiction marking.
- Validated numeric atoms use an order-preserving integer encoding of finite
  binary64 numbers. The bridge canonicalizes both zeros. Observed numbers are
  nonnegative, while a comparison threshold can be signed. The proofs use the
  typed input boundary. They do not prove parsing, IEEE-754 arithmetic, or
  the adapter's real-world evidence validation.
- Mandatory rules are defined in Lean. Supplemental rules are appended.
  Adding rule results cannot make failed mandatory eligibility pass. The proof
  is about extending a policy with fixed evidence, not changing thresholds,
  input evidence or the conflict discovery algorithm.
- UNKNOWN withholds an eligibility rule. At the authorization stage it blocks
  approval status while eligibility can still pass. CONFLICT withholds at both
  stages. Known contradictions supplied by TypeScript are applied only under
  the same applicability test as Symbolic Core. The bounded search can return
  undecided results. Neither its correctness nor completeness is proven here.
  The combined tests include an exhaustive Boolean oracle for minimal three-
  and four-rule contradictions, with inactive and unknown guard cases.
- Determinism is the limited uniqueness property of a pure Lean function on
  identical normalized inputs, order and conflict groups. It supplies no
  theorem about JavaScript state, ordering stability or repeated Jira reads.
- The modeled-plan approval transition consumes tenant, Browse, reviewer,
  digest, revision and replay gate results. These are inputs from the trusted
  service for the exact record and actor. The model also checks pending state,
  independent identities, duplicate approvals, expiry and current evidence.
  Rejection has no replay or expiry guard in the current service and the model
  preserves that distinction. Resulting approvals authorize a modeled plan
  only. The sandbox annotation, its writes and its rollback use a separate
  state machine outside these proofs.

## Correspondence and trust boundary

The architecture records in [Master Blueprint](../docs/MASTER_BLUEPRINT.md),
[Advanced Architecture](../docs/stabilization/ADVANCED_ARCHITECTURE.md) and the
[progress register](../docs/PROGRESS_REGISTER.md) distinguish the forecast,
rule review, modeled approval and sandbox annotation paths. The source history
from `37474be` through `08680c2` confirms the Symbolic Core is a post-optimizer
withhold layer, and KDPL in the Policy Playground is a draft compiler. It does
not install drafts into production. `reviewPlans` evaluates the shipped or
supplied normalized rules. The separate `readPlanFacts` gate checks the
optimizer's original `plan.policy.outcome`, and the approval service binds the
result to a recomputed receipt and current Jira evidence. The Lean properties
for Symbolic Core therefore do not prove that passing the symbolic check is an
execution precondition. No reachability between approval of a modeled plan and
the separate annotation flow is assumed.

[correspondence.json](correspondence.json) maps every theorem to concrete
TypeScript functions and invocation paths. The generated manifest includes that
mapping with each conclusion.

The harness runs the JavaScript KDPL compiler, rule normalization and evaluator
bundled for Forge, then compares independently evaluated Lean traces, policy
outcomes, eligibility and symbolic approval status. It injects the bounded
conflict report and the validation-problem flag as explicit inputs. Handwritten
fixtures independently anchor supported outcomes and parser rejection. The
generated matrix varies evidence state, deadline movement and thresholds.
Each case also exercises a production `packReview` / `unpackReview` round
trip. A separate targeted mutation check runs seven countermodels by changing
a single expression at a time in a private copy of the shipped evaluator.
Each has an explicit fixture that must distinguish it from the baseline.
The approval guard is compared directly to the TypeScript helper. The service
transition and trust-gate mappings are inspected against the source and covered
by the existing isolated service suite. Finite comparisons do not prove
equivalence of the full TypeScript implementation.

The source gate rejects proof holes, unchecked proof tactics and custom axioms.
The verifier checks every exported theorem's dependencies and replays both proof
modules through the pinned Lean kernel. It separately expects Lean to reject
false propositions covering unknown evidence, conflicts, duplicate approvals,
closed states and untrusted tenant checks. A source file digest binds each
certificate to the model, resolver and first-party semantic sources, including
`policy-pack.ts`, its emitted JavaScript and transitive helpers. Release
verification independently regenerates every manifest field and compares exact
bytes. Tampering checks retain the source digests while altering statements,
axiom lists, proof status, counts and the case digest. The evidence depends on
trusted source and the pinned checker. The fingerprints provide unsigned
integrity evidence and carry no cryptographic authenticity claim.

No proof covers proof-of-origin, cryptographic strength, Jira or Forge
authentication, durable-store behavior, timestamp correctness, receipt
recomputation, Monte Carlo, optimizer correctness, generated text, or hosted
execution. Existing receipt and production authorization paths stay separate.

## Reproduce

Install the pinned toolchain once from the repository root. The helper supports
macOS and Linux on ARM64 and x86-64. It verifies the SHA-256 of the official
release archive before extraction and stores the installation in
`${XDG_DATA_HOME:-$HOME/.local/share}/teamguard/lean`. Set `TEAMGUARD_LEAN_HOME`
to choose another persistent directory. The installer requires `zstd`, and
can accept a local copy of the same official archive for offline installation.

```sh
sh formal-assurance/verify.sh --install
npm --prefix static/main-custom-ui run build:engine
sh formal-assurance/verify.sh
```

The checker pins the compiler version and commit, creates a fresh temporary
Lean workspace on every run, builds and replays the proofs, and rejects an
artifact that differs in any byte. Frontend production builds run the same
check after compiling the engine and before bundling. Release operators should
run that build on the exact intended source and retain its output. Ordinary
browser development uses the committed record. Use `--write` only to
regenerate the report after intentional changes, then review the difference
and run verification again.

[Official Lean 4.37.0 release](https://github.com/leanprover/lean4/releases/tag/v4.37.0)
