/**
 * Theme switch: light (default), dark or system.
 * - "system" follows the device setting live.
 * - The choice is remembered on this device only (localStorage; storage can be
 *   blocked, so every access is wrapped).
 * index.html applies the saved choice before first paint to avoid a flash.
 */
export type Mode = "system" | "light" | "dark";
const KEY = "theme";
const dark = window.matchMedia("(prefers-color-scheme: dark)");

function saved(): Mode {
  try {
    const v = localStorage.getItem(KEY);
    return v === "dark" || v === "system" ? v : "light";
  } catch {
    return "light";
  }
}

function apply(mode: Mode) {
  const root = document.documentElement;
  if (mode === "system") delete root.dataset.theme;
  else root.dataset.theme = mode;
  const isDark = mode === "dark" || (mode === "system" && dark.matches);
  // Colours the browser bar on phones.
  document.getElementById("theme-color")?.setAttribute("content", isDark ? "#0b1622" : "#1060b0");
  document.querySelectorAll<HTMLButtonElement>(".theme button").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.mode === mode)),
  );
}

export function initTheme() {
  let mode = saved();
  apply(mode);
  document.querySelectorAll<HTMLButtonElement>(".theme button").forEach((b) =>
    b.addEventListener("click", () => {
      mode = b.dataset.mode as Mode;
      try {
        localStorage.setItem(KEY, mode);
      } catch { /* private mode: the choice lasts until reload */ }
      apply(mode);
    }),
  );
  // In system mode, follow the device when it switches (for example at sunset).
  dark.addEventListener("change", () => { if (mode === "system") apply("system"); });
}
