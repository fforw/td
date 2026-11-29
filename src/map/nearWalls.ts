import { faceCenter } from "./dungeonLights"
import type { Corridor } from "./dungeonCorridors"
import { EdgeType } from "./geometry"
import PatchWorld, { LOCAL_MASK, SLOT_SHIFT } from "./PatchWorld"
import { next } from "./QuadPatch"
import { SCALE } from "./scale"

/**
 * Direction on the ground the fixed view of a level looks along, away from the camera, as x and z
 */
export const VIEW_AWAY: readonly [number, number] = [0, -1]

/**
 * Least a wall has to face away from the camera to count as near, as the cosine of the angle between the view and the way
 * from the wall to the floor behind it. A wall hides a strip of floor along it about that much as wide as the floor it
 * hides straight behind it, just under a face. Only walls running so close along the view that the strip is narrower than
 * a hero stay up. At a third, which looked like running along the view, the strip hid a hero standing at the wall.
 */
export const NEAR_WALL_FACING = 0.1

/**
 * How far into a thick wall the cut reaches from the floor it is near for, in world units, against the view. Only cutting
 * the edge would do for seeing the floor, but leaves the camera side of the wall standing as a block next to the room. It
 * counts from the faces of the floor, which the outline of the wall from marching squares stays clear of a bit.
 */
export const THICK_WALL_CUT_DEPTH = 1.2

/**
 * Distance between the places to look for floor at behind a wall, in world units
 */
const FLOOR_STEP = 0.1

/**
 * How far behind a thin wall to look for the next space, in world units: a bit more than a thin wall hides a hero at the
 * angle of the view
 */
const THIN_WALL_REACH = 0.6

/**
 * Makes one key of the two coordinates of a cell, more than levels are wide in world units
 */
const CELL_STRIDE = 1 << 16

/**
 * The spaces a wall is near for, 0 for none. A wall is near for a space if it stands between the camera and floor of the
 * space right behind it. At the angle of the view a wall hides about a face of floor behind it, so it takes no more than
 * looking at what's next to a wall, as deep as THICK_WALL_CUT_DEPTH.
 */
export type NearSpaces = [number, number]

/**
 * The floor of a level by space, as in DungeonLevel
 */
export interface LevelSpaces
{
    rooms: readonly (readonly number[])[]
    corridors: readonly Pick<Corridor, "faces" | "fromFace" | "toFace">[]
}

/**
 * Most faces of a corridor that shares the space of a room it leads to. A corridor that is just a doorway between two
 * rooms would else have walls of its own to cut on the way through, and leave those of the room it comes from standing.
 */
export const SHORT_CORRIDOR = 2

/**
 * What it takes to tell which walls are near for which space
 */
export interface NearWalls
{
    /** space by global face id, from 1: the rooms in their order, then the corridors, see findSpaces() */
    spaceOf: ReadonlyMap<number, number>
    /** returns the space at a place in world units, 0 if there is no floor */
    spaceAt: (x: number, z: number) => number
    /** direction on the ground the view looks along, a unit vector */
    away: readonly [number, number]
}


/**
 * Returns the space of each floor face of a level, from 1: the rooms in their order, then the corridors. A short corridor
 * shares the space of the larger room it leads to, and its own number goes unused, so that the numbers stay the same.
 */
export function findSpaces({ rooms, corridors }: LevelSpaces): Map<number, number>
{
    const spaceOf = new Map<number, number>()
    rooms.forEach((faces, room) => faces.forEach(face => spaceOf.set(face, room + 1)))
    const roomOf = new Map(spaceOf)
    corridors.forEach(({ faces, fromFace, toFace }, corridor) => {
        const own = faces.filter(face => !spaceOf.has(face))
        // the rooms at its ends, a corridor it branches off doesn't count, even if it has the space of a room
        const ends = [fromFace, toFace]
            .map(face => roomOf.get(face) ?? 0)
            .filter(space => space)
            .sort((a, b) => rooms[b - 1].length - rooms[a - 1].length || a - b)
        const space = own.length <= SHORT_CORRIDOR && ends.length ? ends[0] : rooms.length + corridor + 1
        own.forEach(face => spaceOf.set(face, space))
    })
    return spaceOf
}


function cellKey(x: number, z: number): number
{
    return Math.floor(x) * CELL_STRIDE + Math.floor(z)
}


/**
 * Adds an entry to all cells touched by the box around the given corners, x and z of each. There are as many
 * cells to a world unit as the scale says.
 */
function addToCells<T>(cells: Map<number, T[]>, corners: readonly number[], entry: T, scale = 1): void
{
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
    for (let i = 0; i < corners.length; i += 2)
    {
        minX = Math.min(minX, Math.floor(corners[i] * scale))
        maxX = Math.max(maxX, Math.floor(corners[i] * scale))
        minZ = Math.min(minZ, Math.floor(corners[i + 1] * scale))
        maxZ = Math.max(maxZ, Math.floor(corners[i + 1] * scale))
    }
    for (let cx = minX; cx <= maxX; cx++)
    {
        for (let cz = minZ; cz <= maxZ; cz++)
        {
            const key = cellKey(cx, cz)
            const cell = cells.get(key)
            if (cell)
            {
                cell.push(entry)
            }
            else
            {
                cells.set(key, [entry])
            }
        }
    }
}


