# Kinfield ledger anchors

`src/KinfieldAnchor.sol` records the latest head hash and entry count of each Kinfield
ledger on Elysium, keyed by the ledger's genesis hash (`sha256("kinfield:" + accountId)`).
A ledger can only grow: the contract rejects any update that lowers the entry count or
changes the head at the same count. The daily job in `src/server/anchor.ts` posts the
changed heads in one transaction.

## Test

```bash
forge test
```

## Deploy

Use a fresh wallet that only posts anchors, funded with a little HYPE on Elysium. Keep the
key out of chat and out of the repository.

```bash
# Testnet (chain 99801)
forge create src/KinfieldAnchor.sol:KinfieldAnchor --broadcast --interactive \
  --rpc-url https://testnet-rpc.elysium.kinetiq.xyz

# Mainnet (chain 99901)
forge create src/KinfieldAnchor.sol:KinfieldAnchor --broadcast --interactive \
  --rpc-url https://rpc.elysium.kinetiq.xyz
```

`--interactive` asks for the private key without saving it. The deploying wallet becomes
the owner, the only address that can post. Then set these in Vercel:

| Variable | Value |
| --- | --- |
| `ELYSIUM_RPC_URL` | `https://rpc.elysium.kinetiq.xyz`, or an Alchemy URL for production |
| `ELYSIUM_CHAIN_ID` | `99901` (mainnet) or `99801` (testnet) |
| `ANCHOR_CONTRACT` | the deployed address |
| `ANCHOR_PRIVATE_KEY` | the owner wallet's key |

## Check an anchor

```bash
cast call <ANCHOR_CONTRACT> "latest(bytes32)(bytes32,uint64,uint64)" 0x<genesis> \
  --rpc-url https://rpc.elysium.kinetiq.xyz
```

It returns the anchored head, the entry count and the time it was posted.
