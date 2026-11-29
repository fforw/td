import {
    BoxGeometry,
    BufferGeometry,
    Float32BufferAttribute,
    InstancedBufferAttribute,
    InstancedMesh,
    Matrix4,
    Mesh,
    MeshBasicMaterial,
    MeshStandardMaterial,
    Quaternion,
    Vector3
} from "three"
import { wallGround, type WallGround } from "../map/dungeonWalls"
import { EdgeType, FaceType } from "../map/geometry"
import {
    type NearSpaces,
    type NearWalls,
    thickWallCuts,
    thinWallEndSpaces,
    thinWallSpaces
} from "../map/nearWalls"
import type PatchWorld from "../map/PatchWorld"
import { SLOT_SHIFT } from "../map/PatchWorld"
import { faceOf, next, prev } from "../map/QuadPatch"
import { SCALE } from "./scene3d"

const TAU = Math.PI * 2

/*
 * Meshes of the walls of a dungeon level: thick walls raised from the wall ground and thin walls on the wall edges.
 */

/**
 * Height of the thick walls in world units
 */
export const THICK_WALL_HEIGHT = 0.6

/**
 * Size of the thin walls in world units. They stay a little lower than the thick walls because they end inside of them,
 * and tops at the same height would flicker.
 */
export const THIN_WALL_HEIGHT = 0.58
export const THIN_WALL_THICKNESS = 0.06

/**
 * How far a thin wall reaches past both ends of its edge in world units, so walls meeting at a vertex run into each other
 */
export const THIN_WALL_OVERLAP = THIN_WALL_THICKNESS / 2

/**
 * How far the rounding of a corner reaches along the thin walls in world units, and the number of flat pieces of its curve
 */
export const THIN_WALL_ROUNDING = 0.16
export const THIN_WALL_ROUNDING_STEPS = 2

/**
 * How far thin walls reach into thick ones at most, in world units, which is also the step to look for their sides in
 */
const THIN_WALL_INSET = 0.005

/**
 * Corners wider than this in radians are close to a straight wall and stay as they are
 */
const MAX_ROUNDED_ANGLE = Math.PI * 8 / 9

/**
 * Most angle in radians between the sides of thick walls meeting in an edge that still get shaded as one curved surface.
 * Neighboring sides along curved walls mostly turn by up to 60 degrees, real corners by about 90.
 */
const SMOOTH_ANGLE = Math.PI * 7 / 18

/**
 * Corners narrower than this in radians count as tight where only two thin walls meet: they get rounded on the inner side
 * and flat on the outer side.
 */
export const TIGHT_CORNER_ANGLE = TAU * 0.375

const wallMaterial = new MeshStandardMaterial({ color: "#6e6c72", roughness: 1 })

/**
 * Material of thin walls that meet no other thin wall, which stand alone between thick walls and would pass for an opening
 * otherwise. They are darker and glossier to stand out.
 */
const singleWallMaterial = new MeshStandardMaterial({ color: "#423935", roughness: 0.3 })

/**
 * Color of the sides where cut and solid parts of thick walls meet, which show through the walls that are cut. It is that
 * of their unlit tops, and of the ground under the walls.
 */
export const WALL_INSIDE_COLOR = "#08080a"

const cutSideMaterial = new MeshBasicMaterial({ color: WALL_INSIDE_COLOR })
const thinWallGeometry = new BoxGeometry(1, 1, 1)

/**
 * Size of the door sills in world units: how high they stand off the floor and how deep they reach across their edge.
 * They are low enough to step over and keep from flickering with the floor.
 */
export const DOOR_SILL_HEIGHT = 0.02
export const DOOR_SILL_DEPTH = 0.12

/**
 * Material of the door sills, a warm stone that stands out from the gray floor and walls, and a little
 * glossy to catch the light of a hero
 */
const doorSillMaterial = new MeshStandardMaterial({
    color: "#c2a878",
    roughness: 0.5
})

const NO_SPACES: NearSpaces = [0, 0]


/**
 * Wall ground with what each of its triangles gets cut for
 */
export interface ThickWallGround extends WallGround
{
    /**
     * Spaces for each triangle, see thickWallCuts()
     */
    cuts: NearSpaces[]
}


