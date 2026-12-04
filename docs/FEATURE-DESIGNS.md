# Starsky feature designs (ideas 8 to 100, without 88)

Status: **built** means something works today in the wallet, node center or panel. Each entry says what is built and what is planned. **planned** means the design below is ready and the work needs the dependency named. Features that move money or handle keys are built on testnet first and need the owner's sign-off on terms.

In Starsky, Settings has a Features card that lists every idea here. Built features that have their own screen can be switched on or off there.


## Wallet

**8. Human-readable names (chri.luma)** (planned). A name registry as an XRPL account with signed domain entries (AccountSet Domain plus a memo-indexed claim). Names are first come, first served, renewable yearly for a small burn. Resolution reads the registry through the panel with a cached local copy. Risk: squatting, so reserve a protected list and add a dispute path.

**9. Private contact book that syncs between devices** (built). Contacts exist locally. Sync is the planned part: encrypt with a key derived from the wallet password, store the blob in an account memo or the panel, and decrypt on the other device.

**10. Auto-split incoming payments** (built). Planner built under Labs. Execution is the planned part: detect an incoming payment while the wallet is open and offer a one-tap batch using Bulk pay. Never runs unattended.

**11. Wallet personas** (built). Built as local labels, colours, notes and limits. Binding a persona to its own account and enforcing its limit is planned.

**12. Plain-words signing screen** (built). Transaction explainer and pre-send check exist. Planned polish: one consistent approval screen for every transaction type.

**13. Transaction simulation before signing** (built). Preflight checks exist for payments. Extend to offers, AMM and NFT transactions using the ledger simulate call when the node supports it.

**14. Scam shield with community blocklist** (built). Look-alike and first-time recipient warnings exist. Planned: a signed blocklist file published by the operator, fetched and verified before use.

**15. One-tap emergency freeze** (planned). A single action that lists and cancels open offers, checks and escrows, and revokes signer lists you control. Shown as a checklist with one confirm. Every cancellation is an ordinary signed transaction, so nothing is hidden.


## Payments

**16. Tap-to-pay with NFC or QR** (planned). QR already works through payment links. NFC needs the Web NFC API (Android Chrome only) or a native app wrapper. Design: the payer scans a link, the app shows the pre-send check, then signs.

**17. Pay-by-link** (built). Payment links and a link maker exist. Expiry is planned: add an exp field the receiving wallet refuses after.

**18. Recurring subscriptions with pause** (built). Recurring sends exist while the wallet is open. Planned: a payee-side subscription object so the payer can see and pause every plan in one list.

**19. Streaming payments per second** (planned). Use payment channels (PayChannel) with signed claims off-ledger and settle on close. Needs channel creation UI, a claim-signing loop and a receiver that redeems. Test on testnet first.

**20. Group bill splitting with reminders** (built). Split bill exists. Planned: shareable request links per person and a reminder list.

**21. Expiring payment requests** (built). Payment links carry an expiry of 1 hour, 1 day or 7 days and wallets refuse an expired link. A requester dashboard is planned.

**22. Merchant checkout widget** (built). Checkout button generator built. Planned: a webhook-style confirmation page that watches the merchant account for the matching tag.

**23. Gift cards as redeemable links** (built). Gifts exist under Get paid. Planned: branded designs.

**24. Payroll runs** (built). Payroll tools exist. Planned: saved rosters and a signed run report.

**25. Invoice builder** (built). Invoices with tag matching exist. Planned: PDF export.

**26. Cash-back rewards in LUMA** (planned). Merchant-funded: the merchant sets a percentage and the wallet sends it with each payment as a second output of the same batch. Needs a merchant account policy and anti-abuse caps.

**27. Pay a phone number or email** (planned). Held transfers exist for missing trust lines. Extend: send to an escrow keyed by a claim code delivered by email or SMS, claimed into any wallet, auto-returned after 30 days. Needs an email or SMS provider.

**28. Offline signed payments** (planned). Sign a payment blob while offline, store it, and submit when online. Sequence and LastLedgerSequence must be chosen carefully so a stale blob fails safely.

**29. Tip jar pages** (built). Payment link maker built. Planned: a public creator page with a custom look.

**30. Escrow for freelancers with milestones** (planned). Use XRPL Escrow with conditions per milestone, released by the payer or by a third-party arbiter signature. Needs an arbiter flow and dispute window.


## Network

**31. Light nodes that serve real proofs** (planned). Light nodes already rebuild transaction proofs. Next: serve ledger data to other wallets peer to peer through WebRTC with the panel as signalling. Needs abuse limits.

**32. Node leaderboard with badges** (built). Leaderboard with uptime badges built.

**33. Region bonus rewards** (built). Built on the panel: nodes in regions under 5 percent of light nodes earn extra, inside the daily caps.

