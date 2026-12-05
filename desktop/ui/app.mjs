// RealDEX desktop: two screens, 交換 (the main one) and ウォレット, plus the signing confirmation.
// Everything talks to Rust through invoke; the page itself has no network access (CSP).

import { mountSwapView } from "./swap-view.mjs";
import { createWalletView, shortAddress } from "./wallet-view.mjs";
import { installConfirm } from "./confirm-dialog.mjs";
import { describeError } from "./errors.mjs";
import { swapModel } from "./rail-swap.mjs";

/** Tokens of one chain for the wallet's balance picker, from the same list the swap screen uses. */
export function tokenLister(loadRealdex = () => import("./realdex.mjs")) {
  let model = null;
  return async (chainId) => {
    model ??= swapModel(await loadRealdex());
    return model.tokens(chainId).map((t) => ({ symbol: t.symbol, address: t.address, decimals: t.decimals }));
  };
}

export async function startApp({ document, invoke, listen, loadRealdex, createSwap }) {
  const tabs = [...document.querySelectorAll(".app-tab")];
  const views = { swap: document.getElementById("view-swap"), wallet: document.getElementById("view-wallet") };
  const swapRoot = document.getElementById("swap-view-root");
  const chip = document.getElementById("wallet-chip");
  let current = "swap";

  const show = (name) => {
    current = name;
    for (const tab of tabs) tab.setAttribute("aria-selected", String(tab.dataset.tab === name));
    for (const [key, view] of Object.entries(views)) view.hidden = key !== name;
    if (name === "swap") void refreshSwap();
  };
  for (const tab of tabs) tab.onclick = () => show(tab.dataset.tab);
  chip.onclick = () => show("wallet");

  const paintChip = (status) => {
    if (!status?.address) { chip.textContent = "ウォレット"; chip.title = ""; return; }
    chip.textContent = `${status.signer === "trezor" ? "Trezor · " : status.locked ? "🔒 " : ""}${shortAddress(status.address)}`;
    chip.title = `${status.address} · ${status.chainName}`;
  };

  const refreshSwap = () => mountSwapView({ document, root: swapRoot, invoke, describeError, onNeedWallet: () => show("wallet"), isCurrent: () => current === "swap", ...(createSwap ? { createSwap } : {}) });

  const wallet = createWalletView({ document, invoke, describeError, listTokens: tokenLister(loadRealdex), onChange: async () => { paintChip(await invoke("wallet_status").catch(() => null)); } });
  document.getElementById("wallet-view-root").replaceChildren(wallet.element);
  const confirm = installConfirm({ document, listen });
  const locked = listen("wallet-locked", async () => { paintChip(await wallet.refresh()); });

  paintChip(await wallet.refresh());
  show("swap");
  await Promise.all([confirm.ready, locked]);
  return { show, wallet, confirm };
}
