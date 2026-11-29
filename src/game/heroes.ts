import { patchSeed, withSeed } from "../math/random"
import { randomCharacter } from "../meeple/character"
import { meepleNameGenerator } from "../meeple/nameGenerator"
import { type Campaign, type Hero, type Job, overworld, type PatchKind } from "./campaign"
import { campaignLevel, type Deed, gainXp } from "./campaignLevel"
import { baseGearUpTo, type GearKind, spendGear } from "./gear"
import { reverseWay } from "./journey"
import { missionDays, type MissionRoute } from "./missions"

/**
 * Mixed into the campaign seed for the heroes
 */
const HERO_SALT = 0x4e70


/**
 * Creates local heroes, gifted individuals born in the castle: meeples with at least one class beyond peasant. They
 * start out small-time and learn from their jobs.
 *
 * @param campaign  campaign, its next id is advanced
 * @param count     number of heroes
 */
export function createHeroes(campaign: Campaign, count: number): Hero[]
{
    return withSeed(patchSeed(campaign.seed ^ HERO_SALT, campaign.day, campaign.nextId), () => {
        const heroes: Hero[] = []
        while (heroes.length < count)
        {
            const character = randomCharacter()
            if (character.classes.some(name => name !== "peasant"))
            {
                heroes.push({ id: campaign.nextId++, name: meepleNameGenerator(4), character, gear: baseGearUpTo(campaignLevel(campaign.xp)) })
            }
        }
        return heroes
    })
}


/**
 * Returns the keys of the known patches heroes can take a job at: every discovered patch but the castle.
 */
export function jobTargets(campaign: Campaign): string[]
{
    return Object.entries(overworld(campaign).patches)
        .filter(([, node]) => node.state === "discovered" && node.kind !== "CASTLE")
        .map(([key]) => key)
}


export function isAway(campaign: Campaign, hero: Hero): boolean
{
    return campaign.jobs.some(job => job.heroId === hero.id)
}


/**
 * Days a hero takes to get to the patch of a job on a route of the given cost, as long as an explorer of the base speed
 * would take
 */
export function jobDays(cost: number): number
{
    return missionDays({ speed: 1 }, cost)
}


/**
 * Returns whether the hero of the job has got there and waits for the order to enter
 */
export function hasArrived({ day }: Campaign, job: Job): boolean
{
    return job.endDay <= day
}


/**
 * Sends a hero at home on a job at a known patch
 *
 * @param campaign  campaign
 * @param heroId    id of the hero
 * @param target    key of the target patch
 * @param route     route over known patches, without one the hero gets there unseen in a day
 */
export function startJob(campaign: Campaign, heroId: number, target: string, route?: Pick<MissionRoute, "reachable" | "cost" | "way">): void
{
    const hero = campaign.heroes.find(h => h.id === heroId)
    if (!hero)
    {
        throw new Error("No hero " + heroId)
    }
    if (isAway(campaign, hero))
    {
        throw new Error(hero.name + " is away")
    }
    if (jobTargets(campaign).indexOf(target) < 0)
    {
        throw new Error("Patch " + target + " is no job target")
    }
    if (route && !route.reachable)
    {
        throw new Error("No known way to " + target)
    }
    campaign.jobs.push({
        heroId,
        target,
        startDay: campaign.day,
        endDay: campaign.day + jobDays(route?.cost ?? 0),
        ...(route?.way ? { way: route.way } : {})
    })
}


/**
 * Has a hero who got to the target of their job enter it. What happens there comes with the levels, for now the hero
 * comes straight back home.
 */
export function enterJob(campaign: Campaign, heroId: number): void
{
    const job = campaign.jobs.find(j => j.heroId === heroId)
    if (!job || !hasArrived(campaign, job) || job.inside)
    {
        throw new Error("Hero " + heroId + " isn't at a target")
    }
    campaign.jobs = campaign.jobs.filter(j => j !== job)
    firstVisit(campaign, job.target)
}

/**
 * What going to a patch for the first time counts as, by its kind
 */
const FIRST_VISIT_DEEDS: Partial<Record<PatchKind, Deed>> = { DUNGEON: "dungeon", TEMPLE: "temple", TREASURE: "treasure" }

/**
 * The first hero at a dungeon, temple or treasure gains the campaign experience
 */
function firstVisit(campaign: Campaign, target: string): void
{
    const node = overworld(campaign).patches[target]
    if (node.entered)
    {
        return
    }
    node.entered = true
    const deed = FIRST_VISIT_DEEDS[node.kind]
    if (deed)
    {
        gainXp(campaign, deed)
    }
}


/**
 * Has a hero who got to the target of their job go into the level there. They come in at the entrance of the level.
 */
