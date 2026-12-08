# How Windows derives a local username from a Microsoft account email

**Claude Code handoff · 8 December 2026**

For a new personal Microsoft account profile using the default name, **`doc.johnson@live.com` produces the first candidate `docjo`**. Windows drops the period and continues reading until it has collected five eligible UTF-16 code units. Underscores and hyphens both count.

## Task for Claude Code

Find where the app derives a Windows username from an email address. Use the reference function below or port its behavior into the existing helper. Preserve the project's public interface where possible, and port the test vectors into its existing test framework. Keep the result nullable (or use the project's equivalent “unavailable” result) and describe it as a **suggested local username**. If the app already knows the actual account name or profile path, use that value.

The input is the canonical sign-in email for a **personal Microsoft account**. Email validation and resolving aliases belong upstream. There is no need to download a DLL at application runtime. All the code and test data Claude needs are included here.

## What the app should produce

| Sign-in email | First candidate | Reason |
|---|---|---|
| `doc.johnson@live.com` | `docjo` | Skip the dot and continue with `j`, then `o`. |
| `doc_johnson@live.com` | `doc_j` | The underscore occupies position four. |
| `doc-johnson@live.com` | `doc-j` | The hyphen occupies position four. |
| `doc+johnson@example.test` | `docjo` | Drop only the plus sign. Continue through the tag. |
| `o'brien@example.test` | `o'bri` | The apostrophe counts. |
| `DOC.Johnson@example.test` | `DOCJo` | The routine preserves the spelling it receives. |
| `ab@example.test` | `ab` | A short name stays short. |
| `CON.user@example.test` | `CON_u` | The reserved-name check changes this dot to an underscore. |
| `NUL.user@example.test` | `NULus` | The dotted-prefix table omits `NUL.`. |
| `++@example.test` | `null` from the helper | Windows needs its random fallback. |

## Algorithm

1. Take the text before the **first** `@`. Use the casing supplied by the identity provider. The routine has no lowercasing step. A typed alias or capitalization may differ from the canonical spelling Windows received.
2. Check the **entire** local part against the reserved-name tables, case-insensitively. For an exact match to `AUX`, `CON`, `NUL`, `PRN`, `COM1`–`COM9`, or `LPT1`–`LPT9`, append an underscore. For a name beginning with any of those tokens followed by a dot, replace that first dot with an underscore. The dotted rule applies to every listed token **except `NUL`**.
3. Scan left to right. Skip U+0001 through U+001F, ASCII space (U+0020), and each character on the following line. The characters are adjacent. There is one literal backslash.

   ```text
   ,"/\[]:|<>+=;?*.
   ```

4. Copy every other UTF-16 code unit unchanged. Stop after five copied units or at the end of the local part. Length is measured after filtering. U+0000 terminates native strings and falls outside the wrapper's input contract.
5. Return the candidate if any units survived. An empty result or a candidate rejected on that PC can lead Windows to generate a random suffix. An email alone cannot reproduce the suffix. Return `null` when the filter gives an empty result.