/**
 * Returns a function that gives the space at a place in world units, 0 if there is no floor
 */
function createSpaceFinder(world: PatchWorld, spaceOf: ReadonlyMap<number, number>): NearWalls["spaceAt"]
{
    // each face is in all cells of a world unit that the box around it touches
    const cells = new Map<number, { corners: number[], space: number }[]>()
    for (const [face, space] of spaceOf)
    {
        const { positions, vertex } = world.getPatch(face >> (SLOT_SHIFT - 2))
        const first = (face * 4) & LOCAL_MASK
        const corners: number[] = []
        for (let h = first; h < first + 4; h++)
        {
            corners.push(positions[vertex[h] * 3] * SCALE, positions[vertex[h] * 3 + 1] * SCALE)
        }
        addToCells(cells, corners, { corners, space })
    }

    // a plain loop over number keys, this gets called a few 100,000 times per level
    return (x, z) => {
        const cell = cells.get(cellKey(x, z))
        if (cell)
        {
            for (const { corners, space } of cell)
            {
                if (isInside(corners, x, z))
                {
                    return space
                }
            }
        }
        return 0
    }
}


/**
 * Returns whether a place is inside of the polygon with the given corners, x and z of each
 */
function isInside(corners: readonly number[], x: number, z: number): boolean
{
    let inside = false
    for (let i = 0, j = corners.length - 2; i < corners.length; j = i, i += 2)
    {
        const xi = corners[i], zi = corners[i + 1], xj = corners[j], zj = corners[j + 1]
        if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi)
        {
            inside = !inside
        }
    }
    return inside
}


/**
 * Returns what tells the near walls of a level for a view that looks along the given direction on the ground
 */
export function createNearWalls(
    world: PatchWorld,
    level: LevelSpaces,
    away: readonly [number, number] = VIEW_AWAY
): NearWalls
{
    const spaceOf = findSpaces(level)
    return { spaceOf, spaceAt: createSpaceFinder(world, spaceOf), away }
}


function addSpace(spaces: Map<string, NearSpaces>, key: string, space: number): void
{
    const at = spaces.get(key)
    if (at)
    {
        addNear(at, space)
    }
    else
    {
        spaces.set(key, [space, 0])
    }
}


/**
 * Returns the spaces each triangle of the thick walls gets cut for, which is the first floor straight behind its middle or
 * one of its corners as the view has it, and the next space behind that within the depth of the cut. A narrow strip of
 * another space between a wall and the open one would else leave the wall standing in front of the open space. Looking any
 * other way finds floor on the other side of thin walls, or spreads the cut along the wall to where it stands in front of
 * another space.
 *
 * The corners count as well, as a triangle hides the floor straight behind all of it. Where a wall that runs about along
 * the view meets one that faces it, the triangles in the corner have floor behind one side only, and hid what stood there.
 *
 * Whole triangles get cut, so that the thick walls can be made of closed pieces that each get cut or not, see
 * createThickWalls(). Cutting by corners leaves the edge of the cut to fall across triangles.
 *
 * @param triangles corners of the wall ground as from wallGround(), in patch units
 * @param near      tells the near walls
 *
 * @return spaces for each triangle, [0, 0] for those that stay
 */
export function thickWallCuts(triangles: readonly number[], { spaceAt, away }: NearWalls): NearSpaces[]
{
    const cuts: NearSpaces[] = []
    const steps = Math.round(THICK_WALL_CUT_DEPTH / FLOOR_STEP)

    // the first space straight behind a place and the next one behind that within the depth of the cut, with the steps
    // they are found at
    const findBehind = (x: number, z: number, found: number[][]): void => {
        let first = 0
        for (let step = 1; step <= steps; step++)
        {
            const space = spaceAt(x + away[0] * step * FLOOR_STEP, z + away[1] * step * FLOOR_STEP)
            if (space && !first)
            {
                first = space
                found.push([space, step])
            }
            else if (space && space !== first)
            {
                found.push([space, step])
                return
            }
        }
    }

    for (let i = 0; i < triangles.length; i += 6)
    {
        const found: number[][] = []
        findBehind(
            (triangles[i] + triangles[i + 2] + triangles[i + 4]) / 3 * SCALE,
            (triangles[i + 1] + triangles[i + 3] + triangles[i + 5]) / 3 * SCALE,
            found
        )
        for (let corner = i; corner < i + 6; corner += 2)
        {
            findBehind(triangles[corner] * SCALE, triangles[corner + 1] * SCALE, found)
        }
        // the floor closest behind is hidden the most, it has the say when there are more spaces than fit
        found.sort((a, b) => a[1] - b[1])
        const spaces: NearSpaces = [0, 0]
        found.forEach(([space]) => addNear(spaces, space))
        cuts.push(spaces)
    }
    return cuts
}