/**
 * Returns the wall ground of a patch. Nothing gets cut without anything to tell the near walls.
 */
export function createThickWallGround(world: PatchWorld, slot: number, near?: NearWalls): ThickWallGround
{
    const ground = wallGround(world, slot)
    return { ...ground, cuts: near ? thickWallCuts(ground.triangles, near) : ground.triangles.filter((_, i) => i % 6 === 0).map(() => NO_SPACES) }
}


/**
 * Joins the wall grounds of the patches of a level into one, so that the walls don't have sides along the seams between
 * the patches
 */
export function joinThickWallGrounds(grounds: readonly ThickWallGround[]): ThickWallGround
{
    return {
        triangles: grounds.flatMap(({ triangles }) => triangles),
        outline: grounds.flatMap(({ outline }) => outline),
        cuts: grounds.flatMap(({ cuts }) => cuts)
    }
}


/**
 * Sides of thick walls, as [x0, z0, x1, z1] with the outside on the side of (z0 - z1, x1 - x0) like the outline of the
 * wall ground, and the spaces the triangle they belong to gets cut for
 */
interface ThickWallSides
{
    /** those facing out of the wall */
    outer: [number[], NearSpaces][]
    /** those between triangles that get cut for different spaces */
    cut: [number[], NearSpaces][]
}


function sameCut([a0, a1]: NearSpaces, [b0, b1]: NearSpaces): boolean
{
    return a0 === b0 && a1 === b1 || a0 === b1 && a1 === b0
}


/**
 * Returns the sides of the thick walls. Triangles that get cut for the same spaces make up closed pieces of the walls, with
 * sides to the outside and to the pieces next to them.
 */
function thickWallSides({ triangles, cuts }: ThickWallGround): ThickWallSides
{
    const key = (x0: number, z0: number, x1: number, z1: number) => x0 + "," + z0 + "," + x1 + "," + z1
    const triangleOf = new Map<string, number>()
    for (let i = 0; i < triangles.length; i += 6)
    {
        for (let j = 0; j < 6; j += 2)
        {
            const k = (j + 2) % 6
            triangleOf.set(key(triangles[i + j], triangles[i + j + 1], triangles[i + k], triangles[i + k + 1]), i / 6)
        }
    }

    const sides: ThickWallSides = { outer: [], cut: [] }
    for (let i = 0; i < triangles.length; i += 6)
    {
        const cut = cuts[i / 6]
        for (let j = 0; j < 6; j += 2)
        {
            const k = (j + 2) % 6
            const x0 = triangles[i + j], z0 = triangles[i + j + 1], x1 = triangles[i + k], z1 = triangles[i + k + 1]
            const other = triangleOf.get(key(x1, z1, x0, z0))
            if (other === undefined)
            {
                sides.outer.push([[x0, z0, x1, z1], cut])
            }
            else if (!sameCut(cut, cuts[other]))
            {
                sides.cut.push([[x0, z0, x1, z1], cut])
            }
        }
    }
    return sides
}


/**
 * Creates the thick walls: the wall ground raised to wall height, with sides along its outline. Each corner tells the spaces
 * it gets cut for in its "nearSpace" attribute, see applyWallCut(). The triangles that get cut for the same spaces make up
 * pieces that are closed by createThickWallCutSides(), so that what shows through a cut is always a wall.
 *
 * @param ground    wall ground of a patch, or those of all patches joined
 */
export function createThickWalls(ground: ThickWallGround): Mesh
{
    const positions: number[] = []
    const nearSpace: number[] = []
    const { triangles, cuts } = ground

    for (let i = 0; i < triangles.length; i += 2)
    {
        positions.push(triangles[i] * SCALE, THICK_WALL_HEIGHT, triangles[i + 1] * SCALE)
        nearSpace.push(...cuts[Math.floor(i / 6)])
    }

    for (const [segment, cut] of thickWallSides(ground).outer)
    {
        pushSide(positions, segment)
        for (let i = 0; i < 6; i++)
        {
            nearSpace.push(...cut)
        }
    }

    const geometry = new BufferGeometry()
    geometry.setAttribute("position", new Float32BufferAttribute(positions, 3))
    geometry.setAttribute("nearSpace", new Float32BufferAttribute(nearSpace, 2))
    // flat sides would each look like a column bulging out under the light, which changes direction along them
    geometry.setAttribute("normal", new Float32BufferAttribute(smoothNormals(positions, SMOOTH_ANGLE), 3))
    geometry.computeBoundingSphere()
    return new Mesh(geometry, wallMaterial)
}


