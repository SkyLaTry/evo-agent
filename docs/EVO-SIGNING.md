# EVO release signing & verification

How to verify that a release from `SkyLaTry/evo-agent` is authentic and
untampered — and what EVO signing does and does not cover.

## What ships with every release

| Asset | Purpose |
|---|---|
| `evo-<os>-<arch>[.exe]` | Standalone binaries (windows/linux/darwin × x64/arm64) |
| `SHA256SUMS` | Checksum manifest for all binaries + installers |
| `install.ps1` / `install.sh` | One-liner installers (EVO only) |
| `install-fullstack.ps1` / `install-fullstack.sh` | One-command full stack: EVO + Yodia Smart Router + GPU-matched engine + autostart |
| `latest.json` | Version + notes (read by the Yodia app's update check) |
| `evo-agent-<version>-src.tar.gz` | Source snapshot of the tag |
| `*.sigstore.json` | Sigstore signature bundles (added by the `sign-assets` workflow) |

## Verification layers

### 1. Checksums (every release, automatic)

The installers verify `SHA256SUMS` before installing and refuse tampered
downloads. Manually:

```sh
curl -fsSLO https://github.com/SkyLaTry/evo-agent/releases/latest/download/SHA256SUMS
sha256sum -c SHA256SUMS
```

### 2. Sigstore signatures (keyless, on demand)

The `sign-assets` workflow (Actions → sign-assets → Run workflow, tag input)
signs `SHA256SUMS`, all four installers and the source tarball with a
short-lived certificate bound to **this repository's workflow identity**
(GitHub OIDC), logged in the public
[Rekor transparency log](https://log.sigstore.dev).
Verify (needs [cosign](https://github.com/sigstore/cosign)):

```sh
cosign verify-blob --bundle SHA256SUMS.sigstore.json \
  --certificate-identity-regexp "https://github.com/SkyLaTry/evo-agent/" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  SHA256SUMS
sha256sum -c SHA256SUMS   # binaries match the signed manifest
```

A valid bundle proves: these exact bytes, published from a workflow of
`SkyLaTry/evo-agent`, at a time recorded publicly. It does **not** identify
an individual human signer (keyless = the workflow identity is the signer).

v2.6.9 is the first signed release (manifest + installers + source tarball;
its binaries are covered transitively via the signed `SHA256SUMS`).

### 3. Build provenance attestations (releases built after 2027-01-01)

`release-binaries.yml` attaches GitHub-native build provenance to every
binary it builds. Verify a downloaded binary with the GitHub CLI:

```sh
gh attestation verify evo-windows-x64.exe --repo SkyLaTry/evo-agent
```

This attests *which workflow built which bytes* — complementary to the
Sigstore bundles (which sign the assets as published).

## What signing does NOT do: Windows SmartScreen

SmartScreen / "Windows protected your PC" judges **publisher reputation**,
which requires an **Authenticode certificate from a public CA**. Neither
checksums, Sigstore bundles nor GitHub attestations clear that prompt —
they protect integrity and provenance, not OS trust. The current first-run
flow is: *More info → Run anyway* (the binary is intact; Windows has simply
never seen a publisher-verified EVO before).

Options, cheapest first:

1. **SignPath Foundation** — free code signing for qualifying open-source
   projects (application + review, weeks; EVO is Apache-2.0 and public, so it
   may qualify).
2. **OV code-signing certificate** (~€200–450/year from a CA) — removes the
   instant-warning for many users over time; signing via
   `signtool`/Azure SignTool in a release step.
3. **EV code-signing certificate** (~€400–700/year, hardware token or cloud
   HSM) — fastest SmartScreen reputation, most friction/cost.
4. **Azure Trusted Signing** (~$9.99/month) — requires an organization with
   3+ years of history; not currently eligible.

## macOS note

Binaries are unsigned and unnotarized (notarization needs an Apple Developer
account, $99/year). `curl`/installer downloads carry **no quarantine
attribute**, so Gatekeeper stays quiet; files downloaded via a *browser* get
quarantined — right-click → Open once to approve.