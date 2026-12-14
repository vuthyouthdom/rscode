# Source-build fork

This fork starts from rokartur/rscode commit `123751b592bfb05d6409fced9b26f26aa1e247f7`. It reduces automatic executable downloads and removes assumptions about the maintainer's build machine. It is not a complete malware audit or a guarantee that the source or its dependencies are safe.

## Changes and review scope

- `port/product.json` has an empty update feed. The update service stays disabled even if a user enables `update.mode`; changes to the product at packaging time can override this, so inspect the packaged product before running it.
- Automatic extension updates default to `off`, automatic checks default to `false`, and signature verification stays enabled. Existing or imported user settings and per-extension selections can override the defaults. Manual extension installs remain available and execute third-party code.
- Packaging reads already prepared built-ins and refuses missing or wrong-version copies. It never invokes the extension downloader. `port/tools/fetch-builtin-extensions` requires `RSCODE_ALLOW_DOWNLOADS=1` before making network requests for missing packages.
- Cross-architecture Bun downloads and npm downloads for native-module rebuilds also require that flag. Cargo license metadata is read offline. These gates do not sandbox Cargo, pnpm, Zig, extensions or arbitrary build scripts.
- macOS packaging uses the local upstream extensions and `port/macos-document-types.json`, rather than a prebuilt reference app in the maintainer's home directory. Text files and folders have generic associations, with alternate handler rank. Language-specific document icons are not reproduced.
- Signing runs directly. Notarization is opt-in with your own explicit profile and Developer ID; packaging does not launch Terminal, use the maintainer's notary profile, or disable Gatekeeper.
- Removed an unrelated instruction in the upstream README telling AI agents to resolve nonexistent merge conflicts. That text is not evidence of an executable malware payload.

The review covered the listed packaging/download paths, the extension-host bundler, app build script, update configuration and configuration defaults. Runtime Rust code, vendored libraries, all transitive dependencies and downloaded extension archives have not received a complete security audit. No claim of safe network behavior or a sandbox is made. The original release and remote-maintainer tools remain historical utilities and must not be invoked for this local review.

## Local macOS build, after dependency review

Use a separate macOS account or disposable build machine without private keys, tokens or sensitive workspaces. A separate account is not a sandbox: the app can access whatever that account can access. Keep first-run extensions disabled and inspect network behavior before opening personal projects.

The documented toolchain is stable Rust, Bun 1.4.5, Node.js 24 and Zig 0.17.1; cargo-gc 0.2.0 is optional for managing build artifacts. Toolchains and dependencies still need downloading. Pin the source revision, inspect lockfiles and review build/install scripts before allowing them to run. A source-built editor still uses prebuilt tools and dependencies, including Bun and ripgrep, and built-in extension packages from Open VSX; this is not an entirely source-only toolchain.

After reviewing and preparing dependencies, from the repository root:

```sh
git clone --branch 1.150.0 --depth 1 https://github.com/microsoft/vscode upstream
(cd upstream && npx -y pnpm@12.16.0 install --frozen-lockfile && npx -y pnpm@12.16.0 run compile)
RSCODE_ALLOW_DOWNLOADS=1 port/tools/fetch-builtin-extensions
RSCODE_ALLOW_DOWNLOADS=1 port/tools/fetch-builtin-extensions native/target/builtInExtensions-darwin-arm64 darwin-arm64
bun port/tools/build-exthost
(cd native && cargo build --release -p app --locked)
bun port/tools/package-app
```

The opt-in applies only to the command it prefixes. The fetcher currently trusts the selected Open VSX version over HTTPS; matching a manifest version is not independent checksum or signature verification. Review those archives separately before packaging. pnpm install and Cargo builds can execute dependency scripts; `--frozen-lockfile` and `--locked` do not make them safe.

The resulting bundle is `native/target/RSCode.app`. Default signing is local ad-hoc signing, not Apple notarization. Signature validation checks bundle integrity, not malware absence. `package-app` retains Gatekeeper assessment and can exit nonzero for a locally signed app; never disable Gatekeeper to force a pass. Full bundle creation and launch must be tested separately before installation.

After inspection and successful testing, copy the bundle into `/Applications/RSCode.app` using Finder, preserving any existing installation. First run with `--disable-extensions` and a fresh `--user-data-dir`; do not import old settings until checking automatic update preferences. Future editor updates should be reviewed and rebuilt manually.

## Checks

```sh
bun test port/tools/local-source-build.test.ts port/tools/app-files.test.ts
bun port/tools/docs-check.ts
bun port/tools/ledger-check.ts
cargo test --manifest-path native/Cargo.toml --locked --offline -p config
```

The focused Bun tests intercept curl locally and perform no real downloads. A missing cached Cargo dependency is a validation limitation; it is not permission to fetch unreviewed code. These checks do not replace a full macOS build, application smoke test or dependency audit.

Review validation on 2026-12-14 used existing Bun 1.3.12, rather than the documented Bun 1.4.5. Focused tests, documentation references, ledger consistency, shell syntax and TypeScript parsing were checked locally. Full Cargo config tests were blocked before compilation by an uncached GPUI git dependency required by workspace resolution. No full editor build, packaged signature verification, runtime network inspection or `/Applications` installation has been completed. GitHub Actions was disabled in the fork during review; enabling inherited workflows would run their original dependency-download steps.
