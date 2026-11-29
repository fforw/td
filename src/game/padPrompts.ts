import { heldItems } from "../meeple/character"
import type { BeatKind } from "../scene/script"
import type { Hero } from "./campaign"
import type { Prompt } from "./gamepadControl"
import { type Gear, isThrown } from "./gear"
import { currentGear } from "./heroes"
import { KEY_HINTS } from "./keySteer"

/**
 * What the hero the view is with in a level is close enough to do something with
 */
export interface Near
{
    chest: boolean
    switch: boolean
    stranger: boolean
    exit: boolean
}

/**
 * What the game shows, as far as the controls go, in the order the game checks for it
 */
export type PromptView =
    /** the hero the view is with gets steered in a level */
    | { kind: "steer", hero: Hero, near: Near, fighting: boolean }
    /** the hero the view is with is in a scene, which waits on a beat of the given kind */
    | { kind: "scene", beat: BeatKind | undefined }
    /** a dialog or the options are open */
    | { kind: "dialog" }
    | { kind: "levelMap" }
    /** the map is open, or not, over the castle or someone the view follows */
    | { kind: "map" | "view", following: boolean, fighting: boolean, has3d: boolean }


/**
 * Returns what using a piece of gear is called
 */
function useLabel({ kind }: Gear): string
{
    return isThrown(kind) ? "Throw" : "Cast"
}


/**
 * Returns what the buttons of a controller do in the game
 */
export function padPrompts(view: PromptView): Prompt[]
{
    switch (view.kind)
    {
        case "steer":
            return [...steerPrompts(view.hero, view.near, view.fighting), { glyph: "menu", label: "Options" }]
        case "scene":
        {
            const { beat } = view
            return [
                ...(beat === "choice" || beat === "trade" ? [{ glyph: "move", label: "Choose" } as const] : []),
                ...(beat === "choice" || beat === "say" || beat === "show"
                    ? [{ glyph: "confirm", label: beat === "choice" ? "Select" : "Go on" } as const]
                    : []),
                ...(beat === "trade" ? [{ glyph: "confirm", label: "Buy" } as const, { glyph: "back", label: "Leave" } as const] : []),
                { glyph: "menu", label: "Options" }
            ]
        }
        case "dialog":
            return [{ glyph: "move", label: "Move" }, { glyph: "confirm", label: "Select" }, { glyph: "back", label: "Back" }]
        case "levelMap":
            return [
                { glyph: "move", label: "Move" },
                { glyph: "confirm", label: "Go there" },
                { glyph: "back", label: "Close map" },
                { glyph: "menu", label: "Options" }
            ]
    }
    const { following, fighting, has3d } = view
    const prompts: Prompt[] = [{ glyph: "move", label: "Move" }, { glyph: "confirm", label: "Select" }]
    if (view.kind === "map")
    {
        prompts.push({ glyph: "back", label: "Close map" })
    }
    else
    {
        if (following)
        {
            prompts.push({ glyph: "back", label: "To the castle" })
        }
        prompts.push({ glyph: "map", label: "Map" })
    }
    if (!following && !fighting)
    {
        prompts.push({ glyph: "endDay", label: "End day" })
    }
    prompts.push({ glyph: "menu", label: "Options" })
    if (view.kind === "view" && has3d)
    {
        prompts.push(
            { glyph: "look", label: "Look" },
            { glyph: "zoomOut", label: "Out" },
            { glyph: "zoomIn", label: "In" }
        )
    }
    return prompts
}


/**
 * Returns what to show for steering a hero, which depends on what they carry and what they are near
 */
function steerPrompts(hero: Hero, near: Near, fighting: boolean): Prompt[]
{
    const { item, leftItem } = heldItems(hero.character)
    const { gear } = hero
    return [
        { glyph: "run", label: "Move" },
        { glyph: "look", label: "Aim" },
        { glyph: "dash", label: "Dash" },
        ...(item ? [{ glyph: "attack", label: "Attack" } as const] : []),
        ...(leftItem ? [{ glyph: "block", label: "Block" } as const] : []),
        ...(gear.length > 0 ? [{ glyph: "use", label: useLabel(gear[currentGear(hero)]) } as const] : []),
        ...(gear.length > 1 ? [{ glyph: "pick", label: "Gear" } as const] : []),
        ...(near.chest ? [{ glyph: "confirm", label: "Open" } as const] : []),
        ...(near.switch ? [{ glyph: "confirm", label: "Switch off" } as const] : []),
        ...(near.stranger ? [{ glyph: "confirm", label: "Talk" } as const] : []),
        ...(near.exit ? [{ glyph: "confirm", label: "Leave" } as const] : []),
        { glyph: "endDay", label: "Light" },
        ...(!fighting ? [{ glyph: "map", label: "Map" } as const] : [])
    ]
}


/**
 * Returns the keys for steering a hero with what they do, which depends on what the hero carries
 */
export function keyHints(hero: Hero): [string, string][]
{
    const { item, leftItem } = heldItems(hero.character)
    const { gear } = hero
    return [
        [KEY_HINTS.move, "Move"],
        [KEY_HINTS.aim, "Aim"],
        [KEY_HINTS.dash, "Dash"],
        ...(item ? [[KEY_HINTS.attack, "Attack"] as [string, string]] : []),
        ...(leftItem ? [[KEY_HINTS.block, "Block"] as [string, string]] : []),
        ...(gear.length > 0 ? [[KEY_HINTS.use, useLabel(gear[currentGear(hero)])] as [string, string]] : []),
        ...(gear.length > 1 ? [[KEY_HINTS.pick, "Gear"] as [string, string]] : []),
        [KEY_HINTS.confirm, "Open / Leave / Talk"],
        [KEY_HINTS.light, "Light"],
        [KEY_HINTS.map, "Map"]
    ]
}
