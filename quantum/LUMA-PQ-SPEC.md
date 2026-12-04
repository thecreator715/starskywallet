# LUMA-PQ: making LUMA quantum-resistant

Status: **design and reference tooling are done and tested. The node change is specified but NOT yet written, compiled or run.** Until the node accepts post-quantum signatures, no on-chain LUMA signature is quantum-safe. Everything below says which side of that line each piece sits on.

## 1. What is actually at risk

| Piece | Today | Quantum threat | Action |
|---|---|---|---|
| Transaction signatures (secp256k1, ed25519) | Elliptic curves | Broken by Shor. Anyone whose public key is visible can be impersonated | Replace with ML-DSA, hybrid first |
| Account IDs | 160-bit hash | About 80-bit collision strength vs a quantum search | Move to 256-bit in a later phase |
| Hashes (SHA-512Half, SHA-256) | 256-bit | Grover halves them to about 128 bits, still strong | Keep. Never truncate below 256 |
| Seed and backup encryption | AES, passphrase | Grover halves key strength | AES-256-GCM, Argon2id, long passphrases |
| Node traffic (TLS) | ECDH | Recorded now, decrypted later | Hybrid X25519 + ML-KEM |
| Validator manifests, UNL | Classical signatures | Forged validator identity | Hybrid manifests, PQ-signed UNL |

A public key is revealed the first time an account signs. A receive-only account exposes only a hash.

## 2. Algorithms chosen and why

- **ML-DSA-65 (FIPS 204)**: primary. Lattice-based, fast (sign 7 ms, verify 8 ms in the lab), 1,952-byte key, 3,309-byte signature.
- **SLH-DSA-SHA2-128s (FIPS 205)**: optional conservative backup. Security rests on hash functions only. 32-byte key but a 7,856-byte signature and slow signing (about 2.5 s in a browser), so it suits rare, high-value signing.
- **Hybrid with ed25519**: both signatures must verify. These schemes are young; an implementation or maths flaw in one does not leave an account worse off than today.
- **ML-KEM-768 (FIPS 203)** for key exchange, combined with X25519.
- **Crypto-agility**: a one-byte algorithm ID in every key and signature, so a broken scheme can be switched off by amendment.

Sizes and fee multiplier versus today's 72-byte signature (measured by `test.mjs`):

| Scheme | Key | Signature | Fee multiple |
|---|---|---|---|
| ML-DSA-44 + ed25519 | 1,346 | 2,486 | 34x |
| ML-DSA-65 + ed25519 | 1,986 | 3,375 | 47x |
| ML-DSA-87 + ed25519 | 2,626 | 4,693 | 65x |
| SLH-DSA-128s + ed25519 | 66 | 7,922 | 110x |

## 3. The node design (to implement)

File names are from rippled 2.x and must be checked against your fork.

**Phase 1: PQ regular key (small, no new ledger fields).** The existing `RegularKey` field already stores an AccountID, which is a hash of a public key. Let that hash be taken over a post-quantum public key.
1. `KeyType` (protocol/KeyType.h): add `mldsa65_hybrid`. `publicKeyType()` (PublicKey.cpp) currently reads the first byte of the key; give PQ keys their own leading byte (`0xA2` for ML-DSA-65 hybrid) so they cannot be confused with 0x02/0x03/0xED.
2. `verify()` (PublicKey.cpp): add a branch that parses the container (algorithm byte, ed25519 half, PQ half) and requires both to verify. Use a vetted library (liboqs or the PQClean ML-DSA code), not hand-written code. Reject malformed or wrong-length keys outright.
3. `STTx::checkSign` and `checkSingleSign` (STTx.cpp): signing keys for single-sign already come from `SigningPubKey`. Allow the larger blob, and compare `calcAccountID(pubkey)` with the account's `RegularKey` as today.
4. Signing domain: sign `"LUMA-PQ/v1/tx\0" + serialized tx` so a signature for one purpose cannot be replayed for another (the reference code does exactly this).
5. Fee: `Transactor::calculateBaseFee` adds `feePerKiB * ceil(sigBytes/1024)`. Without this, large signatures are a cheap spam and verification-cost attack. Also add a per-ledger cap on PQ verification work.
6. Amendment: add `featurePQSignatures` (features.macro). Everything above is inert until validators vote it in. Provide the dual-key period: classical and PQ keys both work until the cut-off ledger.
7. Overlay and RPC: size limits on transaction relay messages, `sign`/`submit` RPC accept the larger fields, `account_info` shows the key algorithm.

How a new account is made safely under Phase 1: create it with a throwaway classical key holding only the reserve, `SetRegularKey` to the PQ key, set `lsfDisableMaster`, then fund it. The classical key is exposed only while the account holds nothing.

**Phase 2: 256-bit account IDs and PQ master keys.** Widening `AccountID` from 160 to 256 bits touches every serialization, the address codec, ledger indexes and all clients. Do it as its own amendment after Phase 1 proves out. Address format commits to the algorithm.

**Phase 3: validators and transport.** Hybrid manifests (Manifest.cpp), PQ-signed UNL, hybrid peer handshake, emergency amendment to disable a scheme.

## 4. What already works without touching the node

Receive-only cold accounts; multi-sign with m-of-n; master key off plus regular key; **rotate-after-every-send** (`rotationPlan` in the reference code); time-locked escrow; daily limits; key-change alerts; AES-256-GCM and Argon2id wallet storage; TLS hardening. These are tracked as "do now" in the 100 controls.

## 5. Test and rollout plan

1. Known-answer tests from the NIST vectors for every scheme (the reference suite does tamper, wrong-key, wrong-domain and half-broken-hybrid checks: 51 pass).
2. Fuzz signature and key parsing; run under sanitizers.
3. Private testnet with the patched node; 30 days of hybrid traffic; measure close times with PQ load.
4. Independent cryptographic review before any mainnet vote.
5. Mainnet: amendment vote, dual-key period, wallet migration tool, then a published cut-off date.
6. Rollback: keep the old node image and an agreed pause rule; the amendment can be vetoed or disabled by validators.

## 6. Honest limits

- Post-quantum schemes are new. Hybrid mode is the hedge.
- The reference code is JavaScript for wallets, the panel and testing. Consensus needs the C++ implementation above.
- Larger signatures cost bandwidth, storage and fees (47x for the recommended hybrid). Use rotation and cold accounts to keep most accounts from signing often.
- No quantum computer today can break these curves. This is preparation against a future one, and against "record now, break later" for anything that must stay secret.