/**
 * Creates the sides between the pieces of the thick walls that get cut for different spaces, which close each piece. They
 * face out of their piece and are unlit, so a solid piece shows a dark side where the one next to it is cut. They belong
 * to their piece in the "nearSpace" attribute, for applyWallCut() to leave them out when it is cut.
 *
 * @param ground    wall ground of a patch, or those of all patches joined
 */
export function createThickWallCutSides(ground: ThickWallGround): Mesh
{
    const positions: number[] = []
    const nearSpace: number[] = []
    for (const [segment, cut] of thickWallSides(ground).cut)
    {
        pushSide(positions, segment)
        for (let i = 0; i < 6; i++)
        {
            nearSpace.push(...cut)
        }
    }

    const geometry = new BufferGeometry()
    geometry.setAttribute("position", new Float32BufferAttribute(positions, 3))
    geometry.setAttribute("nearSpace", new Float32BufferAttribute(nearSpace, 2))
    geometry.computeBoundingSphere()
    return new Mesh(geometry, cutSideMaterial)
}


/**
 * Adds the two triangles of the side of a thick wall on the given segment of the outline
 */
function pushSide(positions: number[], [x0, z0, x1, z1]: readonly number[]): void
{
    const ax = x0 * SCALE, az = z0 * SCALE, bx = x1 * SCALE, bz = z1 * SCALE
    positions.push(
        ax, 0, az, bx, 0, bz, bx, THICK_WALL_HEIGHT, bz,
        ax, 0, az, bx, THICK_WALL_HEIGHT, bz, ax, THICK_WALL_HEIGHT, az
    )
}


/**
 * Returns the normals of separate triangles, shaded as one surface across edges where they meet at a shallow angle and
 * sharp across the others. A corner shared by triangles gets the average of their normals, each as much as its angle there.
 *
 * @param positions     corners of the triangles, three numbers each
 * @param maxAngle      most angle in radians between triangles to shade as one
 *
 * @return normal for each corner
 */
export function smoothNormals(positions: readonly number[], maxAngle: number): number[]
{
    const count = positions.length / 9
    const faceNormals: Vector3[] = []
    const weights: number[] = []
    const corners = new Map<string, number[]>()
    const a = new Vector3(), b = new Vector3(), c = new Vector3(), ab = new Vector3(), ac = new Vector3()
    for (let i = 0; i < count; i++)
    {
        a.fromArray(positions, i * 9)
        b.fromArray(positions, i * 9 + 3)
        c.fromArray(positions, i * 9 + 6)
        faceNormals.push(ab.subVectors(b, a).clone().cross(ac.subVectors(c, a)).normalize())
        weights.push(
            ab.subVectors(b, a).angleTo(ac.subVectors(c, a)),
            ab.subVectors(a, b).angleTo(ac.subVectors(c, b)),
            ab.subVectors(a, c).angleTo(ac.subVectors(b, c))
        )
        for (let j = 0; j < 3; j++)
        {
            const k = i * 9 + j * 3
            const key = positions[k] + "," + positions[k + 1] + "," + positions[k + 2]
            const shared = corners.get(key)
            if (shared)
            {
                shared.push(i * 3 + j)
            }
            else
            {
                corners.set(key, [i * 3 + j])
            }
        }
    }

    const minCos = Math.cos(maxAngle)
    const normals = new Array<number>(positions.length)
    const sum = new Vector3()
    for (const shared of corners.values())
    {
        for (const corner of shared)
        {
            const own = faceNormals[Math.floor(corner / 3)]
            sum.set(0, 0, 0)
            for (const other of shared)
            {
                const normal = faceNormals[Math.floor(other / 3)]
                if (normal.dot(own) >= minCos)
                {
                    sum.addScaledVector(normal, weights[other])
                }
            }
            sum.normalize().toArray(normals, corner * 3)
        }
    }
    return normals
}


