import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { createSiweMessage } from 'viem/siwe';
import { useConnect, useConnection, useConnectors, useDisconnect, useSignMessage, useSwitchChain } from 'wagmi';
import { api, type Network, type Wallet } from '../api';
import { formatDate, shortAddress } from '../format';
import { confirmDialog, haptic } from '../telegram';
import { ErrorState, Loading, errorMessage } from '../ui';
import { walletConnectEnabled } from '../wagmi';

const CONNECTOR_LABELS: Record<string, { name: string; hint: string }> = {
  walletConnect: { name: 'WalletConnect', hint: 'MetaMask, Trust, Rainbow and 400+ mobile wallets' },
  baseAccount: { name: 'Base Account', hint: 'Coinbase / Base smart wallet' },
  injected: { name: 'Browser wallet', hint: 'Extension or in-app browser wallet' },
};

export function WalletPage() {
  const wallet = useQuery({ queryKey: ['wallet'], queryFn: api.wallet });
  const networks = useQuery({ queryKey: ['networks'], queryFn: api.networks, staleTime: Infinity });
  const [changing, setChanging] = useState(false);

  if (wallet.isPending || networks.isPending) return <Loading />;
  if (wallet.isError) return <ErrorState error={wallet.error} retry={() => wallet.refetch()} />;
  if (networks.isError) return <ErrorState error={networks.error} retry={() => networks.refetch()} />;

  const linked = wallet.data;
  return (
    <section>
      <h1 className="page-title">My Wallet</h1>
      {linked && !changing ? (
        <LinkedWallet wallet={linked} networks={networks.data} onChange={() => setChanging(true)} />
      ) : (
        <LinkFlow networks={networks.data} replacing={Boolean(linked)} onDone={() => setChanging(false)} />
      )}
      <SafetyNote />
    </section>
  );
}

function networkName(networks: Network[], chainId: number) {
  return networks.find((n) => n.chainId === chainId)?.name ?? `Chain ${chainId}`;
}

function LinkedWallet({ wallet, networks, onChange }: { wallet: Wallet; networks: Network[]; onChange: () => void }) {
  const qc = useQueryClient();
  const net = networks.find((n) => n.chainId === wallet.chainId);
  const unlink = useMutation({
    mutationFn: api.unlinkWallet,
    onSuccess: () => {
      haptic('success');
      qc.setQueryData(['wallet'], null);
    },
    onError: () => haptic('error'),
  });

  return (
    <div className="card">
      <div className="wallet-status">
        <span className="badge badge-done">✓ Verified</span>
        <span className="muted small">{networkName(networks, wallet.chainId)}</span>
      </div>
      <p className="address mono">{wallet.address}</p>
      <p className="muted small">
        Linked {formatDate(wallet.verifiedAt ?? wallet.linkedAt)}
        {net ? (
          <>
            {' · '}
            <a href={`${net.explorerUrl}/address/${wallet.address}`} target="_blank" rel="noreferrer">View on explorer</a>
          </>
        ) : null}
      </p>
      <div className="actions">
        <button className="btn btn-primary" onClick={onChange}>Change wallet</button>
        <button
          className="btn btn-ghost danger"
          disabled={unlink.isPending}
          onClick={async () => {
            if (await confirmDialog('Disconnect this wallet from your account?')) unlink.mutate();
          }}
        >
          {unlink.isPending ? 'Disconnecting…' : 'Disconnect'}
        </button>
      </div>
      {unlink.isError ? <p className="error-text">{errorMessage(unlink.error)}</p> : null}
    </div>
  );
}

