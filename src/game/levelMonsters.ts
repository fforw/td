import type { Object3D } from "three"
import { faceCenter } from "../map/dungeonLights"
import { createFloorWalls, type FloorWalls, moveOnFloor, seesAcross, wallAhead, wallDistance } from "../map/dungeonWays"
import BeamCrowd from "../monster/BeamCrowd"
import BruteCrowd from "../monster/BruteCrowd"
import BrutePack from "../monster/brutes"
import BurstCrowd from "../monster/BurstCrowd"
import Bursts from "../monster/bursts"
import ConstructCrowd from "../monster/ConstructCrowd"
import ConstructPack from "../monster/constructs"
import CuboidCrowd from "../monster/CuboidCrowd"
import CuboidPack, { BIG_CUBOID, mostCuboids } from "../monster/cuboids"
import EyeCrowd from "../monster/EyeCrowd"
import EyePack from "../monster/eyes"
import type FireRain from "../monster/fireRain"
import type { FireDrop } from "../monster/fireRain"
import Monsters, { type MonsterFloor } from "../monster/monsters"
import SigilCrowd from "../monster/SigilCrowd"
import { SIGIL_RADIUS } from "../monster/sigils"
import SoldierCrowd from "../monster/SoldierCrowd"
import SoldierPack from "../monster/soldiers"
import type { Spawn } from "../monster/spawns"
import WizardCrowd from "../monster/WizardCrowd"
import WizardPack from "../monster/wizards"
import type { LevelMeshes } from "../render/dungeonLevel"
import FireRainCrowd from "../render/FireRainCrowd"
import BeamSounds from "../sound/beamSounds"
import { playDeathCry, ZipSounds } from "../sound/fightSounds"
import FireSounds from "../sound/fireSounds"
import SigilSounds from "../sound/sigilSounds"

/**
 * Room the biggest monsters on the floor take up, in world units, which keeps them out of narrow places
 */
const BIG_MONSTER_RADIUS = BIG_CUBOID.radius

/**
 * The monsters of a level with what shows them and the sounds they make. The level moves them along with the heroes,
 * this shows what came of it.
 */
export default class LevelMonsters
{
    readonly monsters: Monsters
    /** to go into the scene of the level */
    readonly groups: readonly Object3D[]

    private readonly cuboids: CuboidPack
    private readonly cuboidCrowd: CuboidCrowd
    private readonly eyes: EyePack
    private readonly eyeCrowd: EyeCrowd
    private readonly constructs: ConstructPack
    private readonly constructCrowd: ConstructCrowd
    private readonly brutes: BrutePack
    private readonly bruteCrowd: BruteCrowd
    private readonly soldiers: SoldierPack
    private readonly soldierCrowd: SoldierCrowd
    private readonly wizards: WizardPack
    private readonly wizardCrowd: WizardCrowd
    private readonly beamCrowd: BeamCrowd
    private readonly sigilCrowd: SigilCrowd
    private readonly fireCrowd: FireRainCrowd
    private readonly bursts = new Bursts()
    private readonly burstCrowd: BurstCrowd
    private readonly zipSounds = new ZipSounds()
    private readonly beamSounds = new BeamSounds()
    private readonly fireSounds = new FireSounds()
    private readonly sigilSounds = new SigilSounds()

