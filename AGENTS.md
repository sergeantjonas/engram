# Engram

What is unusual here for the folder `portfolio/`. The README has the design, the commands and the layout.

- **`portfolio/` is what Prism, a site with a room for each app, shows of Engram,** and all of it is public after the merge. Before a merge that changes it, `pnpm --dir ../prism check-entry "$PWD"` passes, and Jonas looks at the pictures and says yes, every time.
- **The pictures in `portfolio/` come from `pnpm run pictures`,** and never from the real page: no real plays, no names, and no posters of real films. What they show is in `scripts/made-up.ts`, and the posters are drawn in `scripts/made-up-art.ts`. A request without an answer there stops it, so add one that is made up too.
