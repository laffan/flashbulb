import type { Provider } from "./index.ts";

/** No model and no network: visible, crude changes that exercise the whole pipeline for free. */
export const simulator: Provider = {
  label: "Simulator (no AI)",
  defaultBaseUrl: "",
  needsKey: false,
  examples: {},
  editImage: (_c, r, h) => h.simulateImage(r.image, r.severity),
  async rewriteText(_c, r) {
    const words = r.text.split(/(\s+)/);
    const every = Math.max(2, Math.round(1 / Math.max(r.severity, 0.05)));
    let n = 0;
    return words
      .map((w) => (/\p{L}{3,}/u.test(w) && ++n % every === 0 ? w[0] + "…" : w))
      .join("") || r.text;
  },
};
