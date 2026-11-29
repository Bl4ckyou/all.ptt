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

Binaries are currently unsigned. Trusted signing needs an identity that the
project owns; a self-signed certificate does not reduce SmartScreen or
antivirus warnings and is not used.

Status of the available options (checked November 2026):

| Platform | Option | Cost | Notes |
| --- | --- | --- | --- |
| Windows | [SignPath Foundation](https://signpath.org/) | Free for eligible OSS | OV-level certificate, GitHub Actions integration, manual approval per release. Requires an OSI license, public repo, active project, code signing policy and metadata. |
| Windows | [OSSign](https://ossign.org/) | Free for eligible OSS | Applications were suspended in September 2026 due to backlog. |
| Windows | [Certum Open Source](https://certum.store/open-source-code-signing-code.html) | Free certificate | Requires identity validation and a card reader; not the simplest path. |
| Windows | [Azure Artifact Signing](https://azure.microsoft.com/pricing/details/trusted-signing/) (formerly Trusted Signing) | ~$9.99/month | Basic tier, 5,000 signatures/month. Immediate reputation builds over time. |
| macOS | Apple Developer Program | $99/year | Developer ID certificate plus notarization is the only trusted path. |
| macOS | Ad-hoc signing | Free | Does not satisfy Gatekeeper; not used. |
| Linux | SHA-256 + optional GPG | Free | No OS-wide signing authority. |

The release workflow supports all of these channels:

- SignPath: `SIGNPATH_API_TOKEN`, `SIGNPATH_ORGANIZATION_ID`,
  `SIGNPATH_PROJECT_SLUG`, `SIGNPATH_SIGNING_POLICY_SLUG`,
  `SIGNPATH_ARTIFACT_CONFIGURATION_SLUG`.
- Windows PFX: `WINDOWS_CERTIFICATE`, `WINDOWS_CERTIFICATE_PASSWORD`.
- macOS: `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`,
  `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_TEAM_ID`,
  `APPLE_APP_PASSWORD`.
- Linux: `GPG_PRIVATE_KEY`, `GPG_KEY_ID` for `SHA256SUMS.asc`.

The macOS shell installer downloads with `curl`, so the file is not marked as
quarantined. Direct browser downloads of macOS binaries may still be blocked
until the project joins the paid Apple Developer Program. Windows executables
already carry an icon, product name, publisher and version resource.

### Applying to SignPath Foundation

1. Apply at <https://signpath.org/apply.html> with the repository URL, the
   releases page, the GPL-3.0-only license and a short project description.
2. Keep the **Code signing policy** section in the README. SignPath requires
   the exact wording, team roles, privacy statement and uninstall instructions.
3. After acceptance, create a SignPath project, an artifact configuration and a
   signing policy. The artifact configuration receives the ZIP produced by
   `actions/upload-artifact`; a minimal configuration is:

   ```xml
   <artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
     <zip-file>
       <pe-file path="ptt-*.exe" product-name="all.ptt" company-name="all.ptt">
         <authenticode-sign/>
       </pe-file>
     </zip-file>
   </artifact-configuration>
   ```

4. Add these repository secrets: `SIGNPATH_API_TOKEN`,
   `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`,
   `SIGNPATH_SIGNING_POLICY_SLUG`, `SIGNPATH_ARTIFACT_CONFIGURATION_SLUG`.
5. Push a version tag. The Windows build uploads the unsigned artifact, submits
   it to SignPath, waits for the manual approval, downloads the signed file and
   publishes it. The PFX path is skipped automatically when SignPath is used.

The SignPath certificate is OV-level. SmartScreen reputation builds over time;
it is not an immediate EV-level bypass. SignPath requires manual approval for
each release.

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
