import type { Monster, MonsterKind } from "../monster/monsters"

/**
 * TEMP god mode: finding a monster of a kind in a level, to put the hero near it without starting a fight
 */

/**
 * Returns the monster of the given kind closest to a point in a straight line, null without one
 */
export function nearestOfKind(monsters: readonly Monster[], kind: MonsterKind, x: number, z: number): Monster | null
{
    let nearest: Monster | null = null
    let shortest = Infinity
    for (const monster of monsters)
    {
        const distance = Math.hypot(monster.x - x, monster.z - z)
        if (monster.kind === kind && distance < shortest)
        {
            nearest = monster
            shortest = distance
        }
    }
    return nearest
}

/**
 * Goes out from a face to its neighbors, the fewest steps first, and returns the first face that is safe
 *
 * @param start     face to start from, which can be the safe one
 * @param next      faces one can walk to from a face
 * @param safe      whether a hero can stand on a face
 *
 * @returns the face, null if none that can be walked to is safe
 */
export function safeFaceNear(start: number, next: (face: number) => Iterable<number>, safe: (face: number) => boolean): number | null
{
    const seen = new Set([start])
    let open = [start]
    while (open.length)
    {
        const further: number[] = []
        for (const face of open)
        {
            if (safe(face))
            {
                return face
            }
            for (const neighbor of next(face))
            {
                if (!seen.has(neighbor))
                {
                    seen.add(neighbor)
                    further.push(neighbor)
                }
            }
        }
        open = further
    }
    return null
}
