import { createConfig, http } from 'wagmi';
import { base, baseSepolia } from 'wagmi/chains';
import { baseAccount, injected, walletConnect } from 'wagmi/connectors';

const projectId = (import.meta.env.VITE_WALLETCONNECT_PROJECT_ID as string | undefined)?.trim();
export const walletConnectEnabled = Boolean(projectId);

const appMeta = {
  name: 'STRATUM 3D Print',
  description: 'Link your wallet to your 3D printing account',
  url: window.location.origin,
  icons: [`${window.location.origin}/favicon.svg`],
};

/**
 * Wallets are used only to prove ownership of an address (Sign-In with Ethereum).
 * The app never asks for private keys or seed phrases and never sends transactions.
 */
export const wagmiConfig = createConfig({
  chains: [base, baseSepolia],
  connectors: [
    // WalletConnect first: inside Telegram there is usually no browser extension.
    ...(projectId ? [walletConnect({ projectId, metadata: appMeta, showQrModal: true })] : []),
    baseAccount({ appName: appMeta.name, appLogoUrl: appMeta.icons[0] }),
    injected({ shimDisconnect: true }),
  ],
  transports: {
    [base.id]: http(),
    [baseSepolia.id]: http(),
  },
});

declare module 'wagmi' {
  interface Register {
    config: typeof wagmiConfig;
  }
}
