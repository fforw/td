import { type Campaign, type Impression, type Job, type Mission, overworld, type PatchKind } from "./campaign"
import { hasArrived, hasFallen } from "./heroes"
import { impressionOf } from "./patchKinds"

/**
 * Placeholder icons per patch kind until the game has its own icon set
 */
export const KIND_ICONS: Record<PatchKind, string> = {
    CASTLE: "🏰",
    EMPTY: "🌲",
    DUNGEON: "💀",
    TREASURE: "💰",
    TEMPLE: "⛩️"
}

export const KIND_NAMES: Record<PatchKind, string> = {
    CASTLE: "Castle",
    EMPTY: "Wilderness",
    DUNGEON: "Dungeon",
    TREASURE: "Treasure",
    TEMPLE: "Temple"
}

export const IMPRESSION_ICONS: Record<Impression, string> = {
    safe: "🌿",
    dangerous: "⚠️"
}

export const IMPRESSION_NAMES: Record<Impression, string> = {
    safe: "Looked safe",
    dangerous: "Looked dangerous"
}


/**
 * Returns the icon and name of a patch kind
 */
export function kindLabel(kind: PatchKind): string
{
    return KIND_ICONS[kind] + " " + KIND_NAMES[kind]
}


/**
 * Returns the kind of a known patch and where it is
 */
export function placeLabel(campaign: Campaign, target: string): string
{
    return kindLabel(overworld(campaign).patches[target].kind) + " at " + target
}


/**
 * Returns what an explorer has to tell about the unknown patches on the way, for the end of a report line
 */
function passedNote({ passed }: Mission): string
{
    if (!passed)
    {
        return ""
    }
    const dangerous = passed.filter(({ kind }) => impressionOf(kind) === "dangerous").length
    return ", passing " + passed.length + " unknown " + (passed.length === 1 ? "patch" : "patches") +
        (dangerous ? " (" + dangerous + " looked dangerous)" : "")
}


/**
 * Returns what a report says an explorer found out
 */
export function missionResult(campaign: Campaign, mission: Mission): string
{
    const { explorer, target, failed } = mission
    if (failed)
    {
        return explorer.name + " found no way to " + target + passedNote(mission)
    }
    const { kind, q, r } = overworld(campaign).patches[target]
    return explorer.name + " found " + kindLabel(kind) + " at " + q + "/" + r + passedNote(mission)
}


/**
 * Returns where a hero on a job is at and what they carry
 */
export function jobStatus(campaign: Campaign, job: Job): string
{
    const days = job.endDay - campaign.day
    const carried = job.gold ? ", carries 🪙 " + job.gold : ""
    if (job.inside)
    {
        return (hasFallen(job) ? "lies fallen inside" : "is inside") + carried
    }
    return (hasArrived(campaign, job) ? "waits to enter" : (job.returning ? "home in " : "gets there in ") + days + "d") + carried
}
