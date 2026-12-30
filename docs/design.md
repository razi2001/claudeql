# Design

The rules of the web app. They keep it calm and honest; a change that breaks one needs a reason in its pull request.

## Two kinds of place

- **The graph** (`#/home…`): projects, skills, people and campaigns as dots. It never reloads while you move in it. The note at the right says what the open dot is.
- **A page** (every other address): one thing, or an exact list.

Around both: the **tree** at the left, the **bar** on top, the **Claude line** at the foot. There is no second menu.

Zoom is the way in. Scrolling in, a click and Enter in the tree lead to the same place; scrolling out, Esc and a click on nothing go one level out.

Never write an address by hand. Use `hrefOf` (`web/world.mjs`) or the `href` of a graph node. An old address keeps working: when one changes, give it a line in `aliasOf` (`web/routes.mjs`) and in `test/routes.test.mjs`.

## Less on the screen

- Show the big things first and the rest when somebody goes there.
- One figure, one chart, one list in a note, two lists at most. At most two buttons, and one primary button on a page. The rest goes in the "…" menu.
- Only the thing under the pointer answers. Nothing else moves, dims or jumps.
- Remove a word before you add one. A label that repeats the title goes.
- Names are short: `fix-flaky-tests`, not `team:fix-flaky-tests skill`. The full name is in the tooltip, and stays where two would look the same.

## Honest numbers

- A figure says its unit and its period. An estimate is called an estimate.
- A change is said in dollars and days: `+$812`, `was $402`, `every hour since 26 Nov`. No percent, no arrow, no red or green: more is not always worse.
- `web/story.mjs` alone judges what moved, and says it. `test/one-truth.test.mjs` asks every place the same and fails when two disagree.
- When nothing is known of the period before, say so or say nothing. Do not show 0.
- Nobody is ranked, and of other people nothing is compared.
- Tree, graph and note read the same data (`web/store.mjs`), so they cannot disagree. Do not fetch a second copy.
- An empty period, a failed load and a thing that is gone each get one line and one way out.

## The look

Matte and flat: hairlines, neutral greys, one violet accent. No glass, gradient, gloss or pastel, and no shadow on content. Only menus and dialogs have a shadow. Sections are parted by hairlines, not put in boxes.

All colours are tokens in `web/style.css` `:root`, written once for light and dark with `light-dark()`. Never write a colour in a component.

| Token | For |
| --- | --- |
| `--bg`, `--panel`, `--raise` | the page, side panels, menus and fields |
| `--line`, `--line-2`, `--line-3` | a hairline, the edge of a control, its hover |
| `--strong`, `--ink`, `--muted`, `--faint` | titles and figures, text, second words, third words |
| `--acc`, `--acc-ink`, `--acc-soft` | the open place, links, the one primary button |
| `--good`, `--bad`, `--warn` | an answer that is good or bad, what failed, what waits. Never a change of cost, never decoration |
| `--k-project`, `--k-skill`, `--k-server`, `--k-person`, `--k-routine`, `--k-model`, `--k-campaign`, `--k-view` | the kind of a thing, the same colour everywhere |

Text is 13px on 20px, sized in `rem` so that the browser's text size counts. Weights are 400, 550 and 600. Corners are 5 to 8px. A row is 26px in the tree and 32px in a note, larger for a finger.

Panels move in 180ms. Pages do not slide. With reduced motion, the graph jumps and nothing glides. When nothing moves, no code runs.

## The picture to share

**Share** draws with the painter of the graph, so a change to the look of the graph changes the picture too. What only a picture asks of the painter goes into its `still`. Its own are the facts and every word (`web/share.mjs`), the places of the dots (`web/share-layout.mjs`) and those of the words (`web/share-draw.mjs`).

A name leaves `web/share.mjs` only while its switch is on. The sentence at the foot comes from fixed rules. When none of them holds, there is none.

## Everybody can use it

- The canvas is hidden from screen readers. The tree is the way for the keyboard: one Tab stop, arrows, Home, End, a letter to jump.
- Every control has a name and a visible focus.
- Under 900px the tree is a drawer and the note is a sheet. A target for a finger is 44px high.
- Check light, dark, 375px and 1440px.

## Words

Plain and short, as in these docs. Say what to do next in an error. No exclamation marks. A button is a verb: "Turn on", "Add to view".

## Before you send a change

1. `npm test`. `test/preload.test.mjs` fails when `web/index.html` does not preload a new module that it should.
2. On localhost, open the graph and run `lab.check()` in the console. It says in words what is wrong on the page.
3. Look at it in light and in dark, wide and at 375px.
