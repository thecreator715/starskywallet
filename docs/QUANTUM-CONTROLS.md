# Quantum security: 100 controls

Why this matters: a large quantum computer would break today's signature schemes (secp256k1, ed25519) with Shor's algorithm and halve the strength of hashes and symmetric keys (Grover). Traffic recorded now could be decrypted later.

Limit: a wallet or panel cannot make the ledger's own signatures quantum-safe. That needs a protocol change that validators adopt. Each control is tagged: **Do now** (possible today), **Build in wallet**, **Needs amendment**, **Needs research**.

Note: this list is general post-quantum practice. The XRPL Foundation key-rotation page was behind a sign-in and was not read.


## Keys and signatures

1. **Post-quantum signature key type (ML-DSA / Dilithium)** (Needs amendment). Today's secp256k1 and ed25519 signatures can be forged by a large quantum computer running Shor's algorithm. A lattice-based signature is not known to fall to it.
2. **Hash-based backup signature (SLH-DSA / SPHINCS+)** (Needs amendment). Its security rests only on hash functions, the most conservative assumption, so it is a safe fallback if lattice schemes are ever broken.
3. **Hybrid signatures: classical plus post-quantum on every transaction** (Needs amendment). Both must verify, so an attacker has to break both. This protects you while the new schemes are still young.
4. **Signature algorithm ID field in every account** (Needs amendment). Lets each account choose and later change its signature scheme without a hard fork per scheme.
5. **Crypto-agility: algorithms are a table, not hard-coded** (Needs research). The next break will not be the last. Swapping an algorithm should be a config change, not a rewrite.
6. **Reject low-order and malformed public keys** (Do now). Bad keys are a classic route to forged or ambiguous signatures. Refusing them closes it.
7. **Deterministic signing with checked randomness** (Build in wallet). Weak or repeated randomness leaks private keys, quantum or not. Deterministic nonces remove the risk.
8. **Signature size and fee model for larger signatures** (Needs amendment). Post-quantum signatures are many times larger. Fees must scale with size or the ledger gets spammed.
9. **Batch signature verification for validators** (Needs research). Larger signatures slow verification. Batching keeps ledger close times steady.
10. **Test vectors and a known-answer suite for every scheme** (Do now). Catches implementation bugs, which break more systems than the maths does.

## Account hygiene and rotation

11. **Use each address once for outgoing payments** (Do now). A public key is exposed only when an account signs. A fresh address that has never sent keeps only a hash exposed, which is much safer.
12. **One-click rotation to a fresh address** (Build in wallet). Moves funds to a never-used address so an exposed key holds nothing.
13. **Regular key rotation on a schedule** (Do now). SetRegularKey lets you replace the signing key without changing the address. Rotating limits how long any key is exposed.
14. **Disable the master key once a regular key is set** (Do now). Removes the long-lived key from use so only the rotated key can sign.
15. **Exposed-key report for every wallet** (Build in wallet). Shows which of your accounts have already revealed a public key, so you know what to move first.
16. **Quantum-safe account recovery with a delay** (Needs amendment). A recovery path that waits days and can be cancelled stops a thief who forges a signature from draining you at once.
17. **Spending limits per day on large accounts** (Build in wallet). Caps the loss if one key is ever forged.
18. **Cold accounts that never sign** (Do now). Savings that only ever receive keep their key unrevealed. Use a separate spending account.
19. **Key-rotation transaction type that carries a post-quantum key** (Needs amendment). Lets an existing account move to a post-quantum key in place, keeping its address and history.
20. **Rotation rehearsal on testnet** (Do now). A failed rotation can lock funds. Practising first keeps it safe.

## Multi-signing and approvals

21. **Multi-sign with m-of-n for treasury accounts** (Do now). An attacker must break several keys at once, which raises the cost a lot.
22. **Mixed algorithms in one signer list** (Needs amendment). If one scheme breaks, the others still hold the account.
23. **Time-locked large transfers with a cancel window** (Do now). Gives you time to notice and stop a forged transfer.
24. **Escrow with condition for big payments** (Do now). Funds release only when a secret is revealed, adding a second factor that is not a signature.
25. **Per-signer hardware devices** (Do now). Separates keys physically so one stolen laptop cannot move funds.
26. **Co-sign requests with a clear summary** (Build in wallet). People approve what they understand. A plain summary prevents blind signing.
27. **Signer rotation without moving funds** (Do now). Replace one signer at a time so you never need a risky full migration.
28. **Approval log that cannot be edited** (Build in wallet). Lets you prove who approved what if there is a dispute.
29. **Emergency freeze by a guardian set** (Needs research). A trusted set can pause an account that looks compromised.
30. **Dead-man switch for inheritance** (Needs research). A planned handover reduces the chance of rushed, unsafe key transfers.

