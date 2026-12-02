import {
    ACESFilmicToneMapping,
    Color,
    HemisphereLight,
    PerspectiveCamera,
    Scene,
    Spherical,
    Vector3,
    WebGLRenderer
} from "three"
import { OrbitControls } from "three/addons/controls/OrbitControls.js"
import { faceCenter } from "../map/dungeonLights"
import { EXIT_REACH, type LevelExit } from "../map/dungeonRoles"
import { type FloorSpot, moveOnFloor, seesAcross } from "../map/dungeonWays"
import { SWITCH_REACH } from "../map/fireRoom"
import { DUNGEON_HEIGHT, DUNGEON_WIDTH, type DungeonLevel } from "../map/generateDungeon"
import { actionDuration, itemAnimation } from "../items/itemAnimation"
import { loadItems } from "../items/itemSprite"
import { strSprintTime } from "../meeple/character"
import { LEVEL_MEEPLE_SCALE, type Meeple, MEEPLE_MODELS, type MeepleLook, walkSpeedMultiplier } from "../meeple/Meeple3D"
import { FIGURE_SCALE, LEVEL_GROWTH } from "../meeple/figureScale"
import { HERO_RADIUS, type Monster, type MonsterKind, NOTICE_DISTANCE, type Prey } from "../monster/monsters"
import { BOUNCE, fadeShove } from "../monster/shove"
import type { Deed } from "./campaignLevel"
import { updateWallCut } from "../render/wallCut"
import { EffectVoices, loadEffect, playEffect } from "../sound/effects"
import { loadFightSounds, playBlow, playHurt } from "../sound/fightSounds"
import GlowView from "../render/glowView"
import HeroMarks, { SLASH_OUTER, SLASH_WIDTH } from "../render/heroMarks"
import DashTrail from "../render/dashTrail"
import {
    flickerHeroLight,
    flickerLights,
    heroBurn,
    hideHeroLight,
    moveHeroLight,
    type MovingLight,
    setMovingLights,
    updateLightField
} from "../render/dungeonLighting"
import { addFireLights } from "../render/fireLights"
import { FACE_SIZE, loadModels, pixelRatio } from "../render/scene3d"
import { type Chest, COIN_VALUE, type OpenedChests } from "../treasure/chests"
import type PatchWorld from "../map/PatchWorld"
import MapWorkerClient from "../worker/MapWorkerClient"
import type { PadAction, PadInput } from "./gamepad"
import HeroControl, { type HeroOrders, NO_ORDERS, SPRINT_SPEED } from "./heroControl"
import KeySteer from "./keySteer"
import Exploration, { jumpTargets } from "./exploration"
import { nearestOfKind, safeFaceNear } from "./godFind"
import ScenePlayer, { type ActorRole, type SceneWorld, type Ware } from "../scene/script"
import SceneStage, { ACT_TIME } from "../scene/stage"
import { STRANGER_REACH } from "../scene/stranger"
import { POTION_TIME, traderScript } from "../scene/trader"
import { loadGearSounds, playBallBurst, playCast, playCatch, playThrow, playWallHit } from "../sound/gearSounds"
import { type Gear, GEAR_USES, type GearKind, isThrown } from "./gear"
import ScreenOrders from "./screenOrders"
import LoadedLevel from "./loadedLevel"

const TAU = Math.PI * 2
const DEG2RAD_FACTOR = TAU / 360;

/**
 * TEMP god mode: with 1, up on the cross kills all monsters in the room of the hero, 0 turns it off
 */
export const GOD_MODE = 1
const SMITE_SOUND = "hallelujah-mono.mp3"

/**
 * TEMP god mode: how far a hero put near a monster stays from every monster that can see them, with room for the
 * monsters to wander before they notice
 */
const SAFE_DISTANCE = 1.5 * NOTICE_DISTANCE

/**
 * TEMP god mode: how looking for a monster went, see LevelScene.godFind()
 *
 * - found: the hero is near one now
 * - none: there is no monster of the kind in the level
 * - unsafe: there is no face near it where the monsters can't get at the hero
 * - busy: the hero can't go, as they are in a fight, have fallen or the level isn't there yet
 */
export type GodFind = "found" | "none" | "unsafe" | "busy"

/**
 * Sound of a coin getting to the hero, and the gain it plays at
 */
const PICK_UP_SOUND = "pick-up.mp3"
const PICK_UP_VOLUME = 0.85

/**
 * Sound of the hero throwing the lever of the fire room
 */
const SWITCH_SOUND = "switch-click.mp3"

/**
 * How many pick-up sounds play at once at most, and seconds at least between their starts, so a hero sweeping up a pile
 * hears a quick run of notes instead of one loud chord
 */
const PICK_UP_VOICES = 3
const PICK_UP_GAP = 0.08

/**
 * Playback rates a pick-up sound picks from, so many in a row don't sound the same: the steps of the major pentatonic
 * scale around the sound's own pitch, from a fourth below to a major third above, which sound well in any order
 */
const PICK_UP_RATES = [-5, -3, 0, 2, 4].map(semitones => 2 ** (semitones / 12))

const AMBIENT = 0.2

/**
 * Walking speed in world units per second for a meeple with a walk speed multiplier of 1
 */
const WALK_SPEED = LEVEL_MEEPLE_SCALE * 1.5

/**
 * Fastest a meeple turns when told where to look, in radians per second
 */
const AIM_TURN_RATE = 30

/**
 * Seconds a meeple takes to follow where they are told to look, which keeps small movements of the stick from twitching them
 */
const AIM_TURN_LAG = 0.06

/**
 * Color of a hero where a wall hides them
 */
const HERO_SILHOUETTE = new Color("#b8ccf4")

/**
 * Hit points a sword takes
 */
const SWORD_DAMAGE = 2

/**
 * Hit points a sword takes with a strength potion
 */
const STRONG_SWORD_DAMAGE = 4

/**
 * Factor on the walking speed with a speed potion
 */
const SPEED_POTION = 1.5

/**
 * Share of a dash a wall has to stop for it to end the dash, so that grazing one slides along it
 */
const WALL_STOP = 0.5

/**
 * What the trader of a level offers
 */
const TRADER_WARES: readonly Ware[] = ["healing", "speed", "strength", "map"]

/**
 * Radians the head of a meeple who shakes it turns to each side
 */
const SHAKE_ANGLE = 0.5

/**
 * Times a meeple who shakes their head turns it to each side
 */
const SHAKES = 3

/**
 * What the screen does for a moment when the hero the view is with gets hurt
 */
const HURT_FLASH = [{ filter: "sepia(1) saturate(5) hue-rotate(-50deg)" }, { filter: "none" }]
const HURT_FLASH_TIME = 250

const CAMERA_ANGLE = 34
const CAMERA_DISTANCE = 4.5 / LEVEL_GROWTH