    /**
     * @param meshes    the level
     * @param spawns    the monsters to put in
     * @param walls     the walls with the chests, which are in the way of all but the flying ones
     * @param seeing    the walls without the chests, which flying monsters fly over and everyone sees past
     * @param solid     the segments of walls with the chests, for the big ones to keep further away from
     * @param hazardFire fire the level itself sends, which burns monsters too
     * @param skill     how well soldiers and wizards fight, see monsterSkill()
     */
    constructor(
        { world, field }: Pick<LevelMeshes, "world" | "field">,
        spawns: readonly Spawn[],
        walls: FloorWalls,
        seeing: FloorWalls,
        solid: Float64Array,
        private readonly hazardFire: FireRain,
        skill: number
    )
    {
        const bigWalls = createFloorWalls(solid, BIG_MONSTER_RADIUS)
        // chests may stand in a sigil or in fire
        const sigilWalls = createFloorWalls(seeing.segments, SIGIL_RADIUS)
        const floor: MonsterFloor = {
            // flying ones go over chests
            move: (monster, dx, dz) => moveOnFloor(world, monster.kind.flying ? seeing : monster.kind.big ? bigWalls : walls, monster, dx, dz),
            sees: (x0, z0, x1, z1) => seesAcross(seeing, x0, z0, x1, z1)
        }

        const cuboids = new CuboidPack(floor)
        const eyes = new EyePack(floor)
        const constructs = new ConstructPack(floor)
        const brutes = new BrutePack(floor)
        const soldiers = new SoldierPack(floor)
        const wizards = new WizardPack({
            ...floor,
            wallDistance: (x, z) => wallDistance(sigilWalls, x, z),
            wallAhead: (x, z, dirX, dirZ, most) => wallAhead(seeing, x, z, dirX, dirZ, most)
        })
        for (const spawn of spawns)
        {
            const [x, z] = faceCenter(world, spawn.face)
            switch (spawn.species)
            {
                case "cuboid":
                    cuboids.add(spawn.kind, spawn.face, x, z)
                    break
                case "eye":
                    eyes.add(spawn.kind, spawn.face, x, z)
                    break
                case "construct":
                    constructs.add(spawn.kind, spawn.face, x, z)
                    break
                case "brute":
                    brutes.add(spawn.kind, spawn.face, x, z)
                    break
                case "soldier":
                    soldiers.add(spawn.kind, spawn.face, x, z, skill)
                    break
                case "wizard":
                    wizards.add(spawn.kind, spawn.face, x, z, skill)
                    break
            }
        }
        this.cuboids = cuboids
        this.eyes = eyes
        this.constructs = constructs
        this.brutes = brutes
        this.soldiers = soldiers
        this.wizards = wizards
        this.monsters = new Monsters([cuboids, eyes, constructs, brutes, soldiers, wizards], floor, [hazardFire])

        this.cuboidCrowd = new CuboidCrowd(mostCuboids(spawns.flatMap(spawn => spawn.species === "cuboid" ? [spawn.kind] : [])), field)
        this.eyeCrowd = new EyeCrowd(spawns.filter(({ species }) => species === "eye").length, field)
        this.constructCrowd = new ConstructCrowd(spawns.filter(({ species }) => species === "construct").length, field)
        this.bruteCrowd = new BruteCrowd(field)
        this.soldierCrowd = new SoldierCrowd(field)
        this.wizardCrowd = new WizardCrowd(field)
        this.beamCrowd = new BeamCrowd(wizards.members.filter(({ kind }) => kind.robe === "purple").length)
        this.sigilCrowd = new SigilCrowd()
        this.fireCrowd = new FireRainCrowd()
        this.burstCrowd = new BurstCrowd(field)
        this.groups = [
            this.cuboidCrowd.group,
            this.eyeCrowd.group,
            this.constructCrowd.group,
            this.bruteCrowd.group,
            this.soldierCrowd.group,
            this.wizardCrowd.group,
            this.sigilCrowd.group,
            this.fireCrowd.group,
            this.beamCrowd.group,
            this.burstCrowd.mesh
        ]
    }

    /**
     * Shows the monsters where they got to, has those that died burst and plays their sounds
     *
     * @returns how many died since the last time
     */
    show(time: number, delta: number): number
    {
        const { monsters, bursts, wizards } = this
        this.cuboidCrowd.update(this.cuboids.members, time)
        const eyes = this.eyes
        this.eyeCrowd.update(eyes.members, eyes.bolts, eyes.sparks, time)
        this.constructCrowd.update(this.constructs.members, time)
        this.zipSounds.update(this.constructs.members)

        const deaths = monsters.packs.flatMap(pack => pack.deaths.splice(0))
        for (const death of deaths)
        {
            bursts.add(death)
            if (death.kind.deathCry)
            {
                playDeathCry()
            }
        }
        // brutes keep their club a while
        this.bruteCrowd.update(this.brutes.members, deaths, bursts, delta)
        this.soldierCrowd.update(this.soldiers.members, delta)
        this.wizardCrowd.update(wizards.members, delta)
        this.beamSounds.update(wizards.beams)
        this.beamCrowd.update(wizards.beams, (wizard, out) => this.wizardCrowd.findTip(wizard, out), time, delta)
        this.sigilSounds.update(wizards.sigils)
        this.sigilCrowd.update(wizards.sigils)
        const fire = [...wizards.fire.drops, ...this.hazardFire.drops]
        this.fireSounds.update(fire)
        this.fireCrowd.update(fire)
        bursts.update(delta)
        this.burstCrowd.update(bursts.particles)
        return deaths.length
    }

    /**
     * Returns whether any of what monsters do glows
     */
    /**
     * Fire the wizards rain down
     */
    get wizardFire(): readonly FireDrop[]
    {
        return this.wizards.fire.drops
    }

    glowing(): boolean
    {
        const { wizards } = this
        return this.constructs.members.length > 0 || wizards.fire.drops.length > 0 || wizards.sigils.length > 0 || this.beamCrowd.visible
    }

    /**
     * Stops the sounds that go on by themselves, until the next show()
     */
    stopSounds(): void
    {
        this.beamSounds.stop()
    }
}
