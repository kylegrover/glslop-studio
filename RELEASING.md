# Releasing

1. Pull `main`, check tags, active workflows and drafts. Run `npm version X.Y.Z --no-git-tag-version --ignore-scripts`
   and commit the changes to `package.json` and `package-lock.json`. Tauri reads the version from `package.json`.
2. `git tag vX.Y.Z && git push --atomic origin main vX.Y.Z`. A tag with a hyphen (`v0.2.0-beta.1`)
   creates a prerelease draft.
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

Use a beta when an installed-copy test is needed before stable, not for every patch. For changes to the
updater, test an upgrade on affected platforms. Run `npm run test:app` for app changes and
`npm run test:publish` on Windows for publishing changes (needs a local glslop dev server; see its header).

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
5. **Verify:** in the Mac job look for two Apple acceptances and successful stapler checks. A failed
   release job blocks publication. A workflow dry run checks the signing services and deletes its draft;
   it doesn't prove a browser download opens or an older installation retains its login after updating.
   0.2.4 was the first notarized release. Normal install: drag the app from the DMG to Applications.

## Signing the Windows installer (later)

The current direct download is an unsigned NSIS installer. SmartScreen may show “More info → Run anyway”;
not every Windows policy permits that. The updater signature is not Authenticode. Prefer no recurring fee:

- [Microsoft Store MSIX](https://learn.microsoft.com/windows/apps/package-and-deploy/code-signing-options):
  Microsoft signs the Store package, not our standalone EXE. Before committing to a second distribution
  channel, try Claude Code/Codex discovery and launch, bridge access, local saves and Store-managed updates
  with the in-app updater disabled in that package only.
- [SignPath Foundation](https://signpath.org/terms.html) could cover direct downloads but requires an
  OSI-approved license and manual release approval. [CC0 isn't OSI-approved](https://opensource.org/faq).
  Confirm eligibility before investing in integration. No license change planned.

Paid fallback: Azure Artifact Signing (formerly Trusted Signing): **$9.99 a month** (5,000 signatures). Individuals in the
US or Canada qualify; it needs a paid Azure subscription with an Individual billing account whose name and
address match Kyle's ID. Microsoft's identity check takes 1 to 30 business days. Tauri signs through
`bundle.windows.signCommand` with `artifact-signing-cli` and three Azure credentials as GitHub secrets.
[Signing doesn't guarantee no SmartScreen warning](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation).