## Hashing and addresses

31. **Use 256-bit or larger hashes everywhere** (Do now). Grover's algorithm halves hash strength, so 256-bit hashes still give about 128 bits of security.
32. **Longer address hashes for new accounts** (Needs amendment). A 160-bit address hash gives only about 80 bits of quantum collision resistance. Longer is safer.
33. **Address format that commits to the signature algorithm** (Needs amendment). Stops an attacker from swapping the scheme on an account.
34. **Domain-separated hashing for every use** (Do now). Prevents a hash made for one purpose being replayed for another.
35. **Merkle trees with quantum-safe hashes in state proofs** (Do now). Light clients rely on these proofs. Their hashes must stay strong.
36. **Commit-reveal for key rotation** (Needs amendment). Publishing only a hash of the new key first hides it until it is needed.
37. **Hash-chain one-time keys for cold storage** (Needs research). A one-time signature scheme built on hashes is safe against quantum attacks for a single use.
38. **Salted hashes for off-chain identifiers** (Build in wallet). Stops guessing attacks on names and emails stored as hashes.
39. **Avoid truncating hashes below 256 bits** (Do now). Short hashes lose strength fast against quantum search.
40. **Audit every place a short hash is used** (Do now). Finds weak spots before an attacker does.

## Node and validator operations

41. **Separate validator signing key from node identity key** (Do now). If the node key leaks, the validator key stays safe.
42. **Validator key rotation by manifest on a schedule** (Do now). Manifests already allow a new signing key. Rotating often shortens exposure.
43. **Post-quantum validator manifests** (Needs amendment). Validators sign consensus messages. Those signatures must resist forging.
44. **Hardware-protected validator keys** (Do now). Keeps keys out of memory where they could be copied.
45. **Validator key ceremony with witnesses** (Do now). A documented generation step prevents a hidden copy of the key.
46. **Disaster-recovery keys kept offline** (Do now). If a signing key is forged or lost, you can still recover trust.
47. **Pin node software hashes and verify signed releases** (Do now). Updates are a prime target. Quantum-safe release signatures protect them over time.
48. **Reproducible builds for the node image** (Needs research). Anyone can check the binary matches the source.
49. **Unique-node-list signed with a post-quantum key** (Needs amendment). The list that decides who validates must be un-forgeable.
50. **Staged rollout with a rollback plan** (Do now). A bad cryptography upgrade can halt the network. Rollback keeps it alive.

## Network transport

51. **Hybrid key exchange (X25519 plus ML-KEM) between peers** (Needs amendment). Attackers can record traffic now and decrypt it later. A hybrid exchange protects that traffic from the start.
52. **Post-quantum TLS on the panel and gateway** (Do now). The control panel and public gateway carry sensitive calls. Their sessions must not be decryptable later.
53. **Short-lived session keys with forward secrecy** (Do now). If a long-term key is broken later, old sessions stay private.
54. **Peer identity signed with a post-quantum key** (Needs amendment). Stops an attacker from impersonating a validator peer.
55. **Encrypted node-to-node links on every tier** (Do now). Plain traffic can be recorded today and read tomorrow.
56. **Certificate pinning for the wallet to the gateway** (Build in wallet). Stops a forged certificate from intercepting calls.
57. **WebSocket connections over strict transport only** (Do now). Removes downgrade attacks.
58. **Rate limits that do not depend on signatures** (Do now). Larger signatures make signature-checking a denial-of-service lever. Limits keep nodes alive.
59. **Onion-style relays for validator traffic** (Needs research). Hides who talks to whom, limiting targeted attacks.
60. **Monitoring for unusual handshake failures** (Do now). A sudden rise can mean an attack on the key exchange.

## Wallet storage and seeds