/**
 * Corner of a face between two thin walls, in world units
 */
export interface ThinWallCorner
{
    /**
     * Where the walls meet
     */
    x: number
    z: number

    /**
     * Other ends of the walls
     */
    ax: number
    az: number
    bx: number
    bz: number

    /**
     * Whether only these two walls meet there
     */
    tight: boolean
}


/**
 * Returns the number of thin walls at each vertex, by its plan position as "x,z"
 */
function countWallsAt(world: PatchWorld, slots: readonly number[]): Map<string, number>
{
    // a wall edge has one half edge starting at each of its ends, also on a seam, where patches have vertices of their own
    const wallsAt = new Map<string, number>()
    for (const slot of slots)
    {
        const { positions, vertex, edgeType } = world.getPatch(slot)
        for (let h = 0; h < edgeType.length; h++)
        {
            if (edgeType[h] === EdgeType.WALL.index)
            {
                const key = positions[vertex[h] * 3] + "," + positions[vertex[h] * 3 + 1]
                wallsAt.set(key, (wallsAt.get(key) ?? 0) + 1)
            }
        }
    }
    return wallsAt
}


/**
 * Returns the thin walls that meet no other thin wall at either end, by the lower global id of their half edges
 *
 * @param world     world with all patches of the level
 * @param slots     slots of the patches of the level
 */
export function findSingleThinWalls(world: PatchWorld, slots: readonly number[]): Set<number>
{
    const wallsAt = countWallsAt(world, slots)
    const single = new Set<number>()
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
            const v0 = vertex[h] * 3
            const v1 = vertex[next(h)] * 3
            const at0 = wallsAt.get(positions[v0] + "," + positions[v0 + 1])
            const at1 = wallsAt.get(positions[v1] + "," + positions[v1 + 1])
            if (at0 === 1 && at1 === 1)
            {
                single.add(base | h)
            }
        }
    }
    return single
}


/**
 * Returns the corners of faces with sharp shapes to take care of: where more than two thin walls meet or where two of them
 * meet at a tight angle. A corner only counts if thin walls are on both of its sides, so it's never next to a door.
 *
 * @param world     world with all patches of the level
 * @param slots     slots of the patches of the level
 */
export function findThinWallCorners(world: PatchWorld, slots: readonly number[]): ThinWallCorner[]
{
    const wallsAt = countWallsAt(world, slots)
    const corners: ThinWallCorner[] = []
    for (const slot of slots)
    {
        const { positions, vertex, edgeType } = world.getPatch(slot)
        for (let h = 0; h < edgeType.length; h++)
        {
            if (edgeType[h] !== EdgeType.WALL.index || edgeType[prev(h)] !== EdgeType.WALL.index)
            {
                continue
            }

            const v = vertex[h] * 3
            const a = vertex[next(h)] * 3
            const b = vertex[prev(h)] * 3
            const tight = wallsAt.get(positions[v] + "," + positions[v + 1]) === 2 && cornerAngle(
                positions[a] - positions[v], positions[a + 1] - positions[v + 1],
                positions[b] - positions[v], positions[b + 1] - positions[v + 1]
            ) < TIGHT_CORNER_ANGLE
            if (tight || wallsAt.get(positions[v] + "," + positions[v + 1])! > 2)
            {
                corners.push({
                    x: positions[v] * SCALE,
                    z: positions[v + 1] * SCALE,
                    ax: positions[a] * SCALE,
                    az: positions[a + 1] * SCALE,
                    bx: positions[b] * SCALE,
                    bz: positions[b + 1] * SCALE,
                    tight
                })
            }
        }
    }
    return corners
}


/**
 * Creates the thin walls of a level, one scaled cube per wall edge. They reach past their ends to run into each other,
 * except at tight corners, where createThinWallCorners() closes the outer side. Single walls, which meet no other thin wall,
 * get a mesh of their own with a glossier material.
 *
 * @param world     world with all patches of the level
 * @param slots     slots of the patches of the level
 * @param single    whether to create the single walls or all others
 * @param near      tells the near walls, which gives each wall the space to get cut for, see applyWallCut()
 * @param inThickWall   tells the places inside of thick walls, see createWallFinder(). Without it walls don't end there, and
 *                      show from within thick walls that are cut.
 */
