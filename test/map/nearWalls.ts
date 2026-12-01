import { assert, describe, it } from "vitest"
import { faceCenter } from "../../src/map/dungeonLights"
import { wallGround } from "../../src/map/dungeonWalls"
import { DUNGEON_HEIGHT, DUNGEON_WIDTH, generateDungeon } from "../../src/map/generateDungeon"
import { EdgeType } from "../../src/map/geometry"
import {
    createNearWalls,
    createWallFinder,
    findSpaces,
    THICK_WALL_CUT_DEPTH,
    thickWallCuts,
    thinWallEndSpaces,
    thinWallSpaces,
    VIEW_AWAY
} from "../../src/map/nearWalls"
import PatchWorld, { SLOT_SHIFT } from "../../src/map/PatchWorld"
import { next } from "../../src/map/QuadPatch"
import { FACE_SIZE, SCALE } from "../../src/map/scale"
import { LEVEL_MEEPLE_SCALE } from "../../src/meeple/Meeple3D"
import { HEAD_RADIUS, HEAD_Y } from "../../src/meeple/meepleParts"
import { HERO_RADIUS } from "../../src/monster/monsters"
import { THICK_WALL_HEIGHT, THIN_WALL_HEIGHT } from "../../src/render/dungeonMeshes"


/**
 * How far in front of a hero a thick wall hides all of them, at the angle of the view in game/levelScene.ts
 */
const HIDES_HERO = (THICK_WALL_HEIGHT - (HEAD_Y + HEAD_RADIUS) * LEVEL_MEEPLE_SCALE) / Math.tan(34 * Math.PI / 180)

/**
 * The same for a thin wall
 */
const THIN_HIDES_HERO = (THIN_WALL_HEIGHT - (HEAD_Y + HEAD_RADIUS) * LEVEL_MEEPLE_SCALE) / Math.tan(34 * Math.PI / 180)


function level()
{
    const dungeon = generateDungeon(4711, FACE_SIZE, 2, 2)
    const world = new PatchWorld()
    const slots = dungeon.patches.map(patch => world.add(patch))
    return { dungeon, world, slots }
}


/** global half edges of the thin walls, one per wall */
function thinWalls(world: PatchWorld, slots: readonly number[]): number[]
{
    const walls: number[] = []
    for (const slot of slots)
    {
        const { edgeType } = world.getPatch(slot)
        const base = slot << SLOT_SHIFT
        for (let h = 0; h < edgeType.length; h++)
        {
            if (edgeType[h] === EdgeType.WALL.index && (base | h) < world.twin(base | h))
            {
                walls.push(base | h)
            }
        }
    }
    return walls
}


describe("findSpaces", () => {

    it("numbers the rooms from 1 and the corridors after them", () => {

        const spaces = findSpaces({
            rooms: [[1, 2], [3]],
            corridors: [{ faces: [4, 5, 6], fromFace: 2, toFace: 3 }, { faces: [7], fromFace: 5, toFace: 8 }]
        })
        assert.deepEqual([...spaces], [[1, 1], [2, 1], [3, 2], [4, 3], [5, 3], [6, 3], [7, 4]])
    })

    it("gives short corridors the space of the larger room they lead to", () => {

        const rooms = [[1], [2, 3], [4]]
        const spaces = findSpaces({
            rooms,
            corridors: [
                { faces: [5], fromFace: 1, toFace: 2 },
                { faces: [6, 7], fromFace: 4, toFace: 3 },
                // branches off the first corridor
                { faces: [8], fromFace: 5, toFace: 4 },
                // between rooms of the same size, the first one
                { faces: [9], fromFace: 4, toFace: 1 }
            ]
        })
        assert.deepEqual([5, 6, 7, 8, 9].map(face => spaces.get(face)), [2, 2, 2, 3, 1])
    })

    it("keeps the space of a corridor of its own with no room at its ends", () => {

        const spaces = findSpaces({ rooms: [[1]], corridors: [{ faces: [2], fromFace: 3, toFace: 4 }] })
        assert.equal(spaces.get(2), 2)
    })
})


