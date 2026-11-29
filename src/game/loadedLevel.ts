import Prando from "prando"
import { type PerspectiveCamera, type Scene, Vector3 } from "three"
import { faceCenter } from "../map/dungeonLights"
import { entranceRoom, EXIT_HALF_SIZE, findRoomRoles, type LevelExit } from "../map/dungeonRoles"
import { createFloorWalls, entranceFace, type FloorSpot, type FloorWalls, moveOnFloor, seesAcross } from "../map/dungeonWays"
import { findFireRoom, type FireRoom } from "../map/fireRoom"
import { fixtureSegments } from "../map/fixtures"
import type { DungeonLevel } from "../map/generateDungeon"
import MeepleCrowd, { LEVEL_MEEPLE_SCALE, type Meeple } from "../meeple/Meeple3D"
import { randomLook } from "../meeple/look"
import FireHazard from "../monster/fireHazard"
import FireRain from "../monster/fireRain"
import { HERO_RADIUS } from "../monster/monsters"
import { planSpawns, type Spawn } from "../monster/spawns"
import ShotView from "../items/ShotView"
import { createLevelMeshes, type LevelMeshes } from "../render/dungeonLevel"
import { createExitMeshes } from "../render/exitMeshes"
import SwitchView from "../render/SwitchView"
import SceneFraming from "../scene/sceneFraming"
import { placeStranger, type StrangerSpot } from "../scene/stranger"
import LevelSound from "../sound/LevelSound"
import { mixer } from "../sound/mixer"
import SoundSpaces from "../sound/soundSpaces"
import ChestHoard, { CHEST_HALF_DEPTH, CHEST_HALF_WIDTH, type ChestSpot, type OpenedChests } from "../treasure/chests"
import TreasureView from "../treasure/TreasureView"
import Exploration, { inUnexplored } from "./exploration"
import { placeFixtures } from "./levelFixtures"
import LevelMonsters from "./levelMonsters"
import Shots from "./shots"

/**
 * Room a meeple needs around it on the floor, in world units
 */
export const ROOM_AROUND = HERO_RADIUS

/**
 * Most heroes in one level
 */
const MAX_HEROES = 16

/**
 * How far around them in world units a hero gets to know the floor they can see
 */
const VISIT_REACH = 2.5

/**
 * Added to the seed of a level for the coins of its chests, to not get the same numbers as its cuboids
 */
const COIN_SEED = 0x7c3a

const spot: FloorSpot = { face: 0, x: 0, z: 0 }

/**
 * Everything of a level that takes the dungeon from the map worker, put into the scene together once it is there: the
 * floor and walls, chests, exits, the stranger, the fire room, the monsters, what heroes throw and shoot, and the sound
 */
export default class LoadedLevel
{
    readonly meshes: LevelMeshes
    readonly floorWalls: FloorWalls
    /** the walls with the chests, which are in the way without keeping anyone from seeing past them */
    readonly solidWalls: FloorWalls
    /** every face that can be walked on */
    readonly floorSet: ReadonlySet<number>
    readonly slots: number[]
    /** the face the heroes come in on */
    readonly entrance: number
    readonly exploration: Exploration
    /** rooms of the level a hero has seen any of, by index */
    private readonly roomsFound: boolean[]
    readonly exits: LevelExit[]
    readonly chests: ChestHoard
    readonly treasure: TreasureView
    /** the heroes and the stranger */
    readonly crowd: MeepleCrowd
    /** null for a level without one */
    readonly strangerSpot: StrangerSpot | null
    readonly stranger: Meeple | null
    readonly framing: SceneFraming
    /** null for a level without one, like the hazard and the lever in it */
    readonly fireRoom: FireRoom | null
    readonly hazard: FireHazard | null
    readonly lever: SwitchView | null
    readonly hazardFire: FireRain
    readonly horde: LevelMonsters
    readonly shots: Shots
    readonly shotView: ShotView
    readonly sound: LevelSound