For standard unquoted email punctuation, the dot, asterisk, plus, slash, equals, question mark and vertical bar are skipped. Exclamation, hash, dollar, percent, ampersand, apostrophe, hyphen, caret, underscore, backtick, braces and tilde count. Provider signup rules can impose a narrower character set. [Email syntax, RFC 5322 §3.2.3](https://www.rfc-editor.org/rfc/rfc5322#section-3.2.3)

## Reference implementation

Save this block as `windows-msa-username.mjs` for a standalone run. The string literal doubles the backslash for JavaScript. The loop uses UTF-16 indexing deliberately. In a UTF-8 language, counting bytes or Unicode scalar values will disagree with Windows on some non-ASCII input.

```js
export function windowsMsaUsernameCandidate(email) {
  if (typeof email !== "string") throw new TypeError("Expected an email string");
  const at = email.indexOf("@");
  if (at < 1 || at === email.length - 1 || email.includes("\0")) {
    throw new RangeError("Expected a Microsoft account sign-in email");
  }

  let local = email.slice(0, at);
  // Windows checks the complete local part for DOS device names before filtering.
  if (/^(?:aux|com[1-9]|con|lpt[1-9]|nul|prn)$/i.test(local)) {
    local += "_";
  } else {
    // The dotted-prefix table in this build omits NUL.
    local = local.replace(/^(aux|com[1-9]|con|lpt[1-9]|prn)\./i, "$1_");
  }

  const excluded = ' ,"/\\[]:|<>+=;?*.';
  let candidate = "";
  // Index UTF-16 code units, just as the Windows routine indexes WCHARs.
  for (let i = 0; i < local.length && candidate.length < 5; i++) {
    if (local.charCodeAt(i) > 0x1f && !excluded.includes(local[i])) {
      candidate += local[i];
    }
  }
  return candidate || null;
}
```

## Verification and public sources

I compared the reference function with the x64 naming routine in Windows 11 **`lsasrv.dll` version `10.0.26100.10068`**. The routine and its reserved-name preprocessor ran in an emulator. The harness supplied the string and memory services and made the candidate-availability callback succeed. All **179 input/output comparisons** matched. This verifies candidate generation in that build. Real sign-in, custom names, account collisions, and final profile creation were outside that run. I also checked the five-unit fallback and exclusion string in Windows 10 `lsasrv.dll` version `10.0.19041.84`.

| What Claude needs to check | Where to look |
|---|---|
| How a default name reaches account creation | In `UserOperationsImpl::CompleteUserConnectionSteps`, Windows setup passes the identity with an empty requested local name on the default path. [CloudExperienceHostBroker.dll](https://msdl.microsoft.com/download/symbols/cloudexperiencehostbroker.dll/709493BF60000/cloudexperiencehostbroker.dll) · [Matching symbols](https://msdl.microsoft.com/download/symbols/CloudExperienceHostBroker.pdb/026E1D590EBD26352DC05E726F4A51341/CloudExperienceHostBroker.pdb) |
| How the identity is forwarded | `CConnectedUserStore::CreateConnectedUser` forwards the identity and optional requested local name separately. [IdStore.dll](https://msdl.microsoft.com/download/symbols/idstore.dll/AD3126E42c000/idstore.dll) · [Matching symbols](https://msdl.microsoft.com/download/symbols/IdStore.pdb/B15D59096D6A46A8E0CE2101CFBD77A41/IdStore.pdb) |
| Where the five-character limit, exclusions, reserved names, and fallback live | Inspect `LsapCreateConnectedAccountInSam`, `LsapSanitizeSAMName`, `LsapFileSystemReservedNameCheck`, and `LsapGetRandomSuffix`. The account-creation function passes a limit of 5 for the email identity. [Windows 11 lsasrv.dll](https://msdl.microsoft.com/download/symbols/lsasrv.dll/5C0CD2B91dc000/lsasrv.dll) · [Matching symbols](https://msdl.microsoft.com/download/symbols/lsasrv.pdb/56CB58222113FD25B37A245F5C115CA11/lsasrv.pdb) · [Microsoft symbol-server guide](https://learn.microsoft.com/en-us/windows-hardware/drivers/debugger/microsoft-public-symbols) |
| Why an actual profile folder may have a different name | Newer Windows 11 setup allows a user to select a folder name. If the app needs an existing profile's actual directory, use the target user's token and the documented profile API. [Windows setup release note](https://support.microsoft.com/en-us/servicing/os/windows-11/2026/05/may-26-2026-kb5089573-os-builds-26200-8524-and-26100-8524-preview) · [GetUserProfileDirectoryW](https://learn.microsoft.com/en-us/windows/win32/api/userenv/nf-userenv-getuserprofiledirectoryw) |

The Windows 11 DLL tested has SHA-256 `faa5523191c2ddca765107102ee9884f30807d3847944c8d1f66ede45cf50444`.

## Runnable acceptance tests

Save the following block as `windows-msa-username.test.mjs` beside the reference module and run `node windows-msa-username.test.mjs`. It exercises the same 179 inputs used for the binary comparison, plus three wrapper checks. Several fixtures use synthetic strings to isolate the filter. The Unicode fixture with `\ud83d` deliberately expects a lone high surrogate at the five-unit boundary.

```js
import assert from "node:assert/strict";
import { windowsMsaUsernameCandidate as predict } from "./windows-msa-username.mjs";

let compared = 0;
function check(input, expected) {
  assert.equal(predict(input), expected, JSON.stringify(input));
  compared++;
}

// 125 inputs: place each code unit U+0001 through U+007E between ab and cdef.
// @ is the delimiter. The numeric list records the observed printable exclusions.
const skippedPrintable = new Set([32, 34, 42, 43, 44, 46, 47, 58, 59, 60, 61, 62, 63, 91, 92, 93, 124]);
for (let n = 1; n <= 126; n++) {
  if (n === 64) continue;
  const ch = String.fromCharCode(n);
  const expected = n < 32 || skippedPrintable.has(n) ? "abcde" : "ab" + ch + "cd";
  check("ab" + ch + "cdef@example.test", expected);
}

// Ten examples covering the ordering of operations, case, digits and Unicode.
for (const [email, expected] of [
  ["doc.johnson@example.test", "docjo"],
  ["doc_johnson@example.test", "doc_j"],
  ["doc-johnson@example.test", "doc-j"],
  ["doc+johnson@example.test", "docjo"],
  ["o'brien@example.test", "o'bri"],
  ["DOC.Johnson@example.test", "DOCJo"],
  ["ab@example.test", "ab"],
  ["\u00e9clair@example.test", "\u00e9clai"],
  ["abcd\ud83d\ude00z@example.test", "abcd\ud83d"],
  ["abcd3@example.test", "abcd3"],
]) check(email, expected);

// 22 reserved names, each tested bare and followed by ".user".
for (const [local, bare, dotted] of [
  ["AUX", "AUX_", "AUX_u"],
  ["CON", "CON_", "CON_u"],
  ["NUL", "NUL_", "NULus"],
  ["PRN", "PRN_", "PRN_u"],
  ["COM1", "COM1_", "COM1_"],
  ["COM2", "COM2_", "COM2_"],
  ["COM3", "COM3_", "COM3_"],
  ["COM4", "COM4_", "COM4_"],
  ["COM5", "COM5_", "COM5_"],
  ["COM6", "COM6_", "COM6_"],
  ["COM7", "COM7_", "COM7_"],
  ["COM8", "COM8_", "COM8_"],
  ["COM9", "COM9_", "COM9_"],
  ["LPT1", "LPT1_", "LPT1_"],
  ["LPT2", "LPT2_", "LPT2_"],
  ["LPT3", "LPT3_", "LPT3_"],
  ["LPT4", "LPT4_", "LPT4_"],
  ["LPT5", "LPT5_", "LPT5_"],
  ["LPT6", "LPT6_", "LPT6_"],
  ["LPT7", "LPT7_", "LPT7_"],
  ["LPT8", "LPT8_", "LPT8_"],
  ["LPT9", "LPT9_", "LPT9_"],
]) {
  check(local + "@example.test", bare);
  check(local + ".user@example.test", dotted);
}
assert.equal(compared, 179);

// Wrapper behavior for an entirely filtered name and malformed input.
assert.equal(predict("++@example.test"), null);
assert.throws(() => predict("@example.test"), RangeError);
assert.throws(() => predict(""), RangeError);
console.log("Passed 179 Windows comparisons and 3 wrapper checks.");
```
