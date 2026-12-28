> [!NOTE]
> This code relates to the QRL v2.0 Testnet. This extension is not suitable for the current QRL Mainnet (v1). See [theqrl.org](https://theqrl.org) for release announcements.


![QRL Web3 Wallet Preview Cover](misc/qrl_web3_wallet_preview_cover.png)

# QRL Web3 Wallet

A web3 wallet for the [QRL](https://www.theqrl.org/) v2.0 blockchain: create and import accounts, send transactions and connect to dApps. It is an extension for Chromium-based web browsers (Chrome, Brave, Edge, Vivaldi).

## :package: Install (recommended for users)

The pre-built extension is published as a `.zip` on every tagged release. To install:

1. Open the [latest release](https://github.com/theQRL/qrl-web3-wallet/releases/latest) page.
2. Under **Assets**, download `qrl-web3-wallet-chrome-vX.Y.Z.zip`.
3. Verify the download before you open it: follow [Verify the download](#verify-the-download) below. Do not unzip or load a file that fails the check.
4. Unzip the file. You'll get a folder named `qrl-web3-wallet-chrome-vX.Y.Z/`.
5. Open Chrome and navigate to `chrome://extensions`.
6. Toggle **Developer mode** on (top-right).
7. Click **Load unpacked** and select the unzipped folder from step 4.
8. The QRL Web3 Wallet icon appears in your browser toolbar and can be pinned for easy access.

The same flow works on Brave, Edge, Vivaldi, and other Chromium-based browsers. Firefox is not currently supported.

Always download from the official `theQRL/qrl-web3-wallet` GitHub releases page. **Never** download or install from a third-party mirror.

### Verify the download

Releases are tagged, built and attested by the project's release pipeline. Before you unzip the file (step 3 above), check with the [GitHub CLI](https://cli.github.com/) that it was built by this repository's release workflow from the tag you expect. Replace `1.1.1` in both places with the version you downloaded:

```sh
gh attestation verify qrl-web3-wallet-chrome-v1.1.1.zip \
  --repo theQRL/qrl-web3-wallet \
  --source-ref refs/tags/v1.1.1 \
  --signer-workflow theQRL/qrl-web3-wallet/.github/workflows/release-artifact.yml
```

The command must exit with status 0. Use all three flags:

- `--repo` accepts only an attestation issued for this repository.
- `--source-ref` accepts only a build of that release tag, not of a branch or another tag.
- `--signer-workflow` accepts only an attestation signed by `release-artifact.yml`, not by another workflow in the repository.

The `.sha256` file published next to the zip detects a damaged download (`sha256sum -c qrl-web3-wallet-chrome-v1.1.1.zip.sha256`). It is stored beside the zip, so it does not show where the file came from; the attestation does.

### Updates

An extension installed with **Load unpacked** is not updated by the browser. The wallet asks the GitHub releases API once a day whether a newer version exists and shows a notice when one does. It does not download or install anything.

To update:

1. Export a backup first (**Settings → Data → Export Backup**) and make sure you have your recovery words or wallet files.
2. Download the new zip and verify it as above.
3. Replace the contents of the folder you loaded originally with the contents of the new unzipped folder.
4. Open `chrome://extensions` and press the reload icon on the QRL Web3 Wallet entry.

Keep the same folder. The browser identifies an unpacked extension by the path of its folder and stores the wallet's data under that identity, so loading the new version from a different folder starts with an empty wallet beside the old one.

> [!WARNING]
> **Seeing a "Manifest file is missing or unreadable" error?**
>
> You're loading the wrong folder. Read the instructions again.
>
> - **If you downloaded the release zip**: make sure you selected the **unzipped folder** (e.g. `qrl-web3-wallet-chrome-v0.2.0/`) — not the `.zip` file itself, and not a parent directory.
> - **If you cloned the repo**: the project root is *not* a loadable extension. Run `npm run build` first, then load the generated `Extension/` folder: see below.

## :keyboard: Build from source (for developers)

Building from source produces the same `Extension/` folder that's published on the release page. The release pipeline (`.github/workflows/release-artifact.yml`) uses the same build, with `npm ci` in place of `npm install`.

### Prerequisites

- Node.js 22.22.2 or later on the 22 line, 24.15 or later on the 24 line, or 26 and later ([nvm](https://github.com/nvm-sh/nvm) or [fnm](https://github.com/Schniz/fnm) recommended)
- npm
- git

### Build the extension

```sh
git clone https://github.com/theQRL/qrl-web3-wallet.git
cd qrl-web3-wallet
npm ci
npm run build
```

Vite 8 bundles the popup and background service worker as ES modules. It builds each content script as a standalone classic script for its Chrome execution world. The build is written to the `Extension/` folder. Load it in Chrome via `chrome://extensions` → **Developer mode** → **Load unpacked**, and select the `Extension/` folder.

### Development with watch mode

```sh
npm run dev
```

Rebuilds `Extension/` on every source change. Reload the extension in Chrome (`chrome://extensions` → reload icon next to the wallet entry) to pick up changes.

### Tests and lint

```sh
npm test       # vitest run
npm run lint   # eslint (see CONTRIBUTING.md)
```

## Encrypted QRL v2.0 wallet files

Choose **Download encrypted wallet** when creating an account, or open **Settings → Data** for the active software account and re-enter your wallet password. Choose a separate file passphrase of at least 16 characters. Keep the passphrase safe and separate from the file. Changing the extension password does not update downloaded files.

Each download contains one QRL v2.0 software account in the native go-qrl v1 JSON keystore format. Argon2id (256 MiB, eight iterations, one lane) derives a 32-byte key. AES-256-GCM protects the 51-byte extended seed. The public address and key ID are visible. The file passphrase uses the exact UTF-8 text you enter, including spaces and Unicode composition.

Use `qrlkey inspect <file>` to check a downloaded file with go-qrl. The separate `gqrl account import` command expects an unencrypted hexadecimal extended seed.

Select **Import wallet file** during setup or on the account import screen. You can choose native standard or light keystores, including extensionless files. Older Latch v1 individual wallets (bare or wrapped) and this extension’s plaintext recovery JSON remain importable. The wallet verifies the recovered account against the file’s address when present and stores it under your extension password. Check the address before using it. Older plaintext files still expose the seed to anyone who can read them.

**Export Backup** saves the extension’s encrypted keystores and public account list in `qrl-wallet-backup-YYYY-MM-DD.json`. To recover from a backup made in 1.0.4 or 1.1.0, choose **Import wallet file**, select the backup and check the full account address. Enter the extension password you used when making the backup. For multiple software accounts, repeat the import for each one. Each recovered account is encrypted under your current extension password. Network settings and public-only entries are ignored. Ledger keys stay on the device.

Backup import also accepts version 1 AES-256-GCM entries using scrypt with `N=8192`, `r=8`, `p=1`, a 32-byte salt and a 32-byte key. Imported accounts are stored with standard Argon2id. Standalone go-qrl files still require Argon2id. Unknown profiles or malformed entries cause the backup to be rejected.

## :dna: Features list

| Feature              | Description                                                                                                                                                                                                                                           | Related files                                                                                                                                                                                                                                                               | Status         |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| Extension manifest   | Source manifest template that Vite reads at build time, transforms (injects version), and emits to `Extension/manifest.json`. Kept under `src/` so the repo root cannot be mistakenly loaded as an unpacked extension. | [src/manifest.json](src/manifest.json)                                                                                                                                                                                                                                              | :green_circle: |
| Theming              | The extension follows the system theme by default; light or dark can be chosen in the settings. | [index.css](src/index.css) [tailwind.config.js](tailwind.config.js)                                                                                                                                                                                                         | :green_circle: |
| Blockchain selection | The wallet ships with the QRL v2.0 RC1 Testnet (the default; chain ID 32382, RPC `https://rc1-rpc.qrl.dev:8545`) and a QRL 2.0 Mainnet entry. The user can add custom chains, such as a local QRL node, and switch between them. | [ChainBadge.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Header/ChainBadge/ChainBadge.tsx)                                                                                                                                                                         | :green_circle: |
| Create account       | Create a software account and save an encrypted QRL v2.0 wallet file. | [CreateAccount.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/CreateAccount/CreateAccount.tsx)                                                                                                                                                                  | :green_circle: |
| Import account       | Import recovery words, a go-qrl v1 or legacy Latch wallet file or this extension’s older recovery JSON. | [ImportAccount.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/ImportAccount/ImportAccount.tsx)                                                                                                                                                                  | :green_circle: |
| Account list         | Accounts created or imported are stored locally and displayed to the user. The user can switch to a different account in the wallet. | [AccountList.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/AccountList/AccountList.tsx)                                                                                                                                                                        | :green_circle: |
| User Password        | The wallet password encrypts the stored account keystores and unlocks the wallet. The wallet locks again after a configurable timeout. | [Lock.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Lock/Lock.tsx) [lockManager.ts](src/scripts/lockManager/lockManager.ts)                                                                                                                                                | :green_circle: |
| Transaction          | The user can send `QRL` to other addresses. With the wallet unlocked, the receiver's address (or QRNS name) and the amount are all that is needed. | [TokenTransfer.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/TokenTransfer/TokenTransfer.tsx)                                                                                                                                                                  | :green_circle: |
| Gas Fee              | Before making a transaction, the user can see an estimated gas fee and choose a fee tier. | [GasFeeNotice.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/TokenTransfer/GasFeeNotice/GasFeeNotice.tsx)                                                                                                                                                       | :green_circle: |
| Wallet connect       | dApps present the user with a `Connect` button. The wallet exposes an EIP-1193 provider and announces itself through EIP-6963, so it works alongside other installed wallets. | [DAppRequest.tsx](src/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/DAppRequest.tsx) [middlewares](src/scripts/middlewares) [inPageScript.ts](src/scripts/inPageScript.ts)                                                                                              | :green_circle: |
| QRC-20 Tokens        | The wallet supports `QRC-20` tokens. The user can import and send QRC-20 tokens from the wallet. | [ImportToken.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/ImportToken/ImportToken.tsx) [TokensCardContent.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/Home/AccountCreateImport/ActiveAccountDisplay/TokensCardContent/TokensCardContent.tsx)    | :green_circle: |

## :hammer_and_wrench: Built with

[The QRL](https://github.com/theQRL/QRL), [Vite](https://vitejs.dev/), [React](https://react.dev/), [TypeScript](https://www.typescriptlang.org/), [Vitest](https://vitest.dev/), [MobX](https://mobx.js.org/README.html), [Shadcn](https://ui.shadcn.com/), [React Hook Form](https://www.react-hook-form.com/), [TailwindCSS](https://tailwindcss.com/), and [@theqrl/qrl-wallet-provider](https://github.com/theQRL/qrl-wallet-provider) for EIP-1193 / EIP-6963 dApp connectivity.
