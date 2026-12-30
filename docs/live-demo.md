# Live demo

How to show the app to anybody: the app itself with a made-up company, without an account. Nothing in it can be changed, and nothing is kept about who looks: no cookie, no log.

```sh
npm run live
```

Open http://localhost:4350.

It opens with one question, where the money went, goes to the routine that took the most, and asks its agents why. Beside that question stands the other one, what you would cut first if Claude cost twice as much; `/#/home/usage?price=2` opens it. A click, a key or a scroll stops it, and the line at the bottom leads on from there. The story is in `demo/story.mjs`; every figure it says comes out of the answers the pages get.

The company is made again every hour, so its days always end today. It has thirteen whole weeks and the running one, and last week costs the same at every hour of a day. The names in its links stay the same.

**Share** works here too. Its picture says that the data is made up.

## On a host

The same image as the app, with another command: `node demo/server.mjs`. It takes 512 MB of memory, and needs no volume and no secret.

| Variable | Does | Default |
| --- | --- | --- |
| `PORT` | the port | `4350`; in the container `4330` |
| `CLAUDEQL_HOST` | the network address it listens on | `127.0.0.1`; in the container every one |
| `CLAUDEQL_ORIGIN` | its public address | `http://localhost:<PORT>` |
| `CLAUDEQL_DEMO_START` | where **Start free** goes. Empty: that button is not there | empty |
| `CLAUDEQL_DEMO_REPO` | where **Host it yourself** goes | that part of this repository's README |
| `CLAUDEQL_DEMO_WHO` | the header in which your proxy says who asks, such as `fly-client-ip`. Without a proxy, leave it empty: anybody can write a header | empty |
| `CLAUDEQL_DEMO_DIR` | where it keeps the company, 3 files at most | the temporary folder of the system |

`GET /api/demo/ok` answers 200 when it is up.

## What it refuses

- Everything that writes. The database is opened for reading only.
- Every address of the API that is not on its list.
- A question of more than 8 KB.
- More work than one visitor's share: `One moment, then try again.` An answer that somebody had before is always given.
