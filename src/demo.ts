// Feeds a canned transcript word by word through the same onInterim/onFinal path the mic uses.
export interface Feed {
  onInterim: (alts: string[]) => void;
  onFinal: (alts: string[]) => void;
}

/** Returns a cancel function. Interims carry the text so far; the final carries the whole text. */
export function feed(text: string, h: Feed, ms = 120): () => void {
  const words = text.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  const timer = setInterval(() => {
    i++;
    if (i < words.length) {
      h.onInterim([words.slice(0, i).join(' ')]);
      return;
    }
    clearInterval(timer);
    h.onFinal([words.join(' ')]);
  }, ms);
  return () => clearInterval(timer);
}
