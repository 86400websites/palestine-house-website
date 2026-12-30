/* Splits one streamed model reply into the visible answer and the trailing
   JSON carrying the memory update and optional reply choices (EP1).

   The assistant writes its reply, then a line holding UPDATE_MARKER, then a
   JSON object. Text streams to the partner as it arrives, EXCEPT anything
   that could be the start of internal data: that part is held back until the
   next chunk proves it is ordinary prose. Models restyle the marker, so what
   counts as internal is decided by the tolerant rules in internal-data.ts,
   not by one exact string. Once internal data starts, the rest is collected
   and examined at the end; prose after the block is returned as the tail.

   One request per turn: the reply and the structured update come from the
   same model call, so there is no second "extract the facts" request. */

import { heldLength, internalStart, splitInternalData } from "./internal-data";

export const UPDATE_MARKER = "<<<PH_PLAN_UPDATE>>>";

export class StreamSplitter {
  private pending = "";
  private internal = "";
  private visible = "";
  private inInternal = false;

  /* Feed a chunk; returns the text that is now safe to show. */
  push(chunk: string): string {
    if (this.inInternal) {
      this.internal += chunk;
      return "";
    }
    const combined = this.pending + chunk;
    const at = internalStart(combined);
    if (at !== -1) {
      this.inInternal = true;
      this.internal = combined.slice(at);
      this.pending = "";
      return this.emit(combined.slice(0, at));
    }
    const keep = heldLength(combined);
    this.pending = combined.slice(combined.length - keep);
    return this.emit(combined.slice(0, combined.length - keep));
  }

  /* End of stream: settle held-back text and read the collected data. */
  finish(): { tail: string; visibleText: string; updateJson: string | null; inlineChoices: string[] } {
    const held = this.inInternal ? this.internal : this.pending;
    const split = splitInternalData(held);
    this.pending = "";
    this.internal = "";
    let tail = "";
    // Held text that proved ordinary keeps its own spacing.
    if (split.updateText === null && !split.inlineChoices.length) tail = this.emit(held.trimEnd());
    else if (split.visible) tail = this.emit(this.visible.trim() ? `\n\n${split.visible}` : split.visible);
    return {
      tail,
      visibleText: splitInternalData(this.visible).visible,
      updateJson: split.updateText,
      inlineChoices: split.inlineChoices,
    };
  }

  get shownSoFar(): string {
    return this.visible;
  }

  private emit(text: string): string {
    this.visible += text;
    return text;
  }
}