const CAMERA_RAD = (90 - CAMERA_ANGLE) * DEG2RAD_FACTOR
/**
 * Camera offset from the hero in world units. The view keeps looking from the same side, along VIEW_AWAY, with the walls
 * in front of the hero see-through, so that a direction on the screen always is the same one in the level.
 */
const CAMERA_OFFSET = new Vector3(0, Math.cos(CAMERA_RAD) * CAMERA_DISTANCE,Math.sin(CAMERA_RAD) * CAMERA_DISTANCE)

const MIN_DISTANCE = 1.5 / LEVEL_GROWTH
const MAX_DISTANCE = 10 / LEVEL_GROWTH

/**
 * Longest time in seconds a single frame moves things for
 */
const MAX_FRAME_TIME = 0.1

const hit = new Vector3()
const forward = new Vector3()

/**
 * What heroes can carry into a level
 */
const HERO_ITEMS = ["sword_silver", "shield_silver"] as const

const spot: FloorSpot = { face: 0, x: 0, z: 0 }

/**
 * Facts of a level: a hero bought its map, a hero talked to its stranger to the end
 */
const CHARTED = "charted"
const MET_STRANGER = "metStranger"

/**
 * Fact of a level: a hero turned off the fire of its fire room
 */
const FIRE_OFF = "fireOff"

/**
 * Counts every face as visited
 */
const EVERYWHERE = { has: () => true }

/**
 * Seconds a hero stays in a fight after the last monster lost sight of them, so ducking behind a pillar doesn't end it
 */
export const FIGHT_LINGER = 3


/**
 * Hero in the level
 */
export interface LevelHero extends Pick<Meeple, "item" | "leftItem">
{
    id: number
    look: MeepleLook
    /** walking style, see Meeple */
    gait: number
    /** dexterity */
    dex: number
    /** strength */
    str: number
    /** global id of the face to stand on, the entrance without it */
    face?: number
    /** hit points left, none for a hero who lies fallen */
    hp: number
    /** hit points when unhurt */
    maxHp: number
    /** what they carry to use with R2, as kept by the campaign */
    gear: readonly Gear[]
    /** index of the piece of gear in use */
    currentGear: number
}

/**
 * What a level is part of: it gets told what happens to the heroes inside, and tells what the level can't know itself,
 * like the gold the heroes carry and what the player knows of the glyph language
 */
export interface LevelEnvironment
{
    /** a hero got to a face */
    moved(id: number, face: number): void
    /** a hero took an exit */
    left(id: number): void
    /** a hero got hurt or healed, with the hit points left */
    hpChanged(id: number, hp: number): void
    /** a hero has no hit points left */
    fell(id: number): void
    /** a hero picked something up or opened a chest, with the gold they got */
    looted(id: number, gold: number): void
    /** the hero the view is with got close enough to an exit to take it, or isn't anymore */
    exitNearChanged(): void
    /** heroes got to see more of the level, with the new Exploration.encode() */
    explored(explored: string): void
    /** a scene started, ended or waits on something else */
    sceneChanged(): void
    /** scenes found out or decided something, with all facts, see setFacts() */
    factsChanged(facts: string[]): void
    gold(id: number): number
    /** takes gold from a hero */
    pay(id: number, gold: number): void
    knows(concept: string): boolean
    learn(concept: string): void
    /** skill of all monsters, from 0 to 1, which grows with the campaign */
    monsterSkill: number
    /** the heroes did something that gains the campaign experience */
    achieve(deed: Deed): void
    /** a hero used up a use of a scroll, or the like, see spendGear() */
    spendGear(id: number, index: number): void
    /** a hero left weapons of a kind behind, which they lose */
    loseGear(id: number, kind: GearKind, count: number): void
    /** a hero found a piece of gear */
    findGear(id: number, gear: Gear): void
    /** a hero picked another piece of gear to use */
    pickGear(id: number, index: number): void
}

interface ShownHero
{
    meeple: Meeple
    /** the face the hero stands on */
    face: number
    /** what the hero does on orders */
    control: HeroControl
    /** moved on orders in the last frame */
    steered: boolean
    /** what the monsters need to know about the hero */
    prey: Prey
    hp: number
    /** when the sword of the attack going on gets there, in seconds, null without one */
    strikeAt: number | null
    /** has the light on */
    lightOn: boolean
    /** seconds the light has been on since it was lit, it goes out after HERO_BURN_TIME */
    lightBurnt: number
    /** face the floor around got visited from last, -1 before */
    visitedFrom: number
    /** seconds since a monster last saw the hero, FIGHT_LINGER and more is out of a fight */
    unseenTime: number
    maxHp: number
    /** seconds of level time left on a speed potion */
    speedLeft: number
    /** seconds of level time left on a strength potion */
    strengthLeft: number
    /** what they carry to use with R2, see LevelHero */
    gear: readonly Gear[]
    currentGear: number
}

/**
 * A scene going on in the level
 */
interface Playing
{
    stage: SceneStage
    /** which side of the line the camera is on */
    left: ActorRole
    heroId: number
    hero: ShownHero
    /** the meeple the hero talks to */
    other: Meeple
    /** where the other one faces when they stand still */
    otherFacing: number
}


/**
 * What the map of a level shows, in world units
 */
export interface LevelMapState
{
    world: PatchWorld
    /** slots of the patches of the level */
    slots: readonly number[]
    /** every face that can be walked on */
    floor: ReadonlySet<number>
    exploration: Exploration
    chests: { face: number, x: number, z: number, opened: boolean }[]
    exits: readonly LevelExit[]
    /** rooms with visited floor that the hero can jump to, at the visited face closest to their middle */
    rooms: { face: number, x: number, z: number }[]
    /** the hero the view is with, with the global face they stand on, null without one */
    hero: { x: number, z: number, facing: number, face: number } | null
    /** a hero bought the map, which shows all the floor, and where there is something to find */
    charted: boolean
    /** TEMP god mode: everything is shown, with what it is */
    revealed: boolean
    /** where the stranger stands, once a hero talked to them or the map is revealed, null before */
    stranger: { x: number, z: number } | null
}


/**
 * Turns a meeple the short way toward a facing, by the given radians at most
 *
 * @param share     part of the way to turn by at most, for easing in
 */
function turnToward(meeple: Meeple, facing: number, most: number, share = 1): void
{
    const turn = (((facing - meeple.facing) % TAU + TAU * 1.5) % TAU - Math.PI) * share
    meeple.facing += Math.max(-most, Math.min(most, turn))
}


/**
 * A dungeon level in 3D with the heroes inside. The view stays with one of them, who carries the hero light and goes where
 * a controller or keyboard and mouse steer them. Like the castle scene it has a canvas of its own, which saves the two from knowing about each other's
 * lights and materials.
 */
export default class LevelScene
{
    readonly element: HTMLCanvasElement

