import type { Route } from "../map/route"
import { type Campaign, type Explorer, overworld, type PassedPatch, type PatchKind, patchKey } from "./campaign"
import { impressionOf, NEIGHBORS } from "./patchKinds"
import { price, returnToTavern, updateTavern } from "./tavern"
import { gainXp } from "./campaignLevel"

/**
 * Days per patch of distance from the castle for a job of a hero
 */
const DAYS_PER_PATCH = 3

/**
 * Highest route cost of a mission that takes one day, and the route cost per further day. Measured on generated
 * worlds: routes to the first targets cost up to about 200, straight ones a ring further out about as much, and every
 * ring adds about 60 to 80. Routes around a lake can land a few days later.
 */
const FIRST_DAY_COST = 200
const DAY_COST = 75

/**
 * Route of a mission and the kind of the target patch, which only shows after the patch got built
 */
export interface MissionRoute extends Route
{
    kind: PatchKind
    /**
     * Unknown patches the route crosses on the way
     */
    passed: PassedPatch[]
    /**
     * The way to walk as x and y in map units
     */
    way?: number[]
}

/**
 * Returns the keys of all unknown patches next to a discovered one, the possible mission targets.
 */
export function frontier(campaign: Campaign): string[]
{
    const { patches } = overworld(campaign)
    const keys = new Set<string>()
    for (const patch of Object.values(patches))
    {
        if (patch.state === "discovered")
        {
            for (const [dq, dr] of NEIGHBORS)
            {
                const key = patchKey(patch.q + dq, patch.r + dr)
                if (!patches[key] || patches[key].state === "passed")
                {
                    keys.add(key)
                }
            }
        }
    }
    return [...keys]
}


function parseKey(key: string): [number, number]
{
    const [q, r] = key.split("/").map(Number)
    return [q, r]
}


/**
 * Days an explorer takes to get somewhere on a route of the given cost. Speeds above 1 shorten the route by that
 * factor. A failed mission takes as long as what the explorer tried, so failing isn't free.
 */
export function missionDays(explorer: Pick<Explorer, "speed">, cost: number): number
{
    const effort = cost / Math.max(1, explorer.speed)
    return 1 + Math.max(0, Math.ceil((effort - FIRST_DAY_COST) / DAY_COST))
}


/**
 * Days to get from the castle to the patch at the given speed
 */
export function travelDays(target: string, speed: number): number
{
    const [q, r] = parseKey(target)
    const distance = Math.max(Math.abs(q), Math.abs(r))
    return Math.max(1, Math.ceil(distance * DAYS_PER_PATCH / speed))
}


/**
 * Returns the discovered neighbor the target is discovered from, preferring the one closest to the castle.
 */
function parentOf(campaign: Campaign, q: number, r: number): string
{
    const { patches } = overworld(campaign)
    let best: string | null = null
    let bestDistance = Infinity
    for (const [dq, dr] of NEIGHBORS)
    {
        const neighbor = patches[patchKey(q + dq, r + dr)]
        const distance = neighbor && Math.max(Math.abs(neighbor.q), Math.abs(neighbor.r))
        if (neighbor && neighbor.state === "discovered" && distance < bestDistance)
        {
            best = patchKey(neighbor.q, neighbor.r)
            bestDistance = distance
        }
    }
    if (best === null)
    {
        throw new Error("No discovered patch next to " + patchKey(q, r))
    }
    return best
}


/**
 * Hires an explorer from the tavern and sends them to an unknown patch next to a discovered one. The kind of the
 * target is known now, but only shown once the explorer reports back.
 *
 * @param campaign      campaign
 * @param explorerId    id of the explorer
 * @param target        key of the target patch
 * @param route         route to the target
 */
export function startMission(campaign: Campaign, explorerId: number, target: string, route: MissionRoute): void
{
    const explorer = campaign.tavern.find(e => e.id === explorerId)
    if (!explorer)
    {
        throw new Error("Explorer " + explorerId + " is not in the tavern")
    }
    if (frontier(campaign).indexOf(target) < 0)
    {
        throw new Error("Patch " + target + " is no mission target")
    }

    const [q, r] = parseKey(target)
    const { patches } = overworld(campaign)
    const { impression, unreachable } = patches[target] ?? {}
    patches[target] = {
        q,
        r,
        kind: route.kind,
        state: "targeted",
        parent: parentOf(campaign, q, r),
        ...(impression ? { impression } : {}),
        ...(unreachable ? { unreachable } : {})
    }

    campaign.gold -= price(explorer)
    campaign.tavern = campaign.tavern.filter(e => e !== explorer)
    campaign.missions.push({
        explorer,
        target,
        startDay: campaign.day,
        endDay: campaign.day + missionDays(explorer, route.cost),
        ...(route.reachable ? {} : { failed: true }),
        ...(route.passed.length ? { passed: route.passed } : {}),
        ...(route.way ? { way: route.way } : {})
    })
}


/**
 * Advances the game by one day: explorers who got to their target report and are back in the tavern, heroes who are
 * back at the castle hand over the gold they carry, and the tavern crowd changes. Heroes who got to theirs wait there until told to enter.
 */
export function advanceDay(campaign: Campaign): void
{
    campaign.day++
    const { day } = campaign
    const { patches } = overworld(campaign)

    const due = campaign.missions.filter(m => m.endDay <= day)
    campaign.missions = campaign.missions.filter(m => m.endDay > day)
    for (const job of campaign.jobs)
    {
        if (job.returning && job.endDay <= day)
        {
            // what they carried is the castle's once they are back
            campaign.gold += job.gold ?? 0
        }
    }
    campaign.jobs = campaign.jobs.filter(j => !j.returning || j.endDay > day)

    updateTavern(campaign)

    for (const mission of due)
    {
        for (const { q, r, kind } of mission.passed ?? [])
        {
            const key = patchKey(q, r)
            if (!patches[key])
            {
                patches[key] = { q, r, kind, state: "passed", parent: null, impression: impressionOf(kind) }
            }
        }

        const targetPatch = patches[mission.target]
        if (!mission.failed)
        {
            targetPatch.state = "discovered"
            delete targetPatch.unreachable
            if (targetPatch.kind !== "EMPTY")
            {
                gainXp(campaign, "tile")
            }
        }
        else
        {
            // still unknown, it can be tried again, maybe from somewhere else one day
            targetPatch.state = "passed"
            targetPatch.parent = null
            targetPatch.unreachable = true
        }
        returnToTavern(campaign, mission.explorer)
    }
}
