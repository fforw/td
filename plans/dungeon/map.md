# Map of a level

## Sheet

- The map of a level (`game/levelMap.ts`) is a sheet of the manuscript
  map over the paused level. It only opens outside of fights.
- Its regions come from one boolean per face, whether a hero has been
  there, run through the marching squares of the overworld map, with the
  face a raster point is in deciding for it. The closest face center
  would join floor that only touches at a corner, where the walls are
  closed. The raster stays finer than a face also on a small sheet, so
  a wall a single face thick doesn't drop out and show a way through.
- Heroes visit the floor they can see within reach (`VISIT_REACH`)
  whenever they get to another face.
- Unvisited faces are open floor or blocked, which look alike on a shade
  of the paper.
- The line around visited floor is thick and black toward walls and thin
  walls, and left out toward open floor, where there is more to find
  (`MapLayer.ink`). A gap stays readable on a small map, dashes might
  not.
- On it are the chests, open or closed, the exits on visited faces, and
  an arrow for the hero the view is with, pointing where they look.

## Jumps

- Every other room with visited floor has a button on the map. Picking
  it, by mouse or with the controller, puts the hero right onto the
  visited face closest to the middle of that room and closes the map
  (`jumpTargets()`). A jump checks again that there is no fight. It costs
  nothing.

## God mode

- In god mode a panel left of the map holds the controls for testing,
  with as much room kept on the right so the map stays centered. It is
  temporary, like the rest of god mode.
- Reveal shows the whole level with what is where, and makes every room
  a jump target.
- It shows the campaign seed, the level seed and the face and position
  of the hero, with a button to copy them, to find a place again in a
  bug report or on the test pages.
- Find puts the hero near the closest monster of a kind picked from all
  kinds there are (`godFind()`): onto the face with the fewest steps
  from the monster where no monster can see them from close enough to
  notice them soon, outside of the fire room. Without a monster of the
  kind in the level, it says so instead.

## Saving

- `Campaign.explored` keeps the visited faces per level as base64 bits
  (`game/exploration.ts`), counted through the patches in order and
  without the trailing zero bytes. It stays when a level starts anew.

## Planned

- Whether jumps should cost something.