    private readonly renderer: WebGLRenderer
    private readonly scene = new Scene()
    private readonly camera: PerspectiveCamera
    private readonly view: GlowView
    private readonly controls: OrbitControls
    /** what the player points at on the screen, as orders for the hero the view is with */
    private readonly screenOrders: ScreenOrders
    private readonly client = new MapWorkerClient()
    private readonly lookAngles = new Spherical()
    /** ends the listening to the window */
    private readonly listening = new AbortController()
    private readonly pickUpSound = new EffectVoices(PICK_UP_SOUND, PICK_UP_VOICES, PICK_UP_GAP)

    /** null until the level is there */
    private loaded: LoadedLevel | null = null
    /** the hero the view is with was close enough to take an exit in the last frame */
    private atExit = false
    private readonly marks = new HeroMarks()
    private readonly dashTrail: DashTrail
    /** the scene going on, null without one */
    private playing: Playing | null = null
    /** what scenes found out or decided, see setFacts() */
    private readonly facts = new Set<string>()
    /** TEMP god mode: the map shows everything, see LevelMapState */
    revealed = false

    private heroes: LevelHero[] = []
    private readonly shown = new Map<number, ShownHero>()

    /** id of the hero the view stays with */
    private focus: number | null = null
    /** where the view last saw that hero */
    private readonly focusAt = new Vector3()
    /** moving lights of the frame, see moveLights() */
    private readonly movingLights: MovingLight[] = []
    /** the camera has to get to the hero first */
    private unplaced = true
    /** what a controller does in the current frame, if it is in charge of the hero the view is with */
    private steering: PadInput | null = null
    /** TEMP god mode: up on the cross was down in the last frame */
    private godHeld = false
    /** which way the cross picked gear in the last frame, as it picks once per press */
    private pickHeld = 0
    /** what keyboard and mouse tell the hero the view is with, which they do in frames without a controller steering */
    readonly keys = new KeySteer()

    private running = false
    private lastFrame = 0

    /** canvas size the renderer was last set to */
    private width = 0
    private height = 0

    /**
     * @param seed      seed of the level
     * @param opened    what happened to the chests of the level before, gets changed along with them
     * @param explored  where heroes have been before, see Exploration.encode()
     * @param environment what happens to the heroes, the gold they carry and what the player knows
     */
    constructor(
        seed: number,
        private readonly opened: OpenedChests,
        private readonly explored: string | undefined,
        private readonly environment: LevelEnvironment
    )
    {
        if (GOD_MODE)
        {
            // TEMP, for it to play right away
            void loadEffect(SMITE_SOUND)
        }
        void loadEffect(PICK_UP_SOUND)
        void loadEffect(SWITCH_SOUND)
        loadFightSounds()
        loadGearSounds()

        const canvas = document.createElement("canvas")
        canvas.className = "level-scene"
        this.element = canvas

        const renderer = new WebGLRenderer({ canvas })
        renderer.setPixelRatio(pixelRatio())
        renderer.toneMapping = ACESFilmicToneMapping
        this.dashTrail = new DashTrail(renderer)
        this.renderer = renderer

        this.scene.background = new Color("#050508")
        this.scene.add(new HemisphereLight("#8fa0d0", "#303048", AMBIENT))

        this.camera = new PerspectiveCamera(40, 1, 0.1, 500)
        this.view = new GlowView(renderer, this.scene, this.camera)

        const controls = new OrbitControls(this.camera, canvas)
        controls.enableDamping = true
        controls.enablePan = false
        controls.minDistance = MIN_DISTANCE
        controls.maxDistance = MAX_DISTANCE
        controls.enableRotate = false
        this.controls = controls
        this.screenOrders = new ScreenOrders(this.camera, canvas, () => controls.getAzimuthalAngle())

        this.listen(canvas)

        Promise.all([
            this.client.buildDungeon(seed, FACE_SIZE, DUNGEON_WIDTH, DUNGEON_HEIGHT, {}, true),
            loadModels([...MEEPLE_MODELS, "acidCuboid", "flyingEye", "construct", "brute", "soldier", "wizard", "switch", "chest", "coin", "healthPotion", "speedPotion", "strengthPotion", "stairs", "dagger", "axe"]),
            loadItems(HERO_ITEMS)
        ]).then(
            ([level]) => this.addLevel(level, seed),
            err => console.error("Building level " + seed + " failed", err)
        )
    }

    private addLevel(level: DungeonLevel, seed: number): void
    {
        const { scene, environment } = this
        const loaded = new LoadedLevel(level, seed, scene, this.camera, this.opened, this.explored, this.facts.has(FIRE_OFF), environment.monsterSkill)
        scene.add(this.marks.group, this.dashTrail.group)
        loaded.sound.setRunning(this.running)
        this.loaded = loaded
        this.setHeroes(this.heroes)
        this.client.terminate()
    }

    /**
     * Sets who is in the level. Someone already there goes on from where they are.
     */
    setHeroes(heroes: LevelHero[]): void
    {
        this.heroes = heroes
        const { loaded, shown } = this
        if (!loaded)
        {
            return
        }
        const { crowd, meshes } = loaded
        for (const [id, { meeple }] of shown)
        {
            if (!heroes.some(hero => hero.id === id))
            {
                crowd.remove(meeple)
                shown.delete(id)
                // what they didn't pick up stays behind
                for (const [kind, count] of loaded.shots.lose(id))
                {
                    this.environment.loseGear(id, kind, count)
                }
            }
        }
        for (const { id, look, gait, dex, str, face = loaded.entrance, hp, maxHp, gear, currentGear, ...held } of heroes)
        {
            const known = shown.get(id)
            if (known)
            {
                known.gear = gear
                known.currentGear = currentGear
            }
            else
            {
                const [x, z] = faceCenter(meshes.world, face)
                const meeple: Meeple = {
                    position: new Vector3(x, 0, z),
                    facing: 0,
                    look,
                    phase: id,
                    name: "",
                    gait,
                    dex,
                    walking: false,
                    // the shield only comes up to block
                    ready: !!held.item && hp > 0,
                    leftReady: false,
                    silhouette: HERO_SILHOUETTE,
                    fallen: hp === 0,
                    ...held
                }
                crowd.add(meeple)
                shown.set(id, {
                    meeple,
                    face,
                    control: new HeroControl(
                        held.item ? actionDuration(itemAnimation(held.item).action) : null,
                        !!held.leftItem,
                        strSprintTime(str)
                    ),
                    steered: false,
                    prey: { x, z, facing: 0, blocking: false, dodging: false, hurtWait: 0, vx: 0, vz: 0, shoveX: 0, shoveZ: 0 },
                    hp,
                    strikeAt: null,
                    lightOn: true,
                    lightBurnt: 0,
                    visitedFrom: -1,
                    unseenTime: FIGHT_LINGER,
                    maxHp,
                    speedLeft: 0,
                    strengthLeft: 0,
                    gear,
                    currentGear
                })
            }
        }
    }