export function createThinWalls(
    world: PatchWorld,
    slots: readonly number[],
    single: boolean,
    near?: NearWalls,
    inThickWall?: (x: number, z: number) => boolean
): InstancedMesh
{
    const singles = findSingleThinWalls(world, slots)
    const tight = new Set(findThinWallCorners(world, slots).filter(({ tight }) => tight).map(({ x, z }) => x + "," + z))

    const matrices: Matrix4[] = []
    const nearSpace: number[] = []
    const position = new Vector3()
    const rotation = new Quaternion()
    const scale = new Vector3()
    const up = new Vector3(0, 1, 0)

    for (const slot of slots)
    {
        const { positions, vertex, edgeType } = world.getPatch(slot)
        const base = slot << SLOT_SHIFT

        for (let h = 0; h < edgeType.length; h++)
        {
            // both half edges have the type, the lower global id draws the wall, also on a seam
            if (edgeType[h] !== EdgeType.WALL.index || (base | h) > world.twin(base | h)
                || singles.has(base | h) !== single)
            {
                continue
            }

            const v0 = vertex[h] * 3
            const v1 = vertex[next(h)] * 3
            const x0 = positions[v0] * SCALE, z0 = positions[v0 + 1] * SCALE
            const x1 = positions[v1] * SCALE, z1 = positions[v1 + 1] * SCALE
            const length = Math.hypot(x1 - x0, z1 - z0)
            let reach0 = tight.has(x0 + "," + z0) ? 0 : THIN_WALL_OVERLAP
            let reach1 = tight.has(x1 + "," + z1) ? 0 : THIN_WALL_OVERLAP
            if (inThickWall)
            {
                const dx = (x1 - x0) / length, dz = (z1 - z0) / length
                reach0 -= lengthInside(x0 - dx * reach0, z0 - dz * reach0, dx, dz, length + reach0, inThickWall)
                reach1 -= lengthInside(x1 + dx * reach1, z1 + dz * reach1, -dx, -dz, length + reach1, inThickWall)
                if (length + reach0 + reach1 <= 0)
                {
                    continue
                }
            }
            const shift = (reach1 - reach0) / 2 / length
            matrices.push(new Matrix4().compose(
                position.set(
                    (x0 + x1) / 2 + (x1 - x0) * shift,
                    THIN_WALL_HEIGHT / 2,
                    (z0 + z1) / 2 + (z1 - z0) * shift
                ),
                rotation.setFromAxisAngle(up, Math.atan2(z0 - z1, x1 - x0)),
                scale.set(length + reach0 + reach1, THIN_WALL_HEIGHT, THIN_WALL_THICKNESS)
            ))
            nearSpace.push(...(near ? thinWallSpaces(world, base | h, near) : NO_SPACES))
        }
    }

    let geometry = thinWallGeometry
    if (near)
    {
        geometry = thinWallGeometry.clone()
        geometry.setAttribute("nearSpace", new InstancedBufferAttribute(new Float32Array(nearSpace), 2))
    }
    const mesh = new InstancedMesh(geometry, single ? singleWallMaterial : wallMaterial, matrices.length)
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix))
    return mesh
}


/**
 * Returns how much to take off the end of a thin wall, which is what is inside of thick walls with its full thickness but
 * for an inset
 */
function lengthInside(
    x: number,
    z: number,
    dx: number,
    dz: number,
    length: number,
    inThickWall: (x: number, z: number) => boolean
): number
{
    const sideX = -dz * THIN_WALL_THICKNESS / 2, sideZ = dx * THIN_WALL_THICKNESS / 2
    let inside = 0
    while (
        inside < length
        && inThickWall(x + dx * inside + sideX, z + dz * inside + sideZ)
        && inThickWall(x + dx * inside - sideX, z + dz * inside - sideZ)
    )
    {
        inside += THIN_WALL_INSET
    }
    return Math.max(0, inside >= length ? inside : inside - THIN_WALL_INSET)
}


/**
 * Creates what takes the sharp shapes out of the corners of thin walls: the rounding on their inner sides and the flat
 * outer side of tight corners.
 *
 * @param world     world with all patches of the level
 * @param slots     slots of the patches of the level
 * @param near      tells the near walls. A corner gets cut along with the near walls that end at it.
 */
