# LUMA faucet

Pays 0.00001 LUMA and 0.01 USD per wallet per 24 hours from the genesis wallet. LUMA Mainnet (network 4242) only.

    cd source && npm install
    GENESIS_SEED=s... NODE_URL=ws://127.0.0.1:6006 npm run faucet

Type the seed into your own terminal. Never commit it or paste it into a chat.

Recommended: set a regular key on the genesis account, disable the master key, then run with `GENESIS_ADDRESS=r...` and the regular key seed as `GENESIS_SEED`.

| Setting | Default | Meaning |
|---|---|---|
| `USD_ISSUER` / `USD_CODE` | genesis / `USD` | the dollar token paid |
| `DAILY_MAX_CLAIMS` | 500 | ceiling for all wallets per 24 h (about 5 USD) |
| `IP_MAX_CLAIMS` | 5 | per visitor network per 24 h |
| `FAUCET_PORT` / `FAUCET_HOST` | 8092 / 127.0.0.1 | where it listens |
| `TRUST_PROXY` | off | set to 1 only behind your own reverse proxy |
| `FAUCET_FILE` | `~/.starsky-faucet.json` | claim history; keep it, it prevents double payment |

The public site reaches a service on another machine only over HTTPS: put it behind your node's domain at `/faucet`, or set `STARSKY_CONFIG.main.faucetApi` in `index.html`.
