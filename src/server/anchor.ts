import { createPublicClient, createWalletClient, defineChain, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { db } from "./db";
import { genesis } from "./ledger";

/**
 * Anchoring ledgers on Elysium. Once a day the head hash and entry count of every shared
 * account's ledger that changed since its last anchor is posted to the KinfieldAnchor
 * contract (contracts/src/KinfieldAnchor.sol) in one transaction. The contract keys each
 * ledger by its genesis hash and refuses any update that would shrink or rewrite it, so
 * a track record can be checked against a public, timestamped record.
 *
 * Nothing happens until ANCHOR_CONTRACT and ANCHOR_PRIVATE_KEY are set.
 */

export const ANCHOR_ABI = [
  {
    type: "function",
    name: "anchor",
    stateMutability: "nonpayable",
    inputs: [
      { name: "genesis", type: "bytes32[]" },
      { name: "heads", type: "bytes32[]" },
      { name: "entries", type: "uint64[]" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "latest",
    stateMutability: "view",
    inputs: [{ name: "genesis", type: "bytes32" }],
    outputs: [
      { name: "head", type: "bytes32" },
      { name: "entries", type: "uint64" },
      { name: "anchoredAt", type: "uint64" },
    ],
  },
] as const;

const NETWORKS: Record<number, { name: string; rpc: string; explorer: string | null }> = {
  99901: { name: "Elysium", rpc: "https://rpc.elysium.kinetiq.xyz", explorer: "https://elysium.kinetiq.xyz/explorer" },
  99801: {
    name: "Elysium testnet",
    rpc: "https://testnet-rpc.elysium.kinetiq.xyz",
    explorer: "https://elysium.kinetiq.xyz/testnet-explorer",
  },
};

/** Ledgers per transaction; a day's changes normally fit in one. */
const BATCH = 150;

export interface AnchorTarget {
  chainId: number;
  network: string;
  contract: string;
  /** Explorer base URL, or null on a chain without one (a local test chain). */
  explorer: string | null;
}

/** Where anchors go, or null when anchoring isn't set up. Safe to show publicly. */
export function anchorTarget(): AnchorTarget | null {
  const contract = process.env.ANCHOR_CONTRACT?.trim().toLowerCase();
  if (!contract || !/^0x[0-9a-f]{40}$/.test(contract)) return null;
  const chainId = Number(process.env.ELYSIUM_CHAIN_ID || 99901);
  const known = NETWORKS[chainId];
  return {
    chainId,
    network: known?.name ?? `Chain ${chainId}`,
    contract,
    explorer: process.env.ELYSIUM_EXPLORER_URL || known?.explorer || null,
  };
}

export const explorerTx = (t: AnchorTarget, tx: string) => (t.explorer ? `${t.explorer}/tx/${tx}` : null);

const bytes32 = (hex: string) => `0x${hex}` as Hex;

export interface AnchorRunResult {
  skipped?: string;
  chainId?: number;
  accounts: number;
  transactions: string[];
}

/** Post every shared ledger that changed since its last anchor. */
export async function runAnchor(): Promise<AnchorRunResult> {
  const target = anchorTarget();
  const key = process.env.ANCHOR_PRIVATE_KEY?.trim();
  if (!target || !key) return { skipped: "anchoring is not configured", accounts: 0, transactions: [] };

  const sql = db();
  const [run] = await sql`insert into anchor_runs (chain_id) values (${target.chainId}) returning id`;
  const transactions: string[] = [];
  let anchored = 0;
  try {
    // Every ledger of a user who shares in the open dataset, with its current head
    const heads = await sql`
      select s.id as account_id, l.n, l.head
      from users u
      join sim_accounts s on s.user_id = u.id
      join lateral (
        select count(*)::int as n,
               (select hash from ledger where account_id = s.id order by seq desc limit 1) as head
        from ledger where account_id = s.id
      ) l on true
      where u.publish_data and u.publish_decided_at is not null and l.n > 0`;
    const last = await sql`
      select distinct on (account_id) account_id, entries
      from ledger_anchors where chain_id = ${target.chainId} and contract = ${target.contract}
      order by account_id, id desc`;
    const lastBy = new Map(last.map((r) => [r.account_id as string, r.entries as number]));
    const changed = heads.filter((h) => lastBy.get(h.account_id) !== h.n);

    if (changed.length) {
      const chain = defineChain({
        id: target.chainId,
        name: target.network,
        nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
        rpcUrls: { default: { http: [process.env.ELYSIUM_RPC_URL || NETWORKS[target.chainId]?.rpc || ""] } },
      });
      const transport = http(chain.rpcUrls.default.http[0]);
      const account = privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as Hex);
      const wallet = createWalletClient({ account, chain, transport });
      const reader = createPublicClient({ chain, transport });

      for (let i = 0; i < changed.length; i += BATCH) {
        const batch = changed.slice(i, i + BATCH);
        const gens = batch.map((h) => genesis(h.account_id));
        const hash = await wallet.writeContract({
          address: target.contract as Hex,
          abi: ANCHOR_ABI,
          functionName: "anchor",
          args: [gens.map(bytes32), batch.map((h) => bytes32(h.head)), batch.map((h) => BigInt(h.n))],
        });
        const receipt = await reader.waitForTransactionReceipt({ hash, timeout: 120_000 });
        if (receipt.status !== "success") throw new Error(`anchor transaction ${hash} reverted`);
        transactions.push(hash);
        await sql`insert into ledger_anchors ${sql(
          batch.map((h, k) => ({
            account_id: h.account_id,
            genesis: gens[k],
            head: h.head,
            entries: h.n,
            chain_id: target.chainId,
            contract: target.contract,
            tx_hash: hash,
            block_number: receipt.blockNumber.toString(),
          })),
        )}`;
        anchored += batch.length;
      }
    }
    await sql`update anchor_runs set finished_at = now(), accounts = ${anchored}, tx_hash = ${transactions.at(-1) ?? null}
              where id = ${run.id}`;
    return { chainId: target.chainId, accounts: anchored, transactions };
  } catch (e) {
    await sql`update anchor_runs set finished_at = now(), accounts = ${anchored}, tx_hash = ${transactions.at(-1) ?? null},
              error = ${(e as Error).message.slice(0, 500)} where id = ${run.id}`;
    throw e;
  }
}

export interface AccountAnchor {
  head: string;
  entries: number;
  at: number;
  txHash: string;
  txUrl: string | null;
  network: string;
}

/** The latest anchor of one account on the configured chain, or null. */
export async function latestAnchor(accountId: string): Promise<AccountAnchor | null> {
  const target = anchorTarget();
  if (!target) return null;
  // An anchor is extra: if it can't be read, the page still renders without it
  const r = await db()`
    select head, entries, anchored_at, tx_hash from ledger_anchors
    where account_id = ${accountId} and chain_id = ${target.chainId} and contract = ${target.contract}
    order by id desc limit 1`
    .then(([row]) => row)
    .catch((e) => {
      console.error("reading ledger anchor failed:", e);
      return null;
    });
  if (!r) return null;
  return {
    head: r.head,
    entries: r.entries,
    at: r.anchored_at.getTime(),
    txHash: r.tx_hash,
    txUrl: explorerTx(target, r.tx_hash),
    network: target.network,
  };
}

/** Whether anchoring is on and how its last run went, safe to show publicly (no URLs or keys). */
export async function anchorStatus() {
  const target = anchorTarget();
  if (!target) return { configured: false };
  const scrub = (m: string | null) => m?.replace(/\b[a-z]+:\/\/\S+/gi, "<url>").slice(0, 300) ?? null;
  const last = await db()`select started_at, finished_at, accounts, tx_hash, error from anchor_runs order by id desc limit 1`
    .then(([r]) =>
      r
        ? { startedAt: r.started_at, finishedAt: r.finished_at, ledgers: r.accounts, tx: r.tx_hash, error: scrub(r.error) }
        : null,
    )
    .catch((e: { code?: string; message?: string }) => ({ unreadable: e.code ?? "error", error: scrub(e.message ?? null) }));
  return {
    configured: true,
    keySet: !!process.env.ANCHOR_PRIVATE_KEY?.trim(),
    network: target.network,
    chainId: target.chainId,
    contract: target.contract,
    lastRun: last,
  };
}