    /**
     * Binds the view to the hero with the given id
     */
    setFocus(id: number): void
    {
        if (id !== this.focus)
        {
            this.focus = id
            this.unplaced = true
        }
    }

    /**
     * Returns whether a monster saw the hero with the given id within the last FIGHT_LINGER seconds, which keeps the days
     * from going on
     */
    inFight(id: number): boolean
    {
        const hero = this.shown.get(id)
        return !!hero && hero.hp > 0 && hero.unseenTime < FIGHT_LINGER
    }

    /**
     * Tells what a controller does in this frame to the hero the view is with. In frames without this, they do what
     * keyboard and mouse tell them.
     */
    steer(input: PadInput): void
    {
        this.steering = input
        // TEMP god mode, once per press
        if (GOD_MODE && input.godKill && !this.godHeld && !this.playing)
        {
            this.godKill()
        }
        this.godHeld = input.godKill
        if (input.pick !== 0 && input.pick !== this.pickHeld)
        {
            this.pickGear(input.pick)
        }
        this.pickHeld = input.pick
    }

    /**
     * Has the hero the view is with pick the piece of gear before or after the one in use
     */
    pickGear(step: -1 | 1): void
    {
        const hero = this.focus !== null ? this.shown.get(this.focus) : undefined
        const count = hero?.gear.length ?? 0
        if (count > 1)
        {
            this.chooseGear(((hero!.currentGear + step) % count + count) % count)
        }
    }

    /**
     * Has the hero the view is with use the piece of gear with the given index, if they have it
     */
    chooseGear(index: number): void
    {
        const hero = this.focus !== null ? this.shown.get(this.focus) : undefined
        if (!hero || index >= hero.gear.length || index === hero.currentGear || this.playing)
        {
            return
        }
        hero.currentGear = index
        this.environment.pickGear(this.focus!, index)
    }

    /**
     * Returns how many weapons of a kind the hero with the given id has out of their hands, flying, lying or stuck
     */
    gearOut(id: number, kind: GearKind): number
    {
        return this.loaded?.shots.outOf(id, kind) ?? 0
    }

    /**
     * Returns how much of the piece of gear the hero with the given id has in use there is left to use right now: the
     * weapons in hand, the uses of a scroll, 1 for a wand, 0 for nothing
     */
    private gearLeft(id: number): number
    {
        const hero = this.shown.get(id)
        const piece = hero?.gear[hero.currentGear]
        if (!piece)
        {
            return 0
        }
        return piece.count - (isThrown(piece.kind) ? this.gearOut(id, piece.kind) : 0)
    }

    /**
     * Has a hero throw or shoot their piece of gear in use where they look
     */
    private useGear(loaded: LoadedLevel, id: number, hero: ShownHero): void
    {
        const { shots } = loaded
        const piece = hero.gear[hero.currentGear]
        if (!piece || this.gearLeft(id) <= 0)
        {
            return
        }
        const { meeple, control } = hero
        const facing = control.turnTo ?? meeple.facing
        const dirX = Math.sin(facing), dirZ = Math.cos(facing)
        // from the hand, unless that is in a wall
        const { x, z } = meeple.position
        const handX = x + dirX * HERO_RADIUS, handZ = z + dirZ * HERO_RADIUS
        const inHand = seesAcross(loaded.floorWalls, x, z, handX, handZ)
        spot.face = hero.face
        spot.x = inHand ? handX : x
        spot.z = inHand ? handZ : z
        shots.launch(id, piece, spot, dirX, dirZ)
        control.used(GEAR_USES[piece.kind].wait)
        if (isThrown(piece.kind))
        {
            playThrow()
        }
        else
        {
            playCast(piece.element ?? "arcane")
        }
        if (piece.kind === "scroll")
        {
            this.environment.spendGear(id, hero.currentGear)
        }
        else if (isThrown(piece.kind))
        {
            // the count of what's in hand changed
            this.environment.looted(id, 0)
        }
    }

    /**
     * TEMP god mode: kills all monsters in the room of the hero the view is with
     */
    private godKill(): void
    {
        const hero = this.focus !== null ? this.shown.get(this.focus) : undefined
        if (!hero)
        {
            return
        }
        // the hero smites, whether there is anything to smite or not
        playEffect(SMITE_SOUND)
        const { loaded } = this
        const room = loaded?.roomOf(hero.face)
        if (room)
        {
            loaded!.horde.monsters.smiteOn(new Set(room))
        }
    }

    /**
     * Has the hero the view is with do what the buttons on the face of the controller stand for in a level. The ones that do
     * nothing yet are kept for more of this.
     */
    act(action: PadAction): void
    {
        const hero = this.focus !== null ? this.shown.get(this.focus) : undefined
        if (!hero || hero.hp === 0 || this.playing)
        {
            return
        }
        if (action === "endDay")
        {
            hero.lightOn = !hero.lightOn
            hero.lightBurnt = 0
        }
        else if (action === "confirm" && this.loaded)
        {
            const { loaded } = this
            const chest = this.chestNear(loaded, hero)
            if (chest)
            {
                loaded.chests.open(chest, performance.now() / 1000)
                this.environment.looted(this.focus!, 0)
            }
            else if (this.nearSwitch(this.focus!))
            {
                loaded.hazard!.switchOff()
                loaded.lever!.toggle()
                playEffect(SWITCH_SOUND)
                this.addFact(FIRE_OFF)
            }
            else if (this.nearStranger(this.focus!))
            {
                this.startScene(this.focus!, hero)
            }
            else if (this.nearExit(this.focus!))
            {
                this.environment.left(this.focus!)
            }
        }
    }

    /**
     * Returns whether the hero with the given id is close enough to the stranger to talk to them, and not in a fight
     */
    nearStranger(id: number): boolean
    {
        const hero = this.shown.get(id)
        const stranger = this.loaded?.stranger
        return !!hero && !!stranger && hero.hp > 0 && !this.playing && !this.inFight(id) &&
            Math.hypot(stranger.position.x - hero.meeple.position.x, stranger.position.z - hero.meeple.position.z) <= STRANGER_REACH
    }

    /**
     * The scene going on, null without one
     */
    get playingScene(): SceneStage | null
    {
        return this.playing?.stage ?? null
    }

