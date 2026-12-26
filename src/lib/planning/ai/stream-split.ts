/* Splits one streamed model reply into the visible answer and the trailing
   JSON carrying the memory update and optional reply choices (EP1).

   The assistant writes its reply, then a line holding UPDATE_MARKER, then a
   JSON object. Text streams to the partner as it arrives, EXCEPT anything
   that could be the start of the marker: the last (marker length − 1)
   characters are held back until the next chunk proves they are not. Once the
   marker is seen, everything after it is collected, never shown.

   One request per turn: the reply and the structured update come from the
   same model call, so there is no second "extract the facts" request. */

export const UPDATE_MARKER = "<<<PH_PLAN_UPDATE>>>";

export class StreamSplitter {
  private pending = "";
  private json = "";
  private visible = "";
  private inJson = false;

  /* Feed a chunk; returns the text that is now safe to show. */
  push(chunk: string): string {
    if (this.inJson) {
      this.json += chunk;
      return "";
    }
    const combined = this.pending + chunk;
    const idx = combined.indexOf(UPDATE_MARKER);
    if (idx !== -1) {
      this.inJson = true;
      this.json += combined.slice(idx + UPDATE_MARKER.length);
      this.pending = "";
      return this.emit(combined.slice(0, idx));
    }
    // Hold back the longest suffix that is a prefix of the marker.
    let keep = 0;
    for (let n = Math.min(UPDATE_MARKER.length - 1, combined.length); n > 0; n -= 1) {
      if (UPDATE_MARKER.startsWith(combined.slice(combined.length - n))) {
        keep = n;
        break;
      }
    }
    this.pending = combined.slice(combined.length - keep);
    return this.emit(combined.slice(0, combined.length - keep));
  }

  /* End of stream: flush held-back text (it was not the marker after all). */
  finish(): { tail: string; visibleText: string; updateJson: string | null } {
    const tail = this.inJson ? "" : this.emit(this.pending);
    this.pending = "";
    return {
      tail,
      visibleText: this.visible.trim(),
      updateJson: this.inJson ? this.json : null,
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