/**
 * Adds a space to those a wall is near for, unless it has it already or there is no room left
 */
function addNear(spaces: NearSpaces, space: number): void
{
    if (!spaces[0])
    {
        spaces[0] = space
    }
    else if (spaces[0] !== space && !spaces[1])
    {
        spaces[1] = space
    }
}


/**
 * Cells per world unit to find the triangles of walls in, which are a lot smaller than the faces
 */
const CUT_CELLS = 4


/**
 * Returns a function that tells whether a place in world units is inside of the thick walls
 *
 * @param grounds   wall ground of each patch as from wallGround()
 */
export function createWallFinder(grounds: readonly { triangles: readonly number[] }[]): (x: number, z: number) => boolean
{
    const cells = new Map<number, number[][]>()
    for (const { triangles } of grounds)
    {
        for (let i = 0; i < triangles.length; i += 6)
        {
            const corners = triangles.slice(i, i + 6).map(v => v * SCALE)
            addToCells(cells, corners, corners, CUT_CELLS)
        }
    }
    return (x, z) => cells.get(cellKey(x * CUT_CELLS, z * CUT_CELLS))?.some(corners => isInside(corners, x, z)) ?? false
}

/**
 * Returns the spaces the thin wall on the given global half edge is near for, [0, 0] for none: that of the face behind it
 * as the view has it, if the wall faces the view enough, and the next space behind that within what the wall hides. The
 * side of the wall the face is on tells whether it is behind. Telling by the middles of the faces on both sides got it
 * wrong for some walls running about along the view.
 *
 * The next space counts where a narrow strip of another space lies between the wall and the open one, as where a pointed
 * room pokes into another one. The wall would else stay standing in front of the open space.
 */
export function thinWallSpaces(world: PatchWorld, h: number, { spaceOf, spaceAt, away }: NearWalls): NearSpaces
{
    const spaces: NearSpaces = [0, 0]
    const twin = world.twin(h)
    if (twin < 0)
    {
        return spaces
    }

    const { positions, vertex } = world.getPatch(h >> SLOT_SHIFT)
    const local = h & ((1 << SLOT_SHIFT) - 1)
    const v0 = vertex[local] * 3, v1 = vertex[next(local)] * 3
    const dx = positions[v1] - positions[v0], dz = positions[v1 + 1] - positions[v0 + 1]
    // the normal to the left of the wall along the view, and whether the face of the half edge is on the left
    const along = -dz * away[0] + dx * away[1]
    const [cx, cz] = faceCenter(world, h >> 2)
    const left = dx * (cz / SCALE - positions[v0 + 1]) - dz * (cx / SCALE - positions[v0]) > 0
    const behind = (along > 0) === left ? h : twin

    const first = spaceOf.get(behind >> 2) ?? 0
    if (Math.abs(along) / Math.hypot(dx, dz) < NEAR_WALL_FACING || !first)
    {
        return spaces
    }
    spaces[0] = first

    // the closest other space straight behind the wall, looked for along the inner part of it, as from its ends the view
    // gets past the walls it meets to spaces beside it
    const steps = Math.round(THIN_WALL_REACH / FLOOR_STEP)
    let closest = steps + 1
    for (const share of [0.25, 0.5, 0.75])
    {
        const x = (positions[v0] + dx * share) * SCALE, z = (positions[v0 + 1] + dz * share) * SCALE
        for (let step = 1; step < closest; step++)
        {
            const space = spaceAt(x + away[0] * step * FLOOR_STEP, z + away[1] * step * FLOOR_STEP)
            if (space && space !== first)
            {
                spaces[1] = space
                closest = step
            }
        }
    }
    return spaces
}


/**
 * Returns the spaces the ends of thin walls are near for, which is what the corners between them go by
 *
 * @return spaces by "x,z" of the ends in world units, only for ends of walls that are near for some space
 */
export function thinWallEndSpaces(world: PatchWorld, slots: readonly number[], walls: NearWalls): Map<string, NearSpaces>
{
    const spaces = new Map<string, NearSpaces>()
    for (const slot of slots)
    {
        const { positions, vertex, edgeType } = world.getPatch(slot)
        const base = slot << SLOT_SHIFT
        for (let h = 0; h < edgeType.length; h++)
        {
            if (edgeType[h] !== EdgeType.WALL.index || (base | h) > world.twin(base | h))
            {
                continue
            }
            const near = thinWallSpaces(world, base | h, walls)
            const v0 = vertex[h] * 3, v1 = vertex[next(h)] * 3
            for (const space of near.filter(space => space))
            {
                addSpace(spaces, positions[v0] * SCALE + "," + positions[v0 + 1] * SCALE, space)
                addSpace(spaces, positions[v1] * SCALE + "," + positions[v1 + 1] * SCALE, space)
            }
        }
    }
    return spaces
}