    /**
     * Starts the scene of the stranger with a hero: the two step to their marks, facing each other, and the level stops
     */
    private startScene(id: number, hero: ShownHero): void
    {
        const { stranger, strangerSpot, framing } = this.loaded!
        const { meeple } = hero
        // nobody buys a map twice
        const script = traderScript(TRADER_WARES.filter(ware => ware !== "map" || !this.facts.has(CHARTED)))
        const spot = framing.findMark(
            meeple.position,
            { face: strangerSpot!.face, x: stranger!.position.x, z: stranger!.position.z },
            script.left
        )
        hero.face = spot.face
        meeple.position.set(spot.x, 0, spot.z)
        meeple.walking = false
        meeple.leftReady = false
        hero.steered = false
        hero.strikeAt = null
        const other = stranger!
        meeple.facing = Math.atan2(other.position.x - spot.x, other.position.z - spot.z)
        other.facing = Math.atan2(spot.x - other.position.x, spot.z - other.position.z)
        this.environment.moved(id, hero.face)

        const world: SceneWorld = {
            gold: () => this.environment.gold(id),
            pay: gold => this.environment.pay(id, gold),
            knows: concept => this.environment.knows(concept),
            learn: concept => this.environment.learn(concept),
            use: ware => this.use(id, hero, ware),
            fact: name => this.facts.has(name),
            setFact: name => this.addFact(name)
        }
        const stage = new SceneStage(new ScenePlayer(script, world), () => this.sceneChanged())
        this.playing = { stage, left: script.left, heroId: id, hero, other, otherFacing: other.facing }
        this.controls.enabled = false
        // for the first bubble to be in the right place
        framing.place(meeple.position, other.position, script.left, stage.shot)
        this.environment.sceneChanged()
    }

    /**
     * Sets what scenes found out or decided before, see Campaign.facts
     */
    setFacts(facts: readonly string[]): void
    {
        this.facts.clear()
        for (const fact of facts)
        {
            this.facts.add(fact)
        }
    }

    private addFact(fact: string): void
    {
        if (!this.facts.has(fact))
        {
            this.facts.add(fact)
            this.environment.factsChanged([...this.facts])
        }
    }

    private sceneChanged(): void
    {
        const { playing } = this
        if (playing?.stage.ended)
        {
            this.addFact(MET_STRANGER)
            playing.other.facing = playing.otherFacing
            this.playing = null
            this.controls.enabled = true
            this.unplaced = true
        }
        this.environment.sceneChanged()
    }

    /**
     * Returns where above the head of an actor of the scene a bubble goes on the screen, from 0 to 1 from the top left,
     * null without a scene
     */
    actorOnScreen(actor: ActorRole): [number, number] | null
    {
        const { playing } = this
        if (!playing)
        {
            return null
        }
        const meeple = actor === "a" ? playing.hero.meeple : playing.other
        return this.loaded!.framing.bubbleAt(meeple.position)
    }

    /**
     * The player goes on after something said or shown in the scene
     */
    sceneNext(): void
    {
        this.playing?.stage.next()
    }

    /**
     * The player picks an option of the choice in the scene
     */
    sceneChoose(index: number): void
    {
        this.playing?.stage.choose(index)
    }

    /**
     * Has a hero drink or use what they bought
     */
    private use(id: number, hero: ShownHero, ware: Ware): void
    {
        if (ware === "healing")
        {
            hero.hp = hero.maxHp
            this.environment.hpChanged(id, hero.hp)
        }
        else if (ware === "speed")
        {
            hero.speedLeft = POTION_TIME
        }
        else if (ware === "strength")
        {
            hero.strengthLeft = POTION_TIME
        }
        else if (ware === "map")
        {
            this.addFact(CHARTED)
        }
    }

    /**
     * Moves the actors of the scene and the camera, while the rest of the level stands still
     */
    private updateScene(loaded: LoadedLevel, time: number, delta: number): void
    {
        const { stage, left, hero, other, otherFacing } = this.playing!
        stage.update(delta)
        const { beat } = stage
        if (beat?.kind === "act" && beat.clip === "shakeHead")
        {
            const actor = beat.actor === "a" ? hero.meeple : other
            const t = Math.min(1, stage.beatTime / ACT_TIME)
            const base = actor === other ? otherFacing : actor.facing
            actor.facing = base + Math.sin(t * SHAKES * Math.PI * 2) * SHAKE_ANGLE * Math.sin(t * Math.PI)
        }
        // the scene might have ended with the update
        if (this.playing)
        {
            const { meshes } = loaded
            loaded.framing.place(hero.meeple.position, other.position, left, stage.shot)
            const space = meshes.near.spaceOf.get(hero.face)
            updateWallCut(meshes.cut, space ? [space] : [], delta)
            if (hero.lightOn)
            {
                moveHeroLight(meshes.field, meshes.segments, hero.meeple.position.x, hero.meeple.position.z)
                flickerHeroLight(meshes.field, time, heroBurn(hero.lightBurnt))
            }
        }
        loaded.crowd.update(this.camera, time)
    }

    /**
     * Returns whether the hero with the given id is close enough to an exit to take it
     */
    nearExit(id: number): boolean
    {
        const hero = this.shown.get(id)
        return !!hero && hero.hp > 0 && !!this.loaded?.exits.some(({ x, z }) => Math.hypot(x - hero.meeple.position.x, z - hero.meeple.position.z) <= EXIT_REACH)
    }

    /**
     * Returns whether the hero with the given id is close enough to a closed chest to open it
     */
    nearChest(id: number): boolean
    {
        const hero = this.shown.get(id)
        return !!hero && hero.hp > 0 && !!this.loaded && !!this.chestNear(this.loaded, hero)
    }

    /**
     * Returns whether the hero with the given id is in the fire room and close enough to its switch, which is still on
     */
    nearSwitch(id: number): boolean
    {
        const hero = this.shown.get(id)
        const { hazard, fireRoom, level } = this.loaded ?? {}
        if (!hero || hero.hp === 0 || !hazard?.on || !fireRoom || !level!.rooms[fireRoom.room].includes(hero.face))
        {
            return false
        }
        const { lever: { x, z } } = fireRoom
        return Math.hypot(x - hero.meeple.position.x, z - hero.meeple.position.z) <= SWITCH_REACH
    }

    /**
     * Returns the closed chest a hero can open, in reach and in the same room
     */
    private chestNear(loaded: LoadedLevel, hero: ShownHero): Chest | null
    {
        const { position } = hero.meeple
        return loaded.chests.closedNear(position.x, position.z, new Set(loaded.roomOf(hero.face) ?? []))
    }