function LinkFlow({ networks, replacing, onDone }: { networks: Network[]; replacing: boolean; onDone: () => void }) {
  const qc = useQueryClient();
  const connection = useConnection();
  const connectors = useConnectors();
  const connect = useConnect();
  const disconnect = useDisconnect();
  const signMessage = useSignMessage();
  const switchChain = useSwitchChain();

  const link = useMutation({
    mutationFn: async () => {
      const address = connection.address;
      if (!address) throw new Error('Connect a wallet first.');
      const n = await api.siweNonce();
      // Sign for the network the wallet is on, if we support it; otherwise ask to switch to the default one.
      let chainId = connection.chainId && n.chainIds.includes(connection.chainId) ? connection.chainId : n.chainIds[0]!;
      if (connection.chainId !== chainId) {
        try {
          chainId = (await switchChain.mutateAsync({ chainId: chainId as 8453 | 84532 })).id;
        } catch {
          /* EOAs can still sign; the message names the chain explicitly */
        }
      }
      const issuedAt = new Date(n.issuedAt); // server clock: avoids rejections from a skewed phone clock
      const message = createSiweMessage({
        domain: n.domain,
        address,
        statement: n.statement,
        uri: n.uri,
        version: '1',
        chainId,
        nonce: n.nonce,
        issuedAt,
        expirationTime: new Date(issuedAt.getTime() + 10 * 60_000),
      });
      const signature = await signMessage.mutateAsync({ message, account: address });
      return api.siweVerify(message, signature);
    },
    onSuccess: async (wallet) => {
      haptic('success');
      qc.setQueryData(['wallet'], wallet);
      // The wallet session is not needed any more: ownership is proven and stored on the server.
      await disconnect.mutateAsync().catch(() => undefined);
      onDone();
    },
    onError: () => haptic('error'),
  });

  const connected = connection.status === 'connected' && connection.address;

  return (
    <div className="card">
      {replacing ? (
        <div className="row-between">
          <h2 className="card-title">Link a different wallet</h2>
          <button className="btn btn-link" onClick={onDone}>Cancel</button>
        </div>
      ) : (
        <>
          <h2 className="card-title">Connect a wallet</h2>
          <p className="muted">
            Link a wallet to your account by signing a message. It proves ownership — no transaction, no gas.
            Supported: {networks.map((n) => n.name).join(', ')}.
          </p>
        </>
      )}

      {!connected ? (
        <div className="connectors">
          {connectors.map((c) => {
            const label = CONNECTOR_LABELS[c.id] ?? CONNECTOR_LABELS[c.type] ?? { name: c.name, hint: '' };
            const name = c.type === 'injected' && c.name !== 'Injected' ? c.name : label.name;
            return (
              <button
                key={c.uid}
                className="btn btn-connector"
                disabled={connect.isPending}
                onClick={() => {
                  haptic('select');
                  connect.mutate({ connector: c });
                }}
              >
                <span>{name}</span>
                <span className="muted small">{label.hint}</span>
              </button>
            );
          })}
          {!walletConnectEnabled ? (
            <p className="muted small">WalletConnect is not configured for this deployment.</p>
          ) : null}
          {connect.isPending ? <p className="muted small">Confirm the connection in your wallet…</p> : null}
          {connect.isError ? <p className="error-text">{errorMessage(connect.error)}</p> : null}
        </div>
      ) : (
        <div>
          <p className="muted small">Connected via {connection.connector?.name}</p>
          <p className="address mono">{connection.address}</p>
          <p className="muted small">
            Network: {connection.chainId ? networkName(networks, connection.chainId) : 'unknown'}
          </p>
          <div className="actions">
            <button className="btn btn-primary" disabled={link.isPending} onClick={() => link.mutate()}>
              {link.isPending ? 'Check your wallet…' : `Sign & link ${shortAddress(connection.address!)}`}
            </button>
            <button className="btn btn-ghost" disabled={link.isPending} onClick={() => disconnect.mutate()}>
              Use another wallet
            </button>
          </div>
          {link.isError ? <p className="error-text">{errorMessage(link.error)}</p> : null}
        </div>
      )}
    </div>
  );
}

function SafetyNote() {
  return (
    <p className="muted small safety">
      🔒 We will never ask for your seed phrase or private key and never request transactions or token approvals.
      Only sign messages that start with this app&apos;s domain.
    </p>
  );
}
