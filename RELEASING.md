# Releasing

1. Bump `version` in `package.json`. That is the only place: Tauri and the app both read it from there.
2. `git tag vX.Y.Z && git push --tags`. A tag with a hyphen (`v0.2.0-beta.1`) is published as a
   prerelease.
3. The `release` workflow first runs the full CI (`ci.yml`: web checks, Rust lint/tests, audits), then
   creates a **draft** GitHub Release and builds Windows (NSIS), macOS (universal, Developer ID) and
   Linux (AppImage/deb/rpm) into it, with signed updater artifacts. `latest.json` is written last, and only
   if every file is there.
4. Check the draft (12 files; every platform in `latest.json` signed), then publish it. For a stable
   release, set the notes on both the release and `latest.json` (the update prompt shows the latter):
   edit the downloaded `latest.json`'s `notes` and re-upload it with `gh release upload --clobber`. Installed apps pick it up at their next launch, or within a few
   hours if they are left open: they check `https://glslop.com/studio/latest.json`. That route on
   glslop.com redirects to `latest.json` in the newest release on the app's channel (it caches GitHub's
   answer for 10 minutes). If glslop.com is down, the app falls back to GitHub's own "latest" release,
   which skips prereleases. The download page `https://glslop.com/studio` reads the same release list.

To test the workflow without releasing, run it by hand (`gh workflow run release.yml`): it does the same
steps and deletes its draft at the end. The `build cache` workflow compiles the Rust dependencies on main so
releases can reuse them; right after a dependency change, let it finish before tagging.

Channels: a normal release goes to everyone. A prerelease only goes to copies on the beta channel:
those with "beta updates" on in Settings (`betaUpdates` in settings.json), and copies that are
themselves a beta build. The app asks with an `x-glslop-channel: beta` header. So tagging a beta is
safe: stable installs never see it. Copies older than 0.1.1 send no header and get stable only.

The updater signing key lives outside the repo (`~/.tauri/glslop-studio.key` and its password
file). It is also stored as the GitHub secrets `TAURI_SIGNING_PRIVATE_KEY` and
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. **If the key is lost, installed apps can never update
again.** Keep a backup in your password manager.

Before a stable release: tag a beta, update an installed copy to it on Windows, macOS and Linux, and
run `npm run test:app` on each (and `npm run test:publish` on Windows, which needs a local glslop dev
server; see its header). 0.1.1 took three betas this way; each found something real.

## What releases cost in Actions minutes

The repo is public, so Actions minutes are free: GitHub's billing page shows a "gross amount" at list
price, and the billed amount is $0.00. The "Usage blocked" bars there only mean a budget is $0 with
blocking on, which stops a private repo from ever being charged. To see which repo used what: Billing and
licensing, Usage, grouped by repository.

Almost all of it is the Mac build in each release. Measured on 2026-12-23, when five betas, one dry run and
one cache rebuild went out ($6.90 gross that day, $11.54 for December):

| Run | Mac minutes | Gross |
|---|---|---|
| Release, cold dependency cache | 16-20 | ~$1.40 |
| Release, warm cache | 7-8 | ~$0.60 |
| `build cache` after a dependency change | ~19 | ~$1.30 |
| `ci` on a push to main (Linux only) | 0 (~3 Linux) | ~$0.02 |

To keep it small:

- Check fixes locally first (`npx tauri build --no-bundle`, then `npm run test:app` with that binary, about
  2 minutes on the Mac) and batch them into one release, rather than a beta per fix.
- Skip dry runs of the release workflow unless the workflow itself changed.
- After a dependency change, let `build cache` finish before tagging (it halves the Mac build).
- The Mac build runs on Intel on purpose ("Release: build the Mac app on an Intel runner"); don't move it
  back to save minutes.

## Who releases

Kyle's Mac or his PC, whichever he's at. One release at a time: pull first, and only the agent Kyle asked
releases. The builds happen in GitHub Actions either way, so the machine only tags, checks and publishes.
On the Mac, `npx tauri build --no-bundle` plus `npm run test:app` checks a fix locally in a few minutes.

## Signing the Mac app

Local builds stay ad-hoc. Tags and manual release runs require Apple credentials on the Mac runner.
The updater key above is separate: don't rotate it when renewing the Apple certificate.

1. **Renew** the Apple Developer Program membership yearly. Replace the current G2 certificate by
   December 2027 (expires January 31, 2028).
2. **Certificate:** Certificates, Identifiers & Profiles → Certificates → + → **Developer ID Application**.
   Export it with its private key from Keychain Access as a `.p12` with a password. Back both up like the
   updater key.
3. **Notarization key:** App Store Connect → Users and Access → Integrations → App Store Connect API. Request
   access, then create a **team** key (an individual key can't notarize). Note the Key ID and Issuer ID and
   download the `.p8`, which can only be downloaded once.
4. **Set the six Actions secrets** from a trusted checkout on Mac with `bash .github/scripts/setup-apple.sh /path/to/signing.p12 /path/to/AuthKey_ID.p8`.
   Use the API Key ID from the filename, **not** the developer Team ID. Keep both files and the password
   in the password manager. Rerun if interrupted: the six uploads aren't atomic.
   `build-mac.sh` writes the `.p8` in runner temp. `APPLE_SIGNING_IDENTITY` overrides the local `-`.
   Tauri imports the certificate into a temporary keychain and notarizes the app. The script notarizes
   the DMG separately and verifies the enclosed app and updater archive before uploading either.
5. **Check on a Mac with a beta:** a downloaded copy opens without "Open Anyway"; an installed unsigned copy
   updates to it; the glslop sign-in survives (the keychain may ask once, because the signature changed);
   the agent panel still starts Claude Code and Codex. Notarization usually adds under an hour per release.
6. After stable ships, remove the "Open Anyway" steps from glslop.com/studio (the site repo,
   `src/pages/studio/index.astro`).

## Signing the Windows installer (later)

Azure Artifact Signing (formerly Trusted Signing): **$9.99 a month** (5,000 signatures). Individuals in the
US or Canada qualify; it needs a paid Azure subscription with an Individual billing account whose name and
address match Kyle's ID. Microsoft's identity check takes 1 to 30 business days. Tauri signs through
`bundle.windows.signCommand` with `artifact-signing-cli` and three Azure credentials as GitHub secrets.
Signing doesn't remove SmartScreen at once: Windows builds reputation per publisher over time. Today
SmartScreen is one click, so this waits until Windows users say it stops them.

## Until then: unsigned builds

- **macOS:** the first launch needs System Settings → Privacy & Security → "Open Anyway". Or run
  `xattr -dr com.apple.quarantine "/Applications/glslop studio.app"`.
- **Windows:** SmartScreen shows "More info → Run anyway".