    /**
     * Has a hero do what they are told
     *
     * @param given     their orders, null for a hero nobody steers
     */
    private steerHero(loaded: LoadedLevel, id: number, hero: ShownHero, given: HeroOrders | null, time: number, delta: number): void
    {
        const { meeple, control } = hero
        const attacks = control.update(given ?? NO_ORDERS, delta, meeple.facing)
        if (given?.use && control.readyToUse)
        {
            this.useGear(loaded, id, hero)
        }
        if (attacks)
        {
            loaded.crowd.act(meeple, 0)
            // comes with the blade, after it has been drawn back
            hero.strikeAt = time + itemAnimation(meeple.item!).action.steps[0].transition.duration
            this.marks.slash(hero.strikeAt)
        }
        meeple.leftReady = control.blocking
        if (control.turnTo !== null)
        {
            turnToward(meeple, control.turnTo, AIM_TURN_RATE * delta, 1 - Math.exp(-delta / AIM_TURN_LAG))
        }

        // bumping into monsters shoves them on top of where they go
        const { prey, meeple: { position } } = hero
        let dx = prey.shoveX * delta, dz = prey.shoveZ * delta
        fadeShove(prey, delta)
        if (control.moving)
        {
            const speed = this.heroSpeed(hero) * delta
            dx += control.velocityX * speed
            dz += control.velocityZ * speed
        }
        const { x, z } = position
        const otherFace = (dx !== 0 || dz !== 0) && this.moveHero(loaded, hero, dx, dz)
        prey.vx = delta > 0 ? (position.x - x) / delta : 0
        prey.vz = delta > 0 ? (position.z - z) / delta : 0
        // a wall ends a dash, and they bounce off it with what it stopped
        const blockedX = x + dx - position.x, blockedZ = z + dz - position.z
        if (control.dashing && delta > 0 && Math.hypot(blockedX, blockedZ) > Math.hypot(dx, dz) * WALL_STOP)
        {
            control.stopDash()
            prey.shoveX = prey.vx - BOUNCE * blockedX / delta
            prey.shoveZ = prey.vz - BOUNCE * blockedZ / delta
        }

        if (control.moving)
        {
            meeple.walking = true
            meeple.pace = control.sprinting ? SPRINT_SPEED : 1
            hero.steered = true
        }
        else if (hero.steered)
        {
            hero.steered = false
            meeple.walking = false
            this.environment.moved(id, hero.face)
        }
        else if (otherFace)
        {
            this.environment.moved(id, hero.face)
        }
    }

    /**
     * Returns how fast a hero goes in world units per second, for a velocity of 1 in their HeroControl
     */
    private heroSpeed({ meeple, speedLeft }: ShownHero): number
    {
        return WALK_SPEED * walkSpeedMultiplier(meeple) * (speedLeft > 0 ? SPEED_POTION : 1)
    }

    /**
     * Moves a hero by the given world units, as far as the walls let them
     *
     * @return whether they got onto another face
     */
    private moveHero({ meshes, solidWalls }: LoadedLevel, hero: ShownHero, dx: number, dz: number): boolean
    {
        const { position } = hero.meeple
        spot.face = hero.face
        spot.x = position.x
        spot.z = position.z
        moveOnFloor(meshes.world, solidWalls, spot, dx, dz)
        position.set(spot.x, 0, spot.z)
        const otherFace = spot.face !== hero.face
        hero.face = spot.face
        return otherFace
    }

    private updateHeroes(loaded: LoadedLevel, time: number, delta: number): void
    {
        const { steering } = this
        this.steering = null
        const focused = this.focus !== null ? this.shown.get(this.focus) : undefined
        // a controller always shows where the hero looks, the mouse only while it tells them
        let aiming = !!steering
        for (const [id, hero] of this.shown)
        {
            if (hero.hp === 0)
            {
                continue
            }
            hero.speedLeft = Math.max(0, hero.speedLeft - delta)
            hero.strengthLeft = Math.max(0, hero.strengthLeft - delta)
            let given: HeroOrders | null = null
            if (hero === focused)
            {
                const { position } = hero.meeple
                given = steering ? this.screenOrders.fromPad(steering, position) : this.screenOrders.fromKeys(this.keys.input(), position)
                aiming ||= given.aimX !== 0 || given.aimZ !== 0
            }
            this.steerHero(loaded, id, hero, given, time, delta)
        }
        this.updateExploration(loaded)
        this.updateMonsters(loaded, time, delta)
        this.updateTreasure(loaded, time)
        loaded.crowd.update(this.camera, time)

        if (focused)
        {
            const { position, facing } = focused.meeple
            this.marks.update(position.x, position.z, facing, aiming, time)
            this.dashTrail.update(loaded.crowd, focused.meeple, focused.control.dashing, this.camera, time)
        }
        const atExit = this.focus !== null && this.nearExit(this.focus)
        if (atExit !== this.atExit)
        {
            this.atExit = atExit
            this.environment.exitNearChanged()
        }
    }

    /**
     * Has the heroes get to know the floor around them whenever they got to another face
     */
    private updateExploration(loaded: LoadedLevel): void
    {
        let changed = false
        for (const hero of this.shown.values())
        {
            const { face } = hero
            if (face !== hero.visitedFrom)
            {
                hero.visitedFrom = face
                changed = loaded.visitAround(face, hero.meeple.position.x, hero.meeple.position.z) || changed
            }
        }
        if (changed)
        {
            this.environment.explored(loaded.exploration.encode())
            // each room gains the campaign experience the first time
            for (let found = loaded.findRooms(); found > 0; found--)
            {
                this.environment.achieve("room")
            }
        }
    }

    /**
     * Returns whether there is nothing left to find in the level: heroes have been everywhere, which also means no monsters
     * come back, and all the treasure is gone. False until the level is there.
     */
    spent(): boolean
    {
        return !!this.loaded?.spent()
    }

    /**
     * Returns what the map of the level shows, null until the level is there
     */
    mapState(): LevelMapState | null
    {
        const { loaded } = this
        if (!loaded)
        {
            return null
        }
        const hero = this.focus !== null ? this.shown.get(this.focus) : undefined
        const { meshes, exploration, chests, stranger } = loaded
        return {
            world: meshes.world,
            slots: loaded.slots,
            floor: loaded.floorSet,
            exploration,
            chests: chests.chests.map(({ face, x, z, openedAt }) => ({ face, x, z, opened: openedAt !== null })),
            exits: loaded.exits,
            rooms: hero ? this.jumpTargets(loaded, hero) : [],
            hero: hero
                ? { x: hero.meeple.position.x, z: hero.meeple.position.z, facing: hero.meeple.facing, face: hero.face }
                : null,
            charted: this.facts.has(CHARTED),
            revealed: this.revealed,
            stranger: stranger && (this.facts.has(MET_STRANGER) || this.revealed) ? { x: stranger.position.x, z: stranger.position.z } : null
        }
    }

    /**
     * Returns where in the rooms with visited floor the given hero can jump to, in every room once the map is revealed,
     * leaving out the room they are in
     */
    private jumpTargets({ meshes, level, exploration }: LoadedLevel, hero: ShownHero): LevelMapState["rooms"]
    {
        // TEMP god mode: every room once the map is revealed
        return jumpTargets(meshes.world, level.rooms, this.revealed ? EVERYWHERE : exploration, hero.face)
    }

    /**
     * Puts the hero the view is with right onto a visited face of a room, out of a fight only
     *
     * @returns whether the hero got there
     */
    jumpTo(face: number): boolean
    {
        const hero = this.focus !== null ? this.shown.get(this.focus) : undefined
        const { loaded } = this
        if (!hero || hero.hp === 0 || !loaded || this.inFight(this.focus!) || !this.jumpTargets(loaded, hero).some(target => target.face === face))
        {
            return false
        }
        this.putHero(loaded, hero, face)
        return true
    }

