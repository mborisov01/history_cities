// UI of the travel events: the event card and the travel journal.

import type { Choice, Effect, JourneyEvent } from "../data/events";
import type { JournalEntry } from "../game/story";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** Effects as a short line: "−1 🍞 · +3 💧 · +1 ден". */
export function effectText(e: Effect | undefined) {
  if (!e) return "";
  const n = (v: number) => (v > 0 ? `+${v}` : `−${-v}`);
  const parts: string[] = [];
  if (e.gold) parts.push(`${n(e.gold)} 🪙`);
  if (e.food) parts.push(`${n(e.food)} 🍞`);
  if (e.water) parts.push(`${n(e.water)} 💧`);
  if (e.xp) parts.push(`${n(e.xp)} XP`);
  if (e.days) parts.push(`+${e.days} ${e.days === 1 ? "изгубен ден" : "изгубени дни"}`);
  if (e.advance) parts.push("⏩ напред по пътя");
  if (e.rumor) parts.push("🗺️ ново място на картата");
  return parts.join(" · ");
}

/** A modal card with an event and its choices; after choosing — the result and "Continue". */
export class EventCard {
  private backdrop = el("div", "event-backdrop");
  private card = el("div", "event-card");

  constructor() {
    this.backdrop.hidden = true;
    this.backdrop.append(this.card);
    document.body.append(this.backdrop);
  }

  get isOpen() {
    return !this.backdrop.hidden;
  }

  /**
   * Shows the event. blocked(choice) gives the reason a choice is unavailable (or null);
   * choose(choice) applies it and returns extra lines to show (e.g. the rumor); done() — after "Continue".
   */
  show(ev: JourneyEvent, day: number, blocked: (c: Choice) => string | null, choose: (c: Choice) => string[], done: () => void) {
    const head = el("div", "event-head");
    head.append(el("span", "event-icon", ev.icon), el("div", "event-day", `Ден ${day}`));
    const title = el("h2", undefined, ev.title);
    const text = el("p", "event-text", ev.text);
    const choices = el("div", "event-choices");
    for (const c of ev.choices) {
      const reason = blocked(c);
      const b = el("button", "event-choice");
      b.textContent = c.label;
      if (reason) {
        b.disabled = true;
        b.append(el("small", undefined, ` (${reason})`));
      }
      b.addEventListener("click", () => {
        const extra = choose(c);
        const result = el("div", "event-result");
        result.append(el("p", undefined, c.result));
        for (const line of extra) result.append(el("p", "event-extra", line));
        const fx = effectText(c.effect);
        if (fx) result.append(el("div", "event-effects", fx));
        if (c.journal) result.append(el("div", "event-journal", `📖 ${c.journal}`));
        const next = el("button", "event-continue", "Продължи");
        next.addEventListener("click", () => {
          this.backdrop.hidden = true;
          done();
        });
        result.append(next);
        choices.replaceWith(result);
        next.focus();
      });
      choices.append(b);
    }
    this.card.replaceChildren(head, title, text, choices);
    this.backdrop.hidden = false;
  }
}

/** The travel journal: everything learnt on the road, by day. */
export class Journal {
  private backdrop = el("div", "event-backdrop");
  private card = el("div", "event-card journal-card");

  constructor() {
    this.backdrop.hidden = true;
    this.backdrop.append(this.card);
    this.backdrop.addEventListener("click", (e) => {
      if (e.target === this.backdrop) this.close();
    });
    document.body.append(this.backdrop);
  }

  get isOpen() {
    return !this.backdrop.hidden;
  }

  open(entries: JournalEntry[]) {
    const close = el("button", "journal-close", "×");
    close.addEventListener("click", () => this.close());
    const list = el("div", "journal-list");
    if (!entries.length) list.append(el("p", "journal-empty", "Дневникът е празен. Тръгни на път — събитията по пътя ще го напълнят."));
    for (const e of [...entries].reverse()) {
      const row = el("div", "journal-entry");
      row.append(el("b", undefined, `Ден ${e.day}`), el("span", undefined, e.text));
      list.append(row);
    }
    this.card.replaceChildren(close, el("h2", undefined, "📖 Дневник на пътешественика"), list);
    this.backdrop.hidden = false;
  }

  close() {
    this.backdrop.hidden = true;
  }
}