**34. Node health alerts** (built). In-page alerts exist. Planned: push or email through the panel when a node you own goes quiet.

**35. One-click node install from the desktop app** (planned). The desktop app would run the Docker partial node installer after a clear confirmation. Needs per-OS installers and a Docker check.

**36. 3D global map with regions** (built). 3D map built. Planned: draw region clusters now that devices report a country.

**37. Ledger time travel** (built). Ledger lookup built. Planned: step forward and back through ledgers with a replay of the transaction flow.

**38. Public node scorecards** (built). Reliability score and badge per node built.

**39. Auto-failover between nodes** (planned). The wallet keeps a ranked list of nodes from the directory and switches when a request fails twice, with a visible notice.

**40. Node marketplace** (planned). Operators list capacity and price. Renters pay a monthly escrow released while uptime stays above a threshold. Depends on the uptime tracking now in the panel. Needs terms: platform fee and dispute rules.

**41. Staking pools** (planned). Pool account holds stake backing a validator. Rewards are shared pro rata minus an operator cut, with an unstake cooldown. Needs terms from the operator and a testnet run first.

**42. Downtime report** (built). The Network tab lists nodes that were offline or under 95 percent up in the last 24 hours. Reward reductions for downtime do not exist yet, so nothing is slashed; adding them belongs to the staking design.

**43. Network health score** (built). Score built.

**44. Latency heatmap** (built). Answer-time chart built. Planned: split by country.

**45. Bandwidth sharing for rewards** (planned). Phones relay encrypted traffic for others. High abuse and legal exposure, so it needs a legal review before any code.

**46. Validator application wizard** (planned). A guided form that runs automatic checks on the applicant node (sync, version, reachability) and files the request to the panel for approval.

**47. Peer-to-peer ledger snapshots** (planned). Operators publish signed snapshot hashes. New nodes download from peers and verify against the hash. Needs a snapshot format and a trusted hash source.

**48. Proof-of-uptime badges** (built). Bronze 7 days, Silver 30, Gold 90 built as panel badges. Minting them as NFTs is planned.

**49. Public status page** (built). status.html built.

**50. Self-healing node scripts** (planned). The start script already restarts services. Planned: a watchdog that restarts a stalled rippled and reports the event to the panel.


## Trading

**51. Strategy builder without code** (planned). A rule editor (if price crosses X then place order Y) that compiles to the existing Auto orders. Runs only while the wallet is open.

**52. Paper trading** (built). Built under Labs.

**53. Copy-trading feed** (planned). Leaders publish signed trade intents. Followers choose a cap per trade and approve each batch. Never automatic without limits. Needs a legal review.

**54. Smart order routing** (planned). Compare quotes from the DEX order book and AMM pools and split the order to get the best fill, using the existing swap code.

**55. Limit-order ladders** (planned). Place a series of offers across a price range in one batch. Uses OfferCreate in a signed sequence with a total size check.

**56. Liquidity heatmaps** (planned). Read the order book and draw depth by price. Read-only.

**57. Rebalance to target percentages** (built). Planner built. Executing the trades is planned as a batch with confirm.

**58. Auto-compounding pool rewards** (planned). A scheduled add-to-pool of earned rewards while the wallet is open, with a minimum size so fees stay small.

**59. Impermanent-loss calculator in pools** (built). Calculator exists. Planned: show it on every pool page.

**60. Lending health alerts** (built). Health factor alert exists.

**61. Slippage protection** (planned). Warn and block when the expected price impact passes a user limit, using the quote already shown.

**62. Tax report export** (built). Realized gains by year with CSV built. PDF is planned.

**63. Cost-basis tracking across wallets** (built). Average-cost calculation built. Planned: pull fills from every wallet automatically.

**64. Price alerts that trigger an action** (built). Price alerts exist. Planned: link an alert to a prepared order the user confirms.

**65. Dollar-cost-averaging schedules** (built). Simulator built. Scheduled buying is planned and moves money, so it needs limits.

**66. What-if portfolio simulator** (built). Built as the DCA what-if. Planned: use real historical prices from the indexer.

**67. Token safety report** (built). Token risk check exists.

**68. Whale-move alerts** (planned). Watch large transfers of tokens you hold through the indexer and notify.

**69. On-chain options-style vaults** (planned). Capped-risk vaults written as XRPL escrow plus offers. Needs formal design and an audit before any funds.

**70. Bridge status with live fees** (planned). Read the bridge fee and delay from the bridge service and show it on the Bridge page.


## Social

**71. Wallet-signed profiles with badges** (planned). A profile is a JSON document signed with the wallet key and stored in a memo or the panel. Anyone can verify the signature locally.

**72. Group wallets with voting** (planned). Built on XRPL multi-signing: a SignerList with weights. Proposals are unsigned transactions that members co-sign. Co-sign exists today for two-party use.