    /**
     * TEMP god mode: puts the hero the view is with near the monster of a kind closest to them, onto the face with the
     * fewest steps from it where no monster close enough to notice them can see them, out of a fight only
     */
    godFind(kind: MonsterKind): GodFind
    {
        const hero = this.focus !== null ? this.shown.get(this.focus) : undefined
        const { loaded } = this
        if (!hero || hero.hp === 0 || !loaded || this.inFight(this.focus!))
        {
            return "busy"
        }
        const { meshes, horde, level, floorWalls: walls, floorSet, fireRoom } = loaded
        const all = horde.monsters.packs.flatMap(({ members }) => members as Monster[])
        const { x, z } = hero.meeple.position
        const target = nearestOfKind(all, kind, x, z)
        if (!target)
        {
            return "none"
        }
        const { world } = meshes
        // the fire may be on
        const hot = new Set(fireRoom ? level.rooms[fireRoom.room] : [])
        const face = safeFaceNear(
            target.face,
            face => {
                const [fx, fz] = faceCenter(world, face)
                const next: number[] = []
                for (let h = face * 4; h < face * 4 + 4; h++)
                {
                    const twin = world.twin(h)
                    if (twin >= 0 && floorSet.has(twin >> 2))
                    {
                        const [nx, nz] = faceCenter(world, twin >> 2)
                        if (seesAcross(walls, fx, fz, nx, nz))
                        {
                            next.push(twin >> 2)
                        }
                    }
                }
                return next
            },
            face => {
                if (hot.has(face))
                {
                    return false
                }
                const [fx, fz] = faceCenter(world, face)
                return all.every(monster => Math.hypot(monster.x - fx, monster.z - fz) >= SAFE_DISTANCE
                    || !seesAcross(walls, monster.x, monster.z, fx, fz))
            }
        )
        if (face === null)
        {
            return "unsafe"
        }
        this.putHero(loaded, hero, face)
        return "found"
    }

    /**
     * Puts the hero the view is with right onto the middle of a face
     */
    private putHero({ meshes }: LoadedLevel, hero: ShownHero, face: number): void
    {
        const [x, z] = faceCenter(meshes.world, face)
        hero.face = face
        hero.steered = false
        hero.meeple.position.set(x, 0, z)
        hero.meeple.walking = false
        hero.prey.x = x
        hero.prey.z = z
        this.unplaced = true
        this.environment.moved(this.focus!, face)
    }

    private updateMonsters(loaded: LoadedLevel, time: number, delta: number): void
    {
        const { shown } = this
        const { horde, hazard, lever } = loaded
        const { monsters } = horde
        // the fallen are no prey anymore
        const heroes = [...shown.entries()].filter(([, hero]) => hero.hp > 0)
        for (const [, { meeple, control, prey }] of heroes)
        {
            prey.x = meeple.position.x
            prey.z = meeple.position.z
            prey.facing = meeple.facing
            prey.blocking = control.blocking
            prey.dodging = control.dodging
        }
        const bumped = monsters.update(delta, heroes.map(([, { prey }]) => prey))
        // monsters bumped them aside
        for (const [id, hero] of heroes)
        {
            const { prey, control, meeple: { position } } = hero
            if (control.dashing && bumped.has(prey))
            {
                // the dash ends, and what the bump left of it goes on as a shove
                control.stopDash()
                const speed = this.heroSpeed(hero)
                prey.shoveX += control.velocityX * speed
                prey.shoveZ += control.velocityZ * speed
            }
            const dx = prey.x - position.x, dz = prey.z - position.z
            if ((dx !== 0 || dz !== 0) && this.moveHero(loaded, hero, dx, dz) && !hero.steered)
            {
                this.environment.moved(id, hero.face)
            }
            prey.x = position.x
            prey.z = position.z
        }

        hazard?.update(delta, heroes.map(([, { face, prey: { x, z } }]) => ({ face, x, z })))
        lever?.update(delta)
        for (const [id, hero] of heroes)
        {
            const { prey, strikeAt } = hero
            if (strikeAt !== null && time >= strikeAt)
            {
                hero.strikeAt = null
                const blows = monsters.strike(prey.x, prey.z, prey.facing, SLASH_OUTER, SLASH_WIDTH, hero.strengthLeft > 0 ? STRONG_SWORD_DAMAGE : SWORD_DAMAGE)
                playBlow(blows)
            }
            const damage = monsters.hurt(prey, delta)
            if (damage > 0)
            {
                this.hurtHero(id, hero, damage)
            }
            hero.unseenTime = monsters.sees(prey) ? 0 : hero.unseenTime + delta
        }
        this.updateShots(loaded, delta)
        const deaths = horde.show(time, delta)
        for (let i = 0; i < deaths; i++)
        {
            this.environment.achieve("kill")
        }
    }

    /**
     * Sets the moving lights of the level for the frame: glowing balls and their bursts first, as there are only a few and
     * they are what the player does, then the fire of the fire room and the wizards
     */
    private moveLights({ shots, shotView, hazardFire, horde, meshes }: LoadedLevel): void
    {
        const lights = this.movingLights
        lights.length = 0
        shotView.addLights(shots, lights)
        addFireLights([...hazardFire.drops, ...horde.wizardFire], lights)
        setMovingLights(meshes.field, meshes.segments, lights)
    }

    /**
     * Moves what got thrown and shot on, before the monsters it killed burst, and has the heroes pick their weapons up again
     */
    private updateShots({ shots, horde, shotView }: LoadedLevel, delta: number): void
    {
        const { hits, walls, flashes } = shots.update(delta, horde.monsters)
        if (hits.length > 0)
        {
            playBlow(hits)
        }
        if (walls > 0)
        {
            playWallHit()
        }
        if (flashes.length > 0)
        {
            playBallBurst()
        }
        for (const [id, { meeple: { position }, hp }] of this.shown)
        {
            if (hp === 0)
            {
                continue
            }
            // out of a fight, what got left behind comes back
            const taken = shots.pickUp(id, position.x, position.z).length + (this.inFight(id) ? 0 : shots.recall(id).length)
            if (taken > 0)
            {
                if (id === this.focus)
                {
                    playCatch()
                }
                this.environment.looted(id, 0)
            }
        }
        shotView.update(shots, performance.now() / 1000)
    }

