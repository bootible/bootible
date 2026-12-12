import type { Profile } from "@bootible/core";
import { session } from "../lib/session";
import { currentChoices, loadChoices } from "./saved-profiles";

// The setup page keeps a person's choices through a reload. On a handheld a
// reload is one slip of a thumb, and without this it emptied every screen and
// sent the person back to the start.
//
// The choices are kept in this browser tab only (sessionStorage): they are gone
// when the tab closes, and no other tab or site can read them. Passwords are
// never kept. After a reload the password boxes are empty and the last step
// asks for them again.

const KEY = "bootible.setup.choices";

interface Kept {
  deviceId: string;
  pickerKind: string;
  profile: Profile;
}

function storage(): Storage | null {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
}

/** Write the current choices down, without passwords. Called as the page goes. */
export function keepChoices(): void {
  const store = storage();
  if (!store) return;
  try {
    const profile = currentChoices();
    if (!profile) {
      store.removeItem(KEY);
      return;
    }
    const kept: Kept = {
      deviceId: session.deviceId,
      pickerKind: session.pickerKind,
      profile: { ...profile, secrets: {} },
    };
    store.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Storage is full or refused: a reload starts again, as it did before.
  }
}

function readKept(store: Storage): Kept | null {
  const kept: unknown = JSON.parse(store.getItem(KEY) ?? "null");
  if (!kept || typeof kept !== "object") return null;
  const { deviceId, pickerKind, profile } = kept as Partial<Kept>;
  if (typeof deviceId !== "string" || !deviceId) return null;
  if (!profile || typeof profile !== "object" || typeof profile.ui !== "object" || !profile.ui)
    return null;
  return {
    deviceId,
    pickerKind: typeof pickerKind === "string" ? pickerKind : "",
    // Whatever was written, a password never comes back from here.
    profile: { ...profile, secrets: {} },
  };
}

/** Put back what keepChoices wrote, if anything. Returns true when choices were
 *  put back. What cannot be read, or names a device the page no longer sets up,
 *  is dropped, and the page starts as new. */
export async function restoreChoices(): Promise<boolean> {
  const store = storage();
  if (!store) return false;
  try {
    const kept = readKept(store);
    if (!kept) return false;
    await loadChoices(kept.deviceId, kept.profile);
    session.pickerKind = kept.pickerKind;
    return true;
  } catch {
    session.deviceId = "";
    session.deviceName = "";
    session.deviceOs = "";
    try {
      store.removeItem(KEY);
    } catch {
      // Nothing more to do: the page starts as new.
    }
    return false;
  }
}
