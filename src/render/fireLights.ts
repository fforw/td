import { Color } from "three"
import type { FireDrop } from "../monster/fireRain"
import { type MovingLight } from "./dungeonLighting"
import { FIRE_FADE } from "./fireTiming"

/**
 * Color of the light of fire, and how bright it is right when it strikes
 */
const FIRE_COLOR = new Color("#ff6a1a")
const FIRE_LIGHT = 2

/**
 * How far the light of fire reaches in world units, and its height over the floor, in the flames
 */
const FIRE_REACH = 2
const FIRE_HEIGHT = 0.3

/**
 * Least strength of the light of a line, below which it goes off for others to get the moving lights
 */
const FIRE_LEAST = 0.08

/**
 * Light of one cast while its drops get added up
 */
interface CastLight extends MovingLight
{
    /** sum of the weights of its drops */
    weight: number
    /** weight of its freshest drop */
    strength: number
}

/**
 * Lights of the casts by their number, kept from frame to frame
 */
const casts = new Map<number, CastLight>()

/**
 * Adds a moving light for every cast of fire that burns, such as a line of a fire room. It sits where the drops struck last,
 * so it follows the fire along a line, and fades with the freshest of them. The lights change with the next call.
 *
 * @param drops     fire that is to strike, strikes, or burns out
 * @param out       moving lights of the frame
 */
export function addFireLights(drops: readonly FireDrop[], out: MovingLight[]): void
{
    for (const light of casts.values())
    {
        light.weight = light.strength = light.x = light.z = 0
    }
    for (const { x, z, age, cast } of drops)
    {
        if (age < 0)
        {
            continue
        }
        // the fresh drops count the most, which keeps the light at the front of a line
        const left = 1 - age / FIRE_FADE
        const weight = left * left * left
        let light = casts.get(cast)
        if (!light)
        {
            light = { x: 0, z: 0, height: FIRE_HEIGHT, reach: FIRE_REACH, color: new Color(), weight: 0, strength: 0 }
            casts.set(cast, light)
        }
        light.x += x * weight
        light.z += z * weight
        light.weight += weight
        light.strength = Math.max(light.strength, weight)
    }
    for (const [cast, light] of casts)
    {
        if (light.weight === 0)
        {
            casts.delete(cast)
            continue
        }
        if (light.strength < FIRE_LEAST)
        {
            continue
        }
        light.x /= light.weight
        light.z /= light.weight
        light.color.copy(FIRE_COLOR).multiplyScalar(FIRE_LIGHT * light.strength)
        out.push(light)
    }
}