export function createThinWallCorners(world: PatchWorld, slots: readonly number[], near?: NearWalls): Mesh
{
    const triangles: number[] = []
    const normals: number[] = []
    const nearSpace: number[] = []
    const spaces = near ? thinWallEndSpaces(world, slots, near) : new Map<string, NearSpaces>()
    for (const { x, z, ax, az, bx, bz, tight } of findThinWallCorners(world, slots))
    {
        addRoundedCorner(triangles, normals, x, z, ax, az, bx, bz)
        if (tight)
        {
            addFlatCorner(triangles, normals, x, z, ax, az, bx, bz)
        }
        const at = spaces.get(x + "," + z) ?? NO_SPACES
        while (nearSpace.length < triangles.length / 3 * 2)
        {
            nearSpace.push(...at)
        }
    }

    const geometry = new BufferGeometry()
    geometry.setAttribute("position", new Float32BufferAttribute(triangles, 3))
    if (near)
    {
        geometry.setAttribute("nearSpace", new Float32BufferAttribute(nearSpace, 2))
    }
    geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3))
    geometry.computeBoundingSphere()
    return new Mesh(geometry, wallMaterial)
}


/**
 * Returns the angle between two directions in radians
 */
function cornerAngle(ax: number, az: number, bx: number, bz: number): number
{
    return Math.acos(Math.min(1, Math.max(-1, (ax * bx + az * bz) / Math.hypot(ax, az) / Math.hypot(bx, bz))))
}


/**
 * Adds the rounding of one corner: the top and curved side of what fills the space between the two walls and a curve
 * touching both of them.
 *
 * @param triangles     receives the positions
 * @param normals       receives the normals
 * @param x             corner of the walls
 * @param z             corner of the walls
 * @param ax            other end of the first wall
 * @param az            other end of the first wall
 * @param bx            other end of the second wall
 * @param bz            other end of the second wall
 */
export function addRoundedCorner(
    triangles: number[],
    normals: number[],
    x: number, z: number,
    ax: number, az: number,
    bx: number, bz: number
): void
{
    const aLength = Math.hypot(ax - x, az - z)
    const bLength = Math.hypot(bx - x, bz - z)
    const adx = (ax - x) / aLength, adz = (az - z) / aLength
    const bdx = (bx - x) / bLength, bdz = (bz - z) / bLength

    const angle = cornerAngle(adx, adz, bdx, bdz)
    const half = angle / 2
    // the rounding starts where the sides of the walls meet and has to fit on what is left of them
    if (
        angle > MAX_ROUNDED_ANGLE ||
        THIN_WALL_THICKNESS / 2 / Math.tan(half) + THIN_WALL_ROUNDING > Math.min(aLength, bLength)
    )
    {
        return
    }

    const inner = THIN_WALL_THICKNESS / 2 / Math.sin(angle)
    const cx = x + (adx + bdx) * inner
    const cz = z + (adz + bdz) * inner

    // the curve is part of a circle touching both walls at the end of the rounding
    const radius = THIN_WALL_ROUNDING * Math.tan(half)
    const middle = Math.hypot(adx + bdx, adz + bdz)
    const center = THIN_WALL_ROUNDING / Math.cos(half) / middle
    const ox = cx + (adx + bdx) * center
    const oz = cz + (adz + bdz) * center

    const fromX = cx + adx * THIN_WALL_ROUNDING - ox, fromZ = cz + adz * THIN_WALL_ROUNDING - oz
    const toX = cx + bdx * THIN_WALL_ROUNDING - ox, toZ = cz + bdz * THIN_WALL_ROUNDING - oz

    const curve: number[][] = []
    for (let i = 0; i <= THIN_WALL_ROUNDING_STEPS; i++)
    {
        const s = i / THIN_WALL_ROUNDING_STEPS
        const px = fromX + (toX - fromX) * s, pz = fromZ + (toZ - fromZ) * s
        const scale = radius / Math.hypot(px, pz)
        curve.push([ox + px * scale, oz + pz * scale])
    }

    // shaded as the circle, which makes it one surface with the sides of the walls it touches
    const toCenter = curve.map(([px, pz]) => [(ox - px) / radius, (oz - pz) / radius])
    for (let i = 0; i < THIN_WALL_ROUNDING_STEPS; i++)
    {
        addWedge(triangles, normals, cx, cz, curve[i][0], curve[i][1], curve[i + 1][0], curve[i + 1][1], toCenter[i], toCenter[i + 1])
    }
}


