# Optional robust decision certificate verifier

This separate distribution verifies `king-decision-assurance-certificate-1` sidecars exported by the Decision War Room. Historical Decision Passports continue to use their existing browser/CLI verifier and signature policies.

Build with the repository's existing installed Rolldown dependency.

```sh
node verifier/assurance/build.mjs
```

Verify a saved certificate offline.

```sh
node verifier/assurance/dist/king-assurance-verify.mjs verify certificate.json
```

Open `dist/king-assurance-verify.html` locally for the self-contained browser verifier. Choose a file or paste JSON, then select **Verify independently**. The browser artifact uses the existing SHA-256 implementation and the same actual bounded decision engine as the CLI. No network, private keys or persistent storage are used. Its content security policy blocks connections and permits only the bundled script by hash.

The CLI checks regular-file size before reading. The browser checks file size before reading text. Inputs are limited to 256 KiB, and complete mathematical recomputation is required. Exit codes are 0 for verified mathematical integrity, 1 for rejected/invalid/tampered/unsupported evidence, 2 for incomplete replay, and 64 for incorrect CLI usage. Output contains the verification status and its explicit limits.

All integrity digests are unsigned. A valid certificate does not establish Jira evidence authenticity, signer identity, real-world forecast accuracy, formal proof or execution authorization. The optional Passport root is a bound reference; the sidecar verifier does not verify the referenced Passport or its signature.

`dist/SHA256SUMS` records the two distribution files. These checksums require an independently trusted source to establish artifact authenticity.