61. **Encrypt the seed with a memory-hard function (Argon2id)** (Build in wallet). Grover's algorithm speeds up guessing. Memory-hard hashing keeps guessing expensive.
62. **Longer passphrases enforced** (Build in wallet). Quantum search halves effective strength. Longer secrets make up for it.
63. **Authenticated encryption (AES-256-GCM) for backups** (Build in wallet). 256-bit keys keep about 128 bits of strength after Grover.
64. **Seed phrases never leave the device unencrypted** (Build in wallet). Cloud copies are the easiest thing to harvest and break later.
65. **Split a seed into shares (Shamir)** (Build in wallet). No single stolen share reveals the key.
66. **Encrypted backups with post-quantum key wrapping** (Build in wallet). Backups last for years. They must survive future attacks.
67. **Hardware wallet support with post-quantum signing** (Needs research). Keeps the new, larger keys off the computer.
68. **Auto-lock and wipe memory after use** (Build in wallet). Reduces the time a key sits in memory.
69. **Passkey login without storing the seed on a server** (Build in wallet). Removes a central target.
70. **Backup restore test reminders** (Build in wallet). A backup you have never restored may not work when you need it.

## Tokens, NFTs and bridges

71. **Issuer key rotation for tokens** (Do now). Token issuers hold powerful keys. Rotation limits how long one can be forged.
72. **Issuer multi-sign and blackhole options** (Do now). Removes a single key that could mint or freeze.
73. **NFT collections signed by a rotating minter key** (Do now). Provenance should not depend on one long-lived key.
74. **Bridge vault accounts on multi-sign with mixed algorithms** (Needs amendment). Bridges hold large sums and are the richest target.
75. **Bridge withdrawal delays for large amounts** (Do now). Gives time to react to a forged withdrawal.
76. **Per-asset daily bridge caps** (Do now). Limits the damage from any one break.
77. **Proof of reserves signed with post-quantum keys** (Needs research). Reserve statements should stay trustworthy for years.
78. **Payment channel claims with post-quantum signatures** (Needs amendment). Off-ledger claims are signed messages. They need the same protection.
79. **Checks and escrows that expire** (Do now). Old unspent objects tied to exposed keys are a target. Expiry shrinks the pool.
80. **Warn when receiving to an address that has already sent** (Build in wallet). Reused addresses have exposed keys. A warning prevents unsafe habits.

## Monitoring and response

81. **Alert when a regular key or signer list changes** (Build in wallet). A forged signature often changes keys first.
82. **Alert on large outflows from cold accounts** (Build in wallet). Cold accounts should never move. Any move is suspicious.
83. **Exposed-key scanner across the whole ledger** (Needs research). Shows how much value sits behind already-exposed keys.
84. **Public quantum-readiness dashboard** (Do now). Transparency builds trust and tells users where to act.
85. **Incident runbook for a broken signature scheme** (Do now). A written plan beats improvising during a crisis.
86. **Emergency amendment path to disable a broken algorithm** (Needs amendment). Lets validators switch off a scheme quickly.
87. **Canary accounts with exposed keys and small funds** (Do now). If one is drained, you learn an attack is real.
88. **Log every key operation with an audit trail** (Do now). Lets you trace what happened after an incident.
89. **Drills twice a year** (Do now). People forget procedures they never practise.
90. **Bug bounty for cryptography flaws** (Needs research). Pays researchers to find faults first.

## Governance and migration

91. **Published quantum migration roadmap** (Do now). Users and exchanges need dates to plan.
92. **Dual-key period where both old and new keys work** (Needs amendment). Lets everyone move gradually instead of on one day.
93. **Deadline after which old-key signatures are refused** (Needs amendment). Without a deadline, exposed old keys stay forever.
94. **Opt-in migration tool for wallets** (Build in wallet). Makes the safe path one click.
95. **Exchange and partner coordination** (Needs research). Partners that lag behind become the weak link.
96. **Standards tracking (NIST, IETF) and review cadence** (Do now). Standards change. Someone must watch them.
97. **Independent cryptographic audit before launch** (Needs research). New schemes need outside eyes.
98. **Testnet with real post-quantum keys running early** (Do now). Finds problems at low stakes.
99. **User education: what to do and what not to do** (Do now). Most losses come from people, not maths.
100. **Rollback and pause criteria agreed in advance** (Do now). Decisions made in a calm moment are better than those made in panic.
