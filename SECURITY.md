# Security policy

## Reporting a vulnerability

Open a private security advisory at
<https://github.com/Bl4ckyou/all.ptt/security/advisories/new>, or contact the
maintainer through GitHub. Do not open a public issue for an exploitable
problem. Please include the version (`ptt --version`), the platform, and a
minimal reproduction.

## Verifying a download

Every release publishes `SHA256SUMS`. Verify the file before running it:

```bash
sha256sum -c SHA256SUMS
```

or only the downloaded asset:

```bash
grep linux-x64 SHA256SUMS | sha256sum -c -
```

When `SHA256SUMS.asc` is present, verify the checksum file first:

```bash
gpg --verify SHA256SUMS.asc SHA256SUMS
```

The updater (`ptt --update` and the Manage page) downloads from the official
GitHub release, checks the asset against `SHA256SUMS`, and refuses to install a
file whose hash does not match.

## Code signing

Binaries are unsigned unless the maintainer configured signing secrets for the
release workflow. Trusted signing needs an identity that the project owns:

- Windows: Authenticode with an OV/EV certificate, Azure Trusted Signing, or an
  open-source signing service.
- macOS: Apple Developer ID plus notarization.
- Linux: no OS-wide authority; SHA-256 checksums and optionally a GPG
  signature are used instead.

A self-signed certificate does not reduce SmartScreen or antivirus warnings and
is not used. If a release is signed, verify it with:

```powershell
Get-AuthenticodeSignature .\ptt-<version>-windows-x64.exe
```

```bash
codesign --verify --strict --verbose=2 ptt-<version>-darwin-arm64
spctl --assess --type execute --verbose ptt-<version>-darwin-arm64
```

## Antivirus false positives

Unsigned executables built by small projects are frequently flagged by
heuristics. Before reporting a false positive:

1. Verify the SHA-256 checksum against the published `SHA256SUMS`.
2. Check that the release URL starts with
   `https://github.com/Bl4ckyou/all.ptt/releases/download/`.
3. Submit the file to Microsoft at
   <https://www.microsoft.com/en-us/wdsi/filesubmission> and to the antivirus
   vendor. Include the release URL and the checksum.

all.ptt has no telemetry, no auto-upload and no remote prompt storage. Runtime
data stays under `.backends/` and `.ptt/` in the working directory.
