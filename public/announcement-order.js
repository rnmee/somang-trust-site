"use strict";
const redirects = {
  "featured-h": "featured-ekg.html",
  "ekg-2026-11-25-road-to-browning": "corps-grok.html#ekg-2026-11-25-road-to-browning",
  "ekg-2026-11-12-bozeman-apex-refresh": "mee.html#ekg-2026-11-12-bozeman-apex",
  "ekg-2026-11-06-benefis-evidence-review": "corps-astra.html#ekg-2026-11-06-benefis-evidence-review"
};
const oldAnchor = location.hash.slice(1);
if (Object.hasOwn(redirects, oldAnchor)) location.replace(redirects[oldAnchor]);
else if (/^(ekg-2026-11-02-(how-we-work-with-ai|federal-compliance|cursor-on-the-record)|ekg-works-(R-[123]|cursor))$/.test(oldAnchor)) {
  location.replace("ekg-archive.html#" + oldAnchor);
}
const newsList = document.querySelector(".announcements");
if (newsList) {
  const cards = [...newsList.querySelectorAll(":scope > [data-date]")];
  const ordered = [...cards].sort((a, b) => b.dataset.date.localeCompare(a.dataset.date));
  if (ordered.some((card, i) => card !== cards[i])) newsList.append(...ordered);
}
