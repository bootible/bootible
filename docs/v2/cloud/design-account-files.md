---
description: Design for keeping a person's own files (an APK they bought) in their bootible account, encrypted, with one stored copy per distinct file
tags: [bootible, v2, design, cloud, accounts, files, apk, encryption, r2, android]
audience: { human: 50, agent: 50 }
purpose: { design: 90, reference: 10 }
---

# Files kept in a bootible account

*Status: built and run on staging, where an 84 MB file was sent, read back, linked a second time with nothing sent, and removed. Not yet run from the app window or against a device. Production has its own bucket, `bootible-files`. Where no bucket is bound the file routes answer `unavailable` and the app says the file is only on this computer.*

## Intent

Some Android apps are sold by their makers (EmuDeck and ES-DE through Patreon), so bootible cannot download them. The person chooses the APK they were sent and bootible installs it over the cable. That file path only means something on the PC it was chosen on.

A person signed in to bootible should choose the file once. Any PC they sign in on can then install it.

## Constraints

- **The server must not be able to read the file.** It is handled like saved passwords: encrypted on the person's computer, with a key the server never has.
- **One stored copy per distinct file.** When a second account has the same file, it is linked to the copy already stored and nothing is sent again.
- **A hash is not a ticket.** Makers publish hashes of their files. Knowing one must not let an account download a paid app.
- **Too big for the database.** The two files this was built for are 32 MB and 84 MB. Passwords live in a D1 column; files need object storage.

## How it works

```mermaid
sequenceDiagram
  participant App as bootible app
  participant API as API worker
  participant R2 as FILES bucket
  App->>App: hash file, derive key, encrypt chunks, hash each chunk
  App->>API: begin (size, chunk hashes)
  API->>R2: which chunks are stored?
  API-->>App: missing chunks, and a chunk to prove (if any are stored)
  App->>API: put each missing chunk
  API->>R2: store chunk, if its hash matches
  App->>API: commit (proof, wrapped key and name)
  API->>R2: read the challenged chunk, check the proof
  API-->>App: linked
```

- **Chunks.** A file is cut into 4 MiB chunks. Each is encrypted with AES-256-GCM. The chunk's place (its index and the chunk count) is bound in, so chunks cannot be reordered and a file cannot be cut short.
- **The key comes from the file.** The key is HKDF-SHA-256 over the SHA-256 of the plain file. The same file therefore encrypts to the same chunks whoever sends it, which is what lets the server keep one copy. Anyone who could derive the key already has the file.
- **What the server stores.** Each encrypted chunk is an object in the `FILES` bucket, named by its own SHA-256, which the server checks on arrival. A stored file (`file_blob`) is its size and the list of chunk hashes; its name (`ref`) is a hash over those.
- **What the account stores.** A link (`account_file`) from the account to the stored file, with `info_enc`: the file's key, name and plain hash, encrypted with the account's own key, exactly as `profile.secrets_enc` is.
- **Proof of holding the file.** When any chunk is already stored, `begin` answers with a chunk index and a fresh nonce. `commit` must carry SHA-256 over the nonce and that encrypted chunk. Only someone holding the file can produce the chunk. A wrong answer ends the upload; the nonce is not offered again.
- **Limits.** 150 MB a file and 500 MB an account, checked at `begin` and again at `commit`. A replaced file is not counted twice.
- **Removal.** Removing a link, replacing a file, or deleting the account drops the stored file and its chunks once no account links to it.

## Routes

All need a signed-in session; the list and the chunk read also take a handheld's device token. All but the list answer `503 unavailable` where no bucket is bound.

| Route | What it does |
|---|---|
| `GET /api/files` | The account's links |
| `POST /api/files/:id/begin` | Say what the file is; learn what is missing and what to prove |
| `PUT /api/files/:id/chunks/:index` | One encrypted chunk of a begun upload |
| `POST /api/files/:id/commit` | Link the file to the account |
| `GET /api/files/:id/chunks/:index` | One encrypted chunk of a linked file |
| `DELETE /api/files/:id` | Remove the link |

## In the app

- An own-file app's APK is kept under the id `apk-<catalog id>`.
- Choosing a file under the app's own row in the app list sends it. The row says where the file stands: kept in the account, or only on this PC and why.
- When a setup names an own-file app whose file is not on this PC, the plan treats the account's copy as chosen, and the copy is fetched into the app's own folder when the setup runs.
- Clearing the file removes it from the account.
- A picture for one of Cocoon's two screens is kept under `cocoon-` plus the first 32 hex characters of its SHA-256, and the profile names it (`cocoonBackgroundFiles`).
- The app on a handheld reads the list and the chunks with its device token. It is given the files' keys by the phone that signs it in (`docs/v2/design-android-app-account.md`, "Files kept in the account").

## What the server can still learn

- Which accounts hold the same file (they link to the same `ref`), and each file's size.
- Whether an account holds one particular file, but only by comparing against a copy of that file. This is the cost of a key made from the file's contents: whoever has the file can make the same key.
- Not the file name, and not the contents of a file it has no copy of.

## Trade-offs taken

- **Shared copies over per-account ciphertext.** Encrypting each account's copy with its own key would hide which accounts share a file, and would store every copy. One copy was chosen.
- **A begun upload that is never committed leaves chunks behind.** They are named by hash and reused if the upload is begun again. Nothing clears the rest yet, and they are not counted against the account, so a signed-in account could fill the bucket this way. A sweep of chunks no stored file names is needed before production.
- **Removing the last link races with adding a new one.** A stored file is dropped when no account links to it. An account linking to it in the same moment could be left with a link to chunks that are gone; its next fetch fails and the file has to be chosen again.
- **A picture no profile names is not cleared.** Pictures are kept under an id made from their contents, so removing one from a profile cannot tell whether another profile still names it.

## Where the code is

| Part | File |
|---|---|
| Chunk encryption, key, names, proof, limits | `packages/core/src/account-files.ts` |
| Send and receive | `packages/core/src/account-file-transfer.ts` |
| API client | `packages/core/src/cloud-api.ts` |
| Routes | `packages/api/src/files/routes.ts` |
| Tables | `packages/api/migrations/0008_account_files.sql` |
| App: keep, forget, fetch | `packages/app/src/main/account-apks.ts` |
