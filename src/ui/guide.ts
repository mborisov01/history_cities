// Rules guide: shown on the first run and via the "❓ Правила" button.
// The numbers come from game/progress.ts — the rules stay correct if they change.

import {
  CAMEL_XP,
  HORSE_MESOPOTAMIA_CITIES,
  KNOWLEDGE_TO_UNLOCK,
  MAX_XP_BONUS,
  SPEED_PER_XP,
  TRANSPORT,
  XP_PER_ANSWER,
  XP_PER_CITY,
  XP_PER_ERA,
  GOLD_PER_QUEST,
  START_GOLD,
  SHOP,
  HUNGRY_FACTOR,
  THIRSTY_FACTOR,
} from "../game/progress";
import { ROAD_STYLES } from "../world/roads";
import { ENTER_KM, HIDDEN_PLACES, SEE_KM, SENSE_KM } from "../data/hiddenPlaces";
import { REFILL_TO, SETTLEMENT_GOLD, WELL_WATER, XP_PER_DISCOVERY } from "../game/progress";

const SEEN_KEY = "history-cities:guide-seen";
const t = (k: keyof typeof TRANSPORT) => `${TRANSPORT[k].icon} ${TRANSPORT[k].name.toLowerCase()} (${TRANSPORT[k].baseKmS} км/с)`;
const kbd = (k: string) => `<kbd>${k}</kbd>`;

