// The address of one question or measure (#/i/ID) leads to its campaign, where its answers are: a link somebody kept opens what it always did.
import { u } from './ui.mjs';
import { api } from './api.mjs';
import { failInto } from './pages.mjs';

/** The campaign of each question and measure one opened: the tree lights it from the start the next time. */
export const ITEM_OF = new Map();
export async function itemPage(main, id) {
  const asked = new URLSearchParams(location.hash.split('?')[1] ?? '');
  const to = new URLSearchParams({ q: id });
  for (const k of ['theme', 'answer']) if (asked.get(k)) to.set(k, asked.get(k));
  try {
    const camp = ITEM_OF.get(id) ?? (await api(`/api/app/items/${u(id)}?days=1`)).campaign?.id;
    if (camp) ITEM_OF.set(id, camp);
    location.replace(camp ? `#/c/${u(camp)}?${to}` : '#/campaigns');
  } catch (e) {
    failInto(main, 'i', e);
  }
}