/**
 * Adds the flat outer side of a tight corner: walls ending at the corner leave a gap between their outer sides, which this
 * closes with a straight line.
 *
 * @param triangles     receives the positions
 * @param normals       receives the normals
 * @param x             corner of the walls
 * @param z             corner of the walls
 * @param ax            other end of the first wall
 * @param az            other end of the first wall
 * @param bx            other end of the second wall
 * @param bz            other end of the second wall
 */
export function addFlatCorner(
    triangles: number[],
    normals: number[],
    x: number, z: number,
    ax: number, az: number,
    bx: number, bz: number
): void
{
    const aLength = Math.hypot(ax - x, az - z)
    const bLength = Math.hypot(bx - x, bz - z)
    const adx = (ax - x) / aLength, adz = (az - z) / aLength
    const bdx = (bx - x) / bLength, bdz = (bz - z) / bLength

    // the outer side of a wall is the one facing away from the other wall
    const side = THIN_WALL_THICKNESS / 2
    const aSide = adz * bdx - adx * bdz < 0 ? side : -side
    const bSide = bdz * adx - bdx * adz < 0 ? side : -side

    addWedge(triangles, normals, x, z, x + adz * aSide, z - adx * aSide, x + bdz * bSide, z - bdx * bSide)
}


/**
 * Adds a three-sided piece of wall from its top and its outer side, the other two sides are against other walls
 *
 * @param triangles     receives the positions
 * @param normals       receives the normals
 * @param cx            point of the top that isn't on the outer side
 * @param cz            point of the top that isn't on the outer side
 * @param x0            start of the outer side
 * @param z0            start of the outer side
 * @param x1            end of the outer side
 * @param z1            end of the outer side
 * @param n0            horizontal normal of the outer side at its start, that of the flat side without it
 * @param n1            horizontal normal of the outer side at its end
 */
function addWedge(
    triangles: number[],
    normals: number[],
    cx: number, cz: number,
    x0: number, z0: number,
    x1: number, z1: number,
    n0?: number[],
    n1?: number[]
): void
{
    // wind the top so the normal points up, its outer edge is the one for the side then
    if ((x0 - cx) * (z1 - cz) - (z0 - cz) * (x1 - cx) > 0)
    {
        [x0, z0, x1, z1] = [x1, z1, x0, z0]
        ;[n0, n1] = [n1, n0]
    }
    triangles.push(
        cx, THIN_WALL_HEIGHT, cz, x0, THIN_WALL_HEIGHT, z0, x1, THIN_WALL_HEIGHT, z1,
        x0, 0, z0, x1, 0, z1, x1, THIN_WALL_HEIGHT, z1,
        x0, 0, z0, x1, THIN_WALL_HEIGHT, z1, x0, THIN_WALL_HEIGHT, z0
    )

    const length = Math.hypot(x1 - x0, z1 - z0)
    const flat = [(z0 - z1) / length, (x1 - x0) / length]
    const [ax, az] = n0 ?? flat, [bx, bz] = n1 ?? flat
    normals.push(
        0, 1, 0, 0, 1, 0, 0, 1, 0,
        ax, 0, az, bx, 0, bz, bx, 0, bz,
        ax, 0, az, bx, 0, bz, ax, 0, az
    )
}


/**
 * Finds where the sills of the doors of a level go. Each door edge gets one, except where a face has doors on two edges
 * next to each other, as their sills would run into each other at the corner. Those two make way for one sill that leads
 * on from the face: on the one other edge of it that is open, or diagonally across it if both are, cutting off the corner
 * of the doors. A face open on neither side is a corridor of one face around the corner between two rooms, which reads as
 * an opening without any sill.
 *
 * @param world     world with all patches of the level
 * @param slots     slots of the patches of the level
 *
 * @return start and end of each sill in world units, as x0, z0, x1, z1
 */