const PAGES: { icon: string; title: string; html: string }[] = [
  {
    icon: "🌍",
    title: "Пътешествие през историята",
    html: `
      <p>Ти си пътешественик в <b>Месопотамия, около 2750 г. пр.н.е.</b> — до първите градове в света.</p>
      <p>Обикаляй древните градове, научи историята им, изпълнявай поръчки на търговци и придвижвай се
      във времето — епоха след епоха, чак до <b>2000 г.</b></p>
      <p>С напредъка сменяш и превозното средство: от пеш през камила и кон до кораби, влак, автомобил и самолет.</p>
      <p>Светът е скрит в <b>мъгла</b> — разкрива се около теб, докато пътуваш.</p>`,
  },
  {
    icon: "🎮",
    title: "Управление",
    html: `
      <ul class="guide-keys">
        <li>${kbd("↑")} ${kbd("↓")} — напред и назад</li>
        <li>${kbd("←")} ${kbd("→")} — завой</li>
        <li>${kbd("Shift")} — по-бързо</li>
        <li><b>Ляв бутон + влачене</b> — разглеждаш картата свободно</li>
        <li><b>Десен бутон + влачене</b> — въртиш и накланяш изгледа</li>
        <li><b>Колелце</b> — по-високо или по-ниско</li>
        <li><b>Двоен клик</b> или стрелка — камерата се връща при теб</li>
        <li><b>Клик върху компаса</b> — северът нагоре</li>
      </ul>`,
  },
  {
    icon: "🏛️",
    title: "Градове и XP",
    html: `
      <p>Градовете са <b>квадратчета с имена</b> на картата. Стъпи в квадратчето — ще се отвори прозорец
      с историята на града.</p>
      <ul>
        <li><b>+${XP_PER_CITY} XP</b> за всеки нов град</li>
        <li><b>+${XP_PER_ERA} XP</b> за първия град в нова епоха</li>
        <li>Посетените градове стават <span class="guide-green">зелени</span>.</li>
      </ul>
      <p>Всяка точка XP те прави с <b>${Math.round(SPEED_PER_XP * 100)}% по-бърз</b> (до ×${MAX_XP_BONUS}).</p>`,
  },
  {
    icon: "📜",
    title: "Знание и епохи",
    html: `
      <p>Във всеки град има <b>въпрос с 4 отговора</b> — отговорът е в описанието на града. Имаш <b>един опит</b>.</p>
      <ul>
        <li>Верен отговор: <b>+1 знание</b> и <b>+${XP_PER_ANSWER} XP</b></li>
        <li><b>${KNOWLEDGE_TO_UNLOCK} знания</b> в най-новата епоха отключват следващата 🔓</li>
      </ul>
      <p>На <b>таймлайна</b> долу вдясно сменяш епохата. На картата са само градовете от избраната епоха;
      заключените епохи са с 🔒.</p>`,
  },
  {
    icon: "🧭",
    title: "Пътуване по дни",
    html: `
      <p><b>Кликни на картата</b> — град, открито място или точка в мъглата. Ще видиш маршрута, колко дни отнема
      и колко храна и вода ще ти трябват. Натисни <b>„Тръгвам“</b> (или Enter).</p>
      <ul>
        <li>Всеки ден път харчи <b>1 🍞</b>, а ден в пустинята далеч от река — и <b>1 💧</b>.</li>
        <li>Гладен или жаден, изминаваш по-малко за ден.</li>
        <li>По пътя се случват <b>събития</b>: срещи, опасности, находки. Изборът ти има последици,
        а наученото се записва в <b>📖 Дневника</b>.</li>
        <li>Някои хора ти казват за <b>скрити места</b> — те се появяват на картата.</li>
      </ul>
      <p>Със стрелките още можеш да вървиш свободно на къси разстояния — например из града.</p>`,
  },
  {
    icon: "📦",
    title: "Задачи от търговци",
    html: `
      <p>В градовете търговци ти дават <b>поръчки</b>: „Занеси тамян до Мари“. Натисни <b>„Приемам“</b>.</p>
      <ul>
        <li><span class="guide-blue">Синята стрелка</span> на компаса сочи целта, а таблото — колко км остават.</li>
        <li>Стъпи в града-цел и получаваш наградата: <b>3 XP + 1 за всеки 250 км</b> (до 15) и <b>${GOLD_PER_QUEST} 🪙 жълтици</b>.</li>
        <li>Носиш една поръчка наведнъж; можеш да я откажеш.</li>
      </ul>`,
  },
  {
    icon: "🐪",
    title: "Превозни средства и терен",
    html: `
      <ul>
        <li>Започваш ${t("foot")}.</li>
        <li>${t("camel")} — при <b>${CAMEL_XP} XP</b></li>
        <li>${t("horse")} — след <b>${HORSE_MESOPOTAMIA_CITIES} града в Месопотамия</b> и град от епохите около <b>1000 г. пр.н.е.</b></li>
        <li>С новите епохи: ${t("train")} от 1800 г., ${t("car")} от 1900 г., ${t("plane")} от 1950 г.</li>
        <li>По вода — само с кораб: ${t("boat")}, от 1000 г. пр.н.е. ${t("galley")}, после ${t("caravel")} и ${t("steamship")}.</li>
      </ul>
      <p><b>Теренът има значение:</b> камилата е бърза в пустинята, конят — в равнините, а планините забавят всички.
      Таблото показва терена и множителя.</p>`,
  },
  {
    icon: "🛣️",
    title: "Пътища и пристанища",
    html: `
      <p><b>По пътя е най-бързо</b> — пътят отменя забавянето от терена. Пътищата следват долините и заобикалят
      планините и морето. Растат и се подобряват с епохите:</p>
      <ul>
        ${ROAD_STYLES.map((r) => `<li>${r.name} — ×${r.factor}</li>`).join("")}
      </ul>
      <p>Изминатите отсечки стават <span class="guide-green">зелени</span>.</p>
      <p><b>Не можеш да плуваш.</b> В морето влизаш само от <b>пристанище ⚓</b> (градовете на брега) — там се качваш
      на кораб. И слизаш пак само на пристанище.</p>`,
  },
  {
    icon: "🛒",
    title: "Жълтици, запаси и търговци",
    html: `
      <p>Започваш с <b>${START_GOLD} 🪙</b> и печелиш по <b>${GOLD_PER_QUEST} 🪙</b> за всяка изпълнена задача.
      В по-големите градове има <b>търговец 🛒</b>:</p>
      <ul>
        ${(Object.values(SHOP) as { name: string; icon: string; price: number; note: string }[])
          .map((it) => `<li>${it.icon} <b>${it.name}</b> — ${it.price} 🪙 (${it.note})</li>`)
          .join("")}
      </ul>
      <p>Пеш и с животно харчиш храна, а в пустинята — и вода. Без храна си ×${HUNGRY_FACTOR} по-бавен,
      без вода в пустинята — ×${THIRSTY_FACTOR}. <b>До река</b> (Нил, Ефрат, Тигър…) вода не се харчи.
      <b>В планините</b> влизаш само с екипировка — или по пътя.</p>`,
  },
  {
    icon: "🔎",
    title: "Скрити места",
    html: `
      <p>Около Месопотамия, Египет и Арабия има <b>${HIDDEN_PLACES.length} скрити места</b> встрани от пътищата —
      плюс кладенци из пустините. Не се виждат на картата, докато не ги забележиш:</p>
      <ul>
        <li>на ~${SENSE_KM} км <b>усещаш</b>, че има нещо — с посоката към него;</li>
        <li>на ~${SEE_KM} км го <b>забелязваш</b> — появява се на картата (<b>+${XP_PER_DISCOVERY} XP</b>);</li>
        <li>на ~${ENTER_KM} км <b>влизаш</b> в него.</li>
      </ul>
      <ul>
        <li>🌴 <b>Оазис</b> — напълва водата до ${REFILL_TO}; ⛺ <b>Племе</b> — храна до ${REFILL_TO}</li>
        <li>🐫 <b>Търговец</b> — вода, храна, екипировка</li>
        <li>🏘️ <b>Селище</b> — ${SETTLEMENT_GOLD} 🪙 дар; ⛲ <b>Кладенец</b> — ${WELL_WATER} 💧</li>
      </ul>`,
  },
  {
    icon: "🧭",
    title: "Готов ли си?",
    html: `
      <p>Започваш между <b>Урук</b> и <b>Ур</b>. Тръгни към Урук — на <b>северозапад</b>, само на няколко десетки км.</p>
      <p>Прочети историята му, отговори на въпроса и вземи първата си поръчка.</p>
      <p class="guide-small">Прогресът се пази автоматично. „Нова игра“ в таблото започва отначало,
      а „❓ Правила“ горе отваря този наръчник отново.</p>`,
  },
];

