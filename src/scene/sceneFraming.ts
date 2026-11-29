import { type PerspectiveCamera, Vector3 } from "three"
import { type FloorSpot, type FloorWalls, moveOnFloor, seesAcross } from "../map/dungeonWays"
import type PatchWorld from "../map/PatchWorld"
import { FIGURE_SCALE } from "../meeple/figureScale"
import { placeShot, type Shot, SHOTS } from "./sceneCamera"
import type { ActorRole } from "./script"
import { TALK_DISTANCE } from "./stranger"

/**
 * Height in world units of the tail of a speech bubble, a little above the heads
 */
const BUBBLE_HEIGHT = 0.36 * FIGURE_SCALE

/**
 * Directions tried around the stranger for the mark of the hero in a scene, for all shots to see both from inside the
 * room
 */
const MARK_TRIES = 16

/**
 * Shares of its distance a shot gets pulled in to, for the camera to stay on the near side of the walls
 */
const SHOT_PULLS = [1, 0.75, 0.5, 0.25, 0]

const projected = new Vector3()

/**
 * Places the actors and the camera of a scene in a level: the mark of the hero, and the shots, pulled in to stay clear of
 * the walls
 */
export default class SceneFraming
{
    private readonly target = new Vector3()
    /** the shot of the scene, pulled in where walls are in the way */
    private readonly pulledShot: Shot = { ...SHOTS.two }

    /**
     * @param camera    the camera of the level, which the scene takes over
     * @param world     the floor of the level
     * @param walls     the walls with the chests, which nobody walks through
     * @param seeing    the walls without the chests, which the camera has to see past
     */
    constructor(
        private readonly camera: PerspectiveCamera,
        private readonly world: PatchWorld,
        private readonly walls: FloorWalls,
        private readonly seeing: FloorWalls
    )
    {
    }

    /**
     * Returns the mark of the hero in a scene, at the talking distance from the one they talk to, as close to the way the
     * hero came from as it can be with all shots seeing both from inside the room
     *
     * @param from      where the hero comes from
     * @param other     where the one they talk to stands, on a face of its own
     * @param left      which side of the line the camera is on
     */
    findMark(from: Vector3, other: FloorSpot, left: ActorRole): FloorSpot
    {
        const position = new Vector3(other.x, 0, other.z)
        const start = Math.atan2(from.x - position.x, from.z - position.z) || 0
        const mark = new Vector3()
        const spot: FloorSpot = { face: 0, x: 0, z: 0 }
        let fallback: FloorSpot | null = null
        for (let i = 0; i < MARK_TRIES; i++)
        {
            // 0, 1, -1, 2, -2, ...
            const step = (i + 1 >> 1) * (i % 2 ? 1 : -1)
            const angle = start + step * Math.PI * 2 / MARK_TRIES
            spot.face = other.face
            spot.x = position.x
            spot.z = position.z
            moveOnFloor(this.world, this.walls, spot, Math.sin(angle) * TALK_DISTANCE, Math.cos(angle) * TALK_DISTANCE)
            if (Math.hypot(spot.x - position.x, spot.z - position.z) < TALK_DISTANCE * 0.9)
            {
                continue
            }
            fallback ??= { ...spot }
            mark.set(spot.x, 0, spot.z)
            if (Object.values(SHOTS).every(shot => this.shotSees(mark, position, left, shot)))
            {
                return spot
            }
        }
        return fallback ?? spot
    }

    /**
     * Places the camera for a shot, pulled in toward the actors as far as it takes for no wall to be in the way
     */
    place(a: Vector3, b: Vector3, left: ActorRole, shot: Shot): void
    {
        const pulled = Object.assign(this.pulledShot, shot)
        for (const pull of SHOT_PULLS)
        {
            pulled.back = shot.back * pull
            if (this.shotSees(a, b, left, pulled))
            {
                break
            }
        }
        this.camera.lookAt(this.target)
    }

    /**
     * Returns where above the head of an actor a bubble goes on the screen, from 0 to 1 from the top left
     */
    bubbleAt(position: Vector3): [number, number]
    {
        // the camera might have moved since the last frame
        this.camera.updateMatrixWorld()
        projected.copy(position).setY(BUBBLE_HEIGHT).project(this.camera)
        return [(projected.x + 1) / 2, (1 - projected.y) / 2]
    }

    /**
     * Returns whether the camera of a shot sees both actors without a wall in the way, and places it
     */
    private shotSees(a: Vector3, b: Vector3, left: ActorRole, shot: Shot): boolean
    {
        const { camera, seeing } = this
        placeShot(a, b, left, shot, camera.position, this.target)
        const { x, z } = camera.position
        return seesAcross(seeing, a.x, a.z, x, z) && seesAcross(seeing, b.x, b.z, x, z)
    }
}