    /**
     * Has the heroes pick up the coins they come close to, each for themselves, and plays a sound when one gets to them
     */
    private updateTreasure({ chests, treasure }: LoadedLevel, time: number): void
    {
        for (const [id, hero] of this.shown)
        {
            const { meeple: { position }, hp } = hero
            if (hp === 0)
            {
                continue
            }
            // counts at once, so a hero who leaves right away has it
            const taken = chests.collect(position.x, position.z, time, id)
            const coins = taken.filter(({ potion, gear }) => !potion && !gear).length
            if (coins > 0)
            {
                this.environment.looted(id, coins * COIN_VALUE)
            }
            // drunk at once like a bought one, which tells what it is
            for (const { potion, gear } of taken)
            {
                if (potion)
                {
                    this.use(id, hero, potion)
                    this.environment.learn(potion)
                }
                if (gear)
                {
                    this.environment.findGear(id, gear)
                }
            }
        }
        // only the hero the view is with is close enough to be heard
        for (const { takenBy } of chests.arrive(time))
        {
            if (takenBy === this.focus)
            {
                this.pickUpSound.play(PICK_UP_RATES[Math.floor(Math.random() * PICK_UP_RATES.length)], PICK_UP_VOLUME)
            }
        }
        treasure.update(time, id => this.shown.get(id)?.meeple.position)
    }

    private hurtHero(id: number, hero: ShownHero, damage: number): void
    {
        hero.hp = Math.max(0, hero.hp - damage)
        playHurt(id === this.focus)
        if (id === this.focus)
        {
            this.element.animate(HURT_FLASH, HURT_FLASH_TIME)
        }
        if (hero.hp === 0)
        {
            const { meeple } = hero
            meeple.fallen = true
            meeple.walking = false
            meeple.ready = meeple.leftReady = false
            hero.strikeAt = null
            this.environment.fell(id)
        }
        else
        {
            this.environment.hpChanged(id, hero.hp)
        }
    }

    /**
     * Moves the view along with the hero, and burns down their light
     */
    private updateView({ meshes }: LoadedLevel, time: number, delta: number): void
    {
        const hero = this.focus !== null ? this.shown.get(this.focus) : undefined
        if (!hero)
        {
            return
        }
        const { position } = hero.meeple
        const { camera, controls, focusAt } = this
        if (this.unplaced)
        {
            this.unplaced = false
            controls.target.copy(position)
            camera.position.copy(position).add(CAMERA_OFFSET)
        }
        else
        {
            camera.position.add(hit.subVectors(position, focusAt))
            controls.target.add(hit)
        }
        focusAt.copy(position)
        // only the space the hero is in: a space next to it has the wall the hero looks at as its near wall
        const space = meshes.near.spaceOf.get(hero.face)
        updateWallCut(meshes.cut, space ? [space] : [], delta)
        if (hero.lightOn)
        {
            hero.lightBurnt += delta
            const burn = heroBurn(hero.lightBurnt)
            hero.lightOn = burn > 0
            moveHeroLight(meshes.field, meshes.segments, position.x, position.z)
            flickerHeroLight(meshes.field, time, burn)
        }
        else
        {
            hideHeroLight(meshes.field)
        }
    }

    /**
     * Feeds the mouse to what steers the hero. The buttons only count when they go down on the level itself, and wherever
     * they come up again, the wheel only over the level.
     */
    private listen(canvas: HTMLCanvasElement): void
    {
        const { keys } = this
        canvas.addEventListener("pointerdown", ev => {
            keys.point(ev.clientX, ev.clientY)
            keys.button(ev.button, true)
        })
        // the right button blocks
        canvas.addEventListener("contextmenu", ev => ev.preventDefault())
        canvas.addEventListener("wheel", ev => {
            ev.preventDefault()
            const step = keys.wheel(ev.deltaY, ev.deltaMode)
            if (step !== 0)
            {
                this.pickGear(step)
            }
        }, { passive: false })

        const { signal } = this.listening
        window.addEventListener("pointermove", ev => keys.point(ev.clientX, ev.clientY), { signal })
        window.addEventListener("pointerup", ev => keys.button(ev.button, false), { signal })
        window.addEventListener("pointercancel", () => keys.release(), { signal })
        window.addEventListener("blur", () => keys.release(), { signal })
    }

    /**
     * Has the hero the view is with listen, with left and right as on screen
     */
    private updateSound({ sound }: LoadedLevel): void
    {
        const hero = this.focus !== null ? this.shown.get(this.focus) : undefined
        if (!hero)
        {
            return
        }
        const { position } = hero.meeple
        this.camera.getWorldDirection(forward)
        const length = Math.hypot(forward.x, forward.z) || 1
        const face = hero.face
        sound.listen(face, position.x, position.z, forward.x / length, forward.z / length)
    }

    private resize(): void
    {
        const { clientWidth, clientHeight } = this.element
        if (clientWidth && clientHeight && (clientWidth !== this.width || clientHeight !== this.height))
        {
            this.width = clientWidth
            this.height = clientHeight
            this.renderer.setSize(clientWidth, clientHeight, false)
            this.camera.aspect = clientWidth / clientHeight
            this.camera.updateProjectionMatrix()
        }
    }

    /**
     * Moves the camera closer to what it looks at or further away, by the factor that CastleScene.look() takes. The
     * side it looks from stays.
     */
    zoom(zoom: number): void
    {
        const { camera, controls, lookAngles } = this
        lookAngles.setFromVector3(hit.copy(camera.position).sub(controls.target))
        lookAngles.radius *= zoom
        lookAngles.makeSafe()
        camera.position.setFromSpherical(lookAngles).add(controls.target)
    }

    /**
     * Starts or stops rendering, e.g. while the view is hidden
     */
    setRunning(running: boolean): void
    {
        if (running === this.running)
        {
            return
        }
        this.running = running
        if (!running)
        {
            this.keys.release()
            // the drones start again with the next frame
            this.loaded?.horde.stopSounds()
        }
        this.loaded?.sound.setRunning(running)
        this.lastFrame = performance.now() / 1000
        this.renderer.setAnimationLoop(running ? () => {
            const time = performance.now() / 1000
            const delta = Math.min(MAX_FRAME_TIME, time - this.lastFrame)
            this.lastFrame = time
            this.resize()
            const { loaded } = this
            if (loaded)
            {
                if (this.playing)
                {
                    this.updateScene(loaded, time, delta)
                }
                else
                {
                    this.updateHeroes(loaded, time, delta)
                    this.updateView(loaded, time, delta)
                }
                this.updateSound(loaded)
                const { meshes } = loaded
                flickerLights(meshes.field, loaded.level.lighting!.lights, time)
                this.moveLights(loaded)
                updateLightField(this.renderer, meshes.field)
            }
            if (!this.playing)
            {
                this.controls.update()
            }
            this.view.render(this.glowing())
        } : null)
    }

    /**
     * Returns whether there are any effects that glow
     */
    private glowing(): boolean
    {
        return !!this.loaded?.glowing()
    }

    /**
     * Stops rendering and frees the renderer and the map worker
     */
    dispose(): void
    {
        this.setRunning(false)
        this.loaded?.sound.dispose()
        this.controls.dispose()
        this.listening.abort()
        this.client.terminate()
        this.view.dispose()
        this.renderer.dispose()
        this.renderer.forceContextLoss()
        this.element.remove()
    }
}
