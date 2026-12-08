import { catalogApp } from "@bootible/core/browser";
import { deckState } from "./config";

// The remote-access tools on a SteamOS handheld that are not plain Flatpak
// installs. Each has ONE switch, shown on the Access screen and in the apps list:
// both read and write the state named here, so they can never disagree.
// (Moonlight is a Flatpak: its row in the list and its Access switch already
// share the app selection.)

export interface DeckAccessTool {
  id: string;
  /** Its name in the apps list. */
  label: string;
  /** The category it is listed under. */
  category: string;
  on(): boolean;
  set(on: boolean): void;
}

const named = (id: string, fallback: { label: string; category: string }) => {
  const app = catalogApp(id);
  return { label: app?.name ?? fallback.label, category: app?.category ?? fallback.category };
};

export const deckAccessTools: readonly DeckAccessTool[] = [
  {
    id: "sunshine",
    ...named("sunshine", { label: "Sunshine (server)", category: "Streaming" }),
    on: () => deckState.sunshine.enabled,
    set: (on) => {
      deckState.sunshine = { ...deckState.sunshine, enabled: on };
    },
  },
  {
    id: "tailscale",
    ...named("tailscale", { label: "Tailscale", category: "Network" }),
    on: () => deckState.tailscale,
    set: (on) => {
      deckState.tailscale = on;
    },
  },
];