    /**
     * @param level     the dungeon from the map worker
     * @param seed      seed of the level
     * @param scene     what everything goes into
     * @param camera    the camera of the level, which scenes take over
     * @param opened    what happened to the chests of the level before, gets changed along with them
     * @param explored  where heroes have been before, see Exploration.encode()
     * @param fireOff   a hero turned off the fire of the fire room before
     * @param monsterSkill how well soldiers and wizards fight, see monsterSkill()
     */
    constructor(
        readonly level: DungeonLevel,
        seed: number,
        scene: Scene,
        camera: PerspectiveCamera,
        opened: OpenedChests,
        explored: string | undefined,
        fireOff: boolean,
        monsterSkill: number
    )
    {
        const meshes = createLevelMeshes(level)
        const { world, segments, field } = meshes
        this.meshes = meshes
        const floorWalls = createFloorWalls(segments, ROOM_AROUND)
        this.floorWalls = floorWalls
        scene.add(...meshes.meshes)
        this.slots = level.patches.map((_, slot) => slot)
        this.entrance = entranceFace(world, level)
        this.floorSet = new Set([...level.rooms.flat(), ...level.corridors.flatMap(({ faces }) => faces)])
        const exploration = new Exploration(world, this.slots, explored)
        this.exploration = exploration
        // those found before gained their experience then
        this.roomsFound = level.rooms.map(faces => faces.some(face => exploration.has(face)))

        // chests and exits
        const { exits, chests: spots } = placeFixtures(level, world, segments, seed)
        this.exits = exits
        scene.add(createExitMeshes(exits, field))
        const solid = Float64Array.of(
            ...segments,
            ...fixtureSegments(spots, CHEST_HALF_WIDTH, CHEST_HALF_DEPTH),
            ...fixtureSegments(exits, EXIT_HALF_SIZE, EXIT_HALF_SIZE)
        )
        this.solidWalls = createFloorWalls(solid, ROOM_AROUND)
        this.chests = new ChestHoard(spots, seed + COIN_SEED, (chest, dx, dz) => this.coinLanding(chest, dx, dz), opened)
        this.treasure = new TreasureView(this.chests.chests, field)
        scene.add(this.treasure.group)
        this.framing = new SceneFraming(camera, world, this.solidWalls, floorWalls)

        // the stranger takes one more
        const crowd = new MeepleCrowd(MAX_HEROES + 1, LEVEL_MEEPLE_SCALE)
        crowd.showSilhouettes()
        crowd.setLightField(field)
        scene.add(crowd.group)
        this.crowd = crowd
        const { rooms, corridors } = level
        this.strangerSpot = placeStranger(rooms, entranceRoom(rooms, corridors), face => faceCenter(world, face), seed)
        this.stranger = this.strangerSpot && this.addStranger(this.strangerSpot, seed)

        // the fire room isn't the room of the stranger, who gets to talk in peace
        this.hazardFire = new FireRain({
            sees: (x0, z0, x1, z1) => seesAcross(floorWalls, x0, z0, x1, z1),
            // the walls are checked when the lines are laid out
            wallDistance: () => Infinity
        })
        const fireRoom = findFireRoom(level, world, segments, seed, new Set(this.strangerSpot ? [this.strangerSpot.room] : []))
        this.fireRoom = fireRoom
        this.hazard = fireRoom && new FireHazard(fireRoom, new Set(rooms[fireRoom.room]), this.hazardFire)
        this.lever = fireRoom && new SwitchView(fireRoom.lever, field)
        if (this.lever)
        {
            scene.add(this.lever.group)
        }
        if (fireOff)
        {
            this.hazard?.switchOff()
            this.lever?.toggle(true)
        }

        this.horde = new LevelMonsters(meshes, this.planSpawns(seed), this.solidWalls, floorWalls, solid, this.hazardFire, monsterSkill)
        scene.add(...this.horde.groups)

        // what heroes throw and shoot flies over chests like the flying monsters
        const spaces = new Map<number, number>()
        rooms.forEach((faces, index) => faces.forEach(face => spaces.set(face, index)))
        corridors.forEach(({ faces }, index) => faces.forEach(face => spaces.set(face, rooms.length + index)))
        this.shots = new Shots({
            sees: (x0, z0, x1, z1) => seesAcross(floorWalls, x0, z0, x1, z1),
            move: (shot, dx, dz) => moveOnFloor(world, floorWalls, shot, dx, dz),
            spaceOf: face => spaces.get(face) ?? -1
        })
        this.shotView = new ShotView(field, segments)
        scene.add(this.shotView.group)

        this.sound = this.createSound(seed)
    }