export class Guide {
  private root: HTMLElement;
  private page = 0;
  private onClose: (() => void) | null = null;

  constructor() {
    this.root = document.createElement("div");
    this.root.className = "guide-backdrop";
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="guide" role="dialog" aria-modal="true" aria-labelledby="guide-title">
        <button class="guide-close" title="Затвори">×</button>
        <div class="guide-icon"></div>
        <h2 id="guide-title"></h2>
        <div class="guide-body"></div>
        <div class="guide-footer">
          <button class="guide-prev">← Назад</button>
          <div class="guide-dots"></div>
          <button class="guide-next"></button>
        </div>
      </div>`;
    document.body.append(this.root);
    const $ = (s: string) => this.root.querySelector(s) as HTMLElement;
    $(".guide-close").addEventListener("click", () => this.close());
    $(".guide-prev").addEventListener("click", () => this.go(this.page - 1));
    $(".guide-next").addEventListener("click", () => (this.page === PAGES.length - 1 ? this.close() : this.go(this.page + 1)));
    this.root.addEventListener("click", (e) => e.target === this.root && this.close());
    const dots = $(".guide-dots");
    PAGES.forEach((_, i) => {
      const d = document.createElement("button");
      d.className = "guide-dot";
      d.title = PAGES[i].title;
      d.addEventListener("click", () => this.go(i));
      dots.append(d);
    });
    window.addEventListener("keydown", (e) => {
      if (!this.isOpen) return;
      if (e.code === "ArrowRight" || e.code === "Enter") (this.page === PAGES.length - 1 ? this.close() : this.go(this.page + 1));
      else if (e.code === "ArrowLeft") this.go(this.page - 1);
      else if (e.code === "Escape") this.close();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation(); // arrow keys in the guide don't move the traveller
    });
  }

  get isOpen() {
    return !this.root.hidden;
  }

  /** First run — not seen yet. */
  get firstTime() {
    try {
      return !localStorage.getItem(SEEN_KEY);
    } catch {
      return true;
    }
  }

  open(onClose?: () => void) {
    this.onClose = onClose ?? null;
    this.root.hidden = false;
    this.go(0);
    (this.root.querySelector(".guide-next") as HTMLElement).focus();
  }

  close() {
    if (!this.isOpen) return;
    this.root.hidden = true;
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      // doesn't matter
    }
    const cb = this.onClose;
    this.onClose = null;
    cb?.();
  }

  private go(i: number) {
    this.page = Math.max(0, Math.min(PAGES.length - 1, i));
    const p = PAGES[this.page];
    const $ = (s: string) => this.root.querySelector(s) as HTMLElement;
    $(".guide-icon").textContent = p.icon;
    $("#guide-title").textContent = p.title;
    $(".guide-body").innerHTML = p.html;
    ($(".guide-prev") as HTMLButtonElement).disabled = this.page === 0;
    $(".guide-next").textContent = this.page === PAGES.length - 1 ? "Да започваме! 🚀" : "Напред →";
    [...$(".guide-dots").children].forEach((d, k) => d.classList.toggle("active", k === this.page));
  }
}
