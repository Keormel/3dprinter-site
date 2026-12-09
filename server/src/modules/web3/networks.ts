import { createPublicClient, http, type Chain, type PublicClient } from 'viem';
import { base, baseSepolia } from 'viem/chains';
import { env } from '../../config/env.js';

/**
 * EVM networks supported for wallet linking. New EVM chains are added here (plus an
 * optional RPC variable); everything else (SIWE validation, API, Mini App) reads this list.
 */
interface NetworkDefinition {
  chain: Chain;
  rpcUrl: () => string | undefined;
  testnet: boolean;
}

const NETWORKS: Record<number, NetworkDefinition> = {
  [base.id]: { chain: base, rpcUrl: () => env.WEB3_RPC_URL_BASE, testnet: false },
  [baseSepolia.id]: { chain: baseSepolia, rpcUrl: () => env.WEB3_RPC_URL_BASE_SEPOLIA, testnet: true },
};

export function enabledChainIds(): number[] {
  return env.WEB3_CHAIN_IDS.filter((id) => id in NETWORKS);
}

export function isChainEnabled(chainId: number): boolean {
  return enabledChainIds().includes(chainId);
}

export function networkName(chainId: number): string {
  return NETWORKS[chainId]?.chain.name ?? `Chain ${chainId}`;
}

export function listNetworks() {
  return enabledChainIds().map((chainId) => {
    const { chain, testnet } = NETWORKS[chainId]!;
    return {
      chainId,
      name: chain.name,
      testnet,
      nativeCurrency: chain.nativeCurrency.symbol,
      explorerUrl: chain.blockExplorers?.default.url ?? null,
    };
  });
}

const clients = new Map<number, PublicClient>();

/** RPC client for signature checks of smart-contract wallets. Null when no RPC is configured. */
export function publicClientFor(chainId: number): PublicClient | null {
  const def = NETWORKS[chainId];
  const url = def?.rpcUrl();
  if (!def || !url) return null;
  let client = clients.get(chainId);
  if (!client) {
    client = createPublicClient({ chain: def.chain, transport: http(url, { timeout: 10_000 }) }) as PublicClient;
    clients.set(chainId, client);
  }
  return client;
}