    /**
     * Puts the stranger of the level in the middle of their room
     */
    private addStranger({ face }: StrangerSpot, seed: number): Meeple
    {
        const [x, z] = faceCenter(this.meshes.world, face)
        const stranger: Meeple = {
            position: new Vector3(x, 0, z),
            facing: 0,
            look: { ...randomLook(), moustache: true },
            phase: seed,
            name: "",
            gait: 0.5,
            walking: false
        }
        this.crowd.add(stranger)
        return stranger
    }

    /**
     * Returns the monsters to put in: nothing in the room the heroes come in by, nor in those nobody can get to, nor where
     * the stranger stands
     */
    private planSpawns(seed: number): Spawn[]
    {
        const { rooms, corridors } = this.level
        const { depths, mainPath } = findRoomRoles(rooms, corridors)
        const closed = new Set(depths.flatMap((depth, room) => depth === Infinity ? [room] : []))
        closed.add(mainPath[mainPath.length - 1])
        if (this.strangerSpot)
        {
            closed.add(this.strangerSpot.room)
        }
        const plan = planSpawns({ rooms, closed, limited: new Set(this.fireRoom ? [this.fireRoom.room] : []) }, new Prando(seed))
        // the plan is the same for the seed, and those on known floor get left out of it
        return inUnexplored(plan.flatMap(({ spawns }) => spawns), this.exploration)
    }

    private createSound(seed: number): LevelSound
    {
        const { rooms, corridors } = this.level
        const center = (face: number): [number, number] => faceCenter(this.meshes.world, face)
        const middles = rooms.map(faces => {
            let x = 0, z = 0
            for (const face of faces)
            {
                const [fx, fz] = center(face)
                x += fx
                z += fz
            }
            return [x / faces.length, z / faces.length] as const
        })
        return new LevelSound(mixer(), new SoundSpaces(rooms, corridors, center), middles, seed)
    }

    /**
     * Returns where a coin ends up on its way from the front of a chest, which is a place a hero can get to
     */
    private coinLanding({ face, x, z, facing }: ChestSpot, dx: number, dz: number): [number, number]
    {
        const front = CHEST_HALF_DEPTH + ROOM_AROUND * 1.1
        spot.face = face
        spot.x = x + Math.sin(facing) * front
        spot.z = z + Math.cos(facing) * front
        moveOnFloor(this.meshes.world, this.solidWalls, spot, dx, dz)
        return [spot.x, spot.z]
    }

    /**
     * Returns the faces of the room a face is in, undefined for one in a corridor
     */
    roomOf(face: number): number[] | undefined
    {
        return this.level.rooms.find(faces => faces.includes(face))
    }

    /**
     * Visits the floor faces within reach of a point that can be seen from it, going from face to face from the one it is on
     *
     * @returns true if any of them weren't visited before
     */
    visitAround(from: number, x: number, z: number): boolean
    {
        const { meshes: { world }, exploration, floorSet, floorWalls } = this
        let changed = exploration.visit(from)
        const seen = new Set([from])
        const open = [from]
        while (open.length)
        {
            const face = open.pop()!
            for (let h = face * 4; h < face * 4 + 4; h++)
            {
                const twin = world.twin(h)
                const next = twin >> 2
                if (twin < 0 || seen.has(next))
                {
                    continue
                }
                seen.add(next)
                if (!floorSet.has(next))
                {
                    continue
                }
                const [nx, nz] = faceCenter(world, next)
                if (Math.hypot(nx - x, nz - z) <= VISIT_REACH && seesAcross(floorWalls, x, z, nx, nz))
                {
                    changed = exploration.visit(next) || changed
                    open.push(next)
                }
            }
        }
        return changed
    }

    /**
     * Notes the rooms the heroes saw some of for the first time
     *
     * @returns how many there were
     */
    findRooms(): number
    {
        const { exploration, roomsFound } = this
        let found = 0
        this.level.rooms.forEach((faces, room) =>
        {
            if (!roomsFound[room] && faces.some(face => exploration.has(face)))
            {
                roomsFound[room] = true
                found++
            }
        })
        return found
    }

    /**
     * Returns whether there is nothing left to find in the level: heroes have been everywhere, which also means no monsters
     * come back, and all the treasure is gone
     */
    spent(): boolean
    {
        return this.chests.empty && this.exploration.hasAll(this.floorSet)
    }

    /**
     * Returns whether there are any effects that glow
     */
    glowing(): boolean
    {
        return this.hazardFire.drops.length > 0 || this.horde.glowing()
    }
}
