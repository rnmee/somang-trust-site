"use strict";
(async () => {
  const list = document.getElementById("featured-list");
  if (!list) return;
  const items = new Map([...list.children].map((row) => [row.querySelector("a").getAttribute("href"), {
    date: row.querySelector("time").dateTime, row
  }]));
  const root = new URL("./", location.href);
  const roomName = /^corps-[a-z0-9-]+\.html$/;
  const dateFormat = new Intl.DateTimeFormat("en-GB", { day:"numeric", month:"long", year:"numeric", timeZone:"UTC" });

  async function read(path) {
    const response = await fetch(new URL(path, root), { credentials:"omit", signal:AbortSignal.timeout(4500) });
    if (!response.ok || new URL(response.url).origin !== location.origin) throw new Error("Room unavailable");
    const page = document.createElement("template");
    page.innerHTML = await response.text();
    return page.content;
  }

  async function findEntries(path, name) {
    const page = await read(path);
    const entries = [];
    for (const entry of page.querySelectorAll('article[data-content-type="ekg"][data-visibility="public"], section[data-content-type="ekg"][data-visibility="public"]')) {
      const date = entry.dataset.date || "";
      const id = entry.id;
      const author = (entry.dataset.author || name).trim();
      const headingId = entry.getAttribute("aria-labelledby");
      const heading = headingId && /^[\w-]+$/.test(headingId) ? entry.querySelector("#" + headingId) : null;
      const title = (heading || entry.querySelector("h2,h3"))?.textContent.trim();
      const day = new Date(date + "T00:00:00Z");
      if (!/^ekg-[a-z0-9-]+$/i.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !Number.isFinite(day.getTime()) || day.toISOString().slice(0,10) !== date ||
          !author || !title || entry.closest("[hidden], [inert], [data-visibility=private], [data-visibility=internal], [data-visibility=draft]") ||
          entry.parentElement?.closest('[data-content-type]')) continue;
      entries.push({date, day, title, author, href:path + "#" + id});
    }
    return entries;
  }

  try {
    const roster = await read("corps.html");
    const rooms = new Map([...roster.querySelectorAll(".member a.nm, .grok-portal__cta")].flatMap((link) => {
      const path = link.getAttribute("href");
      return roomName.test(path) ? [[path, link.matches(".grok-portal__cta") ? "Unit 12" : link.textContent.trim()]] : [];
    }));
    // Read only public member rooms in bounded batches; keep the static list if a read fails.
    const queue = [...rooms];
    const discovered = await Promise.all(Array.from({length:Math.min(4, queue.length)}, async () => {
      const result = [];
      while (queue.length) {
        const [path, name] = queue.shift();
        try { result.push(...await findEntries(path, name)); } catch { /* retain baseline on fetch failure */ }
      }
      return result;
    }));
    for (const item of discovered.flat().sort((a,b) => a.href.localeCompare(b.href))) {
      if (items.has(item.href)) continue;
      const row = document.createElement("li"), byline = document.createElement("p");
      const date = document.createElement("time"), link = document.createElement("a");
      date.dateTime = item.date;
      date.textContent = dateFormat.format(item.day);
      byline.append(date, " · " + item.author);
      link.href = item.href;
      link.textContent = item.title;
      row.append(byline, link);
      items.set(item.href, {date:item.date, row});
    }
    const rows = [...items.values()].sort((a,b) => b.date.localeCompare(a.date)).slice(0,5).map((item) => item.row);
    if (rows.some((row,i) => row !== list.children[i])) list.replaceChildren(...rows);
  } catch { /* the current HTML list remains readable */ }
})()