describe("createNearWalls", () => {

    it("finds the space at the middle of each floor face, and none in the walls", () => {

        const { dungeon, world, slots } = level()
        const { spaceOf, spaceAt } = createNearWalls(world, dungeon)
        for (const [face, space] of spaceOf)
        {
            assert.equal(spaceAt(...faceCenter(world, face)), space)
        }
        assert.equal(spaceAt(-1000, -1000), 0)
    })
})


describe("thinWallSpaces", () => {

    it("gives the space behind a wall that faces the view", () => {

        const { dungeon, world, slots } = level()
        const near = createNearWalls(world, dungeon)
        let found = 0, sideways = 0
        for (const h of thinWalls(world, slots))
        {
            const [space] = thinWallSpaces(world, h, near)
            // the floor right behind the middle of the wall, the view looks to where z gets less
            const { positions, vertex } = world.getPatch(h >> SLOT_SHIFT)
            const local = h & ((1 << SLOT_SHIFT) - 1)
            const x = (positions[vertex[local] * 3] + positions[vertex[next(local)] * 3]) / 2 * SCALE
            const z = (positions[vertex[local] * 3 + 1] + positions[vertex[next(local)] * 3 + 1]) / 2 * SCALE
            const behind = near.spaceAt(x, z - 0.02)
            if (space)
            {
                found++
                assert.isTrue(!behind || space === behind, String(h))
            }
            else if (behind)
            {
                sideways++
            }
        }
        assert.isAbove(found, 50)
        assert.isAbove(sideways, 10)
    })

    it("gives the other side for a view from the other side", () => {

        const { dungeon, world, slots } = level()
        const near = createNearWalls(world, dungeon)
        const back = createNearWalls(world, dungeon, [-VIEW_AWAY[0], -VIEW_AWAY[1]])
        let differ = 0
        for (const h of thinWalls(world, slots))
        {
            // a wall faces both views or none
            const [space] = thinWallSpaces(world, h, near), [other] = thinWallSpaces(world, h, back)
            assert.equal(space === 0, other === 0)
            differ += Number(space !== other)
        }
        assert.isAbove(differ, 20)
    })

    it("leaves no hero standing at a wall hidden behind it if it stays", () => {

        const { dungeon, world, slots } = level()
        const near = createNearWalls(world, dungeon)
        let checked = 0
        for (const h of thinWalls(world, slots))
        {
            const { positions, vertex } = world.getPatch(h >> SLOT_SHIFT)
            const local = h & ((1 << SLOT_SHIFT) - 1)
            const ax = positions[vertex[local] * 3] * SCALE, az = positions[vertex[local] * 3 + 1] * SCALE
            const bx = positions[vertex[next(local)] * 3] * SCALE, bz = positions[vertex[next(local)] * 3 + 1] * SCALE
            const length = Math.hypot(bx - ax, bz - az)
            const spaces = thinWallSpaces(world, h, near)
            for (const along of [0.25, 0.5, 0.75])
            {
                for (const side of [-1, 1])
                {
                    for (const distance of [HERO_RADIUS * 1.1, THIN_HIDES_HERO / 2])
                    {
                        // a hero at the wall or a bit away from it, on either side
                        const x = ax + (bx - ax) * along - side * (bz - az) / length * distance
                        const z = az + (bz - az) * along + side * (bx - ax) / length * distance
                        const at = near.spaceAt(x, z)
                        // the wall crosses the line of sight toward the camera close enough to hide them
                        const crossing = bx === ax ? -1 : (x - ax) / (bx - ax)
                        const hides = crossing > 0 && crossing < 1 && az + (bz - az) * crossing - z < THIN_HIDES_HERO
                            && az + (bz - az) * crossing > z
                        if (at && hides)
                        {
                            checked++
                            assert.include(spaces, at, `${h} at ${x.toFixed(3)}, ${z.toFixed(3)}`)
                        }
                    }
                }
            }
        }
        assert.isAbove(checked, 50)
    })

    it("gets cut for the space behind a narrow strip of another one", () => {

        // a narrow strip of another space lies between the hero and the walls in front, the first wall is that space's
        const dungeon = generateDungeon(4177009358, FACE_SIZE, DUNGEON_WIDTH, DUNGEON_HEIGHT)
        const world = new PatchWorld()
        const slots = dungeon.patches.map(patch => world.add(patch))
        const near = createNearWalls(world, dungeon)
        for (const [x, z] of [[16.206, -3.381], [16.844, 0.056]])
        {
            const at = near.spaceAt(x, z)
            const hiding = thinWalls(world, slots).filter(h => {
                const { positions, vertex } = world.getPatch(h >> SLOT_SHIFT)
                const local = h & ((1 << SLOT_SHIFT) - 1)
                const ax = positions[vertex[local] * 3] * SCALE, az = positions[vertex[local] * 3 + 1] * SCALE
                const bx = positions[vertex[next(local)] * 3] * SCALE, bz = positions[vertex[next(local)] * 3 + 1] * SCALE
                const crossing = bx === ax ? -1 : (x - ax) / (bx - ax)
                const wallZ = az + (bz - az) * crossing
                return crossing > 0 && crossing < 1 && wallZ > z && wallZ - z < THIN_HIDES_HERO
            })
            assert.isAtLeast(hiding.length, 2)
            for (const h of hiding)
            {
                assert.include(thinWallSpaces(world, h, near), at, `${h} at ${x}, ${z}`)
            }
        }
    })
})


