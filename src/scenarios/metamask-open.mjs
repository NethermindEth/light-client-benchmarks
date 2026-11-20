import { hex, multicall, erc20Call, soft, marker } from './common.mjs';

/**
 * Wallet open: the requests a MetaMask-style extension sends when the popup opens on a custom RPC.
 * Network detection, block tracker and EIP-1559 detection, then account balances, EIP-7702 code
 * checks, Multicall3 token balances and fee estimates in parallel.
 */
export default {
  id: 'metamask-open',
  title: 'Wallet open (MetaMask-style)',
  description: 'Network detection, latest block, balances and EIP-7702 code checks for three accounts, a Multicall3 sweep of 8 token balances per account, and fee estimation, with wallet-like parallelism.',
  async run({ client, cfg, fat }) {
    const { marks, mark } = marker();

    await Promise.all([soft(client, 'eth_chainId', []), soft(client, 'net_version', [])]);
    mark('networkDetectedMs');

    const [blockNumber, latest] = await Promise.all([
      soft(client, 'eth_blockNumber', [], { step: 'block-tracker' }),
      soft(client, 'eth_getBlockByNumber', ['latest', false], { step: 'eip1559-detect' }),
    ]);
    mark('latestBlockMs');
    const block = blockNumber.result ?? latest.result?.number ?? 'latest';

    const accounts = [cfg.wallet.sender, cfg.wallet.recipient, fat.fatEoas[0].address];
    const tokens = [...cfg.walletTokens, ...fat.erc20.slice(0, 5).map(t => t.address)];
    const tokenCalls = accounts.flatMap(a => tokens.map(t => ({ to: t, data: erc20Call('balanceOf', [a]) })));

    const balances = Promise.all(accounts.map(a => soft(client, 'eth_getBalance', [a, block], { step: 'account-balance' })))
      .then(r => { mark('balancesShownMs'); return r; });
    const rest = Promise.all([
      ...accounts.map(a => soft(client, 'eth_getCode', [a, block], { step: '7702-delegation-check' })),
      soft(client, 'eth_call', [{ to: cfg.multicall3, data: multicall(tokenCalls) }, block], { step: 'token-balances-multicall3' }),
      soft(client, 'eth_feeHistory', [hex(10), 'latest', [10, 20, 30]], { step: 'gas-fee-estimate' }),
      soft(client, 'eth_gasPrice', [], { step: 'gas-fee-estimate' }),
    ]);
    const results = [blockNumber, latest, ...await balances, ...await rest];
    mark('portfolioCompleteMs');

    const failures = results.filter(r => r.error);
    return {
      metrics: { ...marks, failedRequests: failures.length, accounts: accounts.length, tokenBalances: tokenCalls.length },
      notes: [...new Set(failures.map(f => `${f.error.code}: ${f.error.message}`))].slice(0, 3),
    };
  },
};
