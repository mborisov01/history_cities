// UI of the turn-based journey: the travel panel (plan / on the road), the event card and the travel journal.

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
  if (e.days) parts.push(`+${e.days} ${e.days === 1 ? "ден" : "дни"} път`);
  if (e.advance) parts.push(e.advance >= 1 ? `−${e.advance} ${e.advance === 1 ? "ден" : "дни"} път` : "по-кратък път");
  if (e.rumor) parts.push("🗺️ ново място на картата");
  return parts.join(" · ");
}

const days = (n: number) => `${n} ${n === 1 ? "ден" : "дни"}`;

/** The panel at the bottom: the planned route (go / cancel) or the journey in progress (stop). */
export class TripPanel {
  private root = el("section", "trip-panel");
  onGo = () => {};
  onCancel = () => {};
  onStop = () => {};

  constructor() {
    this.root.hidden = true;
    document.body.append(this.root);
  }

  plan(target: string, km: number, est: { days: number; food: number; water: number }, have: { food: number; water: number }, warn: string | null) {
    const lack = (need: number, has: number) => (need > has ? " lack" : "");
    this.root.replaceChildren(
      el("div", "trip-title", `🧭 Път до ${target}`),
      (() => {
        const row = el("div", "trip-stats");
        row.innerHTML =
          `<span>📏 ${Math.round(km)} км</span><span>📅 ~${days(est.days)}</span>` +
          `<span class="${lack(est.food, have.food).trim()}">🍞 ${est.food} <small>(имаш ${Math.ceil(have.food)})</small></span>` +
          `<span class="${lack(est.water, have.water).trim()}">💧 ${est.water} <small>(имаш ${Math.ceil(have.water)})</small></span>`;
        return row;
      })(),
      ...(warn ? [el("div", "trip-warn", warn)] : []),
      (() => {
        const row = el("div", "trip-buttons");
        const go = el("button", "trip-go", "Тръгвам");
        go.addEventListener("click", () => this.onGo());
        const cancel = el("button", "trip-cancel", "Отказ");
        cancel.addEventListener("click", () => this.onCancel());
        row.append(go, cancel);
        return row;
      })(),
    );
    this.root.hidden = false;
  }

  travel(target: string, day: number, dayOfTrip: number, totalDays: number) {
    const title = el("div", "trip-title", `🚶 На път към ${target}`);
    const stats = el("div", "trip-stats");
    stats.innerHTML = `<span>📅 Ден ${day}</span><span>ден ${dayOfTrip} от ~${totalDays}</span>`;
    const stop = el("button", "trip-cancel", "Спри тук");
    stop.addEventListener("click", () => this.onStop());
    const row = el("div", "trip-buttons");
    row.append(stop);
    this.root.replaceChildren(title, stats, row);
    this.root.hidden = false;
  }

  hide() {
    this.root.hidden = true;
  }

  get isOpen() {
    return !this.root.hidden;
  }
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