describe("thinWallEndSpaces", () => {

    it("has the ends of the near walls only", () => {

        const { dungeon, world, slots } = level()
        const near = createNearWalls(world, dungeon)
        const walls = thinWalls(world, slots).filter(h => thinWallSpaces(world, h, near)[0])
        const ends = thinWallEndSpaces(world, slots, near)
        assert.isAtLeast(ends.size, walls.length / 2)
        assert.isAtMost(ends.size, walls.length * 2)
        for (const [first] of ends.values())
        {
            assert.isAbove(first, 0)
        }
    })
})


describe("thickWallCuts", () => {

    it("cuts walls with floor right behind them, about a face deep", () => {

        const { dungeon, world, slots } = level()
        const near = createNearWalls(world, dungeon)
        const { triangles } = wallGround(world, slots[0])
        const cuts = thickWallCuts(triangles, near)
        const cut = cuts.filter(([first]) => first)

        assert.equal(cuts.length, triangles.length / 6)
        assert.isAbove(cut.length, 50)
        assert.isBelow(cut.length, cuts.length * 2 / 3)

        cuts.forEach(([first], i) => {
            if (!first)
            {
                return
            }
            // the first floor straight behind the middle or a corner as the view has it, so no other space lies in between
            const corners = triangles.slice(i * 6, i * 6 + 6).map(v => v * SCALE)
            const places = [
                [(corners[0] + corners[2] + corners[4]) / 3, (corners[1] + corners[3] + corners[5]) / 3],
                [corners[0], corners[1]], [corners[2], corners[3]], [corners[4], corners[5]]
            ]
            const found = places.map(([x, z]) => {
                for (let reach = 0.1; reach <= THICK_WALL_CUT_DEPTH + 0.01; reach += 0.1)
                {
                    const space = near.spaceAt(x, z - reach)
                    if (space)
                    {
                        return space
                    }
                }
                return 0
            })
            assert.include(found, first, String(i))
        })
    })

    it("doesn't spread sideways, or through a space to one further behind than the cut is deep", () => {

        // two rooms side by side and one far behind the right one, walls in front of them
        const spaceAt = (x: number, z: number) => z >= 0 ? 0 : x < 0 ? 1 : z > -2 ? 2 : 3
        const near = { spaceOf: new Map<number, number>(), spaceAt, away: VIEW_AWAY }
        const triangles = [
            -0.4, 0.3, -0.1, 0.3, -0.1, 0.6,
            0.1, 0.3, 0.4, 0.3, 0.4, 0.6,
            0.1, 1.4, 0.4, 1.4, 0.4, 1.7
        ].map(v => v / SCALE)

        assert.deepEqual(thickWallCuts(triangles, near), [[1, 0], [2, 0], [0, 0]])
    })

    it("cuts for the space behind a narrow strip of another one", () => {

        // a strip of a room in front of another room, the wall in front hides both
        const spaceAt = (x: number, z: number) => z >= 0 ? 0 : z > -0.3 ? 1 : 2
        const near = { spaceOf: new Map<number, number>(), spaceAt, away: VIEW_AWAY }
        const triangles = [-0.2, 0.3, 0.2, 0.3, 0.2, 0.6].map(v => v / SCALE)

        assert.deepEqual(thickWallCuts(triangles, near), [[1, 2]])
    })

    it("keeps the sides of walls that run along the view, but not the corner in front", () => {

        // floor to the right, a wall beside it, one in front that sticks out over its edge with a corner, one well over it
        const near = { spaceOf: new Map<number, number>(), spaceAt: (x: number, z: number) => x > 0 && z < 0 ? 1 : 0, away: VIEW_AWAY }
        const triangles = [
            -0.3, -0.5, -0.05, -0.5, -0.05, -0.2,
            -0.3, 0.2, 0.05, 0.2, -0.1, 0.4,
            0.2, 0.2, 0.5, 0.2, 0.35, 0.4
        ].map(v => v / SCALE)

        assert.deepEqual(thickWallCuts(triangles, near), [[0, 0], [1, 0], [1, 0]])
    })

    it("leaves no hero hidden behind walls that stay for the space they are in", () => {

        const { dungeon, world, slots } = level()
        const near = createNearWalls(world, dungeon)
        const grounds = slots.map(slot => wallGround(world, slot))
        const triangles = grounds.flatMap(ground => ground.triangles)
        const cuts = thickWallCuts(triangles, near)
        const isWall = createWallFinder(grounds)

        // the triangle a place in a wall is the furthest inside of, as the wall finder may find it on an edge
        const cells = new Map<number, number[]>()
        for (let i = 0; i < triangles.length; i += 6)
        {
            const xs = [0, 2, 4].map(at => Math.floor(triangles[i + at] * SCALE))
            const zs = [1, 3, 5].map(at => Math.floor(triangles[i + at] * SCALE))
            for (let cx = Math.min(...xs); cx <= Math.max(...xs); cx++)
            {
                for (let cz = Math.min(...zs); cz <= Math.max(...zs); cz++)
                {
                    cells.set(cx * 1000 + cz, [...cells.get(cx * 1000 + cz) ?? [], i])
                }
            }
        }
        const triangleAt = (x: number, z: number) => {
            let best = -1, inside = -Infinity
            for (const i of cells.get(Math.floor(x) * 1000 + Math.floor(z)) ?? [])
            {
                const [ax, az, bx, bz, cx, cz] = triangles.slice(i, i + 6).map(v => v * SCALE)
                const sign = Math.sign((bx - ax) * (cz - az) - (bz - az) * (cx - ax))
                const least = Math.min(
                    sign * ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / Math.hypot(bx - ax, bz - az),
                    sign * ((cx - bx) * (z - bz) - (cz - bz) * (x - bx)) / Math.hypot(cx - bx, cz - bz),
                    sign * ((ax - cx) * (z - cz) - (az - cz) * (x - cx)) / Math.hypot(ax - cx, az - cz)
                )
                if (least > inside)
                {
                    best = i / 6
                    inside = least
                }
            }
            return best
        }

        let hidden = 0, checked = 0
        for (const [face, space] of near.spaceOf)
        {
            const [fx, fz] = faceCenter(world, face)
            for (const [x, z] of [[fx, fz], [fx - 0.25, fz], [fx + 0.25, fz], [fx, fz - 0.25], [fx, fz + 0.25]])
            {
                if (near.spaceAt(x, z) !== space)
                {
                    continue
                }
                checked++
                for (let reach = 0.05; reach < HIDES_HERO; reach += 0.05)
                {
                    if (isWall(x, z + reach))
                    {
                        hidden += cuts[triangleAt(x, z + reach)].includes(space) ? 0 : 1
                        break
                    }
                }
            }
        }
        assert.isAbove(checked, 1000)
        assert.equal(hidden, 0)
    })

    it("cuts nothing without floor", () => {

        const { world, slots } = level()
        const near = createNearWalls(world, { rooms: [], corridors: [] })
        const { triangles } = wallGround(world, slots[0])
        assert.isTrue(thickWallCuts(triangles, near).every(([first, second]) => !first && !second))
    })
})