export function findDoorSills(world: PatchWorld, slots: readonly number[]): number[]
{
    const isDoor = (h: number) => world.edgeType(h) === EdgeType.DOOR.index
    const isOpen = (h: number) => {
        const twin = world.twin(h)
        return world.edgeType(h) === EdgeType.OPEN.index && twin >= 0 && world.faceType(faceOf(twin)) === FaceType.PAVED.index
    }
    // edges by the lower of their half edges, which have the type on both sides
    const edgeOf = (h: number) => Math.min(h, world.twin(h))

    // faces with doors on two neighboring edges, by the first of those doors and the other edges that are open
    const corners: { door: number, open: number[] }[] = []
    for (const slot of slots)
    {
        const faces = world.getPatch(slot).faceType.length
        for (let local = 0; local < faces; local++)
        {
            const first = (slot << SLOT_SHIFT) | local * 4
            const doors = [0, 1, 2, 3].map(i => first + i).filter(isDoor)
            // the first door ends where the second one starts
            const door = doors.find(h => doors.includes(next(h)))
            if (doors.length === 2 && door !== undefined)
            {
                corners.push({ door, open: [next(next(door)), prev(door)].filter(isOpen) })
            }
        }
    }
    // A corridor of one face can share a door with a room face whose sill moves, so those go first. The corridor loses its
    // other sill as well then.
    corners.sort((a, b) => b.open.length - a.open.length)

    const replaced = new Set<number>()
    const sills: [number, number][] = []
    for (const { door, open } of corners)
    {
        const doors = [edgeOf(door), edgeOf(next(door))]
        if (open.length > 0 && doors.some(h => replaced.has(h)))
        {
            continue
        }
        doors.forEach(h => replaced.add(h))
        if (open.length > 0)
        {
            sills.push(open.length === 1 ? [open[0], next(open[0])] : [door, next(next(door))])
        }
    }

    for (const slot of slots)
    {
        const { edgeType } = world.getPatch(slot)
        for (let local = 0; local < edgeType.length; local++)
        {
            const h = (slot << SLOT_SHIFT) | local
            if (isDoor(h) && h === edgeOf(h) && !replaced.has(h))
            {
                sills.push([h, next(h)])
            }
        }
    }

    // the same edge can be where the sills of both of its faces moved to
    const seen = new Set<string>()
    const ends: number[] = []
    const position = [0, 0, 0]
    for (const [from, to] of sills)
    {
        world.position(from, position)
        const x0 = position[0] * SCALE, z0 = position[1] * SCALE
        world.position(to, position)
        const x1 = position[0] * SCALE, z1 = position[1] * SCALE
        const key = [x0 + "," + z0, x1 + "," + z1].sort().join(" ")
        if (!seen.has(key))
        {
            seen.add(key)
            ends.push(x0, z0, x1, z1)
        }
    }
    return ends
}


/**
 * Creates the sills of the doors of a level, see findDoorSills(). The walls next to a door look much the same as the gap
 * between them once they are cut, and the sills show where the gaps are. They are low slabs, whose edges catch the light.
 *
 * @param world     world with all patches of the level
 * @param slots     slots of the patches of the level
 */
export function createDoorSills(world: PatchWorld, slots: readonly number[]): InstancedMesh
{
    const ends = findDoorSills(world, slots)
    const position = new Vector3()
    const rotation = new Quaternion()
    const scale = new Vector3()
    const up = new Vector3(0, 1, 0)
    const matrix = new Matrix4()

    const mesh = new InstancedMesh(thinWallGeometry, doorSillMaterial, ends.length / 4)
    for (let i = 0; i < ends.length; i += 4)
    {
        const [x0, z0, x1, z1] = ends.slice(i, i + 4)
        mesh.setMatrixAt(i / 4, matrix.compose(
            position.set((x0 + x1) / 2, DOOR_SILL_HEIGHT / 2, (z0 + z1) / 2),
            rotation.setFromAxisAngle(up, Math.atan2(z0 - z1, x1 - x0)),
            scale.set(Math.hypot(x1 - x0, z1 - z0), DOOR_SILL_HEIGHT, DOOR_SILL_DEPTH)
        ))
    }
    mesh.receiveShadow = true
    return mesh
}