**73. Paid communities by token holding** (planned). Access check: a page asks the wallet to sign a challenge and the server verifies the token balance.

**74. Encrypted wallet-to-wallet chat** (planned). Messages encrypted to the recipient key and sent as memos or through the panel relay. Needs forward secrecy design.

**75. Reputation score from on-chain history** (planned). Wallet score exists locally. Public version: computed by the indexer from account age and activity, with no personal data.

**76. Bounty boards paid by escrow** (planned). Each bounty is an escrow with a release condition. Submissions are reviewed by the poster.

**77. Proof-of-reserves pages** (planned). A signed statement from each reserve address listing balances, verified by the page against the ledger.

**78. Referral rewards that pay both sides** (planned). A referral code on first funding pays both wallets from a capped pool. Needs anti-farming rules.

**79. Event tickets as NFTs** (planned). NFT tickets with a rotating QR signed by the holder at the door. Needs an organiser tool.

**80. Polls and governance weighted by holdings** (planned). Votes are signed messages counted by the panel against balances at a snapshot ledger. Needs a counting rule and a dispute window.

**81. Creator subscriptions with gated content** (planned). Recurring payments unlock content, checked by a signed challenge like paid communities.

**82. Shared watchlists** (built). Share a list as a link built.


## Creative

**83. NFT drops with allowlists** (planned). Allowlist as a signed list, timed mint window, per-wallet cap.

**84. Royalty splits among collaborators** (planned). Split table stored with the NFT metadata and enforced by a payment batch on sale. Marketplace-dependent.

**85. Dynamic NFTs** (planned). NFT metadata URI points to a service that reads chain events and updates the image. Uses the existing NFT module.

**86. 3D gallery of your collection** (planned). Reuse the MagicMint Gallery scene with the wallet collection as input.

**87. Fractional ownership of NFTs** (planned). Lock the NFT in escrow and issue a token representing shares. Needs legal review in many places.

**89. Music and video NFTs with streaming** (planned). IPFS-hosted media with an access check. Needs storage and bandwidth.

**90. Authenticity certificates for physical goods** (planned). A signed NFT linked to a serial number and a QR on the item.


## AI

**91. Assistant that explains any transaction** (built). The AI page and transaction explainer exist.

**92. Natural-language actions** (planned). The AI parser exists. Extend: turn a sentence into a prepared transaction that always shows the pre-send check before signing.

**93. AI risk review before signing** (planned). Send the decoded transaction (never keys) to the assistant for a plain verdict, advisory only.

**94. Daily portfolio briefing** (planned). Weekly digest exists. Add a daily version with the same local data.

**95. Anomaly detection on account activity** (built). Anomaly checks exist.

**96. Node-ops assistant** (planned). Feed node status and logs to the assistant to explain slowness. Logs stay on the device unless the operator pastes them.

**97. Automatic bookkeeping labels** (built). Keyword labeller built. Planned: learn rules from user corrections.

**98. Smart notification grouping** (planned). Batch alerts into one daily summary with a priority override for safety alerts.

**99. Voice mode** (planned). Browser speech recognition for read-only commands (balance, status). Anything that signs stays on screen.

**100. Developer sandbox where AI writes mini-apps** (planned). A sandboxed iframe running generated code against a read-only API on testnet. No keys inside the sandbox.

## Update: built in the Labs "Pay+" tabs
Ideas 8, 19, 26, 28, 29 and 30 now have working screens (Pay later, Streaming, Cash-back, Names, Creator page, Milestones). The ones that move money (28, 19, 30, 26, 8) are off until switched on in Settings > Features, always show a summary, and send only after "Confirm and send". Still open: a registry account for names, an arbiter for milestones, and testnet runs before mainnet use.

## Update: Planners
Ideas 39, 46, 50, 54, 55, 56, 58, 61, 74, 81 and 87 (math only) have Labs screens. They plan or compute and never send money. Not built: 31, 35, 40, 41, 45, 47 (servers, legal review or trusted parties), and the wiring of 34, 36, 37, 64, 68, 70.

## DEX Pro (DEX page > Pro tools)
49 tools from the DEX ideas list: 1-20 orders, 24-37 charts, 42-57 liquidity and safety, 62-73 safety, 76-84 strategy. They plan and check only; none places an order.
Not built because they need live data, a backend or other people: 21-23, 26, 31, 32, 36, 38-41, 46-48, 50-53, 56, 58-61, 63, 66, 69-72, 74, 75, 79, 81-83, 85.

## Generic local versions (no server needed)
Staking pool split (default terms: 10% cut, 100,000 cap, 7-day unstake), node listings board, strategy library with export/import, weighted polls, follow plan with limits, and a team approval tracker. They work on this device and share by copy and paste. Real pooled funds, a shared marketplace and shared polls still need a server and your final terms.