export function enterLevel(campaign: Campaign, heroId: number): void
{
    const job = campaign.jobs.find(j => j.heroId === heroId)
    if (!job || !hasArrived(campaign, job) || job.inside || job.returning)
    {
        throw new Error("Hero " + heroId + " isn't at a target")
    }
    job.inside = true
    firstVisit(campaign, job.target)
}


/**
 * Has a hero come out of the level, where they wait outside for orders like before going in
 *
 * @return true if the level started anew, as the last one left after someone got carried out
 */
export function leaveLevel(campaign: Campaign, heroId: number): boolean
{
    const job = campaign.jobs.find(j => j.heroId === heroId)
    if (!job?.inside)
    {
        throw new Error("Hero " + heroId + " isn't inside")
    }
    delete job.inside
    delete job.face

    const { target } = job
    const { resets } = campaign
    if (!resets?.includes(target) || campaign.jobs.some(j => j.inside && j.target === target))
    {
        return false
    }
    // the next attempt is at another level, with full chests and nothing known about it
    delete campaign.chests[target]
    delete campaign.explored[target]
    delete campaign.facts?.[target]
    const attempts = campaign.attempts ??= {}
    attempts[target] = (attempts[target] ?? 0) + 1
    campaign.resets = resets.filter(key => key !== target)
    if (!campaign.resets.length)
    {
        delete campaign.resets
    }
    return true
}


/**
 * Has a hero get carried out of a level, which costs them all they carry. The level starts anew once nobody is inside
 * anymore, so what they lost goes back into it and it has to be beaten again from the start.
 *
 * @return the gold they lost, and whether the level started anew
 */
export function carryOut(campaign: Campaign, heroId: number): [number, boolean]
{
    const job = campaign.jobs.find(j => j.heroId === heroId)
    if (!job?.inside)
    {
        throw new Error("Hero " + heroId + " isn't inside")
    }
    const gold = job.gold ?? 0
    delete job.gold
    const resets = campaign.resets ??= []
    if (!resets.includes(job.target))
    {
        resets.push(job.target)
    }
    return [gold, leaveLevel(campaign, heroId)]
}


/**
 * Has a hero fall in a level. They lie there as long as someone else still stands in it, and get carried out with the
 * others who fell once nobody does, see fallenToCarry().
 */
export function fall(campaign: Campaign, heroId: number): void
{
    const job = campaign.jobs.find(j => j.heroId === heroId)
    if (!job?.inside)
    {
        throw new Error("Hero " + heroId + " isn't inside")
    }
    job.hp = 0
}


/**
 * Returns whether a hero lies fallen in a level
 */
export function hasFallen(job: Job): boolean
{
    return !!job.inside && job.hp === 0
}


/**
 * Returns the ids of the heroes who lie fallen in the level at the given patch once nobody stands in it anymore, who get
 * carried out then. None while someone still stands in there.
 */
export function fallenToCarry(campaign: Campaign, target: string): number[]
{
    const inside = campaign.jobs.filter(j => j.inside && j.target === target)
    return inside.some(j => !hasFallen(j)) ? [] : inside.map(j => j.heroId)
}


/**
 * Returns the index of the piece of gear a hero uses, which is the first one unless they picked another
 */
export function currentGear({ gear, currentGear }: Hero): number
{
    return Math.max(0, Math.min(currentGear ?? 0, gear.length - 1))
}


/**
 * Has a hero lose weapons of a kind, e.g. as they left them behind in a level
 */
export function loseGear(hero: Hero, kind: GearKind, count: number): void
{
    const index = hero.gear.findIndex(piece => piece.kind === kind)
    if (index >= 0)
    {
        hero.currentGear = spendGear(hero.gear, index, currentGear(hero), count)
    }
}


/**
 * Has a hero pick up gold in a level, which they carry until they are back at the castle
 */
export function carryGold(campaign: Campaign, heroId: number, gold: number): void
{
    const job = campaign.jobs.find(j => j.heroId === heroId)
    if (!job?.inside)
    {
        throw new Error("Hero " + heroId + " isn't inside")
    }
    job.gold = (job.gold ?? 0) + gold
}


/**
 * Has a hero who got to the target of their job walk back to the castle, which takes as long as getting there did. The
 * hero is home once the days are up, and learned nothing unless they went in.
 */
export function returnHome(campaign: Campaign, heroId: number): void
{
    const job = campaign.jobs.find(j => j.heroId === heroId)
    if (!job || !hasArrived(campaign, job) || job.inside)
    {
        throw new Error("Hero " + heroId + " isn't at a target")
    }
    const days = job.endDay - job.startDay
    job.returning = true
    job.startDay = campaign.day
    job.endDay = campaign.day + days
    if (job.way)
    {
        job.way = reverseWay(job.way)
    }
}
