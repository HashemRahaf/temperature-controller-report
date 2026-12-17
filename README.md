# Project report website

Static website (HTML, CSS, a little JavaScript). No framework and no server code. The only external content is the embedded YouTube player for the project video.

## Layout
| Path | Content |
|---|---|
| `src/pages/*.html` | The pages. Each starts with a small header (`title`, `nav`, `order`, `description`, `script`), then `---`, then the content. |
| `src/static/` | Style sheet, scripts (`sim.js` simulator, `rag.js` + `assistant.js` search assistant, `site.js` sketch levels) and the figures. |
| `build.py` | Builds `src/` into `docs/`, generates the search corpus from the pages, and runs content checks. |
| `docs/` | The finished site. This is what is published. |

## Use
```
python build.py            # build and check
python build.py --serve    # build, then open http://localhost:8765
```
Before publishing, set `author` and `video_url` (shown as a player on the overview page and as a link in the footer) in `SITE` at the top of `build.py`.

## Publish
Upload the content of `docs/`:
- GitHub Pages: Settings > Pages > branch `main`, folder `/docs`.
- USN web server or any other static host: copy the files of `docs/` to the web folder.

## Checks done by `build.py`
- No lab numbers, course names or "assignment" wording on any page.
- Nothing that looks like an API key or password (16 upper-case characters, key or password assignments).
- The retrieval assistant can only answer from the pages: its corpus is generated from them.

## Tests
Open `assistant.html` and press "Run self-test": 16 questions must find their section in the top three results and 4 questions about things not in the report must be refused. The simulator can be checked in the browser console: `AirSim.simulate("step", AirSim.REF.Kp, AirSim.REF.Ti, true).m`.

## Editing rules
- Every number on the site comes from the project test notes. Do not add numbers that were not measured.
- Never add keys, passwords or screenshots that show them. The video file is not part of the site: host it as an unlisted video and set `video_url`.
