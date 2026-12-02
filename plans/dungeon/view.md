# View of a level

## Camera

- The view looks from one side at a fixed angle, steep enough to see
  over the walls next to the floor, so that a direction of a stick or
  the keys always means the same direction in the world. Only the
  distance changes.
- Two play testers settled this. A view that turned while the aim stick
  pointed off to the side made a held stick mean another direction from
  frame to frame, and fights felt sluggish, most of all for players new
  to that kind of game. A view that turned toward a fixed aim and stopped
  after a quarter turn felt abrupt.

## Walls that give way

- A fixed view can't look behind a wall, so the walls in front of the
  hero give way. The levels have no direction of their own that would
  suit one side better than another, so this can't be designed around.
- What's in the way only depends on the level (`map/nearWalls.ts`).
  Rooms and corridors are spaces, and a wall is near for a space if floor
  of it lies right behind the wall as the view has it, and the wall faces
  the view enough. Walls running along the view stay.
- A thin wall that runs at a slant to the view still hides a strip of
  floor along it, so only those running so close along the view that the
  strip is narrower than a hero stay. Letting walls stay that looked like
  running along the view hid a hero standing at them. The side of the
  wall a face is on tells whether it is behind, the middles of the faces
  got that wrong for walls almost along the view.
- At the angle of the view, a wall hides about a face of floor behind it,
  more toward the top of the screen. So looking at what is next to a wall
  is all it takes, also for rooms that aren't convex, as long as the cut
  reaches that deep.
- Walls only give way for the space the hero is in. Opening the spaces
  close to the hero as well made the wall they walk up to give way.
- A corridor of a face or two shares the space of the larger room it
  leads to (`findSpaces()`). Most corridors are that short, just a
  doorway between rooms, and as spaces of their own they had walls to
  cut on the way through and left those of the room behind standing.
- Thick walls are cut about a face deep: each triangle of their ground
  takes the first floor straight behind its middle or one of its corners
  as the view has it. Cutting all around the edges of the floor spread to
  walls in front of other spaces, and through thin walls.
- The corners count, as a triangle hides the floor behind all of it.
  Asking for floor to both sides of the middle, to keep walls along the
  view, left the corner where such a wall meets one facing the view
  standing, and it hid a hero right behind it.
- A triangle also takes the next space straight behind the first one
  within that depth. Else a narrow strip of another space between a wall
  and the open space leaves the wall standing in front of the open one.
  Where more spaces than two lie behind a triangle, the closest ones win.
- Thin walls take the next space behind the first one as well, as far as
  a thin wall hides a hero. Where a pointed room pokes into another one
  with a zigzag wall, the wall beyond its tip stood in front of the room
  around it and hid a hero there.
- Near walls of the open space turn see-through and stay where they are
  (`render/wallCut.ts`). Lowering them to a curb looked wrong in motion.
- Walls are drawn twice from the same geometry, one mesh without what is
  cut and one with only that, which writes no depth. A single see-through
  mesh would leave holes in the solid walls behind it.
- Each space fades on its own, so walls don't blink on the way through
  small spaces.
- The ground under thick walls shows through them and is near black in
  levels.

## Pieces of thick walls

- The triangles that get cut for the same spaces make up a piece of a
  thick wall, and each piece is closed (`createThickWalls()`,
  `createThickWallCutSides()`). Where a piece meets another one, both get
  a side, unlit and in the color of the ground under walls. A piece that
  stays solid then shows a dark side where the one next to it is cut, and
  what shows through a cut is always a wall or the open space.
- That only depends on the level, not on where the camera is. Hollow
  walls with insides that made way along each line of sight left holes
  and slivers wherever a line of sight grazed a corner, case after case.
- Cutting whole triangles keeps the edge of the cut straight up. Cutting
  by corners let it fall across triangles at a slant.
- The thick walls of all patches are one mesh, so they have no sides
  along the seams between patches.
- Thin walls end right inside of thick ones, as their lit ends showed
  through a cut.

## Door sills

- Once cut, a near wall and a gap in it both show the floor, and
  playtesters had a hard time telling openings. So each DOOR edge gets a
  low sill of warm stone (`findDoorSills()` in `render/dungeonMeshes.ts`),
  lit by the field like the floor. It shows through cut walls and marks
  side openings too.
- Where a face has doors on two neighboring edges, their sills would
  meet in an L. They make way for one sill on the other edge of the face
  that is open, or diagonally across the face, cutting off the corner of
  the doors, if both are. That is a room face with two corridors coming
  in at its corner.
- With neither open, both go: that is a corridor of a single face around
  the corner between two rooms, where the end of the wall between the
  rooms shows the way well enough.

## Walls at vertices

- Walls don't fill their faces, so they also have to meet at vertices
  that keep floors apart or the floor from the void
  (`splitsAtVertex()`). The gaps left otherwise would be real ways around
  them, for heroes and light.

## Marks and silhouettes

- The floor shows the aim and the slash (`render/heroMarks.ts`), as items
  lie along the body and hardly show from above. The sword hits what is
  in that arc, when the blade comes down.
- A dash is over too quickly to see where it went, so it leaves a bright
  streak at the height of the body, with two thinner lines beside it,
  and outlines of the hero along the way (`render/dashTrail.ts`). The
  outlines only keep the edges facing the dash, as the shape of the
  meeple cut out of itself moved back against it, which reads as motion
  more than a whole copy of the hero would. The shape is the body, head
  and hair as the camera sees them when the dash starts, drawn into a
  mask once (`MeepleCrowd.posedParts()`), so it shows the hair style and
  the side the hero turns to. The streak runs about where
  the weight of the meeple is, thin against its height, so it reads as one
  stroke. All of it stays until the dash is over, then fades, the oldest
  outline first, so the trail goes from its end.
- Walls hide those walking behind them, so meeples can have a
  silhouette: a dark shape with a light rim, showing only where something
  is in front of them (`MeepleCrowd.showSilhouettes()`). Heroes always
  have one.
- It is set per meeple, so monsters can get theirs in another color when
  they start a fight, and those not fighting yet stay a surprise.
- Items have no silhouette, and the aim and slash marks on the floor
  still get hidden.

## Bloom

- Levels are drawn by a `GlowView` (`render/glowView.ts`), which adds
  bloom for effects alone: the beam, the sigil and the fire.
- The scene is drawn as it would be on the canvas, with tone mapping per
  material, so the bloom changes nothing else. What glows
  (`setGlowing()`) is drawn again on its own, behind the depth of the
  picture, and only its bloom is added.
- The sigil and the fire only put a share of their light into it
  (`GLOW_SHARE`), which keeps their shapes clear.
- With no effect around it costs only a copy of the picture.

## Planned

- Several small spaces within a few steps keep the walls changing, now
  only along longer corridors. That could take a delay.
- A wireframe with hidden lines as an outline on top of cut walls.
- Silhouettes for monsters seen behind a wall, which needs attacks to
  stop at walls, in both directions.
