# Tonight's sky planetarium

An interactive planetarium with a guided tour of what is up tonight, for any place and date. Open `index.html` in a browser: there is no build step and no server.

- **Tour.** Each night's stops are worked out from the real positions of the Moon, planets, meteor showers and about 28 bright sights. They run in the order you would observe them, with whatever sets first going first.
- **Sky.** Drag to look around, scroll or pinch to zoom, tap anything to identify it. Zoom right in on Jupiter for its moons or Saturn for its rings.
- **Time.** Scrub through the night, let it run, or jump to now. Settings has place, date, site darkness, layers and a red-light mode.

## Layout

| Path | What it holds |
| --- | --- |
| `js/content.js` | Places, deep-sky objects, tour text, meteor showers |
| `js/sky.js` | Coordinates and drawing (WebGL sky, 2D labels) |
| `js/app.js` | Building the tour, the guide panel, controls |
| `data/sky-data.js` | Generated star data; rebuild with `tools/build-data.js` |
| `vendor/` | Astronomy Engine, which computes the positions |

To add a tour stop, add a row to `STOPS` in `js/content.js`.

## Limits

- Stars go down to magnitude 6. Their own motion since 2000 and atmospheric refraction are not drawn (rise and set times do allow for refraction).
- For custom coordinates, times use the nearest listed city's time zone.
- The horizon is decorative, not your real skyline.

Sources and licences are in [THIRD-PARTY.md](THIRD-PARTY.md).
