> [!NOTE]
> This code relates to the QRL v2.0 Testnet. This extension is not suitable for the current QRL Mainnet (v1). See [theqrl.org](https://theqrl.org) for release announcements.


![QRL Web3 Wallet Preview Cover](misc/qrl_web3_wallet_preview_cover.png)

# QRL Web3 Wallet

A web3 wallet for the [QRL](https://www.theqrl.org/) v2.0 blockchain: create and import accounts, send transactions and connect to dApps. It is an extension for Chromium-based web browsers (Chrome, Brave, Edge, Vivaldi).

## :package: Install (recommended for users)

The pre-built extension is published as a `.zip` on every tagged release. To install:

1. Open the [latest release](https://github.com/theQRL/qrl-web3-wallet/releases/latest) page.
2. Under **Assets**, download `qrl-web3-wallet-chrome-vX.Y.Z.zip`.
3. Unzip the file. You'll get a folder named `qrl-web3-wallet-chrome-vX.Y.Z/`.
4. Open Chrome and navigate to `chrome://extensions`.
5. Toggle **Developer mode** on (top-right).
6. Click **Load unpacked** and select the unzipped folder from step 3.
7. The QRL Web3 Wallet icon appears in your browser toolbar and can be pinned for easy access.

The same flow works on Brave, Edge, Vivaldi, and other Chromium-based browsers. Firefox is not currently supported.

> Releases are tagged, built and attested by the project's release pipeline, which also publishes a `.sha256` checksum next to the zip. You can verify a download with `gh attestation verify <zip> --repo theQRL/qrl-web3-wallet`. Always download from the official `theQRL/qrl-web3-wallet` GitHub releases page. **Never** download or install from a third-party mirror.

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
npm install
npm run build
```

The build is written to the `Extension/` folder. Load it in Chrome via `chrome://extensions` → **Developer mode** → **Load unpacked**, and select the `Extension/` folder.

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

## :dna: Features list

| Feature              | Description                                                                                                                                                                                                                                           | Related files                                                                                                                                                                                                                                                               | Status         |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| Extension manifest   | Source manifest template that Vite reads at build time, transforms (injects version), and emits to `Extension/manifest.json`. Kept under `src/` so the repo root cannot be mistakenly loaded as an unpacked extension. | [src/manifest.json](src/manifest.json)                                                                                                                                                                                                                                              | :green_circle: |
| Theming              | The extension follows the system theme by default; light or dark can be chosen in the settings. | [index.css](src/index.css) [tailwind.config.js](tailwind.config.js)                                                                                                                                                                                                         | :green_circle: |
| Blockchain selection | The wallet ships with the QRL v2.0 RC1 Testnet (the default; chain ID 32382, RPC `https://rc1-rpc.qrl.dev:8545`) and a QRL 2.0 Mainnet entry. The user can add custom chains, such as a local QRL node, and switch between them. | [ChainBadge.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Header/ChainBadge/ChainBadge.tsx)                                                                                                                                                                         | :green_circle: |
| Create account       | The user can create a new account with the click of a button. The new account's address, mnemonic phrases and hex seed are shown to the user, and the recovery phrases can be downloaded. | [CreateAccount.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/CreateAccount/CreateAccount.tsx)                                                                                                                                                                  | :green_circle: |
| Import account       | If the user has the recovery phrases of an existing account, that account can be imported into the wallet. | [ImportAccount.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/ImportAccount/ImportAccount.tsx)                                                                                                                                                                  | :green_circle: |
| Account list         | Accounts created or imported are stored locally and displayed to the user. The user can switch to a different account in the wallet. | [AccountList.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/AccountList/AccountList.tsx)                                                                                                                                                                        | :green_circle: |
| User Password        | The wallet password encrypts the stored account keystores and unlocks the wallet. The wallet locks again after a configurable timeout. | [Lock.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Lock/Lock.tsx) [lockManager.ts](src/scripts/lockManager/lockManager.ts)                                                                                                                                                | :green_circle: |
| Transaction          | The user can send `QRL` to other addresses. With the wallet unlocked, the receiver's address (or QRNS name) and the amount are all that is needed. | [TokenTransfer.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/TokenTransfer/TokenTransfer.tsx)                                                                                                                                                                  | :green_circle: |
| Gas Fee              | Before making a transaction, the user can see an estimated gas fee and choose a fee tier. | [GasFeeNotice.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/TokenTransfer/GasFeeNotice/GasFeeNotice.tsx)                                                                                                                                                       | :green_circle: |
| Wallet connect       | dApps present the user with a `Connect` button. The wallet exposes an EIP-1193 provider and announces itself through EIP-6963, so it works alongside other installed wallets. | [DAppRequest.tsx](src/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/DAppRequest.tsx) [middlewares](src/scripts/middlewares) [inPageScript.ts](src/scripts/inPageScript.ts)                                                                                              | :green_circle: |
| QRC-20 Tokens        | The wallet supports `QRC-20` tokens. The user can import and send QRC-20 tokens from the wallet. | [ImportToken.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/ImportToken/ImportToken.tsx) [TokensCardContent.tsx](src/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/Home/AccountCreateImport/ActiveAccountDisplay/TokensCardContent/TokensCardContent.tsx)    | :green_circle: |

## :hammer_and_wrench: Built with

[The QRL](https://github.com/theQRL/QRL), [Vite](https://vitejs.dev/), [React](https://react.dev/), [TypeScript](https://www.typescriptlang.org/), [Vitest](https://vitest.dev/), [MobX](https://mobx.js.org/README.html), [Shadcn](https://ui.shadcn.com/), [React Hook Form](https://www.react-hook-form.com/), [TailwindCSS](https://tailwindcss.com/), and [@theqrl/qrl-wallet-provider](https://github.com/theQRL/qrl-wallet-provider) for EIP-1193 / EIP-6963 dApp connectivity.
