### Install

- **Linux / macOS**: use the one-line installer from the assets below. It
  verifies the SHA-256 checksum and avoids the macOS quarantine flag.
- **Windows**: use `install.ps1`. It verifies the checksum and creates a Start
  Menu shortcut.
- Manual downloads: verify the file against `SHA256SUMS` before running it.

### Security notice

The binaries are currently **not code-signed**.

- **macOS**: a browser download may be blocked by Gatekeeper until the project
  joins the paid Apple Developer Program. Use the shell installer, or open
  **System Settings → Privacy & Security → Open Anyway**.
- **Windows**: SmartScreen may warn about an unknown publisher. Verify the
  SHA-256 and choose **More info → Run anyway**. Windows metadata and the icon
  are embedded; SignPath Foundation code signing is planned.
- Do not disable your antivirus. Report false positives to the vendor and to
  Microsoft: <https://www.microsoft.com/en-us/wdsi/filesubmission>.

Existing installations can update with `ptt --update` or the **Update all.ptt**
button in **Manage**.
